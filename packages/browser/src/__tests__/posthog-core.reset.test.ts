import type { Mock as VitestMock } from 'vitest'
import { mockLogger } from './helpers/mock-logger'
import { PostHog } from '../posthog-core'
import { createPosthogInstance } from './helpers/posthog-instance'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { COOKIELESS_SENTINEL_VALUE, USER_STATE } from '../constants'

describe('reset()', () => {
    let instance: PostHog
    let beforeSendMock: VitestMock

    beforeEach(async () => {
        beforeSendMock = vi.fn().mockImplementation((e) => e)

        instance = await createPosthogInstance(uuidv7(), {
            api_host: 'https://test.com',
            token: 'testtoken',
            before_send: beforeSendMock,
        })
    })

    it('clears persistence', () => {
        instance.persistence!.register({ $enabled_feature_flags: { flag: 'variant', other: true } })
        expect(instance.persistence!.props['$enabled_feature_flags']).toEqual({ flag: 'variant', other: true })

        instance.reset()

        expect(instance.persistence!.props['$enabled_feature_flags']).toEqual(undefined)
    })

    it('resets the session_id and window_id', () => {
        const initialSessionAndWindowId = instance.sessionManager!.checkAndGetSessionAndWindowId()

        instance.reset()

        const nextSessionAndWindowId = instance.sessionManager!.checkAndGetSessionAndWindowId()
        expect(initialSessionAndWindowId.sessionId).not.toEqual(nextSessionAndWindowId.sessionId)
        expect(initialSessionAndWindowId.windowId).not.toEqual(nextSessionAndWindowId.windowId)
    })

    it('forgets the previous page when a reset reuses the session ID', () => {
        const sessionID = instance.capture('$pageview')!.properties.$session_id
        expect(sessionID).toBeTruthy()
        instance.reset({ bootstrap: { sessionID, distinctID: 'new-user' } })
        const page = instance.capture('$pageview')!.properties
        expect(page.$session_id).toBe(sessionID)
        expect(page.$prev_pageview_id).toBeUndefined()
        expect(page.$prev_pageview_pathname).toBeUndefined()
    })

    it('sets the user as anonymous', () => {
        instance.persistence!.set_property(USER_STATE, 'identified')

        instance.reset()

        expect(instance.persistence!.get_property(USER_STATE)).toEqual('anonymous')
    })

    it('warns through the real console path when reset opts out with debug disabled', async () => {
        instance = await createPosthogInstance(uuidv7(), {
            api_host: 'https://test.com',
            token: 'testtoken',
            before_send: beforeSendMock,
            debug: false,
            opt_out_capturing_by_default: true,
        })
        instance.opt_in_capturing({ captureEventName: false })
        console.warn = vi.fn()

        instance.reset()

        expect(instance.config.debug).toBe(false)
        expect(console.warn).toHaveBeenCalledWith(
            '[PostHog.js]',
            expect.stringContaining('reset() cleared the stored consent')
        )
    })

    it('resets the logs extension so buffered logs are dropped', () => {
        const logsReset = vi.spyOn(instance.logs, 'reset')

        instance.reset()

        expect(logsReset).toHaveBeenCalled()
    })

    it('does not reset the device id', () => {
        const initialDeviceId = instance.get_property('$device_id')

        instance.reset()

        const nextDeviceId = instance.get_property('$device_id')
        expect(initialDeviceId).toEqual(nextDeviceId)
    })

    it('sets last reset date', () => {
        instance.capture('probe 1')
        expect(beforeSendMock).toHaveBeenCalledWith(
            expect.objectContaining({
                event: 'probe 1',
                properties: expect.not.objectContaining({
                    $last_posthog_reset: expect.any(String),
                }),
            })
        )

        instance.reset()

        instance.capture('probe 2')
        expect(beforeSendMock).toHaveBeenLastCalledWith(
            expect.objectContaining({
                event: 'probe 2',
                properties: expect.objectContaining({
                    $last_posthog_reset: expect.any(String),
                }),
            })
        )
    })

    it('resets feature flags internal state', () => {
        instance.featureFlags.receivedFeatureFlags({
            featureFlags: { 'test-flag': true, 'another-flag': 'variant' },
            featureFlagPayloads: {},
        })

        expect(instance.featureFlags.hasLoadedFlags).toBe(true)
        expect(instance.featureFlags.getFlags()).toEqual(['test-flag', 'another-flag'])

        instance.reset()

        expect(instance.featureFlags.hasLoadedFlags).toBe(false)
        expect(instance.featureFlags.getFlags()).toEqual([])

        const mockCallback = vi.fn()
        instance.featureFlags.onFeatureFlags(mockCallback)

        expect(mockCallback).not.toHaveBeenCalled()
    })

    it('reloads feature flags for the new anonymous user', async () => {
        const callFlags = vi.spyOn(instance.featureFlags, '_callFlagsEndpoint')

        instance.reset()

        await vi.waitFor(() => expect(callFlags).toHaveBeenCalledTimes(1))
    })

    it('does not reload twice in existing call sites which manually invoke reloadFeatureFlags', async () => {
        const callFlags = vi.spyOn(instance.featureFlags, '_callFlagsEndpoint')

        instance.reset()
        instance.reloadFeatureFlags()

        await vi.waitFor(() => expect(callFlags).toHaveBeenCalledTimes(1))
    })

    describe('when calling reset(true)', () => {
        it('does reset the device id', () => {
            const initialDeviceId = instance.get_property('$device_id')

            instance.reset(true)

            const nextDeviceId = instance.get_property('$device_id')
            expect(initialDeviceId).not.toEqual(nextDeviceId)
        })
    })

    describe('when calling reset with options', () => {
        it('resets the device id when resetDeviceID is true', () => {
            const initialDeviceId = instance.get_property('$device_id')

            instance.reset({ resetDeviceID: true })

            expect(instance.get_property('$device_id')).not.toEqual(initialDeviceId)
        })

        it('preserves the device id when resetDeviceID is false', () => {
            const initialDeviceId = instance.get_property('$device_id')

            instance.reset({ resetDeviceID: false })

            expect(instance.get_property('$device_id')).toEqual(initialDeviceId)
        })

        it.each([null, undefined, ''])('generates an anonymous identity when distinctID is %j', (distinctID) => {
            const initialDistinctId = instance.get_distinct_id()
            const initialDeviceId = instance.get_property('$device_id')

            instance.reset({ bootstrap: { distinctID, isIdentifiedID: true } })

            expect(instance.get_distinct_id()).toEqual(expect.any(String))
            expect(instance.get_distinct_id()).not.toBe(initialDistinctId)
            expect(instance.get_property('$device_id')).toBe(initialDeviceId)
            expect(instance.persistence!.get_property(USER_STATE)).toBe('anonymous')
        })

        it('applies a custom anonymous distinct ID and preserves the device ID', () => {
            const initialDeviceId = instance.get_property('$device_id')

            instance.reset({ bootstrap: { distinctID: 'custom-anon-id', isIdentifiedID: false } })

            expect(instance.get_distinct_id()).toEqual('custom-anon-id')
            expect(instance.get_property('$device_id')).toEqual(initialDeviceId)
            expect(instance.persistence!.get_property(USER_STATE)).toEqual('anonymous')
        })

        it('applies a custom identified distinct ID and preserves the device ID', () => {
            const initialDeviceId = instance.get_property('$device_id')

            instance.reset({ bootstrap: { distinctID: 'user@example.com', isIdentifiedID: true } })

            expect(instance.get_distinct_id()).toEqual('user@example.com')
            expect(instance.get_property('$device_id')).toEqual(initialDeviceId)
            expect(instance.persistence!.get_property(USER_STATE)).toEqual('identified')
        })

        it('resets the device ID when combined with bootstrap options', () => {
            const initialDeviceId = instance.get_property('$device_id')

            instance.reset({
                resetDeviceID: true,
                bootstrap: { distinctID: 'custom-anon-id', isIdentifiedID: false },
            })

            expect(instance.get_distinct_id()).toEqual('custom-anon-id')
            expect(instance.get_property('$device_id')).not.toEqual(initialDeviceId)
            expect(instance.get_property('$device_id')).not.toEqual('custom-anon-id')
        })

        it('applies bootstrapped feature flags and payloads', () => {
            // Keep the asynchronous flags reload from racing this synchronous bootstrap assertion on slower CI workers.
            vi.spyOn(instance, 'reloadFeatureFlags').mockImplementation(() => {})

            instance.reset({
                bootstrap: {
                    featureFlags: {
                        'active-flag': true,
                        'variant-flag': 'control',
                        'false-payload-flag': true,
                        'zero-payload-flag': true,
                        'empty-payload-flag': true,
                        'inactive-flag': false,
                    },
                    featureFlagPayloads: {
                        'active-flag': { key: 'value' },
                        'false-payload-flag': false,
                        'zero-payload-flag': 0,
                        'empty-payload-flag': '',
                        'inactive-flag': { should: 'not appear' },
                    },
                },
            })

            expect(instance.featureFlags.getFlags()).toEqual([
                'active-flag',
                'variant-flag',
                'false-payload-flag',
                'zero-payload-flag',
                'empty-payload-flag',
                'inactive-flag',
            ])
            expect(instance.featureFlags.getFlagVariants()).toEqual({
                'active-flag': true,
                'variant-flag': 'control',
                'false-payload-flag': true,
                'zero-payload-flag': true,
                'empty-payload-flag': true,
                'inactive-flag': false,
            })
            expect(instance.featureFlags.getFeatureFlagPayload('active-flag')).toEqual({ key: 'value' })
            expect(instance.featureFlags.getFeatureFlagPayload('false-payload-flag')).toBe(false)
            expect(instance.featureFlags.getFeatureFlagPayload('zero-payload-flag')).toBe(0)
            expect(instance.featureFlags.getFeatureFlagPayload('empty-payload-flag')).toBe('')
            expect(instance.featureFlags.getFeatureFlagPayload('inactive-flag')).toEqual(undefined)
        })

        it('restores init bootstrap metadata on a later plain reset', async () => {
            instance = await createPosthogInstance(uuidv7(), {
                api_host: 'https://test.com',
                token: 'testtoken',
                bootstrap: { featureFlags: { 'init-flag': true } },
            })
            instance.reset({ bootstrap: { featureFlags: { 'reset-flag': true } } })

            instance.reset()

            expect(instance.config.bootstrap).toEqual({ featureFlags: { 'init-flag': true } })
            expect(instance.featureFlags.getFlags()).toEqual([])
        })

        it.each([null, undefined])('ignores an absent bootstrap session ID: %j', (sessionID) => {
            const setBootstrapSessionId = vi.spyOn(instance.sessionManager!, 'setBootstrapSessionId')

            instance.reset({ bootstrap: { sessionID } })

            expect(setBootstrapSessionId).not.toHaveBeenCalled()
        })

        it('logs an invalid bootstrap session ID but still resets', () => {
            const initialDistinctId = instance.get_distinct_id()

            mockLogger.error.mockClear()
            expect(() => instance.reset({ bootstrap: { sessionID: 'invalid-session-id' } })).not.toThrow()
            expect(mockLogger.error).toHaveBeenCalledWith('Invalid sessionID in bootstrap', expect.any(Error))

            expect(instance.get_distinct_id()).not.toEqual(initialDistinctId)
            expect(instance.config.bootstrap).toEqual({})
        })

        it('logs a future bootstrap session ID but still resets', () => {
            const initialDistinctId = instance.get_distinct_id()
            const futureTimestampHex = (Date.now() + 23 * 60 * 60 * 1000).toString(16).padStart(12, '0')
            const futureSessionID = `${futureTimestampHex.slice(0, 8)}-${futureTimestampHex.slice(
                8
            )}-7000-8000-000000000000`

            mockLogger.error.mockClear()
            expect(() => instance.reset({ bootstrap: { sessionID: futureSessionID } })).not.toThrow()
            expect(mockLogger.error).toHaveBeenCalledWith('Bootstrap sessionID cannot be in the future')

            expect(instance.get_distinct_id()).not.toEqual(initialDistinctId)
            expect(instance.config.bootstrap).toEqual({})
        })

        it('applies a bootstrapped session ID and rotates the window', () => {
            const initialIds = instance.sessionManager!.checkAndGetSessionAndWindowId()
            const onSessionId = vi.fn()
            instance.onSessionId(onSessionId)
            onSessionId.mockClear()
            const sessionID = uuidv7()

            instance.reset({ bootstrap: { sessionID } })

            const nextIds = instance.sessionManager!.checkAndGetSessionAndWindowId()
            expect(nextIds.sessionId).toEqual(sessionID)
            expect(nextIds.windowId).not.toEqual(initialIds.windowId)
            expect(onSessionId).toHaveBeenCalledWith(sessionID, nextIds.windowId, {
                noSessionId: true,
                activityTimeout: false,
                sessionPastMaximumLength: false,
                crossTabAdoption: false,
            })
        })

        it('does not apply a bootstrapped distinct ID in on-reject cookieless mode', async () => {
            instance = await createPosthogInstance(uuidv7(), {
                api_host: 'https://test.com',
                token: 'testtoken',
                cookieless_mode: 'on_reject',
                opt_out_capturing_by_default: true,
            })

            instance.reset({ bootstrap: { distinctID: 'custom-anon-id' } })

            expect(instance.get_distinct_id()).not.toEqual('custom-anon-id')
        })

        it('does not replace the cookieless sentinel with a bootstrapped distinct ID', async () => {
            instance = await createPosthogInstance(uuidv7(), {
                api_host: 'https://test.com',
                token: 'testtoken',
                cookieless_mode: 'always',
            })

            instance.reset({ bootstrap: { distinctID: 'custom-anon-id' } })

            expect(instance.get_distinct_id()).toEqual(COOKIELESS_SENTINEL_VALUE)
        })
    })

    describe('PageViewManager session seeding on same-tab reload', () => {
        const reloadIntoSameSession = async (persistenceName: string, events2: any[]) => {
            const events1: any[] = []
            const ph1 = await createPosthogInstance(uuidv7(), {
                api_host: 'https://test.com',
                persistence: 'localStorage',
                persistence_name: persistenceName,
                capture_pageview: false,
                before_send: (e) => {
                    if (e) events1.push(e)
                    return null
                },
            })
            ph1.capture('$pageview')
            const s1 = events1[0].properties.$session_id
            expect(s1).toBeTruthy()

            // Simulate same-tab reload: beforeunload clears primary_window_exists while keeping window_id
            window.dispatchEvent(new Event('beforeunload'))
            ph1.sessionManager?.destroy()
            ph1.pageViewManager?.destroy()

            const ph2 = await createPosthogInstance(uuidv7(), {
                api_host: 'https://test.com',
                persistence: 'localStorage',
                persistence_name: persistenceName,
                capture_pageview: false,
                before_send: (e) => {
                    if (e) events2.push(e)
                    return null
                },
            })
            // Resuming s1 + windowId with valuesChanged === false does not fire onSessionId;
            // _calculateEventProperties must seed PageViewManager._lastSessionId via doPageView(..., sessionId).
            ph2.capture('$pageview')
            expect(events2[0].properties.$session_id).toBe(s1)
            expect(events2[0].properties.$pageview_id).toBeTruthy()
            return { ph2, s1 }
        }

        it('clears previous pageview context on reset() immediately after reload ($pageview and custom event)', async () => {
            const events2: any[] = []
            const { ph2, s1 } = await reloadIntoSameSession(uuidv7(), events2)
            try {
                ph2.reset()
                ph2.capture('post_reset_custom')
                expect(events2[1].properties.$session_id).not.toBe(s1)
                expect(events2[1].properties.$pageview_id).toBeUndefined()

                ph2.capture('$pageview')
                expect(events2[2].properties.$session_id).not.toBe(s1)
                expect(events2[2].properties.$prev_pageview_id).toBeUndefined()
                expect(events2[2].properties.$prev_pageview_pathname).toBeUndefined()
            } finally {
                ph2.sessionManager?.destroy()
                ph2.pageViewManager?.destroy()
            }
        })

        it('clears previous pageview context on forcedIdleReset immediately after reload', async () => {
            vi.useFakeTimers()
            try {
                vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
                const events2: any[] = []
                const { ph2, s1 } = await reloadIntoSameSession(uuidv7(), events2)
                try {
                    vi.advanceTimersByTime(2 * 60 * 60 * 1000)
                    ph2.capture('$pageview')
                    expect(events2[1].properties.$session_id).not.toBe(s1)
                    expect(events2[1].properties.$prev_pageview_id).toBeUndefined()
                    expect(events2[1].properties.$prev_pageview_pathname).toBeUndefined()
                } finally {
                    ph2.sessionManager?.destroy()
                    ph2.pageViewManager?.destroy()
                }
            } finally {
                vi.useRealTimers()
            }
        })
    })
})
