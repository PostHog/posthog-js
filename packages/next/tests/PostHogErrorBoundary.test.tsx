import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { notFound, permanentRedirect, redirect } from 'next/navigation.js'
import { PostHogErrorBoundary as ReactPostHogErrorBoundary } from '@posthog/react'
import { posthog as posthogJs } from 'posthog-js'
import { PostHogProvider as AppPostHogProvider } from '../src/app/PostHogProvider'
import { ClientPostHogProvider } from '../src/client/ClientPostHogProvider'
import {
    PostHogErrorBoundary as AppErrorBoundary,
    type PostHogErrorBoundaryFallbackProps as AppFallbackProps,
    type PostHogErrorBoundaryProps as AppBoundaryProps,
} from '../src/index.client'
import type {
    PostHogErrorBoundaryFallbackProps as IndexFallbackProps,
    PostHogErrorBoundaryProps as IndexBoundaryProps,
} from '../src/index'
import {
    PostHogErrorBoundary as PagesErrorBoundary,
    PostHogProvider as PagesPostHogProvider,
    type PostHogErrorBoundaryFallbackProps as PagesFallbackProps,
    type PostHogErrorBoundaryProps as PagesBoundaryProps,
} from '../src/pages.client'
import type {
    PostHogErrorBoundaryFallbackProps as PagesIndexFallbackProps,
    PostHogErrorBoundaryProps as PagesIndexBoundaryProps,
} from '../src/pages'

vi.mock('next/headers.js', () => ({
    cookies: vi.fn(),
}))

vi.mock('../src/server/clientCache.node', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/server/clientCache.node')>()
    return {
        ...actual,
        getOrCreateNodeClient: vi.fn(),
    }
})

vi.mock('posthog-js', () => {
    const posthog = {
        __loaded: false,
        init: vi.fn(),
        captureException: vi.fn(),
        isFeatureEnabled: vi.fn(() => undefined),
        onFeatureFlags: vi.fn(() => () => {}),
    }

    return {
        __esModule: true,
        default: { default: posthog, posthog },
        posthog,
    }
})

const mockPostHogJs = posthogJs as vi.Mocked<typeof posthogJs> & { __loaded: boolean }

function ThrowingChild({ message = 'Render boom' }: { message?: string }): React.ReactElement {
    throw new Error(message)
}

function ThrowingCallbackChild({ thrower }: { thrower: () => never }): React.ReactElement {
    return thrower()
}

class ParentRouterBoundary extends React.Component<
    { children: React.ReactNode; onCatch?: (error: unknown) => void },
    { caughtError: unknown; hasError: boolean }
> {
    constructor(props: { children: React.ReactNode; onCatch?: (error: unknown) => void }) {
        super(props)
        this.state = { caughtError: null, hasError: false }
    }

    static getDerivedStateFromError(error: unknown) {
        return { caughtError: error, hasError: true }
    }

    override componentDidCatch(error: unknown) {
        this.props.onCatch?.(error)
    }

    override render() {
        if (this.state.hasError) {
            const digest = (this.state.caughtError as { digest?: string } | null | undefined)?.digest ?? 'no-digest'
            return <div data-testid="router-boundary">{digest}</div>
        }
        return this.props.children
    }
}

function createDigestError(digest: string): Error & { digest: string } {
    const error = new Error(digest) as Error & { digest: string }
    error.digest = digest
    return error
}

function expectCapturedComponentStack(capturedError: unknown, expectedMessage: string, componentName: string): void {
    expect(capturedError).toBeInstanceOf(Error)
    const err = capturedError as Error & { cause?: { name?: string; stack?: string } }
    expect(err.message).toBe(expectedMessage)
    expect(err.cause?.name).toBe('React ErrorBoundary Error')
    expect(err.cause?.stack).toContain(componentName)
}

