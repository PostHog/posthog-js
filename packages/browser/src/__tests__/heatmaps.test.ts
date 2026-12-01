import './helpers/mock-logger'

import { createPosthogInstance } from './helpers/posthog-instance'
import { uuidv7 } from '../uuidv7'
import { PostHog } from '../posthog-core'
import { FlagsResponse } from '../types'
import { isObject } from '@posthog/core'
import { beforeEach, expect } from '@jest/globals'
import { HEATMAPS_CAPTURE_URL_ALLOWLIST, HEATMAPS_ENABLED_SERVER_SIDE } from '../constants'
import { Heatmaps } from '../heatmaps'
import { DEFAULT_CONTENT_IGNORELIST_WITH_STEPPERS } from '../autocapture-utils'

jest.useFakeTimers()

describe('heatmaps', () => {
    let posthog: PostHog
    let beforeSendMock = jest.fn().mockImplementation((e) => e)

    const createMockMouseEvent = (props: Partial<MouseEvent> = {}) =>
        ({
            target: document.body,
            clientX: 10,
            clientY: 20,
            ...props,
        }) as unknown as MouseEvent

    beforeEach(async () => {
        beforeSendMock = beforeSendMock.mockClear()

        posthog = await createPosthogInstance(uuidv7(), {
            before_send: beforeSendMock,
            sanitize_properties: (props) => {
                // what ever sanitization makes sense
                const sanitizeUrl = (url: string) => url.replace(/https?:\/\/[^/]+/g, 'http://replaced')
                if (props['$current_url']) {
                    props['$current_url'] = sanitizeUrl(props['$current_url'])
                }
                if (isObject(props['$heatmap_data'])) {
                    // the keys of the heatmap data are URLs, so we might need to sanitize them to
                    // this sanitized URL would need to be entered in the toolbar for the heatmap display to work
                    props['$heatmap_data'] = Object.entries(props['$heatmap_data']).reduce((acc, [url, data]) => {
                        acc[sanitizeUrl(url)] = data
                        return acc
                    }, {})
                }
                return props
            },
            // simplifies assertions by not needing to ignore events
            capture_pageview: false,
        })

        posthog.config.capture_heatmaps = true

        // make sure we start fresh
        posthog.heatmaps!.startIfEnabled()
        expect(posthog.heatmaps!.getAndClearBuffer()).toBeUndefined()

        posthog.register({ $current_test_name: expect.getState().currentTestName })
    })

    afterEach(() => {
        jest.restoreAllMocks()
    })

    it('should send generated heatmap data', async () => {
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent())

        jest.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

        expect(beforeSendMock).toBeCalledTimes(1)
        expect(beforeSendMock.mock.lastCall[0]).toMatchObject({
            event: '$$heatmap',
            properties: {
                $heatmap_data: {
                    'http://replaced/': [
                        {
                            target_fixed: false,
                            type: 'click',
                            x: 10,
                            y: 20,
                        },
                    ],
                },
            },
        })
    })

    it('should flush on window unload', async () => {
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent())

        window.dispatchEvent(new Event('beforeunload'))

        expect(beforeSendMock).toBeCalledTimes(1)
        expect(beforeSendMock.mock.lastCall[0]).toMatchObject({
            event: '$$heatmap',
            properties: {
                $heatmap_data: {
                    'http://replaced/': [
                        {
                            target_fixed: false,
                            type: 'click',
                            x: 10,
                            y: 20,
                        },
                    ],
                },
            },
        })
    })

    it('requires interval to pass before sending data', async () => {
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent())

        jest.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds - 1)

        expect(beforeSendMock).toBeCalledTimes(0)
        expect(posthog.heatmaps!.getAndClearBuffer()).toBeDefined()
    })

    it('does not crash when getComputedStyle throws for a cross-realm element', async () => {
        jest.spyOn(window, 'getComputedStyle').mockImplementation(() => {
            throw new TypeError("Argument 1 ('element') to Window.getComputedStyle must be an instance of Element")
        })

        const el = document.createElement('div')
        document.body.appendChild(el)

        expect(() => posthog.heatmaps?.['_onClick']?.(createMockMouseEvent({ target: el }))).not.toThrow()

        jest.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

        expect(beforeSendMock).toBeCalledTimes(1)
        expect(beforeSendMock.mock.lastCall[0].properties.$heatmap_data['http://replaced/'][0].target_fixed).toBe(false)
    })

    it('does not crash on mousemove when getComputedStyle throws for a cross-realm element', async () => {
        jest.spyOn(window, 'getComputedStyle').mockImplementation(() => {
            throw new TypeError("Argument 1 ('element') to Window.getComputedStyle must be an instance of Element")
        })

        const el = document.createElement('div')
        document.body.appendChild(el)

        posthog.heatmaps?.['_onMouseMove']?.(createMockMouseEvent({ target: el }))

        expect(() => jest.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)).not.toThrow()

        expect(beforeSendMock).toBeCalledTimes(1)
        expect(beforeSendMock.mock.lastCall[0].properties.$heatmap_data['http://replaced/'][0]).toMatchObject({
            type: 'mousemove',
            target_fixed: false,
        })
    })

    it('should handle empty mouse moves', async () => {
        posthog.heatmaps?.['_onMouseMove']?.(new Event('mousemove'))

        jest.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

        expect(beforeSendMock).toBeCalledTimes(0)
    })

    it('should send rageclick events in the same area', async () => {
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent())
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent())
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent())

        jest.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

        expect(beforeSendMock).toBeCalledTimes(1)
        expect(beforeSendMock.mock.lastCall[0].event).toEqual('$$heatmap')
        const heatmapData = beforeSendMock.mock.lastCall[0].properties.$heatmap_data
        expect(heatmapData).toBeDefined()
        expect(heatmapData['http://replaced/']).toHaveLength(4)
        expect(heatmapData['http://replaced/'].map((x) => x.type)).toEqual(['click', 'click', 'rageclick', 'click'])
    })

    it('should downgrade rageclick to click for suppressed targets', async () => {
        posthog.config.rageclick = { content_ignorelist: DEFAULT_CONTENT_IGNORELIST_WITH_STEPPERS }

        const stepperButton = document.createElement('button')
        stepperButton.textContent = '+'

        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent({ target: stepperButton }))
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent({ target: stepperButton }))
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent({ target: stepperButton }))

        jest.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

        expect(beforeSendMock).toBeCalledTimes(1)
        const heatmapData = beforeSendMock.mock.lastCall[0].properties.$heatmap_data
        expect(heatmapData).toBeDefined()
        expect(heatmapData['http://replaced/']).toHaveLength(3)
        expect(heatmapData['http://replaced/'].map((x: { type: string }) => x.type)).toEqual([
            'click',
            'click',
            'click',
        ])
    })

    it('should clear the buffer after each call', async () => {
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent())
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent())

        jest.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

        expect(beforeSendMock).toBeCalledTimes(1)
        expect(beforeSendMock.mock.lastCall[0].event).toEqual('$$heatmap')
        expect(beforeSendMock.mock.lastCall[0].properties.$heatmap_data).toBeDefined()
        expect(beforeSendMock.mock.lastCall[0].properties.$heatmap_data['http://replaced/']).toHaveLength(2)

        expect(posthog.heatmaps!['buffer']).toEqual(undefined)

        jest.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

        expect(beforeSendMock).toBeCalledTimes(1)
    })

    it('should ignore clicks if they come from the toolbar', async () => {
        const testElementToolbar = document.createElement('div')
        testElementToolbar.id = '__POSTHOG_TOOLBAR__'

        posthog.heatmaps?.['_onClick']?.(
            createMockMouseEvent({
                target: testElementToolbar,
            })
        )
        expect(posthog.heatmaps?.['buffer']).toEqual(undefined)

        const testElementClosest = document.createElement('div')
        testElementClosest.closest = () => {
            return {}
        }

        posthog.heatmaps?.['_onClick']?.(
            createMockMouseEvent({
                target: testElementClosest,
            })
        )
        expect(posthog.heatmaps?.['buffer']).toEqual(undefined)

        posthog.heatmaps?.['_onClick']?.(
            createMockMouseEvent({
                target: document.body,
            })
        )
        expect(posthog.heatmaps?.getAndClearBuffer()).not.toEqual(undefined)
        expect(beforeSendMock.mock.calls).toEqual([])
    })

    it('should ignore an empty buffer', async () => {
        expect(beforeSendMock.mock.calls).toEqual([])

        expect(posthog.heatmaps?.['buffer']).toEqual(undefined)

        jest.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

        expect(beforeSendMock.mock.calls).toEqual([])
    })

    describe('onRemoteConfig', () => {
        it('does not overwrite persistence when called with empty config', () => {
            // Set up existing persisted value
            posthog.persistence!.register({ [HEATMAPS_ENABLED_SERVER_SIDE]: true })
            const heatmaps = new Heatmaps(posthog)

            // Call with empty config (simulating config fetch failure)
            heatmaps.onRemoteConfig({} as FlagsResponse)

            // Should NOT have overwritten the existing value
            expect(posthog.persistence!.props[HEATMAPS_ENABLED_SERVER_SIDE]).toBe(true)
        })

        it('updates persistence when heatmaps key is present', () => {
            posthog.persistence!.register({ [HEATMAPS_ENABLED_SERVER_SIDE]: true })
            const heatmaps = new Heatmaps(posthog)

            heatmaps.onRemoteConfig({ heatmaps: false } as FlagsResponse)

            expect(posthog.persistence!.props[HEATMAPS_ENABLED_SERVER_SIDE]).toBe(false)
        })
    })

    describe('isEnabled()', () => {
        it.each([
            [undefined, false],
            [null, false],
            [true, true],
            [false, false],
        ])('when stored remote config is %p - heatmaps enabled should be %p', (stored, expected) => {
            posthog.persistence!.register({ [HEATMAPS_ENABLED_SERVER_SIDE]: stored })
            posthog.config.enable_heatmaps = undefined
            posthog.config.capture_heatmaps = undefined
            const heatmaps = new Heatmaps(posthog)
            expect(heatmaps.isEnabled).toBe(expected)
        })

        it.each([
            [undefined, false],
            [null, false],
            [true, true],
            [false, false],
        ])('when local deprecated config is %p - heatmaps enabled should be %p', (deprecatedConfig, expected) => {
            posthog.persistence!.register({ [HEATMAPS_ENABLED_SERVER_SIDE]: undefined })
            posthog.config.enable_heatmaps = deprecatedConfig
            posthog.config.capture_heatmaps = undefined
            const heatmaps = new Heatmaps(posthog)
            expect(heatmaps.isEnabled).toBe(expected)
        })

        it.each([
            [undefined, false],
            [null, false],
            [true, true],
            [false, false],
        ])('when local current config is %p - heatmaps enabled should be %p', (localConfig, expected) => {
            posthog.persistence!.register({ [HEATMAPS_ENABLED_SERVER_SIDE]: undefined })
            posthog.config.enable_heatmaps = localConfig
            posthog.config.capture_heatmaps = undefined
            const heatmaps = new Heatmaps(posthog)
            expect(heatmaps.isEnabled).toBe(expected)
        })

        it.each([
            // deprecated client side not defined
            [undefined, undefined, false, false],
            [undefined, undefined, true, true],
            [undefined, true, false, true],
            [undefined, false, false, false],
            // null config values should fall through like undefined
            [null, undefined, false, false],
            [null, undefined, true, true],
            [undefined, null, false, false],
            [undefined, null, true, true],
            [null, null, false, false],
            [null, null, true, true],
            // deprecated client false
            [false, undefined, false, false],
            [false, undefined, true, false],
            [false, false, false, false],
            [false, false, true, false],
            [false, true, false, true],
            [false, true, true, true],

            // deprecated client true
            [true, undefined, false, true],
            [true, undefined, true, true],
            // current config overrides deprecated
            [true, false, false, false],
            [true, true, true, true],
        ])(
            'when deprecated client side config is %p, current client side config is %p, and remote opt in is %p - heatmaps enabled should be %p',
            (deprecatedclientSideOptIn, clientSideOptIn, serverSideOptIn, expected) => {
                posthog.config.enable_heatmaps = deprecatedclientSideOptIn
                posthog.config.capture_heatmaps = clientSideOptIn
                posthog.heatmaps!.onRemoteConfig({
                    heatmaps: serverSideOptIn,
                } as FlagsResponse)
                expect(posthog.heatmaps!.isEnabled).toBe(expected)
            }
        )
    })

    it('starts dead clicks autocapture with the correct config', () => {
        const heatmapsDeadClicksInstance = posthog.heatmaps['_deadClicksCapture']
        expect(heatmapsDeadClicksInstance.isEnabled(heatmapsDeadClicksInstance)).toBe(true)
        // this is a little nasty but the binding to this makes the function not directly comparable
        expect(JSON.stringify(heatmapsDeadClicksInstance.onCapture)).toEqual(
            JSON.stringify(posthog.heatmaps['_onDeadClick'].bind(posthog.heatmaps))
        )
    })

    describe('capture url allowlist', () => {
        const originalLocation = window.location

        const setHref = (href: string) => {
            Object.defineProperty(window, 'location', { value: { href }, writable: true })
        }

        const enforcedAllowlist = (urlAllowlist: string[]) =>
            ({
                heatmaps: { captureMode: 'url_allowlist', urlAllowlist, urlAllowlistEnforced: true },
            }) as FlagsResponse

        const click = () => posthog.heatmaps!['_onClick'](createMockMouseEvent())

        const flush = () => jest.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

        const lastHeatmapData = () => beforeSendMock.mock.lastCall?.[0].properties.$heatmap_data

        afterEach(() => {
            Object.defineProperty(window, 'location', { value: originalLocation, writable: true })
        })

        it.each([
            ['capture mode is all', { captureMode: 'all', urlAllowlist: [], urlAllowlistEnforced: true }],
            [
                'the allowlist is not enforced yet',
                {
                    captureMode: 'url_allowlist',
                    urlAllowlist: ['https://example.com/pricing'],
                    urlAllowlistEnforced: false,
                },
            ],
        ])('captures every url when %s', (_, heatmapsConfig) => {
            posthog.heatmaps!.onRemoteConfig({ heatmaps: heatmapsConfig } as FlagsResponse)
            setHref('https://example.com/blog')

            click()
            flush()

            expect(Object.keys(lastHeatmapData())).toEqual(['http://replaced/blog'])
        })

        it('only captures urls matching an enforced allowlist', () => {
            posthog.heatmaps!.onRemoteConfig(enforcedAllowlist(['https://example.com/docs/*']))

            setHref('https://example.com/docs/a?x=1')
            click()
            setHref('https://example.com/pricing')
            click()
            posthog.heatmaps!['_onMouseMove'](createMockMouseEvent())
            jest.advanceTimersByTime(501)
            setHref('https://example.com/docs/b')
            click()
            flush()

            expect(beforeSendMock).toHaveBeenCalledTimes(1)
            expect(Object.keys(lastHeatmapData())).toEqual(['http://replaced/docs/a?x=1', 'http://replaced/docs/b'])
        })

        it('neither computes positions nor sends an event for disallowed urls', () => {
            posthog.heatmaps!.onRemoteConfig(enforcedAllowlist(['https://example.com/docs/*']))
            setHref('https://example.com/pricing')
            const getComputedStyleSpy = jest.spyOn(window, 'getComputedStyle')

            click()
            flush()

            expect(getComputedStyleSpy).not.toHaveBeenCalled()
            expect(beforeSendMock).not.toHaveBeenCalled()
        })

        it.each([
            ['empty', { urlAllowlist: [] }],
            ['missing', {}],
        ])('stops heatmaps entirely when the enforced allowlist is %s', (_, allowlistConfig) => {
            posthog.heatmaps!.onRemoteConfig({
                heatmaps: { captureMode: 'url_allowlist', urlAllowlistEnforced: true, ...allowlistConfig },
            } as FlagsResponse)

            expect(posthog.heatmaps!.isEnabled).toBe(false)
            expect(posthog.heatmaps!['_initialized']).toBe(false)
        })

        it('applies the allowlist even when heatmaps are enabled locally', () => {
            posthog.config.capture_heatmaps = true
            posthog.heatmaps!.onRemoteConfig(enforcedAllowlist(['https://example.com/pricing']))
            setHref('https://example.com/blog')

            click()

            expect(posthog.heatmaps!.isEnabled).toBe(true)
            expect(posthog.heatmaps!.getAndClearBuffer()).toBeUndefined()
        })

        it('drops buffered data for disallowed urls when the allowlist arrives', () => {
            setHref('https://example.com/blog')
            click()
            setHref('https://example.com/pricing')
            click()

            posthog.heatmaps!.onRemoteConfig(enforcedAllowlist(['https://example.com/pricing']))
            flush()

            expect(Object.keys(lastHeatmapData())).toEqual(['http://replaced/pricing'])
        })

        it('clears the buffer when nothing buffered is allowed', () => {
            setHref('https://example.com/blog')
            click()

            posthog.heatmaps!.onRemoteConfig(enforcedAllowlist(['https://example.com/pricing']))

            expect(posthog.heatmaps!.getAndClearBuffer()).toBeUndefined()
        })

        it('persists the enforced allowlist and applies it before remote config loads', () => {
            posthog.heatmaps!.onRemoteConfig(enforcedAllowlist(['https://example.com/pricing']))
            expect(posthog.persistence!.props[HEATMAPS_CAPTURE_URL_ALLOWLIST]).toEqual(['https://example.com/pricing'])

            const heatmaps = new Heatmaps(posthog)
            setHref('https://example.com/blog')
            heatmaps['_onClick'](createMockMouseEvent())
            expect(heatmaps.getAndClearBuffer()).toBeUndefined()

            setHref('https://example.com/pricing')
            heatmaps['_onClick'](createMockMouseEvent())
            expect(Object.keys(heatmaps.getAndClearBuffer()!)).toEqual(['https://example.com/pricing'])
        })

        it.each([
            [true, true],
            [false, false],
            [{ captureMode: 'all', urlAllowlist: [], urlAllowlistEnforced: true }, true],
        ])('removes a previous allowlist when remote config heatmaps is %p', (heatmapsConfig, expectedEnabled) => {
            posthog.heatmaps!.onRemoteConfig(enforcedAllowlist(['https://example.com/pricing']))
            posthog.config.capture_heatmaps = undefined

            posthog.heatmaps!.onRemoteConfig({ heatmaps: heatmapsConfig } as FlagsResponse)

            expect(posthog.persistence!.props[HEATMAPS_CAPTURE_URL_ALLOWLIST]).toBeNull()
            expect(posthog.persistence!.props[HEATMAPS_ENABLED_SERVER_SIDE]).toBe(expectedEnabled)
            expect(posthog.heatmaps!['_urlAllowlist']).toBeNull()
        })

        it('ignores invalid allowlist entries', () => {
            posthog.heatmaps!.onRemoteConfig({
                heatmaps: {
                    captureMode: 'url_allowlist',
                    urlAllowlist: ['', 42, null, 'https://example.com/pricing'],
                    urlAllowlistEnforced: true,
                },
            } as unknown as FlagsResponse)

            expect(posthog.heatmaps!['_urlAllowlist']).toEqual(['https://example.com/pricing'])
        })

        it.each([
            [
                'with the hash stripped',
                { disable_capture_url_hashes: true },
                'https://example.com/pricing',
                'https://example.com/pricing#top',
                'http://replaced/pricing',
            ],
            [
                'after personal data is masked',
                { mask_personal_data_properties: true },
                'https://example.com/pricing?gclid=<masked>',
                'https://example.com/pricing?gclid=12345',
                'http://replaced/pricing?gclid=<masked>',
            ],
        ])('matches against the url %s', (_, configOverrides, pattern, href, expectedKey) => {
            Object.assign(posthog.config, configOverrides)
            posthog.heatmaps!.onRemoteConfig(enforcedAllowlist([pattern]))
            setHref(href)

            click()
            flush()

            expect(Object.keys(lastHeatmapData())).toEqual([expectedKey])
        })

        describe('before remote config has loaded on a first visit', () => {
            let heatmaps: Heatmaps

            const heatmapEventUrlKeys = () =>
                beforeSendMock.mock.calls
                    .filter(([event]) => event.event === '$$heatmap')
                    .map(([event]) => Object.keys(event.properties.$heatmap_data))

            beforeEach(() => {
                posthog.persistence!.unregister(HEATMAPS_ENABLED_SERVER_SIDE)
                posthog.persistence!.unregister(HEATMAPS_CAPTURE_URL_ALLOWLIST)
                heatmaps = new Heatmaps(posthog)
                heatmaps.startIfEnabled()
                setHref('https://example.com/blog')
                heatmaps['_onClick'](createMockMouseEvent())
            })

            afterEach(() => {
                posthog.config.capture_heatmaps = false
                heatmaps.startIfEnabled()
            })

            it('holds buffered data instead of flushing on the interval', () => {
                flush()

                expect(heatmapEventUrlKeys()).toEqual([])
            })

            it('drops disallowed urls and resumes flushing once an allowlist arrives', () => {
                setHref('https://example.com/pricing')
                heatmaps['_onClick'](createMockMouseEvent())
                flush()

                heatmaps.onRemoteConfig(enforcedAllowlist(['https://example.com/pricing']))
                flush()

                expect(heatmapEventUrlKeys()).toEqual([['http://replaced/pricing']])
            })

            it('resumes flushing when remote config fails to load', () => {
                heatmaps.onRemoteConfig({} as FlagsResponse)
                flush()

                expect(heatmapEventUrlKeys()).toEqual([['http://replaced/blog']])
            })

            it('flushes on page unload', () => {
                window.dispatchEvent(new Event('beforeunload'))

                expect(heatmapEventUrlKeys()).toEqual([['http://replaced/blog']])
            })

            it('flushes on the interval when remote config is disabled', () => {
                posthog.config.advanced_disable_flags = true
                flush()

                expect(heatmapEventUrlKeys()).toEqual([['http://replaced/blog']])
            })
        })
    })

    describe.each([
        [false, undefined, 'http://localhost/?gclid=12345&other=true'],
        [true, undefined, 'http://localhost/?gclid=<masked>&other=true'],
        [true, ['other'], 'http://localhost/?gclid=<masked>&other=<masked>'],
    ])(
        'the behaviour when mask_personal_data_properties is %s and custom_personal_data_properties is %s',
        (
            maskPersonalDataProperties: boolean,
            customPersonalDataProperties: undefined | string[],
            maskedUrl: string
        ) => {
            beforeEach(async () => {
                beforeSendMock = beforeSendMock.mockClear()

                const posthogWithMasking = await createPosthogInstance(uuidv7(), {
                    before_send: beforeSendMock,
                    mask_personal_data_properties: maskPersonalDataProperties,
                    custom_personal_data_properties: customPersonalDataProperties,
                })

                Object.defineProperty(window, 'location', {
                    value: {
                        href: 'http://localhost/?gclid=12345&other=true',
                    },
                    writable: true,
                })

                posthogWithMasking.config.capture_heatmaps = true
                posthogWithMasking.heatmaps!.startIfEnabled()
                posthogWithMasking.heatmaps?.['_onClick']?.(createMockMouseEvent())

                jest.advanceTimersByTime(posthogWithMasking.heatmaps!.flushIntervalMilliseconds + 1)
            })

            it('masks properties accordingly', async () => {
                const heatmapData = beforeSendMock.mock.lastCall[0].properties.$heatmap_data
                expect(heatmapData).toMatchObject({ [maskedUrl]: {} })
            })
        }
    )
})
