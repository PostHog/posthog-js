import {
    ensureMaxMessageSize,
    replacementImageURI,
    truncateLargeConsoleLogs,
    CONSOLE_LOG_PLUGIN_NAME,
    PLUGIN_EVENT_TYPE,
    FULL_SNAPSHOT_EVENT_TYPE,
    splitBuffer,
    SEVEN_MEGABYTES,
    estimateSize,
    estimateCompressedEventSize,
    circularReferenceReplacer,
    UNSTRINGIFIABLE_EVENT_SIZE,
} from '@posthog/browser-common/replay/sessionrecording-utils'
import { largeString, threeMBAudioURI, threeMBImageURI } from '../test_data/sessionrecording-utils-test-data'
import { jsonStringify } from '@posthog/browser-common/utils/request-utils'
import type { eventWithTime } from '@posthog/browser-common/replay/rrweb-types'

describe(`SessionRecording utility functions`, () => {
    describe(`filterLargeDataURLs`, () => {
        it(`should not touch an object under 5mb`, () => {
            const data: eventWithTime = {
                attributes: [
                    {
                        node: {
                            attributes: {
                                src: threeMBImageURI,
                            },
                        },
                    },
                ],
            } as unknown as eventWithTime
            expect(ensureMaxMessageSize(data)).toEqual({
                event: data,
                size: 3548406,
            })
        })

        it(`should replace image data urls if the object is over 5mb`, () => {
            const data = {
                attributes: [
                    {
                        node: {
                            attributes: {
                                src: threeMBImageURI,
                            },
                        },
                    },
                    {
                        node: {
                            attributes: {
                                attributes: {
                                    style: {
                                        background: `url(${threeMBImageURI})`,
                                    },
                                },
                            },
                        },
                    },
                ],
            } as unknown as eventWithTime

            expect(ensureMaxMessageSize(data)).toEqual({
                event: {
                    attributes: [
                        {
                            node: {
                                attributes: {
                                    src: replacementImageURI,
                                },
                            },
                        },
                        {
                            node: {
                                attributes: {
                                    attributes: {
                                        style: {
                                            background: `url(${replacementImageURI})`,
                                        },
                                    },
                                },
                            },
                        },
                    ],
                },
                size: 815,
            })
        })

        it(`should remove non-image data urls if the object is over 5mb`, () => {
            const data = {
                attributes: [
                    {
                        node: {
                            attributes: {
                                src: threeMBAudioURI,
                            },
                        },
                    },
                    {
                        node: {
                            attributes: {
                                src: threeMBAudioURI,
                            },
                        },
                    },
                ],
            } as unknown as eventWithTime

            expect(ensureMaxMessageSize(data)).toEqual({
                event: {
                    attributes: [
                        {
                            node: {
                                attributes: {
                                    src: '',
                                },
                            },
                        },
                        {
                            node: {
                                attributes: {
                                    src: '',
                                },
                            },
                        },
                    ],
                },
                size: 86,
            })
        })

        it(`should report UTF-8 bytes for non-ASCII payloads`, () => {
            const data = { text: '€' } as unknown as eventWithTime

            expect(ensureMaxMessageSize(data)).toEqual({
                event: data,
                size: 14,
            })
        })

        const threeMBSvgURI = threeMBImageURI.replace('data:image/jpeg;', 'data:image/svg+xml;')
        const threeMBPngWithParamsURI = threeMBImageURI.replace('data:image/jpeg;', 'data:image/png;charset=utf-8;')
        const threeMBFontURI = threeMBAudioURI.replace('data:audio/wav;', 'data:font/woff2;')
        const expectFiltered = (data: unknown, expected: unknown) => {
            expect(ensureMaxMessageSize(data as eventWithTime)).toEqual({
                event: expected,
                size: JSON.stringify(expected).length,
            })
        }

        it(`should keep the event valid JSON when replacing data urls inside quoted CSS url()`, () => {
            const data = {
                text: 'metadata: unchanged',
                attributes: [
                    { node: { attributes: { style: `background-image: url("${threeMBImageURI}")` } } },
                    { node: { textContent: `.a { background: url('${threeMBImageURI}') no-repeat; }` } },
                ],
            }

            expectFiltered(data, {
                text: 'metadata: unchanged',
                attributes: [
                    { node: { attributes: { style: `background-image: url("${replacementImageURI}")` } } },
                    { node: { textContent: `.a { background: url('${replacementImageURI}') no-repeat; }` } },
                ],
            })
        })

        it(`should replace image/svg+xml data urls, including the same one repeated`, () => {
            const data = {
                attributes: [
                    { node: { attributes: { src: threeMBSvgURI } } },
                    { node: { attributes: { src: threeMBSvgURI } } },
                ],
            }

            expectFiltered(data, {
                attributes: [
                    { node: { attributes: { src: replacementImageURI } } },
                    { node: { attributes: { src: replacementImageURI } } },
                ],
            })
        })

        it(`should replace image data urls whose mime type has parameters`, () => {
            const utf8SvgURI = 'data:image/svg+xml;charset=utf-8,' + '%3Csvg%3E%3C%2Fsvg%3E'.repeat(150000)
            const data = {
                attributes: [
                    { node: { attributes: { src: threeMBPngWithParamsURI } } },
                    { node: { attributes: { style: `background: url("${utf8SvgURI}")` } } },
                ],
            }

            expectFiltered(data, {
                attributes: [
                    { node: { attributes: { src: replacementImageURI } } },
                    { node: { attributes: { style: `background: url("${replacementImageURI}")` } } },
                ],
            })
        })

        it(`should remove non-image data urls such as fonts inside stylesheets`, () => {
            const fontFace = (uri: string) => `@font-face { src: url("${uri}") format("woff2"); }`
            const data = {
                attributes: [
                    { node: { textContent: fontFace(threeMBFontURI) } },
                    { node: { textContent: fontFace(threeMBFontURI) } },
                ],
            }

            expectFiltered(data, {
                attributes: [{ node: { textContent: fontFace('') } }, { node: { textContent: fontFace('') } }],
            })
        })

        it(`should not touch quoted, svg or parameterised data urls under 5mb`, () => {
            const data = {
                attributes: [
                    { node: { attributes: { style: `background: url("data:image/svg+xml;utf8,%3Csvg%3E")` } } },
                    { node: { attributes: { src: 'data:image/png;charset=utf-8;base64,iVBORw0KGgo=' } } },
                ],
            }

            expectFiltered(data, data)
        })
    })

    describe(`truncateLargeConsoleLogs`, () => {
        it(`should handle null data objects`, () => {
            expect(truncateLargeConsoleLogs(null as unknown as eventWithTime)).toBe(null)
        })

        it(`should not touch non plugin objects`, () => {
            expect(
                truncateLargeConsoleLogs({
                    type: FULL_SNAPSHOT_EVENT_TYPE,
                    data: {
                        plugin: CONSOLE_LOG_PLUGIN_NAME,
                        payload: {
                            payload: largeString,
                        },
                    },
                } as unknown as eventWithTime)
            ).toEqual({
                type: FULL_SNAPSHOT_EVENT_TYPE,
                data: {
                    plugin: CONSOLE_LOG_PLUGIN_NAME,
                    payload: {
                        payload: largeString,
                    },
                },
            })
        })

        it(`should not touch objects from a different plugin`, () => {
            expect(
                truncateLargeConsoleLogs({
                    type: PLUGIN_EVENT_TYPE,
                    data: {
                        plugin: 'some other plugin',
                        payload: {
                            payload: largeString,
                        },
                    },
                } as eventWithTime)
            ).toEqual({
                type: PLUGIN_EVENT_TYPE,
                data: {
                    plugin: 'some other plugin',
                    payload: {
                        payload: largeString,
                    },
                },
            })
        })

        it(`should truncate large strings from logs`, () => {
            expect(
                truncateLargeConsoleLogs({
                    type: PLUGIN_EVENT_TYPE,
                    data: {
                        plugin: CONSOLE_LOG_PLUGIN_NAME,
                        payload: {
                            payload: ['a', largeString],
                        },
                    },
                } as eventWithTime)
            ).toEqual({
                type: PLUGIN_EVENT_TYPE,
                data: {
                    plugin: CONSOLE_LOG_PLUGIN_NAME,
                    payload: {
                        payload: ['a', largeString.slice(0, 2000) + '...[truncated]'],
                    },
                },
            })
        })

        it(`should truncate large arrays of strings`, () => {
            expect(
                truncateLargeConsoleLogs({
                    type: PLUGIN_EVENT_TYPE,
                    data: {
                        plugin: CONSOLE_LOG_PLUGIN_NAME,
                        payload: {
                            payload: Array(100).fill('a'),
                        },
                    },
                } as eventWithTime)
            ).toEqual({
                type: PLUGIN_EVENT_TYPE,
                data: {
                    plugin: CONSOLE_LOG_PLUGIN_NAME,
                    payload: {
                        payload: [...Array(10).fill('a'), '...[truncated]'],
                    },
                },
            })
        })

        it(`should handle and not touch null or undefined elements`, () => {
            expect(
                truncateLargeConsoleLogs({
                    type: PLUGIN_EVENT_TYPE,
                    data: {
                        plugin: CONSOLE_LOG_PLUGIN_NAME,
                        payload: {
                            payload: [undefined, null],
                        },
                    },
                } as eventWithTime)
            ).toEqual({
                type: PLUGIN_EVENT_TYPE,
                data: {
                    plugin: CONSOLE_LOG_PLUGIN_NAME,
                    payload: {
                        payload: [undefined, null],
                    },
                },
            })
        })
    })

    describe('estimateSize', () => {
        it('should return the UTF-8 byte length of serialized data', () => {
            const data = { text: '€' }
            const serialized = JSON.stringify(data)

            expect(serialized).toBe('{"text":"€"}')
            expect(serialized.length).toBe(12)
            expect(estimateSize(data)).toBe(14)
        })

        const fullSnapshot = (data: Record<string, unknown>) => ({ type: 2, data, timestamp: 1 })

        it('stringifies a full snapshot once, without a replacer', () => {
            const event = fullSnapshot({ text: 'hello' })
            const expectedSize = new Blob([JSON.stringify(event)]).size
            const stringifySpy = vi.spyOn(JSON, 'stringify')

            try {
                expect(estimateSize(event)).toBe(expectedSize)
                expect(stringifySpy).toHaveBeenCalledTimes(1)
                expect(stringifySpy.mock.calls[0]).toHaveLength(1)
            } finally {
                stringifySpy.mockRestore()
            }
        })

        it('sizes a circular full snapshot with circular markers', () => {
            const data: Record<string, unknown> = { text: 'hello' }
            data.self = data

            expect(estimateSize(fullSnapshot(data))).toBe(
                new Blob(['{"type":2,"data":{"text":"hello","self":"[Circular]"},"timestamp":1}']).size
            )
        })

        it('does not retry a full snapshot with a replacer when it is too large to stringify', () => {
            const stringifySpy = vi.spyOn(JSON, 'stringify').mockImplementation(() => {
                throw new RangeError('Invalid string length')
            })

            try {
                expect(estimateSize(fullSnapshot({ text: 'hello' }))).toBe(UNSTRINGIFIABLE_EVENT_SIZE)
                expect(stringifySpy).toHaveBeenCalledTimes(1)
            } finally {
                stringifySpy.mockRestore()
            }
        })

        it('reports a failure for a custom event nested too deeply for the request encoder', () => {
            let payload: Record<string, unknown> = {}
            const root = payload
            for (let i = 0; i < 200_000; i++) {
                payload.child = {}
                payload = payload.child as Record<string, unknown>
            }
            const event = { type: 5, data: { tag: 'deep', payload: root }, timestamp: 1 }

            expect(() => jsonStringify(event)).toThrow(RangeError)
            expect(estimateSize(event)).toBe(UNSTRINGIFIABLE_EVENT_SIZE)
        })

        it('reports a failure instead of throwing when the size cannot be measured', () => {
            const OriginalBlob = globalThis.Blob
            globalThis.Blob = function () {
                throw new Error('Blob unavailable')
            } as unknown as typeof Blob

            try {
                expect(estimateSize({ text: 'hello' })).toBe(UNSTRINGIFIABLE_EVENT_SIZE)
            } finally {
                globalThis.Blob = OriginalBlob
            }
        })

        it('reports a failure instead of throwing when the data is too large to stringify', () => {
            const stringifySpy = vi.spyOn(JSON, 'stringify').mockImplementation(() => {
                throw new RangeError('Invalid string length')
            })

            try {
                expect(estimateSize({ text: 'hello' })).toBe(UNSTRINGIFIABLE_EVENT_SIZE)
            } finally {
                stringifySpy.mockRestore()
            }
        })
    })

    describe('splitBuffer', () => {
        it('should return the same buffer if size is less than SEVEN_MEGABYTES', () => {
            const perEventSize = (5 * 1024 * 1024) / 100
            const buffer = {
                size: 5 * 1024 * 1024,
                data: new Array(100).fill(0),
                sizes: new Array(100).fill(perEventSize),
                sessionId: 'session1',
                windowId: 'window1',
            }

            const result = splitBuffer(buffer)
            expect(result).toEqual([buffer])
        })

        it('should split the buffer into two halves if size is greater than or equal to SEVEN_MEGABYTES', () => {
            const data = new Array(100).fill(0)
            const perEventSize = estimateSize(0)
            const sizes = new Array(100).fill(perEventSize)
            const totalSize = sizes.reduce((a: number, b: number) => a + b, 0)
            const buffer = {
                size: totalSize,
                data: data,
                sizes: sizes,
                sessionId: 'session1',
                windowId: 'window1',
            }

            // size limit just below the size of the buffer
            const result = splitBuffer(buffer, totalSize - 1)
            const expectedHalfSize = 50 * perEventSize

            expect(result).toHaveLength(2)
            expect(result[0].data).toEqual(buffer.data.slice(0, 50))
            expect(result[0].size).toEqual(expectedHalfSize)
            expect(result[1].data).toEqual(buffer.data.slice(50))
            expect(result[1].size).toEqual(expectedHalfSize)
        })

        it('should recursively split the buffer until each part is smaller than SEVEN_MEGABYTES', () => {
            const largeDataArray = new Array(100).fill('a'.repeat(1024 * 1024))
            const perEventSize = estimateSize('a'.repeat(1024 * 1024))
            const sizes = new Array(100).fill(perEventSize)
            const totalSize = sizes.reduce((a: number, b: number) => a + b, 0)
            const buffer = {
                size: totalSize,
                data: largeDataArray,
                sizes: sizes,
                sessionId: 'session1',
                windowId: 'window1',
            }

            const result = splitBuffer(buffer)

            expect(result.length).toBe(20)
            let partTotal = 0
            let sentArray: any[] = []
            result.forEach((part) => {
                expect(part.size).toBeLessThan(SEVEN_MEGABYTES)
                sentArray = sentArray.concat(part.data)
                partTotal += part.size
            })

            // sum of per-event sizes equals the original total
            expect(partTotal).toEqual(totalSize)
            // we sent the same data overall
            expect(JSON.stringify(sentArray)).toEqual(JSON.stringify(largeDataArray))
        })

        it('should handle buffer with size exactly SEVEN_MEGABYTES', () => {
            const perEventSize = SEVEN_MEGABYTES / 100
            const buffer = {
                size: SEVEN_MEGABYTES,
                data: new Array(100).fill(0),
                sizes: new Array(100).fill(perEventSize),
                sessionId: 'session1',
                windowId: 'window1',
            }

            const result = splitBuffer(buffer)

            expect(result).toHaveLength(2)
            expect(result[0].data).toEqual(buffer.data.slice(0, 50))
            expect(result[1].data).toEqual(buffer.data.slice(50))
        })

        it('should not split buffer if it has only one element', () => {
            const buffer = {
                size: 10 * 1024 * 1024,
                data: [0],
                sizes: [10 * 1024 * 1024],
                sessionId: 'session1',
                windowId: 'window1',
            }

            const result = splitBuffer(buffer)

            expect(result).toEqual([buffer])
        })
    })

    describe('estimateCompressedEventSize', () => {
        it.each([
            ['null', null],
            ['string', 'hello'],
            ['empty string', ''],
            ['number', 42],
            ['negative number', -1],
            ['float', 3.14],
            ['true', true],
            ['false', false],
            ['empty object', {}],
            ['empty array', []],
            ['simple object', { a: 1, b: 'two' }],
            ['nested object', { a: { b: { c: 3 } } }],
            ['object with undefined values', { a: 1, b: undefined, c: 'three' }],
            ['array with elements', [1, 'two', true, null]],
            ['array with undefined', [1, undefined, 3]],
            [
                'compressed-event-like structure',
                {
                    type: 3,
                    timestamp: 1700000000000,
                    cv: '2024-10',
                    data: {
                        source: 0,
                        texts: 'H4sIAAAAAAAAA8tIzcnJBwCGphA2BQAAAA==',
                        attributes: 'H4sIAAAAAAAAA8tIzcnJBwCGphA2BQAAAA==',
                        removes: 'H4sIAAAAAAAAA8tIzcnJBwCGphA2BQAAAA==',
                        adds: 'H4sIAAAAAAAAA0tMTgYAYKMCpQQAAAA=',
                        isAttachIframe: true,
                    },
                },
            ],
        ])('matches JSON.stringify length for %s', (_label, value) => {
            expect(estimateCompressedEventSize(value)).toBe(JSON.stringify(value)?.length ?? 0)
        })
    })

    describe('circularReferenceReplacer', () => {
        it('should handle circular references', () => {
            const obj: any = {}
            obj.obj = obj
            const result = JSON.stringify(obj, circularReferenceReplacer())
            expect(result).toEqual('{"obj":"[Circular]"}')
        })

        it('should handle nested circular references', () => {
            const a: any = {}
            const b: any = {}
            a.b = b
            b.a = a
            const result = JSON.stringify(a, circularReferenceReplacer())
            expect(result).toEqual('{"b":{"a":"[Circular]"}}')
        })

        it('should handle circular references that pass through an array', () => {
            // shape seen in production: root -> queue -> plugins (array) -> element -> instance -> root
            const root: any = {}
            root.queue = { plugins: [{ instance: root }] }
            const result = JSON.stringify(root, circularReferenceReplacer())
            expect(result).toEqual('{"queue":{"plugins":[{"instance":"[Circular]"}]}}')
        })

        it('should handle a self-referencing array', () => {
            const arr: any[] = []
            arr.push(arr)
            const result = JSON.stringify({ arr }, circularReferenceReplacer())
            expect(result).toEqual('{"arr":["[Circular]"]}')
        })

        it('should preserve shared but acyclic references', () => {
            const shared = { id: 1 }
            const result = JSON.stringify({ a: shared, b: [shared] }, circularReferenceReplacer())
            expect(result).toEqual('{"a":{"id":1},"b":[{"id":1}]}')
        })
    })
})
