import { mockLogger } from './helpers/mock-logger'

import { createPosthogInstance } from './helpers/posthog-instance'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { PostHog } from '../posthog-core'
import { DeadClickCandidate, FlagsResponse, Properties } from '../types'
import { isObject } from '@posthog/core'
import { beforeEach, expect } from 'vitest'
import { HEATMAPS_ENABLED_SERVER_SIDE, HEATMAPS_URL_ALLOWLIST } from '../constants'
import { Heatmaps, MAX_BUFFERED_POINTS, MAX_PERSISTED_URL_ALLOWLIST_LENGTH } from '../heatmaps'
import { DEFAULT_CONTENT_IGNORELIST_WITH_STEPPERS } from '@posthog/browser-common/utils/autocapture-utils'

vi.useFakeTimers()

describe('heatmaps', () => {
    let posthog: PostHog
    let beforeSendMock = vi.fn().mockImplementation((e) => e)

    const createMockMouseEvent = (props: Partial<MouseEvent> = {}) =>
        ({
            target: document.body,
            clientX: 10,
            clientY: 20,
            ...props,
        }) as unknown as MouseEvent

    beforeEach(async () => {
        window.history.replaceState(null, '', '/')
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
        posthog.config.capture_heatmaps = false
        posthog.heatmaps!.startIfEnabled()
        window.history.replaceState(null, '', '/')
        vi.clearAllTimers()
        vi.restoreAllMocks()
    })

    it('should send generated heatmap data', async () => {
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent())

        vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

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

        vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds - 1)

        expect(beforeSendMock).toBeCalledTimes(0)
        expect(posthog.heatmaps!.getAndClearBuffer()).toBeDefined()
    })

    it('does not crash when getComputedStyle throws for a cross-realm element', async () => {
        vi.spyOn(window, 'getComputedStyle').mockImplementation(() => {
            throw new TypeError("Argument 1 ('element') to Window.getComputedStyle must be an instance of Element")
        })

        const el = document.createElement('div')
        document.body.appendChild(el)

        expect(() => posthog.heatmaps?.['_onClick']?.(createMockMouseEvent({ target: el }))).not.toThrow()

        vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

        expect(beforeSendMock).toBeCalledTimes(1)
        expect(beforeSendMock.mock.lastCall[0].properties.$heatmap_data['http://replaced/'][0].target_fixed).toBe(false)
    })

    it('does not crash on mousemove when getComputedStyle throws for a cross-realm element', async () => {
        vi.spyOn(window, 'getComputedStyle').mockImplementation(() => {
            throw new TypeError("Argument 1 ('element') to Window.getComputedStyle must be an instance of Element")
        })

        const el = document.createElement('div')
        document.body.appendChild(el)

        posthog.heatmaps?.['_onMouseMove']?.(createMockMouseEvent({ target: el }))

        expect(() => vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)).not.toThrow()

        expect(beforeSendMock).toBeCalledTimes(1)
        expect(beforeSendMock.mock.lastCall[0].properties.$heatmap_data['http://replaced/'][0]).toMatchObject({
            type: 'mousemove',
            target_fixed: false,
        })
    })

    it('logs instead of throwing when recording a click fails', async () => {
        const error = new TypeError('undefined is not a function')
        vi.spyOn(posthog.scrollManager, 'scrollY').mockImplementationOnce(() => {
            throw error
        })

        expect(() => posthog.heatmaps?.['_onClick']?.(createMockMouseEvent())).not.toThrow()
        expect(mockLogger.error).toHaveBeenCalledWith('failed to record click', error)

        vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)
        expect(beforeSendMock).toBeCalledTimes(0)

        // recovers on the next click
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent({ clientX: 30, clientY: 40 }))
        vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)
        expect(beforeSendMock).toBeCalledTimes(1)
        expect(beforeSendMock.mock.lastCall[0].properties.$heatmap_data['http://replaced/']).toEqual([
            { x: 30, y: 40, target_fixed: false, type: 'click' },
        ])
    })

    it('logs instead of throwing when a target clobbers element.closest', async () => {
        // jsdom does not implement form named-property clobbering, so simulate it
        const form = document.createElement('form')
        Object.defineProperty(form, 'closest', { value: document.createElement('input') })
        document.body.appendChild(form)

        expect(() => posthog.heatmaps?.['_onClick']?.(createMockMouseEvent({ target: form }))).not.toThrow()
        expect(mockLogger.error).toHaveBeenCalledWith('failed to record click', expect.any(TypeError))

        mockLogger.error.mockClear()
        expect(() => posthog.heatmaps?.['_onMouseMove']?.(createMockMouseEvent({ target: form }))).not.toThrow()
        expect(mockLogger.error).toHaveBeenCalledWith('failed to record mousemove', expect.any(TypeError))
    })

    it('logs instead of throwing when recording a mousemove fails', async () => {
        const error = new TypeError('undefined is not a function')
        vi.spyOn(posthog.scrollManager, 'scrollY').mockImplementationOnce(() => {
            throw error
        })

        posthog.heatmaps?.['_onMouseMove']?.(createMockMouseEvent())

        expect(() => vi.advanceTimersByTime(500)).not.toThrow()
        expect(mockLogger.error).toHaveBeenCalledWith('failed to record mousemove', error)

        vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)
        expect(beforeSendMock).toBeCalledTimes(0)

        // recovers on the next mousemove
        posthog.heatmaps?.['_onMouseMove']?.(createMockMouseEvent({ clientX: 30, clientY: 40 }))
        vi.advanceTimersByTime(500)
        vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)
        expect(beforeSendMock).toBeCalledTimes(1)
        expect(beforeSendMock.mock.lastCall[0].properties.$heatmap_data['http://replaced/']).toEqual([
            { x: 30, y: 40, target_fixed: false, type: 'mousemove' },
        ])
    })

    it('should handle empty mouse moves', async () => {
        posthog.heatmaps?.['_onMouseMove']?.(new Event('mousemove'))

        vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

        expect(beforeSendMock).toBeCalledTimes(0)
    })

    it('should send rageclick events in the same area', async () => {
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent())
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent())
        posthog.heatmaps?.['_onClick']?.(createMockMouseEvent())

        vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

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

        vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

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

        vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

        expect(beforeSendMock).toBeCalledTimes(1)
        expect(beforeSendMock.mock.lastCall[0].event).toEqual('$$heatmap')
        expect(beforeSendMock.mock.lastCall[0].properties.$heatmap_data).toBeDefined()
        expect(beforeSendMock.mock.lastCall[0].properties.$heatmap_data['http://replaced/']).toHaveLength(2)

        expect(posthog.heatmaps!['buffer']).toEqual(undefined)

        vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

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
        expect(posthog.heatmaps?.getAndClearBuffer()).toEqual(undefined)

        const testElementClosest = document.createElement('div')
        testElementToolbar.className = 'toolbar-global-fade-container'
        testElementToolbar.appendChild(testElementClosest)

        posthog.heatmaps?.['_onClick']?.(
            createMockMouseEvent({
                target: testElementClosest,
            })
        )
        expect(posthog.heatmaps?.getAndClearBuffer()).toEqual(undefined)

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

        vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

        expect(beforeSendMock.mock.calls).toEqual([])
    })

    describe('consent', () => {
        const sentHeatmapPoints = (mock = beforeSendMock) =>
            mock.mock.calls
                .map(([event]) => event)
                .filter((event) => event.event === '$$heatmap')
                .flatMap((event) => Object.values(event.properties.$heatmap_data).flat())

        it('does not send interactions made before consent when another tab grants it', () => {
            posthog.opt_out_capturing()
            posthog.heatmaps?.['_onClick']?.(createMockMouseEvent({ clientX: 1, clientY: 1 }))
            posthog.heatmaps?.['_onMouseMove']?.(createMockMouseEvent({ clientX: 3, clientY: 3 }))

            posthog.consent.optInOut(true)
            posthog.heatmaps?.['_onClick']?.(createMockMouseEvent({ clientX: 2, clientY: 2 }))
            vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

            expect(sentHeatmapPoints()).toEqual([expect.objectContaining({ x: 2, y: 2, type: 'click' })])
        })

        it('discards points held at opt-out when another tab grants consent again', () => {
            const clickedAt = Date.now()
            const click = createMockMouseEvent({ clientX: 1, clientY: 1 })
            posthog.heatmaps?.['_onClick']?.(click)
            posthog.heatmaps?.['_onMouseMove']?.(createMockMouseEvent({ clientX: 3, clientY: 3 }))

            vi.advanceTimersByTime(100)
            posthog.opt_out_capturing()
            posthog.consent.optInOut(true)
            posthog.heatmaps?.['_onDeadClick']?.({
                originalEvent: click,
                timestamp: clickedAt,
            } as DeadClickCandidate)
            vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

            expect(sentHeatmapPoints()).toEqual([])
        })

        it('does not carry points across a cookieless identity change', async () => {
            const cookielessBeforeSend = vi.fn().mockImplementation((e) => e)
            const cookieless = await createPosthogInstance(uuidv7(), {
                cookieless_mode: 'on_reject',
                before_send: cookielessBeforeSend,
                capture_pageview: false,
            })
            cookieless.config.capture_heatmaps = true
            cookieless.heatmaps!.startIfEnabled()

            cookieless.opt_in_capturing()
            cookieless.heatmaps?.['_onClick']?.(createMockMouseEvent({ clientX: 1, clientY: 1 }))
            cookieless.opt_out_capturing()
            vi.advanceTimersByTime(cookieless.heatmaps!.flushIntervalMilliseconds + 1)

            cookieless.heatmaps?.['_onClick']?.(createMockMouseEvent({ clientX: 2, clientY: 2 }))
            cookieless.opt_in_capturing()
            vi.advanceTimersByTime(cookieless.heatmaps!.flushIntervalMilliseconds + 1)

            expect(sentHeatmapPoints(cookielessBeforeSend)).toEqual([])
        })
    })

    describe('onRemoteConfig', () => {
        it('does not overwrite persistence when called with empty config', () => {
            // Set up existing persisted value
            posthog.persistence!.register({ [HEATMAPS_ENABLED_SERVER_SIDE]: true })
            const heatmaps = new Heatmaps(posthog)

            // Call with empty config (server returned no setting for this feature)
            heatmaps.onRemoteConfig({ ok: true, config: {} as FlagsResponse })

            // Should NOT have overwritten the existing value
            expect(posthog.persistence!.props[HEATMAPS_ENABLED_SERVER_SIDE]).toBe(true)
        })

        it('updates persistence when heatmaps key is present', () => {
            posthog.persistence!.register({ [HEATMAPS_ENABLED_SERVER_SIDE]: true })
            const heatmaps = new Heatmaps(posthog)

            heatmaps.onRemoteConfig({ ok: true, config: { heatmaps: false } as FlagsResponse })

            expect(posthog.persistence!.props[HEATMAPS_ENABLED_SERVER_SIDE]).toBe(false)
        })
    })

    describe('capture URL allowlist', () => {
        const bothUrls = ['http://localhost/pricing', 'http://localhost/blog']
        const sentHeatmaps = vi.fn()

        beforeEach(() => {
            posthog.config.sanitize_properties = null
            posthog.config.before_send = null
            sentHeatmaps.mockClear()
            posthog.on('eventCaptured', (event) => {
                if (event.event === '$$heatmap') {
                    sentHeatmaps(event)
                }
            })
        })

        const enforcedAllowlist = (urlAllowlist: unknown) => ({
            captureMode: 'url_allowlist',
            urlAllowlist,
            urlAllowlistEnforced: true,
        })

        const applyHeatmapsConfig = (heatmaps: unknown, heatmapsExtension = posthog.heatmaps!) =>
            heatmapsExtension.onRemoteConfig({ ok: true, config: { heatmaps } as FlagsResponse })

        const clickAt = (path: string, heatmapsExtension = posthog.heatmaps!, event = createMockMouseEvent()) => {
            window.history.replaceState(null, '', path)
            heatmapsExtension['_onClick'](event)
        }

        const bufferedUrls = (heatmapsExtension = posthog.heatmaps!) =>
            Object.keys(heatmapsExtension.getAndClearBuffer() ?? {})

        const sentUrls = () => Object.keys(sentHeatmaps.mock.lastCall[0].properties.$heatmap_data)

        it.each([
            ['heatmaps is true', true, bothUrls],
            ['capture mode is all', { captureMode: 'all', urlAllowlist: [], urlAllowlistEnforced: true }, bothUrls],
            [
                'the allowlist is not enforced',
                {
                    captureMode: 'url_allowlist',
                    urlAllowlist: ['http://localhost/pricing'],
                    urlAllowlistEnforced: false,
                },
                bothUrls,
            ],
            [
                'the capture mode is unknown',
                {
                    captureMode: 'something_new',
                    urlAllowlist: ['http://localhost/pricing'],
                    urlAllowlistEnforced: true,
                },
                [],
            ],
            ['the allowlist is malformed', enforcedAllowlist('http://localhost/pricing'), []],
            ['the allowlist has an empty pattern', enforcedAllowlist(['']), []],
            ['the allowlist has a non-string pattern', enforcedAllowlist(['http://localhost/pricing', null]), []],
            [
                'the allowlist is enforced',
                enforcedAllowlist(['http://localhost/pricing']),
                ['http://localhost/pricing'],
            ],
            ['the allowlist uses a wildcard', enforcedAllowlist(['http://localhost/b*']), ['http://localhost/blog']],
        ])('when %s, captures on %p', (_name, heatmaps, expectedUrls) => {
            applyHeatmapsConfig(heatmaps)

            clickAt('/pricing')
            clickAt('/blog')

            expect(bufferedUrls()).toEqual(expectedUrls)
        })

        it('does not compute positions for a url outside the allowlist', () => {
            applyHeatmapsConfig(enforcedAllowlist(['http://localhost/pricing']))
            const getComputedStyle = vi.spyOn(window, 'getComputedStyle')
            const el = document.createElement('div')
            document.body.appendChild(el)

            clickAt('/blog', posthog.heatmaps!, createMockMouseEvent({ target: el }))

            expect(getComputedStyle).not.toHaveBeenCalled()
            expect(posthog.heatmaps!.getAndClearBuffer()).toBeUndefined()
        })

        it('sends only allowed urls after an SPA navigation', () => {
            applyHeatmapsConfig(enforcedAllowlist(['http://localhost/pricing']))

            clickAt('/pricing')
            clickAt('/blog')
            vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

            expect(sentHeatmaps).toHaveBeenCalledTimes(1)
            expect(sentUrls()).toEqual(['http://localhost/pricing'])
        })

        it.each(['sanitize_properties', 'before_send'] as const)('matches URLs rewritten by %s', (hook) => {
            const rewriteHeatmapUrls = vi.fn((properties: Properties) => ({
                ...properties,
                $heatmap_data: Object.fromEntries(
                    Object.entries(properties.$heatmap_data).map(([url, points]) => [
                        url.replace('http://localhost', 'http://published'),
                        points,
                    ])
                ),
            }))
            if (hook === 'sanitize_properties') {
                posthog.config.sanitize_properties = rewriteHeatmapUrls
            } else {
                posthog.config.before_send = (event) =>
                    event && { ...event, properties: rewriteHeatmapUrls(event.properties) }
            }
            applyHeatmapsConfig(enforcedAllowlist(['http://published/pricing']))

            clickAt('/pricing')
            clickAt('/blog')
            vi.advanceTimersByTime(posthog.heatmaps!.flushIntervalMilliseconds + 1)

            expect(rewriteHeatmapUrls).toHaveBeenCalledTimes(1)
            expect(sentHeatmaps).toHaveBeenCalledTimes(1)
            expect(sentUrls()).toEqual(['http://published/pricing'])
        })

        it('drops the event when before_send rewrites its only allowed URL to an excluded one', () => {
            posthog.config.before_send = (event) => {
                if (event) {
                    event.properties.$heatmap_data = {
                        'http://localhost/blog': event.properties.$heatmap_data['http://localhost/pricing'],
                    }
                }
                return event
            }
            applyHeatmapsConfig(enforcedAllowlist(['http://localhost/pricing']))

            clickAt('/pricing')
            window.dispatchEvent(new Event('beforeunload'))

            expect(sentHeatmaps).not.toHaveBeenCalled()
        })

        it.each([
            ['/pricing', '/blog'],
            ['/blog', '/pricing'],
        ])('drops a mousemove on %s when the route changes to %s before it is recorded', (from, to) => {
            applyHeatmapsConfig(enforcedAllowlist(['http://localhost/pricing', 'http://localhost/blog']))

            window.history.replaceState(null, '', from)
            posthog.heatmaps!['_onMouseMove'](createMockMouseEvent())
            window.history.replaceState(null, '', to)
            vi.advanceTimersByTime(500)

            expect(bufferedUrls()).toEqual([])
        })

        it('records a mousemove when the route is unchanged', () => {
            applyHeatmapsConfig(enforcedAllowlist(['http://localhost/pricing']))

            window.history.replaceState(null, '', '/pricing')
            posthog.heatmaps!['_onMouseMove'](createMockMouseEvent())
            vi.advanceTimersByTime(500)

            expect(bufferedUrls()).toEqual(['http://localhost/pricing'])
        })

        it.each([
            ['/pricing', '/blog', [{ x: 10, y: 20, target_fixed: false, type: 'deadclick' }]],
            ['/blog', '/pricing', undefined],
        ])('keys a dead click on %s to that url when the route changes to %s', (from, to, expectedPoints) => {
            applyHeatmapsConfig(enforcedAllowlist(['http://localhost/pricing']))
            const click = new MouseEvent('click', { clientX: 10, clientY: 20, bubbles: true })
            window.history.replaceState(null, '', from)
            document.body.dispatchEvent(click)
            posthog.heatmaps!.getAndClearBuffer()

            window.history.replaceState(null, '', to)
            posthog.heatmaps!['_deadClicksCapture']!.onCapture!(
                { originalEvent: click, node: document.body, timestamp: Date.now() },
                {}
            )

            expect(posthog.heatmaps!.getAndClearBuffer()?.['http://localhost/pricing']).toEqual(expectedPoints)
        })

        it('matches the masked url when personal data is masked', () => {
            posthog.config.mask_personal_data_properties = true
            applyHeatmapsConfig(enforcedAllowlist(['http://localhost/?gclid=<masked>']))

            clickAt('/?gclid=12345')

            expect(bufferedUrls()).toEqual(['http://localhost/?gclid=<masked>'])
        })

        it('matches the url without its hash when hashes are not captured', () => {
            posthog.config.disable_capture_url_hashes = true
            applyHeatmapsConfig(enforcedAllowlist(['http://localhost/pricing']))

            clickAt('/pricing#plans')

            expect(bufferedUrls()).toEqual(['http://localhost/pricing'])
        })

        it('drops buffered urls outside the allowlist when the config arrives', () => {
            clickAt('/pricing')
            clickAt('/blog')

            applyHeatmapsConfig(enforcedAllowlist(['http://localhost/pricing']))

            expect(bufferedUrls()).toEqual(['http://localhost/pricing'])
        })

        it('stops capturing when the enforced allowlist is empty, even when capture_heatmaps is true', () => {
            clickAt('/pricing')

            applyHeatmapsConfig(enforcedAllowlist([]))
            clickAt('/pricing')

            expect(posthog.config.capture_heatmaps).toBe(true)
            expect(posthog.heatmaps!.isEnabled).toBe(false)
            expect(posthog.heatmaps!.getAndClearBuffer()).toBeUndefined()
            expect(posthog.persistence!.props[HEATMAPS_ENABLED_SERVER_SIDE]).toBe(false)
        })

        it('captures everywhere again when a later config no longer enforces an allowlist', () => {
            applyHeatmapsConfig(enforcedAllowlist([]))
            applyHeatmapsConfig(true)

            clickAt('/blog')

            expect(posthog.heatmaps!.isEnabled).toBe(true)
            expect(bufferedUrls()).toEqual(['http://localhost/blog'])
            expect(posthog.persistence!.props[HEATMAPS_ENABLED_SERVER_SIDE]).toBe(true)
        })

        describe('before remote config resolves', () => {
            let heatmaps: Heatmaps

            beforeEach(() => {
                posthog.config.capture_heatmaps = false
                posthog.heatmaps!.startIfEnabled()
                posthog.config.capture_heatmaps = true
                heatmaps = new Heatmaps(posthog)
                posthog.heatmaps = heatmaps
                heatmaps.startIfEnabled()
                clickAt('/blog', heatmaps)
            })

            it('holds interval flushes until the config arrives, then sends only allowed urls', () => {
                clickAt('/pricing', heatmaps)
                vi.advanceTimersByTime(heatmaps.flushIntervalMilliseconds + 1)
                expect(sentHeatmaps).not.toHaveBeenCalled()

                applyHeatmapsConfig(enforcedAllowlist(['http://localhost/pricing']), heatmaps)
                vi.advanceTimersByTime(heatmaps.flushIntervalMilliseconds + 1)

                expect(sentHeatmaps).toHaveBeenCalledTimes(1)
                expect(sentUrls()).toEqual(['http://localhost/pricing'])
            })

            it('sends nothing when the config fails and no policy is known', () => {
                heatmaps.onRemoteConfig({ ok: false })
                vi.advanceTimersByTime(heatmaps.flushIntervalMilliseconds + 1)
                window.dispatchEvent(new Event('beforeunload'))

                expect(sentHeatmaps).not.toHaveBeenCalled()
            })

            it('does not send on unload before a policy is known', () => {
                window.dispatchEvent(new Event('beforeunload'))

                expect(sentHeatmaps).not.toHaveBeenCalled()
            })

            it('flushes on interval when remote config is disabled', () => {
                vi.spyOn(posthog, '_shouldDisableFlags').mockReturnValue(true)

                vi.advanceTimersByTime(heatmaps.flushIntervalMilliseconds + 1)

                expect(sentHeatmaps).toHaveBeenCalledTimes(1)
            })

            it('treats a config without a heatmaps key as unrestricted', () => {
                heatmaps.onRemoteConfig({ ok: true, config: {} as FlagsResponse })
                window.dispatchEvent(new Event('beforeunload'))

                expect(sentUrls()).toEqual(['http://localhost/blog'])
            })
        })

        describe('the last known policy', () => {
            const reloadHeatmaps = () => {
                posthog.config.capture_heatmaps = false
                posthog.heatmaps!.startIfEnabled()
                posthog.config.capture_heatmaps = true
                const heatmaps = new Heatmaps(posthog)
                posthog.heatmaps = heatmaps
                heatmaps.startIfEnabled()
                return heatmaps
            }

            it.each([
                [
                    'an enforced allowlist',
                    enforcedAllowlist(['http://localhost/pricing']),
                    ['http://localhost/pricing'],
                ],
                ['all urls', { captureMode: 'all', urlAllowlist: [], urlAllowlistEnforced: true }, null],
                ['heatmaps is true', true, null],
            ])('saves %s for the next page load', (_name, config, expected) => {
                applyHeatmapsConfig(config)

                expect(posthog.persistence!.props[HEATMAPS_URL_ALLOWLIST]).toEqual(expected)
            })

            it('forgets the policy when heatmaps are turned off', () => {
                applyHeatmapsConfig(enforcedAllowlist(['http://localhost/pricing']))
                applyHeatmapsConfig(false)

                expect(posthog.persistence!.props).not.toHaveProperty(HEATMAPS_URL_ALLOWLIST)
            })

            it('does not save an allowlist over the size limit', () => {
                const longPattern = `http://localhost/${'a'.repeat(MAX_PERSISTED_URL_ALLOWLIST_LENGTH)}`

                applyHeatmapsConfig(enforcedAllowlist([longPattern]))

                expect(posthog.persistence!.props).not.toHaveProperty(HEATMAPS_URL_ALLOWLIST)
            })

            it.each([
                ['does not save an allowlist', enforcedAllowlist(['http://localhost/pricing']), undefined],
                ['saves all urls', true, null],
            ])('%s when persistence is cookie only', async (_name, config, expected) => {
                const cookiePosthog = await createPosthogInstance(uuidv7(), { persistence: 'cookie' })

                applyHeatmapsConfig(config, cookiePosthog.heatmaps!)

                expect(cookiePosthog.persistence!.props[HEATMAPS_URL_ALLOWLIST]).toBe(expected)
            })

            it('applies the saved allowlist when the next page config fails, including on unload', () => {
                applyHeatmapsConfig(enforcedAllowlist(['http://localhost/pricing']))
                const heatmaps = reloadHeatmaps()

                heatmaps.onRemoteConfig({ ok: false })
                clickAt('/pricing', heatmaps)
                clickAt('/blog', heatmaps)
                window.dispatchEvent(new Event('beforeunload'))

                expect(sentHeatmaps).toHaveBeenCalledTimes(1)
                expect(sentUrls()).toEqual(['http://localhost/pricing'])
            })

            it('keeps heatmaps off at startup when the saved allowlist is empty, even with capture_heatmaps true', () => {
                applyHeatmapsConfig(enforcedAllowlist([]))
                const heatmaps = reloadHeatmaps()

                expect(heatmaps.isEnabled).toBe(false)
            })
        })

        it('removes page URL properties from heatmap events while an allowlist is enforced', () => {
            applyHeatmapsConfig(enforcedAllowlist(['http://localhost/pricing']))

            clickAt('/pricing')
            window.history.replaceState(null, '', '/private?token=secret')
            window.dispatchEvent(new Event('beforeunload'))

            const sent = sentHeatmaps.mock.lastCall[0]
            expect(sent.properties).not.toHaveProperty('$current_url')
            expect(sent.properties).not.toHaveProperty('$pathname')
            expect(sent).not.toHaveProperty('$set_once')
            expect(JSON.stringify(sent)).not.toContain('secret')
        })

        it('keeps page URL properties on heatmap events when no allowlist is enforced', () => {
            applyHeatmapsConfig(true)

            clickAt('/blog')
            window.dispatchEvent(new Event('beforeunload'))

            expect(sentHeatmaps.mock.lastCall[0].properties.$current_url).toEqual('http://localhost/blog')
        })
    })

    describe('buffer cap', () => {
        const clickTimes = (count: number, heatmapsExtension: Heatmaps) => {
            for (let i = 0; i < count; i++) {
                heatmapsExtension['_onClick'](createMockMouseEvent({ clientX: i * 100 }))
            }
        }

        const sentPointCounts = () =>
            beforeSendMock.mock.calls
                .map(([event]) => event)
                .filter((event) => event.event === '$$heatmap')
                .map((event) => Object.values(event.properties.$heatmap_data).flat().length)

        it('sends as soon as the buffer reaches the cap', () => {
            clickTimes(MAX_BUFFERED_POINTS, posthog.heatmaps!)

            expect(sentPointCounts()).toEqual([MAX_BUFFERED_POINTS])
            expect(posthog.heatmaps!.getAndClearBuffer()).toBeUndefined()
        })

        it('stops growing at the cap before remote config resolves, then sends what it held', () => {
            const heatmaps = new Heatmaps(posthog)
            heatmaps.startIfEnabled()

            clickTimes(MAX_BUFFERED_POINTS + 50, heatmaps)
            expect(sentPointCounts()).toEqual([])

            heatmaps.onRemoteConfig({ ok: true, config: { heatmaps: true } as FlagsResponse })
            vi.advanceTimersByTime(heatmaps.flushIntervalMilliseconds + 1)

            expect(sentPointCounts()).toEqual([MAX_BUFFERED_POINTS])
            heatmaps['_removeListeners']()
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
            posthog.config.enable_heatmaps = undefined
            posthog.config.capture_heatmaps = localConfig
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
                    ok: true,
                    config: {
                        heatmaps: serverSideOptIn,
                    } as FlagsResponse,
                })
                expect(posthog.heatmaps!.isEnabled).toBe(expected)
            }
        )
    })

    it('starts dead clicks autocapture with the correct config', () => {
        const heatmapsDeadClicksInstance = posthog.heatmaps['_deadClicksCapture']
        expect(heatmapsDeadClicksInstance.isEnabled(heatmapsDeadClicksInstance)).toBe(true)
        const click = createMockMouseEvent()
        posthog.heatmaps['_onClick'](click)
        posthog.heatmaps.getAndClearBuffer()
        heatmapsDeadClicksInstance.onCapture(
            {
                originalEvent: click,
                node: document.body,
                timestamp: Date.now(),
            },
            {}
        )
        expect(posthog.heatmaps.getAndClearBuffer()).toEqual({
            [window.location.href]: [{ x: 10, y: 20, target_fixed: false, type: 'deadclick' }],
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

                window.history.replaceState(null, '', '/?gclid=12345&other=true')

                posthogWithMasking.config.capture_heatmaps = true
                posthogWithMasking.heatmaps!.startIfEnabled()
                posthogWithMasking.heatmaps?.['_onClick']?.(createMockMouseEvent())

                vi.advanceTimersByTime(posthogWithMasking.heatmaps!.flushIntervalMilliseconds + 1)
            })

            it('masks properties accordingly', async () => {
                const heatmapData = beforeSendMock.mock.lastCall[0].properties.$heatmap_data
                expect(heatmapData).toEqual({ [maskedUrl]: [{ x: 10, y: 20, target_fixed: false, type: 'click' }] })
            })
        }
    )
})
