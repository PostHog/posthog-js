import { createRequire } from 'node:module'
import * as React from 'react'
import type { ErrorInfo } from 'react'
import { act } from '@testing-library/react'
import { PostHogContext } from '../../context'
import { PostHogErrorBoundary } from '../../components/PostHogErrorBoundary'
import { setupReactErrorHandler, setupReactRootErrorHandlers } from '../error-helpers'

const requireFromHere = createRequire(__filename)

// Structural type matching @types/react-dom v19 createRoot options (react-dom types are not installed in this package).
const { createRoot } = requireFromHere('react-dom/client') as {
    createRoot: (
        container: Element,
        options?: {
            onUncaughtError?: (error: unknown, errorInfo: { componentStack?: string }) => void
            onCaughtError?: (
                error: unknown,
                errorInfo: { componentStack?: string; errorBoundary?: React.Component<unknown, unknown> }
            ) => void
            onRecoverableError?: (error: unknown, errorInfo: { componentStack?: string }) => void
        }
    ) => { render: (node: React.ReactNode) => void; unmount: () => void }
}

describe('setupReactErrorHandler', () => {
    it('captures the React component stack', () => {
        const captureException = vi.fn()
        const errorInfo: ErrorInfo = { componentStack: '\n    in CrashingComponent' }
        const handler = setupReactErrorHandler({ captureException } as any)

        handler(undefined, errorInfo)

        expect(captureException).toHaveBeenCalledWith(
            expect.objectContaining({
                message: 'Primitive value captured as exception: undefined',
                name: 'React ErrorBoundary Error',
                stack: errorInfo.componentStack,
            })
        )
    })

    it('appends the React component stack after existing error causes', () => {
        const captureException = vi.fn()
        const errorInfo: ErrorInfo = { componentStack: '\n    in CrashingComponent' }
        const handler = setupReactErrorHandler({ captureException } as any)
        const error = new Error('outer error') as Error & { cause?: unknown }
        const cause = new Error('inner error') as Error & { cause?: unknown }
        const nestedCause = new Error('nested error') as Error & { cause?: unknown }
        error.cause = cause
        cause.cause = nestedCause

        handler(error, errorInfo)

        expect(captureException).toHaveBeenCalledWith(error)
        expect(error.cause).toBe(cause)
        expect(cause.cause).toBe(nestedCause)
        expect(nestedCause.cause).toEqual(
            expect.objectContaining({
                name: 'React ErrorBoundary Error',
                stack: errorInfo.componentStack,
            })
        )
    })
})

class CustomErrorBoundary extends React.Component<{ children?: React.ReactNode }, { hasError: boolean }> {
    state = { hasError: false }

    static getDerivedStateFromError() {
        return { hasError: true }
    }

    render() {
        if (this.state.hasError) {
            return <div>Custom fallback</div>
        }
        return this.props.children
    }
}

const ThrowingComponent = ({ message = 'boom' }: { message?: string }): React.ReactElement => {
    throw new Error(message)
}

