import { runInNewContext } from 'node:vm'
import {
    _copyAndTruncateStrings,
    extend,
    MAX_REPEATED_OBJECT_COPIES,
    migrateConfigField,
    stripEmptyProperties,
    trySafe,
} from '../../src/utils/general-utils'

describe('general utils', () => {
    it('keeps trySafe available from the general utils export', () => {
        expect(trySafe(() => false)).toBe(false)
        expect(
            trySafe(() => {
                throw new Error('unavailable')
            })
        ).toBeUndefined()
    })

    describe('_copyAndTruncateStrings', () => {
        it.each([
            ['same-realm', () => new TypeError('long error message')],
            ['cross-realm', () => runInNewContext('new TypeError("long error message")') as Error],
        ])('preserves and truncates %s Error details without mutating inputs', (_realm, createError) => {
            const error = Object.assign(createError(), { code: 'long custom code' })
            const stack = error.stack

            expect(_copyAndTruncateStrings({ nested: [{ error }] }, 10)).toEqual({
                nested: [
                    {
                        error: {
                            name: 'TypeError',
                            message: 'long error',
                            stack: stack?.slice(0, 10),
                            code: 'long custo',
                        },
                    },
                ],
            })
            expect(error.message).toBe('long error message')
            expect(error.stack).toBe(stack)
            expect(Object.keys(error)).toEqual(['code'])
        })

        it('preserves causes and aggregate errors while truncating nested strings', () => {
            const cause = new Error('root cause')
            const error = new AggregateError([new Error('nested error'), 'other reason'], 'aggregate', { cause })

            expect(_copyAndTruncateStrings({ error }, 5)).toEqual({
                error: {
                    name: 'Aggre',
                    message: 'aggre',
                    stack: error.stack?.slice(0, 5),
                    cause: { name: 'Error', message: 'root ', stack: cause.stack?.slice(0, 5) },
                    errors: [{ name: 'Error', message: 'neste', stack: error.errors[0].stack.slice(0, 5) }, 'other'],
                },
            })
        })

        it('omits circular causes without dropping other Error details', () => {
            const error = new Error('circular')
            Object.defineProperty(error, 'cause', { value: error })

            expect(_copyAndTruncateStrings({ error }, 1000)).toEqual({
                error: { name: error.name, message: error.message, stack: error.stack?.slice(0, 1000) },
            })
        })

        it('keeps an object that is referenced more than once', () => {
            const address = { city: 'long city name' }

            expect(
                _copyAndTruncateStrings({ billing: address, shipping: address, list: [address, address] }, 9)
            ).toEqual({
                billing: { city: 'long city' },
                shipping: { city: 'long city' },
                list: [{ city: 'long city' }, { city: 'long city' }],
            })
        })

        it('gives each reference to a repeated object its own copy', () => {
            const address = { city: 'Pune' }

            const result = _copyAndTruncateStrings({ billing: address, shipping: address }, 100)

            expect(result.billing).not.toBe(result.shipping)
            expect(result.billing).not.toBe(address)
        })

        describe('on graphs where the number of paths grows exponentially', () => {
            const countContainers = (val: unknown): number => {
                if (!val || typeof val !== 'object') return 0
                return 1 + Object.values(val).reduce((sum: number, child) => sum + countContainers(child), 0)
            }

            it('bounds the copy of a double-buffered React fiber chain', () => {
                type Fiber = { id: number; return: Fiber | null; alternate: Fiber | null }
                const depth = 18
                const current: Fiber[] = Array.from({ length: depth }, (_, i) => ({
                    id: i,
                    return: null,
                    alternate: null,
                }))
                const wip: Fiber[] = Array.from({ length: depth }, (_, i) => ({
                    id: i + 100,
                    return: null,
                    alternate: null,
                }))
                for (let i = 0; i < depth; i++) {
                    current[i]!.alternate = wip[i]!
                    wip[i]!.alternate = current[i]!
                    if (i > 0) {
                        current[i]!.return = current[i - 1]!
                        wip[i]!.return = wip[i - 1]!
                    }
                }
                const inputContainers = 2 * depth + 2

                const copy = _copyAndTruncateStrings({ target: { __reactFiber$test: current[depth - 1] } }, 100)

                expect(countContainers(copy)).toBeLessThanOrEqual(MAX_REPEATED_OBJECT_COPIES + inputContainers)
            })

            it('bounds the copy of a mutually referencing entity graph', () => {
                const nodes: Record<string, unknown>[] = Array.from({ length: 9 }, (_, i) => ({ id: i }))
                nodes.forEach((node) => {
                    node.peers = nodes.filter((peer) => peer !== node)
                })
                const inputContainers = 2 * nodes.length + 1

                const copy = _copyAndTruncateStrings({ root: nodes[0] }, 100)

                expect(countContainers(copy)).toBeLessThanOrEqual(MAX_REPEATED_OBJECT_COPIES + inputContainers)
            })

            it('bounds the copy of a shared diamond graph', () => {
                const depth = 18
                let dag: Record<string, unknown> = { leaf: 'value' }
                for (let i = 0; i < depth; i++) {
                    dag = { left: dag, right: dag }
                }
                const inputContainers = depth + 2

                const copy = _copyAndTruncateStrings({ dag }, 100)

                expect(countContainers(copy)).toBeLessThanOrEqual(MAX_REPEATED_OBJECT_COPIES + inputContainers)
            })

            it('still copies every object of a large tree that has no repeats', () => {
                const rows = Array.from({ length: MAX_REPEATED_OBJECT_COPIES * 2 }, (_, i) => ({ row: { id: i } }))

                const copy = _copyAndTruncateStrings({ rows }, 100)

                expect(copy).toEqual({ rows })
            })
        })

        it('still omits a cycle that sits next to a repeated object', () => {
            const shared = { name: 'shared' }
            const parent: Record<string, unknown> = { first: shared, second: shared }
            parent.self = parent
            parent.items = [parent, shared]

            expect(_copyAndTruncateStrings({ parent }, 100)).toEqual({
                parent: {
                    first: { name: 'shared' },
                    second: { name: 'shared' },
                    items: [undefined, { name: 'shared' }],
                },
            })
        })

        it.each(['name', 'message', 'stack', 'cause', 'errors'] as const)(
            'omits an unreadable Error %s without discarding sibling properties',
            (detail) => {
                const error = Object.assign(new Error('additional'), { code: 'E_TEST' })
                error.stack = 'safe stack'
                const expected: Record<string, unknown> = {
                    name: error.name,
                    message: error.message,
                    stack: error.stack,
                    code: error.code,
                }
                delete expected[detail]
                Object.defineProperty(error, detail, {
                    get: () => {
                        throw new Error('unreadable')
                    },
                })

                expect(_copyAndTruncateStrings({ error, kept: true }, 100)).toEqual({ error: expected, kept: true })
            }
        )
    })

    describe('extend', () => {
        it('overwrites existing values but preserves existing values when source is undefined', () => {
            expect(extend({ a: 1 }, { a: 2 })).toEqual({ a: 2 })
            expect(extend({ a: 1 }, { a: undefined })).toEqual({ a: 1 })
        })

        it('keeps falsy defined values', () => {
            expect(extend({ a: 1, b: true, c: 'valid' }, { a: 0, b: false, c: '' })).toEqual({
                a: 0,
                b: false,
                c: '',
            })
        })
    })

    describe('stripEmptyProperties', () => {
        it('keeps non-empty strings and numbers', () => {
            expect(stripEmptyProperties({ a: 'value', b: '', c: 0, d: false, e: null })).toEqual({
                a: 'value',
                c: 0,
            })
        })
    })

    describe('migrateConfigField', () => {
        it('prefers the new field and falls back to the old field', () => {
            expect(migrateConfigField({ newField: 'new', oldField: 'old' }, 'newField', 'oldField', 'default')).toBe(
                'new'
            )
            expect(migrateConfigField({ oldField: 'old' }, 'newField', 'oldField', 'default')).toBe('old')
            expect(migrateConfigField({}, 'newField', 'oldField', 'default')).toBe('default')
        })

        it('warns when using the old field', () => {
            const warn = vi.fn()

            migrateConfigField({ oldField: 'old' }, 'newField', 'oldField', 'default', { warn })

            expect(warn).toHaveBeenCalledWith(expect.stringContaining("Config field 'oldField' is deprecated"))
        })
    })
})