describe('PostHogErrorBoundary', () => {
    let consoleErrorSpy: { mockRestore: () => void } | undefined

    beforeEach(() => {
        ;(mockPostHogJs.init as vi.Mock).mockClear()
        ;(mockPostHogJs.captureException as vi.Mock).mockReset()
        mockPostHogJs.__loaded = false
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    afterEach(() => {
        consoleErrorSpy?.mockRestore()
    })

    it('exports the same PostHogErrorBoundary subclass of @posthog/react across entry points', () => {
        expect(AppErrorBoundary).toBe(PagesErrorBoundary)
        expect(Object.getPrototypeOf(AppErrorBoundary)).toBe(ReactPostHogErrorBoundary)
    })

    it('exports compatible prop and fallback prop types across @posthog/next and @posthog/next/pages', () => {
        const fallback = ({ error, componentStack, exceptionEvent, resetError }: AppFallbackProps) => (
            <div>
                {String(error)}-{componentStack}-{String(exceptionEvent)}
                <button onClick={resetError}>Retry</button>
            </div>
        )
        const appProps: AppBoundaryProps = { fallback, additionalProperties: { source: 'app' } }
        const indexProps: IndexBoundaryProps = appProps
        const pagesProps: PagesBoundaryProps = indexProps
        const pagesIndexProps: PagesIndexBoundaryProps = pagesProps
        const checkFallback: (p: IndexFallbackProps & PagesFallbackProps & PagesIndexFallbackProps) => React.ReactNode =
            fallback

        expect(pagesIndexProps.additionalProperties).toEqual({ source: 'app' })
        expect(typeof checkFallback).toBe('function')
    })

    describe('App Router (ClientPostHogProvider)', () => {
        it('renders children and function children without errors', () => {
            render(
                <ClientPostHogProvider projectToken="phc_test123">
                    <AppErrorBoundary fallback={<div>Fallback</div>}>
                        <div data-testid="ok">Healthy content</div>
                    </AppErrorBoundary>
                    <AppErrorBoundary fallback={<div>Fallback</div>}>
                        {() => <div data-testid="ok-fn">Function child</div>}
                    </AppErrorBoundary>
                </ClientPostHogProvider>
            )

            expect(screen.getByTestId('ok')).toHaveTextContent('Healthy content')
            expect(screen.getByTestId('ok-fn')).toHaveTextContent('Function child')
            expect(mockPostHogJs.captureException).not.toHaveBeenCalled()
        })

        it('captures thrown render errors with component stack and renders static element fallback', () => {
            render(
                <ClientPostHogProvider projectToken="phc_test123">
                    <AppErrorBoundary fallback={<div data-testid="fallback">Something went wrong</div>}>
                        <ThrowingChild message="App router crash" />
                    </AppErrorBoundary>
                </ClientPostHogProvider>
            )

            expect(screen.getByTestId('fallback')).toHaveTextContent('Something went wrong')
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
            const [capturedError, extraProps] = (mockPostHogJs.captureException as vi.Mock).mock.calls[0]
            expectCapturedComponentStack(capturedError, 'App router crash', 'ThrowingChild')
            expect(extraProps).toBeUndefined()
        })

        it('passes static additionalProperties object to captureException', () => {
            const extra = { router: 'app', section: 'checkout' }

            render(
                <ClientPostHogProvider projectToken="phc_test123">
                    <AppErrorBoundary fallback={<div>Fallback</div>} additionalProperties={extra}>
                        <ThrowingChild message="Object props crash" />
                    </AppErrorBoundary>
                </ClientPostHogProvider>
            )

            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
            const [capturedError, capturedProps] = (mockPostHogJs.captureException as vi.Mock).mock.calls[0]
            expectCapturedComponentStack(capturedError, 'Object props crash', 'ThrowingChild')
            expect(capturedProps).toEqual(extra)
        })

        it('passes function additionalProperties result with error and componentStack to captureException', () => {
            const additionalProperties = vi.fn((error: unknown, errorInfo: React.ErrorInfo) => ({
                error_message: error instanceof Error ? error.message : String(error),
                has_component_stack: Boolean(errorInfo.componentStack?.includes('ThrowingChild')),
            }))

            render(
                <ClientPostHogProvider projectToken="phc_test123">
                    <AppErrorBoundary fallback={<div>Fallback</div>} additionalProperties={additionalProperties}>
                        <ThrowingChild message="Function props crash" />
                    </AppErrorBoundary>
                </ClientPostHogProvider>
            )

            expect(additionalProperties).toHaveBeenCalledTimes(1)
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
            const [capturedError, capturedProps] = (mockPostHogJs.captureException as vi.Mock).mock.calls[0]
            expectCapturedComponentStack(capturedError, 'Function props crash', 'ThrowingChild')
            expect(capturedProps).toEqual({
                error_message: 'Function props crash',
                has_component_stack: true,
            })
        })

        it('renders function fallback with fallback props and recovers via resetError', () => {
            const mockEvent = { uuid: 'evt_app_1' }
            ;(mockPostHogJs.captureException as vi.Mock).mockReturnValue(mockEvent)
            let capturedFallbackProps: AppFallbackProps | undefined

            const Fallback = (props: AppFallbackProps) => {
                capturedFallbackProps = props
                return (
                    <div data-testid="fn-fallback">
                        <span>{props.error instanceof Error ? props.error.message : 'unknown'}</span>
                        <button onClick={props.resetError}>Retry</button>
                    </div>
                )
            }

            const renderTree = (shouldThrow: boolean) => (
                <ClientPostHogProvider projectToken="phc_test123">
                    <AppErrorBoundary fallback={Fallback}>
                        {shouldThrow ? (
                            <ThrowingChild message="Recoverable app error" />
                        ) : (
                            <div data-testid="recovered">Recovered view</div>
                        )}
                    </AppErrorBoundary>
                </ClientPostHogProvider>
            )

            const { rerender } = render(renderTree(true))

            expect(screen.getByTestId('fn-fallback')).toHaveTextContent('Recoverable app error')
            expect(capturedFallbackProps?.error).toBeInstanceOf(Error)
            expect(capturedFallbackProps?.componentStack).toContain('ThrowingChild')
            expect(capturedFallbackProps?.exceptionEvent).toBe(mockEvent)
            expect(typeof capturedFallbackProps?.resetError).toBe('function')
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)

            rerender(renderTree(false))
            expect(screen.queryByTestId('recovered')).not.toBeInTheDocument()

            fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

            expect(screen.getByTestId('recovered')).toHaveTextContent('Recovered view')
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
        })

        it('re-captures persistent errors when resetError is triggered while child still throws', () => {
            const firstEvent = { uuid: 'evt_1' }
            const secondEvent = { uuid: 'evt_2' }
            ;(mockPostHogJs.captureException as vi.Mock)
                .mockReturnValueOnce(firstEvent)
                .mockReturnValueOnce(secondEvent)
            const seenEvents: unknown[] = []

            const Fallback = (props: AppFallbackProps) => {
                seenEvents.push(props.exceptionEvent)
                return <button onClick={props.resetError}>Retry</button>
            }

            render(
                <ClientPostHogProvider projectToken="phc_test123">
                    <AppErrorBoundary fallback={Fallback}>
                        <ThrowingChild message="Persistent error" />
                    </AppErrorBoundary>
                </ClientPostHogProvider>
            )

            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
            expect(seenEvents[seenEvents.length - 1]).toBe(firstEvent)

            fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(2)
            expect(seenEvents[seenEvents.length - 1]).toBe(secondEvent)
        })

        it('invokes function fallback once per error with populated componentStack and exceptionEvent', () => {
            const mockEvent = { uuid: 'evt_once_1' }
            ;(mockPostHogJs.captureException as vi.Mock).mockReturnValue(mockEvent)

            const fallback = vi.fn((props: AppFallbackProps) => (
                <div data-testid="single-fallback">{props.componentStack}</div>
            ))

            render(
                <ClientPostHogProvider projectToken="phc_test123">
                    <AppErrorBoundary fallback={fallback}>
                        <ThrowingChild message="Single fallback render" />
                    </AppErrorBoundary>
                </ClientPostHogProvider>
            )

            expect(fallback).toHaveBeenCalledTimes(1)
            const [fallbackProps] = fallback.mock.calls[0]
            expect(fallbackProps.error).toBeInstanceOf(Error)
            expect(fallbackProps.componentStack).toContain('ThrowingChild')
            expect(fallbackProps.exceptionEvent).toBe(mockEvent)
            expect(screen.getByTestId('single-fallback')).toHaveTextContent('ThrowingChild')
        })

        it.each<[string, unknown]>([
            ['undefined', undefined],
            ['null', null],
        ])('catches thrown %s values cleanly and recovers via resetError', (_label, thrownValue) => {
            const mockEvent = { uuid: `evt_primitive_${String(thrownValue)}` }
            ;(mockPostHogJs.captureException as vi.Mock).mockReturnValue(mockEvent)
            let shouldThrow = true

            function PrimitiveThrowingChild() {
                if (shouldThrow) {
                    throw thrownValue
                }
                return <div data-testid="primitive-recovered">Recovered</div>
            }

            const fallback = vi.fn((props: AppFallbackProps) => (
                <div data-testid="primitive-fallback">
                    <button
                        onClick={() => {
                            shouldThrow = false
                            props.resetError?.()
                        }}
                    >
                        Retry
                    </button>
                </div>
            ))

            render(
                <ClientPostHogProvider projectToken="phc_test123">
                    <AppErrorBoundary fallback={fallback}>
                        <PrimitiveThrowingChild />
                    </AppErrorBoundary>
                </ClientPostHogProvider>
            )

            expect(fallback).toHaveBeenCalledTimes(1)
            expect(fallback.mock.calls[0][0].error).toBe(thrownValue)
            expect(fallback.mock.calls[0][0].componentStack).toContain('PrimitiveThrowingChild')
            expect(fallback.mock.calls[0][0].exceptionEvent).toBe(mockEvent)
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)

            fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
            expect(screen.getByTestId('primitive-recovered')).toHaveTextContent('Recovered')
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
        })
    })

    describe('Next.js control-flow errors', () => {
        it.each<[string, () => never, string | RegExp]>([
            ['notFound()', () => notFound(), /^NEXT_HTTP_ERROR_FALLBACK;404$/],
            ['redirect()', () => redirect('/login'), /^NEXT_REDIRECT;replace;\/login;307;$/],
            ['permanentRedirect()', () => permanentRedirect('/new'), /^NEXT_REDIRECT;replace;\/new;308;$/],
            [
                'legacy NEXT_NOT_FOUND',
                () => {
                    throw createDigestError('NEXT_NOT_FOUND')
                },
                'NEXT_NOT_FOUND',
            ],
            [
                'legacy NEXT_REDIRECT',
                () => {
                    throw createDigestError('NEXT_REDIRECT')
                },
                'NEXT_REDIRECT',
            ],
            [
                'NEXT_HTTP_ERROR_FALLBACK;403',
                () => {
                    throw createDigestError('NEXT_HTTP_ERROR_FALLBACK;403')
                },
                'NEXT_HTTP_ERROR_FALLBACK;403',
            ],
            [
                'NEXT_HTTP_ERROR_FALLBACK;401',
                () => {
                    throw createDigestError('NEXT_HTTP_ERROR_FALLBACK;401')
                },
                'NEXT_HTTP_ERROR_FALLBACK;401',
            ],
            [
                'DYNAMIC_SERVER_USAGE',
                () => {
                    throw createDigestError('DYNAMIC_SERVER_USAGE')
                },
                'DYNAMIC_SERVER_USAGE',
            ],
            [
                'BAILOUT_TO_CLIENT_SIDE_RENDERING',
                () => {
                    throw createDigestError('BAILOUT_TO_CLIENT_SIDE_RENDERING')
                },
                'BAILOUT_TO_CLIENT_SIDE_RENDERING',
            ],
        ])(
            'rethrows %s to parent router boundary without capturing or rendering fallback',
            (_label, thrower, digest) => {
                const onParentCatch = vi.fn()
                const fallback = vi.fn(() => <div data-testid="posthog-fallback">PostHog fallback</div>)

                render(
                    <ParentRouterBoundary onCatch={onParentCatch}>
                        <ClientPostHogProvider projectToken="phc_test123">
                            <AppErrorBoundary fallback={fallback}>
                                <ThrowingCallbackChild thrower={thrower} />
                            </AppErrorBoundary>
                        </ClientPostHogProvider>
                    </ParentRouterBoundary>
                )

                const routerEl = screen.getByTestId('router-boundary')
                if (typeof digest === 'string') {
                    expect(routerEl).toHaveTextContent(digest)
                } else {
                    expect(routerEl.textContent).toMatch(digest)
                }
                expect(onParentCatch).toHaveBeenCalledTimes(1)
                expect(screen.queryByTestId('posthog-fallback')).not.toBeInTheDocument()
                expect(fallback).not.toHaveBeenCalled()
                expect(mockPostHogJs.captureException).not.toHaveBeenCalled()
            }
        )

        it.each(['NEXT_REDIRECT_TIMEOUT', 'NEXT_HTTP_ERROR_FALLBACK_CUSTOM'])(
            'captures and renders fallback for ordinary errors with near-match digest %s',
            (digest) => {
                const onParentCatch = vi.fn()

                render(
                    <ParentRouterBoundary onCatch={onParentCatch}>
                        <ClientPostHogProvider projectToken="phc_test123">
                            <AppErrorBoundary fallback={<div data-testid="posthog-fallback">PostHog fallback</div>}>
                                <ThrowingCallbackChild
                                    thrower={() => {
                                        throw createDigestError(digest)
                                    }}
                                />
                            </AppErrorBoundary>
                        </ClientPostHogProvider>
                    </ParentRouterBoundary>
                )

                expect(onParentCatch).not.toHaveBeenCalled()
                expect(screen.queryByTestId('router-boundary')).not.toBeInTheDocument()
                expect(screen.getByTestId('posthog-fallback')).toHaveTextContent('PostHog fallback')
                expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
                const [capturedError] = (mockPostHogJs.captureException as vi.Mock).mock.calls[0]
                expectCapturedComponentStack(capturedError, digest, 'ThrowingCallbackChild')
            }
        )

        it('captures and renders fallback when reading error.digest throws', () => {
            const onParentCatch = vi.fn()
            const originalError = new Error('Throwing digest getter error')
            Object.defineProperty(originalError, 'digest', {
                get() {
                    throw new TypeError('digest unavailable')
                },
            })

            render(
                <ParentRouterBoundary onCatch={onParentCatch}>
                    <ClientPostHogProvider projectToken="phc_test123">
                        <AppErrorBoundary fallback={<div data-testid="posthog-fallback">PostHog fallback</div>}>
                            <ThrowingCallbackChild
                                thrower={() => {
                                    throw originalError
                                }}
                            />
                        </AppErrorBoundary>
                    </ClientPostHogProvider>
                </ParentRouterBoundary>
            )

            expect(onParentCatch).not.toHaveBeenCalled()
            expect(screen.queryByTestId('router-boundary')).not.toBeInTheDocument()
            expect(screen.getByTestId('posthog-fallback')).toHaveTextContent('PostHog fallback')
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
            const [capturedError] = (mockPostHogJs.captureException as vi.Mock).mock.calls[0]
            expect(capturedError).toBe(originalError)
            expectCapturedComponentStack(capturedError, 'Throwing digest getter error', 'ThrowingCallbackChild')
        })
    })

    describe('App Router (server PostHogProvider)', () => {
        it('captures errors with static JSX fallback and plain-object additionalProperties directly inside AppPostHogProvider', async () => {
            const element = await AppPostHogProvider({
                projectToken: 'phc_test123',
                children: (
                    <AppErrorBoundary
                        additionalProperties={{ surface: 'app-provider' }}
                        fallback={<div data-testid="rsc-static-fallback">Something went wrong</div>}
                    >
                        <ThrowingChild message="Server-wrapped static fallback error" />
                    </AppErrorBoundary>
                ),
            })

            render(element)

            expect(screen.getByTestId('rsc-static-fallback')).toHaveTextContent('Something went wrong')
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
            const [capturedError, capturedProps] = (mockPostHogJs.captureException as vi.Mock).mock.calls[0]
            expectCapturedComponentStack(capturedError, 'Server-wrapped static fallback error', 'ThrowingChild')
            expect(capturedProps).toEqual({ surface: 'app-provider' })
        })

        it('captures errors and supports function fallback and resetError via a client wrapper inside AppPostHogProvider', async () => {
            const mockEvent = { uuid: 'evt_rsc_1' }
            ;(mockPostHogJs.captureException as vi.Mock).mockReturnValue(mockEvent)

            function ClientErrorBoundarySection() {
                const [shouldThrow, setShouldThrow] = React.useState(true)

                function ToggleableChild() {
                    if (shouldThrow) {
                        throw new Error('Server-wrapped child error')
                    }
                    return <div data-testid="rsc-recovered">Back online</div>
                }

                return (
                    <AppErrorBoundary
                        additionalProperties={{ surface: 'app-provider' }}
                        fallback={({ error, componentStack, exceptionEvent, resetError }) => (
                            <div data-testid="rsc-fallback">
                                <span>{error instanceof Error ? error.message : ''}</span>
                                <span data-testid="rsc-stack">{componentStack}</span>
                                <span data-testid="rsc-event">
                                    {String((exceptionEvent as { uuid?: string })?.uuid)}
                                </span>
                                <button
                                    onClick={() => {
                                        setShouldThrow(false)
                                        resetError?.()
                                    }}
                                >
                                    Reset
                                </button>
                            </div>
                        )}
                    >
                        <ToggleableChild />
                    </AppErrorBoundary>
                )
            }

            const element = await AppPostHogProvider({
                projectToken: 'phc_test123',
                children: <ClientErrorBoundarySection />,
            })

            render(element)

            expect(screen.getByTestId('rsc-fallback')).toHaveTextContent('Server-wrapped child error')
            expect(screen.getByTestId('rsc-stack')).toHaveTextContent('ToggleableChild')
            expect(screen.getByTestId('rsc-event')).toHaveTextContent('evt_rsc_1')
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
            const [capturedError, capturedProps] = (mockPostHogJs.captureException as vi.Mock).mock.calls[0]
            expectCapturedComponentStack(capturedError, 'Server-wrapped child error', 'ToggleableChild')
            expect(capturedProps).toEqual({ surface: 'app-provider' })

            fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
            expect(screen.getByTestId('rsc-recovered')).toHaveTextContent('Back online')
        })
    })

    describe('Pages Router (PagesPostHogProvider)', () => {
        it('renders children when no error is thrown', () => {
            render(
                <PagesPostHogProvider projectToken="phc_test123">
                    <PagesErrorBoundary fallback={<div>Pages fallback</div>}>
                        <div data-testid="pages-ok">Pages content</div>
                    </PagesErrorBoundary>
                </PagesPostHogProvider>
            )

            expect(screen.getByTestId('pages-ok')).toHaveTextContent('Pages content')
            expect(mockPostHogJs.captureException).not.toHaveBeenCalled()
        })

        it('captures thrown render errors with component stack, additionalProperties, and static fallback', () => {
            render(
                <PagesPostHogProvider projectToken="phc_test123">
                    <PagesErrorBoundary
                        fallback={<div data-testid="pages-fallback">Pages error UI</div>}
                        additionalProperties={{ router: 'pages' }}
                    >
                        <ThrowingChild message="Pages router crash" />
                    </PagesErrorBoundary>
                </PagesPostHogProvider>
            )

            expect(screen.getByTestId('pages-fallback')).toHaveTextContent('Pages error UI')
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
            const [capturedError, capturedProps] = (mockPostHogJs.captureException as vi.Mock).mock.calls[0]
            expectCapturedComponentStack(capturedError, 'Pages router crash', 'ThrowingChild')
            expect(capturedProps).toEqual({ router: 'pages' })
        })

        it('supports function additionalProperties, function fallback, and resetError', () => {
            const mockEvent = { uuid: 'evt_pages_1' }
            ;(mockPostHogJs.captureException as vi.Mock).mockReturnValue(mockEvent)
            let lastFallbackProps: PagesFallbackProps | undefined

            const additionalProperties = vi.fn((error: unknown, errorInfo: React.ErrorInfo) => ({
                router: 'pages',
                failed_component: errorInfo.componentStack?.includes('ThrowingChild') ? 'ThrowingChild' : 'unknown',
                message: error instanceof Error ? error.message : '',
            }))

            const Fallback = (props: PagesFallbackProps) => {
                lastFallbackProps = props
                return (
                    <div data-testid="pages-fn-fallback">
                        <span>{props.error instanceof Error ? props.error.message : ''}</span>
                        <button onClick={props.resetError}>Try again</button>
                    </div>
                )
            }

            const renderTree = (shouldThrow: boolean) => (
                <PagesPostHogProvider projectToken="phc_test123">
                    <PagesErrorBoundary fallback={Fallback} additionalProperties={additionalProperties}>
                        {shouldThrow ? (
                            <ThrowingChild message="Recoverable pages error" />
                        ) : (
                            <div data-testid="pages-recovered">Pages recovered</div>
                        )}
                    </PagesErrorBoundary>
                </PagesPostHogProvider>
            )

            const { rerender } = render(renderTree(true))

            expect(screen.getByTestId('pages-fn-fallback')).toHaveTextContent('Recoverable pages error')
            expect(lastFallbackProps?.componentStack).toContain('ThrowingChild')
            expect(lastFallbackProps?.exceptionEvent).toBe(mockEvent)
            expect(typeof lastFallbackProps?.resetError).toBe('function')
            expect(additionalProperties).toHaveBeenCalledTimes(1)
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
            const [capturedError, capturedProps] = (mockPostHogJs.captureException as vi.Mock).mock.calls[0]
            expectCapturedComponentStack(capturedError, 'Recoverable pages error', 'ThrowingChild')
            expect(capturedProps).toEqual({
                router: 'pages',
                failed_component: 'ThrowingChild',
                message: 'Recoverable pages error',
            })

            rerender(renderTree(false))
            expect(screen.queryByTestId('pages-recovered')).not.toBeInTheDocument()

            fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

            expect(screen.getByTestId('pages-recovered')).toHaveTextContent('Pages recovered')
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
        })
    })
})
