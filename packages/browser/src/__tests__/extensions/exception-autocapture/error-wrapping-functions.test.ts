import posthogErrorWrappingFunctions from '../../../entrypoints/exception-autocapture'
import { initializeLogs } from '@posthog/browser-common/console-logs'
import { patch as posthogPatch } from '@posthog/browser-common/utils/patch'
import { patch as rrwebPatch } from '@posthog/rrweb-utils'
import { ErrorTracking } from '@posthog/core'

const { wrapOnError, wrapUnhandledRejection, wrapConsoleError } = posthogErrorWrappingFunctions

describe('error wrapping functions', () => {
    const captureFn = vi.fn<[ErrorTracking.ErrorProperties], void>()
    const win = window as any
    const errorWithThrowingMessage = () => {
        const error = new Error('boom')
        Object.defineProperty(error, 'message', {
            get() {
                throw new TypeError('property building failed')
            },
        })
        return error
    }
    // Firefox throws on every read and call that touches a handler from another compartment or
    // from a destroyed document, such as a removed iframe.
    const unreachableHandler = () =>
        new Proxy(function () {} as any, {
            get() {
                throw new TypeError("can't access dead object")
            },
            apply() {
                throw new TypeError("can't access dead object")
            },
        })

    afterEach(() => {
        captureFn.mockClear()
    })

    it.each([
        { owner: win, key: 'onerror', wrap: wrapOnError, args: ['message', 'source', 1, 1, new Error('boom')] },
        {
            owner: win,
            key: 'onunhandledrejection',
            wrap: wrapUnhandledRejection,
            args: [{ reason: new Error('boom') }],
        },
        { owner: console, key: 'error', wrap: wrapConsoleError, args: ['boom'] },
    ])('restores $key after instances stop out of installation order', ({ owner, key, wrap, args }) => {
        const previous = owner[key]
        const original = vi.fn(() => true)
        owner[key] = original
        try {
            for (let i = 0; i < 3; i++) {
                const firstCapture = vi.fn()
                const secondCapture = vi.fn()
                const stopFirst = wrap(firstCapture)
                const firstWrapper = owner[key]
                const stopSecond = wrap(secondCapture)
                try {
                    stopFirst()
                    owner[key](...args)
                    expect(firstCapture).not.toHaveBeenCalled()
                    expect(secondCapture).toHaveBeenCalledTimes(1)
                    stopSecond()
                    expect(owner[key]).toBe(original)
                    firstWrapper(...args)
                    expect(firstCapture).not.toHaveBeenCalled()
                } finally {
                    stopFirst()
                    stopSecond()
                }
            }
        } finally {
            owner[key] = previous
        }
    })

    describe('wrapOnError', () => {
        let unwrap: () => void

        afterEach(() => {
            unwrap?.()
        })

        it('does not throw when window.onerror is a non-callable value', () => {
            // simulate another script / extension clobbering window.onerror with a truthy non-function
            win.onerror = 'not a function' as any
            unwrap = wrapOnError(captureFn)

            expect(() => win.onerror('message', 'source', 1, 1, new Error('boom'))).not.toThrow()
            expect(win.onerror('message', 'source', 1, 1, new Error('boom'))).toBe(false)
            expect(captureFn).toHaveBeenCalled()
        })

        it('still chains to a callable original handler', () => {
            const original = vi.fn().mockReturnValue(true)
            win.onerror = original
            unwrap = wrapOnError(captureFn)

            const result = win.onerror('message', 'source', 1, 1, new Error('boom'))

            expect(original).toHaveBeenCalledWith('message', 'source', 1, 1, expect.any(Error))
            expect(result).toBe(true)
            expect(captureFn).toHaveBeenCalled()
        })

        it('still chains to the original handler when building exception properties throws', () => {
            const original = vi.fn().mockReturnValue(true)
            const error = errorWithThrowingMessage()
            win.onerror = original
            unwrap = wrapOnError(captureFn)

            expect(() => win.onerror('message', 'source', 1, 1, error)).not.toThrow()
            expect(original).toHaveBeenCalledTimes(1)
            expect(original.mock.calls[0][4]).toBe(error)
            expect(captureFn).not.toHaveBeenCalled()
        })

        it('still chains to the original handler when the capture callback throws', () => {
            const original = vi.fn().mockReturnValue(true)
            captureFn.mockImplementationOnce(() => {
                throw new TypeError('capture failed')
            })
            win.onerror = original
            unwrap = wrapOnError(captureFn)

            expect(() => win.onerror('message', 'source', 1, 1, new Error('boom'))).not.toThrow()
            expect(original).toHaveBeenCalledTimes(1)
        })

        it('does not swallow errors from the original handler', () => {
            const error = new TypeError('original handler failed')
            win.onerror = vi.fn(() => {
                throw error
            })
            unwrap = wrapOnError(captureFn)

            expect(() => win.onerror('message', 'source', 1, 1, new Error('boom'))).toThrow(error)
        })

        it('skips an unreachable original handler instead of throwing', () => {
            win.onerror = unreachableHandler()
            unwrap = wrapOnError(captureFn)

            expect(win.onerror('message', 'source', 1, 1, new Error('boom'))).toBe(false)
            expect(captureFn).toHaveBeenCalled()
        })

        it('does not throw when reading the handler property throws', () => {
            Object.defineProperty(win, 'onerror', {
                configurable: true,
                get() {
                    throw new TypeError("can't access dead object")
                },
                set() {},
            })

            expect(() => {
                unwrap = wrapOnError(captureFn)
            }).not.toThrow()
            expect(() => unwrap()).not.toThrow()

            unwrap = () => {}
            delete win.onerror
        })

        it('restores the original handler when the instrumentation marker cannot be deleted', () => {
            const original = vi.fn().mockReturnValue(true)
            win.onerror = original
            unwrap = wrapOnError(captureFn)
            // a frozen wrapper makes deleting the marker throw, as an unreachable one does
            Object.freeze(win.onerror)

            expect(() => unwrap()).not.toThrow()
            expect(win.onerror).toBe(original)
        })

        it('collects source/lineno/colno from the positional args when there is no Error object', () => {
            win.onerror = null
            unwrap = wrapOnError(captureFn)

            win.onerror('Uncaught TypeError: x is not a function', 'https://example.com/app.js', 42, 13, undefined)

            expect(captureFn).toHaveBeenCalledTimes(1)
            const exception = captureFn.mock.calls[0][0].$exception_list[0]
            expect(exception.type).toBe('TypeError')
            expect(exception.value).toBe('x is not a function')
            expect(exception.stacktrace?.frames?.[0]).toMatchObject({
                filename: 'https://example.com/app.js',
                lineno: 42,
                colno: 13,
            })
        })
    })

    describe('wrapUnhandledRejection', () => {
        let unwrap: () => void

        afterEach(() => {
            unwrap?.()
        })

        it('does not throw when window.onunhandledrejection is a non-callable value', () => {
            win.onunhandledrejection = 'not a function' as any
            unwrap = wrapUnhandledRejection(captureFn)

            const ev = { reason: new Error('boom') } as any
            expect(() => win.onunhandledrejection(ev)).not.toThrow()
            expect(win.onunhandledrejection(ev)).toBe(false)
            expect(captureFn).toHaveBeenCalled()
        })

        it('still chains to a callable original handler', () => {
            const original = vi.fn().mockReturnValue(true)
            win.onunhandledrejection = original
            unwrap = wrapUnhandledRejection(captureFn)

            const ev = { reason: new Error('boom') } as any
            const result = win.onunhandledrejection(ev)

            expect(original).toHaveBeenCalledWith(ev)
            expect(result).toBe(true)
            expect(captureFn).toHaveBeenCalled()
        })

        it('still chains to the original handler when building exception properties throws', () => {
            const original = vi.fn().mockReturnValue(true)
            const ev = { reason: errorWithThrowingMessage() } as any
            win.onunhandledrejection = original
            unwrap = wrapUnhandledRejection(captureFn)

            expect(() => win.onunhandledrejection(ev)).not.toThrow()
            expect(original).toHaveBeenCalledTimes(1)
            expect(original.mock.calls[0][0]).toBe(ev)
            expect(captureFn).not.toHaveBeenCalled()
        })

        it('still chains to the original handler when the capture callback throws', () => {
            const original = vi.fn().mockReturnValue(true)
            const ev = { reason: new Error('boom') } as any
            captureFn.mockImplementationOnce(() => {
                throw new TypeError('capture failed')
            })
            win.onunhandledrejection = original
            unwrap = wrapUnhandledRejection(captureFn)

            expect(() => win.onunhandledrejection(ev)).not.toThrow()
            expect(original).toHaveBeenCalledTimes(1)
        })

        it('skips an unreachable original handler instead of throwing', () => {
            const ev = { reason: new Error('boom') } as any
            win.onunhandledrejection = unreachableHandler()
            unwrap = wrapUnhandledRejection(captureFn, true)

            expect(win.onunhandledrejection(ev)).toBe(true)
            expect(captureFn).toHaveBeenCalled()
        })

        it('does not swallow errors from the original handler', () => {
            const error = new TypeError('original handler failed')
            const ev = { reason: new Error('boom') } as any
            win.onunhandledrejection = vi.fn(() => {
                throw error
            })
            unwrap = wrapUnhandledRejection(captureFn)

            expect(() => win.onunhandledrejection(ev)).toThrow(error)
        })
    })

    describe('wrapConsoleError', () => {
        let unwrap: () => void

        afterEach(() => {
            unwrap?.()
        })

        it('does not throw when console.error is a non-callable value', () => {
            const con = console as any
            con.error = 'not a function' as any
            unwrap = wrapConsoleError(captureFn)

            expect(() => con.error('boom')).not.toThrow()
            expect(captureFn).toHaveBeenCalled()
        })

        it('still chains to a callable original handler', () => {
            const con = console as any
            const original = vi.fn()
            con.error = original
            unwrap = wrapConsoleError(captureFn)

            con.error('boom')

            expect(original).toHaveBeenCalledWith('boom')
            expect(captureFn).toHaveBeenCalled()
        })

        it.each([
            { args: ['console message'], value: 'console message', synthetic: true },
            { args: ['console message', 42, 'details'], value: 'console message 42 details', synthetic: true },
            { args: [new Error('logged error')], value: 'logged error', synthetic: false },
            { args: ['context', new Error('logged error'), 42], value: 'logged error', synthetic: false },
        ])('captures $value as handled with console provenance', ({ args, value, synthetic }) => {
            const original = vi.fn()
            console.error = original
            unwrap = wrapConsoleError(captureFn)

            console.error(...args)

            expect(original).toHaveBeenCalledTimes(1)
            expect(original).toHaveBeenCalledWith(...args)
            expect(captureFn).toHaveBeenCalledTimes(1)
            expect(captureFn.mock.calls[0][0].$exception_list).toEqual([
                expect.objectContaining({
                    type: 'Error',
                    value,
                    mechanism: { handled: true, type: 'onconsole', synthetic, exception_id: 0 },
                    stacktrace: { type: 'raw', frames: expect.any(Array) },
                }),
            ])
        })

        it('still calls the original console when building exception properties throws', () => {
            const con = console as any
            const original = vi.fn()
            const error = errorWithThrowingMessage()
            con.error = original
            unwrap = wrapConsoleError(captureFn)

            expect(() => con.error(error)).not.toThrow()
            expect(original).toHaveBeenCalledTimes(1)
            expect(original.mock.calls[0][0]).toBe(error)
            expect(captureFn).not.toHaveBeenCalled()
        })

        it('still calls the original console when the capture callback throws', () => {
            const con = console as any
            const original = vi.fn()
            captureFn.mockImplementationOnce(() => {
                throw new TypeError('capture failed')
            })
            con.error = original
            unwrap = wrapConsoleError(captureFn)

            expect(() => con.error('boom')).not.toThrow()
            expect(original).toHaveBeenCalledTimes(1)
        })

        it('skips an unreachable original console instead of throwing', () => {
            const con = console as any
            con.error = unreachableHandler()
            unwrap = wrapConsoleError(captureFn)

            expect(() => con.error('boom')).not.toThrow()
            expect(captureFn).toHaveBeenCalled()
        })

        it('does not swallow errors from the original console', () => {
            const con = console as any
            const error = new TypeError('original console failed')
            con.error = vi.fn(() => {
                throw error
            })
            unwrap = wrapConsoleError(captureFn)

            expect(() => con.error('boom')).toThrow(error)
        })
    })

    describe('stopping', () => {
        const con = console as any
        const targets = [
            {
                name: 'window.onerror',
                owner: () => win,
                key: 'onerror',
                wrap: () => wrapOnError(captureFn),
                fire: (handler: any) => handler('message', 'source', 1, 1, new Error('boom')),
            },
            {
                name: 'window.onunhandledrejection',
                owner: () => win,
                key: 'onunhandledrejection',
                wrap: () => wrapUnhandledRejection(captureFn),
                fire: (handler: any) => handler({ reason: new Error('boom') }),
            },
            {
                name: 'console.error',
                owner: () => console as any,
                key: 'error',
                wrap: () => wrapConsoleError(captureFn),
                fire: (handler: any) => handler('boom'),
            },
        ]

        let restoreGlobal: () => void

        afterEach(() => {
            restoreGlobal?.()
        })

        const setUp = (owner: any, key: string) => {
            const saved = owner[key]
            restoreGlobal = () => {
                owner[key] = saved
            }
            const original = vi.fn()
            owner[key] = original
            return original
        }

        it.each(targets)('$name: restores the original handler when nothing was installed on top', (target) => {
            const owner = target.owner()
            const original = setUp(owner, target.key)
            const unwrap = target.wrap()
            const posthogHandler = owner[target.key]

            unwrap()

            expect(owner[target.key]).toBe(original)
            expect(posthogHandler.__POSTHOG_INSTRUMENTED__).toBeUndefined()
        })

        it.each(targets)('$name: keeps a handler installed on top and stops capturing', (target) => {
            const owner = target.owner()
            const original = setUp(owner, target.key)
            const unwrap = target.wrap()
            const posthogHandler = owner[target.key]
            // e.g. another error tool or logs capture that chains to the handler it found
            const laterHandler = vi.fn((...args: any[]) => posthogHandler(...args))
            owner[target.key] = laterHandler

            unwrap()

            expect(owner[target.key]).toBe(laterHandler)
            expect(posthogHandler.__POSTHOG_INSTRUMENTED__).toBeUndefined()

            target.fire(owner[target.key])

            expect(laterHandler).toHaveBeenCalledTimes(1)
            expect(original).toHaveBeenCalledTimes(1)
            expect(captureFn).not.toHaveBeenCalled()
        })

        it.each(targets)('$name: captures once after restarting on top of a later handler', (target) => {
            const owner = target.owner()
            const original = setUp(owner, target.key)
            const unwrapFirst = target.wrap()
            const firstHandler = owner[target.key]
            const laterHandler = vi.fn((...args: any[]) => firstHandler(...args))
            owner[target.key] = laterHandler
            unwrapFirst()

            const unwrapSecond = target.wrap()
            target.fire(owner[target.key])

            expect(captureFn).toHaveBeenCalledTimes(1)
            expect(laterHandler).toHaveBeenCalledTimes(1)
            expect(original).toHaveBeenCalledTimes(1)

            unwrapSecond()

            expect(owner[target.key]).toBe(laterHandler)
        })

        it.each(targets)('$name: is spliced out from under another PostHog wrapper', (target) => {
            const owner = target.owner()
            const original = setUp(owner, target.key)
            const unwrapFirst = target.wrap()
            const unwrapSecond = target.wrap()
            const unwrapThird = target.wrap()

            unwrapFirst()
            unwrapSecond()
            unwrapSecond()
            target.fire(owner[target.key])

            expect(captureFn).toHaveBeenCalledTimes(1)
            expect(original).toHaveBeenCalledTimes(1)

            unwrapThird()

            expect(owner[target.key]).toBe(original)
        })

        it.each(targets)('$name: calls the original without a receiver of its own', (target) => {
            const owner = target.owner()
            const original = setUp(owner, target.key)
            const unwrap = target.wrap()

            target.fire(owner[target.key])
            unwrap()

            expect(original.mock.instances).toEqual([undefined])
        })

        it.each(targets)('$name: gives up on a cycle of layers', (target) => {
            const owner = target.owner()
            setUp(owner, target.key)
            const unwrap = target.wrap()
            const layer: { next: any } = { next: undefined }
            const cyclic: any = Object.assign(() => {}, { __posthog_layer__: layer })
            layer.next = cyclic
            owner[target.key] = cyclic

            unwrap()

            expect(owner[target.key]).toBe(cyclic)
        })

        const passThrough = (spy: (...args: any[]) => void) => (next: any) =>
            function (this: unknown, ...args: unknown[]) {
                spy(...args)
                return next.apply(this, args)
            }

        it.each([
            ['browser-common', posthogPatch],
            ['rrweb', rrwebPatch],
        ])('console.error: is spliced out from under a %s patch', (_, patch) => {
            const original = setUp(console, 'error')
            const unwrap = wrapConsoleError(captureFn)
            const overlay = vi.fn()
            const unpatch = patch(console as any, 'error', passThrough(overlay) as any)

            unwrap()
            con.error('while the overlay is active')

            expect(overlay).toHaveBeenCalledTimes(1)
            expect(original).toHaveBeenCalledTimes(1)
            expect(captureFn).not.toHaveBeenCalled()

            unpatch()

            expect(con.error).toBe(original)
        })

        it.each([
            ['browser-common', posthogPatch],
            ['rrweb', rrwebPatch],
        ])('console.error: a %s patch is spliced out from under a restarted wrapper', (_, patch) => {
            const original = setUp(console, 'error')
            const unwrapFirst = wrapConsoleError(captureFn)
            const overlay = vi.fn()
            const unpatch = patch(console as any, 'error', passThrough(overlay) as any)
            unwrapFirst()
            const unwrapSecond = wrapConsoleError(captureFn)

            unpatch()
            con.error('after the overlay stopped')

            expect(overlay).not.toHaveBeenCalled()
            expect(captureFn).toHaveBeenCalledTimes(1)
            expect(original).toHaveBeenCalledTimes(1)

            unwrapSecond()

            expect(con.error).toBe(original)
        })

        it.each(
            [undefined, null, 'not a function', unreachableHandler()].flatMap((original) => [
                { name: 'browser-common', patch: posthogPatch, original },
                { name: 'rrweb', patch: rrwebPatch, original },
            ])
        )('console.error: never hands a $name patch an original it cannot call (case %#)', ({ patch, original }) => {
            setUp(console, 'error')
            con.error = original
            const unwrap = wrapConsoleError(captureFn)
            const overlay = vi.fn()
            const unpatch = patch(con, 'error', passThrough(overlay) as any)

            unwrap()

            expect(() => con.error('after stop')).not.toThrow()
            expect(overlay).toHaveBeenCalledTimes(1)
            expect(captureFn).not.toHaveBeenCalled()

            unpatch()

            expect(() => con.error('after both stopped')).not.toThrow()
            expect(overlay).toHaveBeenCalledTimes(1)
        })

        it.each(targets)('$name: restores a missing handler from under another PostHog wrapper', (target) => {
            const owner = target.owner()
            setUp(owner, target.key)
            owner[target.key] = null
            const unwrapFirst = target.wrap()
            const unwrapSecond = target.wrap()

            unwrapFirst()
            unwrapSecond()

            expect(owner[target.key]).toBeNull()
        })

        it('console.error: is spliced out from under logs capture', () => {
            const original = setUp(console, 'error')
            const captureConsoleLog = vi.fn()
            const unwrap = wrapConsoleError(captureFn)
            const disposeLogs = initializeLogs({
                console,
                hostname: 'example.com',
                getCapturingLogs: () => ({ captureConsoleLog }),
            } as any)

            unwrap()
            con.error('after stop')

            expect(captureConsoleLog).toHaveBeenCalledTimes(1)
            expect(captureFn).not.toHaveBeenCalled()
            expect(original).toHaveBeenCalledTimes(1)

            disposeLogs()

            expect(con.error).toBe(original)
        })

        it('console.error: a stopped wrapper does not inspect the message', () => {
            const original = setUp(console, 'error')
            const unwrap = wrapConsoleError(captureFn)
            const posthogHandler = con.error
            con.error = (...args: any[]) => posthogHandler(...args)
            unwrap()
            const test = vi.spyOn(RegExp.prototype, 'test')

            try {
                con.error('prefix', 'message')
                expect(test).not.toHaveBeenCalled()
            } finally {
                test.mockRestore()
            }
            expect(original).toHaveBeenCalledWith('prefix', 'message')
        })
    })
})