describe('setupReactRootErrorHandlers', () => {
    it('captures uncaught errors with component stack and $react_error_kind', () => {
        const event = { uuid: 'evt-1' }
        const captureException = vi.fn().mockReturnValue(event)
        const callback = vi.fn()
        const handlers = setupReactRootErrorHandlers({ captureException } as any, { callback })
        const error = new Error('uncaught boom')
        const errorInfo = { componentStack: '\n    in BrokenComponent' }

        handlers.onUncaughtError(error, errorInfo)

        expect(captureException).toHaveBeenCalledTimes(1)
        expect(captureException).toHaveBeenCalledWith(error, { $react_error_kind: 'uncaught' })
        expect((error as Error & { cause?: unknown }).cause).toEqual(
            expect.objectContaining({
                name: 'React ErrorBoundary Error',
                stack: errorInfo.componentStack,
            })
        )
        expect(callback).toHaveBeenCalledWith(event, error, errorInfo, 'uncaught')
    })

    it('skips errors caught by PostHogErrorBoundary to avoid duplicate reporting', () => {
        const captureException = vi.fn()
        const callback = vi.fn()
        const captureCaughtErrors = vi.fn().mockReturnValue(true)
        const handlers = setupReactRootErrorHandlers({ captureException } as any, {
            callback,
            captureCaughtErrors,
        })
        const boundary = new PostHogErrorBoundary({})

        handlers.onCaughtError(new Error('already captured'), {
            componentStack: '\n    in BrokenComponent',
            errorBoundary: boundary,
        })

        expect(captureException).not.toHaveBeenCalled()
        expect(callback).not.toHaveBeenCalled()
        expect(captureCaughtErrors).not.toHaveBeenCalled()
    })

    it('skips errors caught by PostHogErrorBoundary from another bundled entry point', () => {
        class OtherEntrypointPostHogErrorBoundary extends React.Component {
            static readonly __isPostHogErrorBoundary = true
        }

        const captureException = vi.fn()
        const handlers = setupReactRootErrorHandlers({ captureException } as any)

        handlers.onCaughtError(new Error('already captured in slim bundle'), {
            componentStack: '\n    in BrokenComponent',
            errorBoundary: new OtherEntrypointPostHogErrorBoundary({}),
        })

        expect(captureException).not.toHaveBeenCalled()
    })

    it('captures frozen errors without throwing when attaching componentStack', () => {
        const captureException = vi.fn()
        const handlers = setupReactRootErrorHandlers({ captureException } as any)
        const frozenError = Object.freeze(new Error('immutable error'))

        expect(() => {
            handlers.onUncaughtError(frozenError, { componentStack: '\n    in BrokenComponent' })
        }).not.toThrow()

        expect(captureException).toHaveBeenCalledTimes(1)
        expect(captureException).toHaveBeenCalledWith(frozenError, { $react_error_kind: 'uncaught' })
    })

    it('captures errors caught by non-PostHog error boundaries', () => {
        const captureException = vi.fn()
        const handlers = setupReactRootErrorHandlers({ captureException } as any)
        const error = new Error('caught by custom boundary')
        const boundary = new CustomErrorBoundary({})
        const errorInfo = {
            componentStack: '\n    in BrokenComponent',
            errorBoundary: boundary,
        }

        handlers.onCaughtError(error, errorInfo)

        expect(captureException).toHaveBeenCalledTimes(1)
        expect(captureException).toHaveBeenCalledWith(error, { $react_error_kind: 'caught' })
    })

    it('respects captureCaughtErrors boolean and predicate options', () => {
        const captureException = vi.fn()
        const disabledHandlers = setupReactRootErrorHandlers({ captureException } as any, {
            captureCaughtErrors: false,
        })

        disabledHandlers.onCaughtError(new Error('ignored'), {
            componentStack: '\n    in BrokenComponent',
            errorBoundary: new CustomErrorBoundary({}),
        })
        expect(captureException).not.toHaveBeenCalled()

        const predicateHandlers = setupReactRootErrorHandlers({ captureException } as any, {
            captureCaughtErrors: (err) => err instanceof Error && err.message === 'keep',
        })

        predicateHandlers.onCaughtError(new Error('drop'), {
            errorBoundary: new CustomErrorBoundary({}),
        })
        expect(captureException).not.toHaveBeenCalled()

        const keptError = new Error('keep')
        predicateHandlers.onCaughtError(keptError, {
            errorBoundary: new CustomErrorBoundary({}),
        })
        expect(captureException).toHaveBeenCalledTimes(1)
        expect(captureException).toHaveBeenCalledWith(keptError, { $react_error_kind: 'caught' })
    })

    it('captures recoverable errors by default and respects captureRecoverableErrors: false', () => {
        const captureException = vi.fn()
        const handlers = setupReactRootErrorHandlers({ captureException } as any)
        const error = new Error('hydration mismatch')

        handlers.onRecoverableError(error, { componentStack: '\n    in HydratedComponent' })

        expect(captureException).toHaveBeenCalledTimes(1)
        expect(captureException).toHaveBeenCalledWith(error, { $react_error_kind: 'recoverable' })

        captureException.mockClear()
        const disabledHandlers = setupReactRootErrorHandlers({ captureException } as any, {
            captureRecoverableErrors: false,
        })
        disabledHandlers.onRecoverableError(new Error('ignored hydration mismatch'), {})
        expect(captureException).not.toHaveBeenCalled()
    })

    it('merges static and dynamic additionalProperties with $react_error_kind', () => {
        const captureException = vi.fn()
        const staticHandlers = setupReactRootErrorHandlers({ captureException } as any, {
            additionalProperties: { surface: 'checkout' },
        })

        const error1 = new Error('static props error')
        staticHandlers.onUncaughtError(error1, {})
        expect(captureException).toHaveBeenCalledWith(error1, {
            $react_error_kind: 'uncaught',
            surface: 'checkout',
        })

        captureException.mockClear()
        const dynamicHandlers = setupReactRootErrorHandlers({ captureException } as any, {
            additionalProperties: (err, _info, kind) => ({
                kind_copy: kind,
                has_error: err instanceof Error,
            }),
        })

        const error2 = new Error('dynamic props error')
        dynamicHandlers.onRecoverableError(error2, {})
        expect(captureException).toHaveBeenCalledWith(error2, {
            $react_error_kind: 'recoverable',
            kind_copy: 'recoverable',
            has_error: true,
        })
    })

    it('never throws when user callbacks or option functions throw', () => {
        const captureException = vi.fn()
        const handlers = setupReactRootErrorHandlers({ captureException } as any, {
            captureCaughtErrors: () => {
                throw new Error('predicate failure')
            },
            additionalProperties: () => {
                throw new Error('properties failure')
            },
            callback: () => {
                throw new Error('callback failure')
            },
        })

        const error = new Error('original error')
        expect(() => {
            handlers.onCaughtError(error, {
                componentStack: '\n    in BrokenComponent',
                errorBoundary: new CustomErrorBoundary({}),
            })
        }).not.toThrow()

        expect(captureException).toHaveBeenCalledTimes(1)
        expect(captureException).toHaveBeenCalledWith(error, { $react_error_kind: 'caught' })
    })

    it('never throws when client.captureException throws and still invokes callback with undefined event', () => {
        const captureException = vi.fn().mockImplementation(() => {
            throw new Error('capture failure')
        })
        const callback = vi.fn()
        const handlers = setupReactRootErrorHandlers({ captureException } as any, { callback })
        const error = new Error('original error')
        const errorInfo = { componentStack: '\n    in BrokenComponent' }

        expect(() => {
            handlers.onUncaughtError(error, errorInfo)
        }).not.toThrow()

        expect(captureException).toHaveBeenCalledTimes(1)
        expect(callback).toHaveBeenCalledWith(undefined, error, errorInfo, 'uncaught')
    })

    describe('React 19 createRoot integration', () => {
        let container: HTMLDivElement

        beforeEach(() => {
            container = document.createElement('div')
            document.body.appendChild(container)
        })

        afterEach(() => {
            container.remove()
        })

        it('deduplicates PostHogErrorBoundary when spread into createRoot', () => {
            const captureException = vi.fn()
            const client = { captureException } as any
            const root = createRoot(container, setupReactRootErrorHandlers(client))

            act(() => {
                root.render(
                    <PostHogContext.Provider value={{ client }}>
                        <PostHogErrorBoundary fallback={<div>PostHog fallback</div>}>
                            <ThrowingComponent message="caught by posthog boundary" />
                        </PostHogErrorBoundary>
                    </PostHogContext.Provider>
                )
            })

            expect(container.textContent).toBe('PostHog fallback')
            expect(captureException).toHaveBeenCalledTimes(1)
            expect(captureException.mock.calls[0][0].message).toBe('caught by posthog boundary')

            act(() => {
                root.unmount()
            })
        })

        it('captures errors caught by a custom non-PostHog error boundary via onCaughtError', () => {
            const captureException = vi.fn()
            const client = { captureException } as any
            const root = createRoot(container, setupReactRootErrorHandlers(client))

            act(() => {
                root.render(
                    <CustomErrorBoundary>
                        <ThrowingComponent message="caught by custom boundary" />
                    </CustomErrorBoundary>
                )
            })

            expect(container.textContent).toBe('Custom fallback')
            expect(captureException).toHaveBeenCalledTimes(1)
            expect(captureException.mock.calls[0][0].message).toBe('caught by custom boundary')
            expect(captureException.mock.calls[0][1]).toEqual({ $react_error_kind: 'caught' })

            act(() => {
                root.unmount()
            })
        })
    })
})
