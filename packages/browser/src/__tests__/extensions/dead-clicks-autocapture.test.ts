import type { Mock as VitestMock } from 'vitest'
import { PostHog } from '../../posthog-core'
import { assignableWindow } from '../../utils/globals'
import { createPosthogInstance } from '../helpers/posthog-instance'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { DeadClicksAutocapture, isDeadClicksEnabledForAutocapture } from '../../extensions/dead-clicks-autocapture'
import { DEAD_CLICKS_ENABLED_SERVER_SIDE } from '../../constants'
import { PostHogConfig, RemoteConfig } from '../../types'
import LazyLoadedDeadClicksAutocapture from '../../entrypoints/dead-clicks-autocapture'

describe('DeadClicksAutocapture', () => {
    let mockStart: VitestMock

    beforeEach(() => {
        mockStart = vi.fn()
        assignableWindow.__PosthogExtensions__ = assignableWindow.__PosthogExtensions__ || {}
        assignableWindow.__PosthogExtensions__.initDeadClicksAutocapture = () => ({
            start: mockStart,
            stop: vi.fn(),
        })
        assignableWindow.__PosthogExtensions__.loadExternalDependency = vi
            .fn()
            .mockImplementation(() => (_ph: PostHog, _name: string, cb: (err?: Error) => void) => {
                cb()
            })
    })

    it('should call initDeadClicksAutocapture if isEnabled is true', async () => {
        await createPosthogInstance(uuidv7(), {
            api_host: 'https://test.com',
            token: 'testtoken',
            autocapture: true,
            capture_dead_clicks: true,
        })

        expect(mockStart).toHaveBeenCalled()
    })

    it('should not call initDeadClicksAutocapture if isEnabled is false', async () => {
        await createPosthogInstance(uuidv7(), {
            api_host: 'https://test.com',
            token: 'testtoken',
            autocapture: true,
            capture_dead_clicks: false,
        })

        expect(mockStart).not.toHaveBeenCalled()
    })

    it('should call loadExternalDependency if script is not already loaded', async () => {
        assignableWindow.__PosthogExtensions__.initDeadClicksAutocapture = undefined

        const mockLoader = assignableWindow.__PosthogExtensions__.loadExternalDependency as VitestMock
        mockLoader.mockClear()

        const instance = await createPosthogInstance(uuidv7(), { capture_dead_clicks: true })
        new DeadClicksAutocapture(instance, () => true).startIfEnabledOrStop()

        expect(mockLoader).toHaveBeenCalledWith(instance, 'dead-clicks-autocapture', expect.any(Function))
    })

    it('should not call loadExternalDependency if script is already loaded', async () => {
        const instance = await createPosthogInstance(uuidv7(), { capture_dead_clicks: true })
        const mockLoader = assignableWindow.__PosthogExtensions__.loadExternalDependency as VitestMock
        mockLoader.mockClear()

        instance.deadClicksAutocapture.startIfEnabledOrStop()

        expect(mockLoader).not.toHaveBeenCalled()
    })

    it('should call lazy loaded stop when stopping', async () => {
        const instance = await createPosthogInstance(uuidv7(), {
            api_host: 'https://test.com',
            token: 'testtoken',
            autocapture: true,
            capture_dead_clicks: true,
        })

        const mockLazyStop = instance.deadClicksAutocapture.lazyLoadedDeadClicksAutocapture?.stop
        instance.deadClicksAutocapture.stop()

        expect(mockLazyStop).toHaveBeenCalled()
        expect(instance.deadClicksAutocapture.lazyLoadedDeadClicksAutocapture).toBeUndefined()
    })

    it('disables dead swipes only for consumers that provide their own capture handler (heatmaps path)', async () => {
        const mockInit = vi.fn().mockReturnValue({ start: mockStart, stop: vi.fn() })
        assignableWindow.__PosthogExtensions__.initDeadClicksAutocapture = mockInit
        const instance = await createPosthogInstance(uuidv7(), { capture_dead_clicks: true })

        mockInit.mockClear()
        new DeadClicksAutocapture(instance, () => true)
        new DeadClicksAutocapture(instance, () => true, vi.fn())

        expect(mockInit.mock.calls[0][1].capture_dead_swipes).toBeUndefined()
        expect(mockInit.mock.calls[1][1].capture_dead_swipes).toBe(false)
    })

    it('should stop dead clicks when remote config disables a previously enabled setting', async () => {
        const instance = await createPosthogInstance(uuidv7(), {
            api_host: 'https://test.com',
            token: 'testtoken',
            autocapture: true,
        })

        instance.persistence?.register({
            [DEAD_CLICKS_ENABLED_SERVER_SIDE]: true,
        })

        const dca = new DeadClicksAutocapture(instance, isDeadClicksEnabledForAutocapture)

        expect(dca.lazyLoadedDeadClicksAutocapture).toBeDefined()
        expect(mockStart).toHaveBeenCalled()

        const mockStop = dca.lazyLoadedDeadClicksAutocapture?.stop as VitestMock

        dca.onRemoteConfig({ ok: true, config: { captureDeadClicks: false } as any })

        expect(mockStop).toHaveBeenCalled()
        expect(dca.lazyLoadedDeadClicksAutocapture).toBeUndefined()
    })

    it('does not throw on consent changes when the lazy bundle has no discardPending', async () => {
        const instance = await createPosthogInstance(uuidv7(), { capture_dead_clicks: true })

        expect(instance.deadClicksAutocapture.lazyLoadedDeadClicksAutocapture?.discardPending).toBeUndefined()
        expect(() => {
            instance.opt_out_capturing()
            instance.opt_in_capturing()
        }).not.toThrow()
    })

    describe('consent transitions', () => {
        beforeEach(() => {
            vi.useFakeTimers()
            assignableWindow.__PosthogExtensions__.initDeadClicksAutocapture = (ph, config) =>
                new LazyLoadedDeadClicksAutocapture(ph, config)
        })

        afterEach(() => {
            vi.useRealTimers()
        })

        // a button, so autocapture captures the click too and its capture() runs before the dead click reports
        let button: HTMLButtonElement
        beforeEach(() => {
            button = document.createElement('button')
            document.body.append(button)
        })
        afterEach(() => {
            button.remove()
        })
        const click = () => button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
        const onReject = { cookieless_mode: 'on_reject' } as const

        it.each([
            [
                'capturing turns off and another tab grants consent again',
                {},
                () => {},
                (ph: PostHog) => {
                    ph.opt_out_capturing()
                    ph.consent.optInOut(true)
                },
            ],
            [
                'a cookieless visitor accepts and another tab rejects again',
                onReject,
                (ph: PostHog) => ph.opt_out_capturing(),
                (ph: PostHog) => {
                    ph.opt_in_capturing()
                    ph.consent.optInOut(false)
                },
            ],
            [
                'a visitor who accepted rejects and another tab grants again',
                onReject,
                (ph: PostHog) => ph.opt_in_capturing(),
                (ph: PostHog) => {
                    ph.opt_out_capturing()
                    ph.consent.optInOut(true)
                },
            ],
            [
                'another tab grants consent to a cookieless visitor',
                onReject,
                (ph: PostHog) => ph.opt_out_capturing(),
                (ph: PostHog) => ph.consent.optInOut(true),
            ],
            [
                'another tab rejects consent for a visitor who accepted',
                onReject,
                (ph: PostHog) => ph.opt_in_capturing(),
                (ph: PostHog) => ph.consent.optInOut(false),
            ],
            [
                'another tab grants consent to a cookieless visitor who then accepts here too',
                onReject,
                (ph: PostHog) => ph.opt_out_capturing(),
                (ph: PostHog) => {
                    ph.consent.optInOut(true)
                    ph.opt_in_capturing()
                },
            ],
            [
                'the visitor resets and another tab grants consent again',
                { opt_out_capturing_by_default: true },
                (ph: PostHog) => ph.opt_in_capturing(),
                (ph: PostHog) => {
                    ph.reset()
                    ph.consent.optInOut(true)
                },
            ],
            [
                'consent is cleared and another tab grants consent again',
                { ...onReject, opt_out_capturing_by_default: true },
                (ph: PostHog) => ph.opt_in_capturing(),
                (ph: PostHog) => {
                    ph.clear_opt_in_out_capturing()
                    ph.consent.optInOut(true)
                },
            ],
            [
                'another tab opts out across a check and grants consent again',
                {},
                () => {},
                (ph: PostHog) => {
                    ph.consent.optInOut(false)
                    vi.advanceTimersByTime(1000)
                    ph.consent.optInOut(true)
                },
            ],
        ])('reports only the click made after %s', async (_, config, setup, transition) => {
            // reset() warns that consent was cleared
            vi.spyOn(console, 'warn').mockImplementation(() => {})
            for (const secondClickDelayMs of [1000, 600]) {
                await expectOnlySecondClickReported(config, setup, transition, secondClickDelayMs)
            }
        })

        it('keeps a pending click when a cookieless visitor rejects again', async () => {
            const beforeSend = vi.fn().mockImplementation((e) => e)
            const instance = await createPosthogInstance(uuidv7(), {
                capture_dead_clicks: true,
                capture_pageview: false,
                before_send: beforeSend,
                ...onReject,
            })
            instance.opt_out_capturing()

            const clickAt = Date.now()
            click()
            vi.advanceTimersByTime(100)
            instance.opt_out_capturing()
            vi.advanceTimersByTime(5000)

            const deadClicks = beforeSend.mock.calls.filter(([e]) => e.event === '$dead_click')
            expect(deadClicks.map(([e]) => e.properties.$dead_click_event_timestamp)).toEqual([clickAt])
        })

        // the 600ms delay puts the second click 700ms after the first, so it also checks that the
        // candidate from before the change does not suppress it as a duplicate. Both delays keep the
        // second click's checks clear of the 2500-2750ms age window that _checkClicks drops
        const expectOnlySecondClickReported = async (
            config: Partial<PostHogConfig>,
            setup: (ph: PostHog) => void,
            transition: (ph: PostHog) => void,
            secondClickDelayMs: number
        ) => {
            const beforeSend = vi.fn().mockImplementation((e) => e)
            const instance = await createPosthogInstance(uuidv7(), {
                capture_dead_clicks: true,
                capture_pageview: false,
                before_send: beforeSend,
                ...config,
            })
            setup(instance)

            click()
            vi.advanceTimersByTime(100)
            transition(instance)
            vi.advanceTimersByTime(secondClickDelayMs)
            const secondClickAt = Date.now()
            click()
            vi.advanceTimersByTime(5000)

            const deadClicks = beforeSend.mock.calls.filter(([e]) => e.event === '$dead_click')
            expect(deadClicks.map(([e]) => e.properties.$dead_click_event_timestamp)).toEqual([secondClickAt])
        }
    })

    describe('config', () => {
        let instance: PostHog

        beforeEach(async () => {
            instance = await createPosthogInstance(uuidv7(), {
                api_host: 'https://test.com',
                token: 'testtoken',
                autocapture: true,
                capture_dead_clicks: true,
            })
        })

        it.each([
            ['enabled when both enabled', true, true, true],
            ['uses client side setting when set to false', true, false, false],
            ['uses client side setting when set to true', false, true, true],
            ['disabled when both disabled', false, false, false],
            ['uses client side setting (disabled) if server side setting is not set', undefined, false, false],
            ['uses client side setting (enabled) if server side setting is not set', undefined, true, true],
            ['is disabled when nothing is set', undefined, undefined, false],
            ['uses server side setting (disabled) if client side setting is not set', false, undefined, false],
            ['uses server side setting (enabled) if client side setting is not set', true, undefined, true],
        ])(
            '%s',
            (_name: string, serverSide: boolean | undefined, clientSide: boolean | undefined, expected: boolean) => {
                instance.persistence?.register({
                    [DEAD_CLICKS_ENABLED_SERVER_SIDE]: serverSide,
                })
                instance.config.capture_dead_clicks = clientSide
                expect(instance.deadClicksAutocapture.isEnabled(instance.deadClicksAutocapture)).toBe(expected)
            }
        )
    })

    describe('onRemoteConfig', () => {
        let instance: PostHog

        beforeEach(async () => {
            instance = await createPosthogInstance(uuidv7(), {
                api_host: 'https://test.com',
                token: 'testtoken',
                autocapture: true,
            })
        })

        it('does not overwrite persistence when called with empty config', () => {
            // Set up existing persisted value
            instance.persistence?.register({
                [DEAD_CLICKS_ENABLED_SERVER_SIDE]: true,
            })

            // Call with empty config (server returned no setting for this feature)
            instance.deadClicksAutocapture.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            // Should NOT have overwritten the existing value
            expect(instance.persistence?.props[DEAD_CLICKS_ENABLED_SERVER_SIDE]).toBe(true)
        })

        it('updates persistence when captureDeadClicks key is present', () => {
            instance.persistence?.register({
                [DEAD_CLICKS_ENABLED_SERVER_SIDE]: true,
            })

            instance.deadClicksAutocapture.onRemoteConfig({
                ok: true,
                config: {
                    captureDeadClicks: false,
                } as RemoteConfig,
            })

            expect(instance.persistence?.props[DEAD_CLICKS_ENABLED_SERVER_SIDE]).toBe(false)
        })
    })
})
