import { PostHog } from '../posthog-core'
import Config from '../config'
import { generateProductTours } from '../extensions/product-tours-legacy'
import { createPosthogInstance, createRemoteConfig } from './helpers/posthog-instance'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { assignableWindow } from '../utils/globals'
import {
    LEGACY_PRODUCT_TOURS as PRODUCT_TOURS,
    LEGACY_PRODUCT_TOURS_ACTIVATED as PRODUCT_TOURS_ACTIVATED,
    LEGACY_PRODUCT_TOURS_ACTIVATED_SESSION as PRODUCT_TOURS_ACTIVATED_SESSION,
    LEGACY_PRODUCT_TOURS_ENABLED_SERVER_SIDE as PRODUCT_TOURS_ENABLED_SERVER_SIDE,
} from '../constants'
import type { ProductTour } from '../posthog-product-tours-types'
import { PostHogPersistence } from '../posthog-persistence'
import type { PostHogConfig } from '../types'

describe('deprecated product tours stub', () => {
    const tourRequests = (spy: ReturnType<typeof vi.spyOn>) =>
        spy.mock.calls.filter(([options]: any[]) => String(options?.url).includes('product_tour'))

    const originalExtensions = assignableWindow.__PosthogExtensions__

    afterEach(() => {
        assignableWindow.__PosthogExtensions__ = originalExtensions
        window.localStorage.clear()
        window.sessionStorage.clear()
        vi.restoreAllMocks()
    })

    it('exposes callable no-op methods and fetches nothing even when remote config enables tours', async () => {
        const sendRequest = vi.spyOn(PostHog.prototype, '_send_request')
        const loader = vi.fn()
        assignableWindow.__PosthogExtensions__ = {
            ...assignableWindow.__PosthogExtensions__,
            loadExternalDependency: loader,
        }

        const posthog = await createPosthogInstance(uuidv7(), { disable_product_tours: false }, { productTours: true })
        posthog._onRemoteConfig({ ok: true, config: createRemoteConfig({ productTours: true }) })

        const tours = posthog.productTours!
        expect(tours).toBeDefined()

        const getProductTours = vi.fn()
        const getActiveProductTours = vi.fn()
        tours.getProductTours(getProductTours, true)
        tours.getActiveProductTours(getActiveProductTours)
        expect(getProductTours).toHaveBeenCalledWith([], { isLoaded: true })
        expect(getActiveProductTours).toHaveBeenCalledWith([], { isLoaded: true })

        expect(() => {
            tours.showProductTour('tour-id')
            tours.previewTour({ id: 'tour-id', steps: [] } as unknown as ProductTour)
            tours.dismissProductTour()
            tours.nextStep()
            tours.previousStep()
            tours.resetTour('tour-id')
            tours.resetAllTours()
            tours.cancelPendingTour('tour-id')
            tours.clearCache()
            tours.loadIfEnabled()
        }).not.toThrow()

        expect(tourRequests(sendRequest)).toEqual([])
        expect(loader.mock.calls.filter(([, kind]) => String(kind).includes('tour'))).toEqual([])
        expect(document.querySelector('[class*="product-tour"]')).toBeNull()
    })

    const legacyBlob = () => ({
        distinct_id: 'user-1',
        [PRODUCT_TOURS]: [{ id: 'old-tour' }],
        [PRODUCT_TOURS_ENABLED_SERVER_SIDE]: true,
        [PRODUCT_TOURS_ACTIVATED]: ['old-tour'],
        [PRODUCT_TOURS_ACTIVATED_SESSION]: 'old-session',
    })

    it('clears tour state left by earlier SDK versions during init', async () => {
        const token = uuidv7()
        window.localStorage.setItem(`ph_${token}_posthog`, JSON.stringify(legacyBlob()))
        window.localStorage.setItem('ph_product_tour_shown_old-tour', 'true')
        window.localStorage.setItem('ph_product_tour_completed_old-tour', 'true')
        window.localStorage.setItem('ph_product_tour_dismissed_old-tour', 'true')
        window.localStorage.setItem('ph_last_seen_tour_date_tour', '"2026-01-01T00:00:00.000Z"')
        window.localStorage.setItem('unrelated', 'kept')
        window.sessionStorage.setItem('ph_active_product_tour', '{"tourId":"old-tour","stepIndex":1}')

        const posthog = await createPosthogInstance(token, { persistence: 'localStorage' })

        expect(posthog.persistence!.props.distinct_id).toBe('user-1')
        for (const key of [
            PRODUCT_TOURS,
            PRODUCT_TOURS_ENABLED_SERVER_SIDE,
            PRODUCT_TOURS_ACTIVATED,
            PRODUCT_TOURS_ACTIVATED_SESSION,
        ]) {
            expect(posthog.persistence!.props).not.toHaveProperty(key)
        }
        expect(Object.keys(window.localStorage).filter((key) => key.includes('tour'))).toEqual([])
        expect(window.localStorage.getItem('unrelated')).toBe('kept')
        expect(window.sessionStorage.getItem('ph_active_product_tour')).toBeNull()
    })

    it('keeps a value the caller registers under a former tour key', async () => {
        const token = uuidv7()
        new PostHogPersistence({ token, persistence: 'localStorage' } as PostHogConfig).register({
            [PRODUCT_TOURS]: ['caller-tour'],
        })
        window.localStorage.setItem('ph_product_tour_shown_old-tour', 'true')

        const posthog = await createPosthogInstance(token, { persistence: 'localStorage' })

        expect(posthog.persistence!.properties()).toMatchObject({ [PRODUCT_TOURS]: ['caller-tour'] })
        expect(window.localStorage.getItem('ph_product_tour_shown_old-tour')).toBe('true')
    })

    it.each([
        ['disable_persistence', { disable_persistence: true }],
        ['cookieless_mode always', { cookieless_mode: 'always' as const }],
    ])('does not touch tour storage keys with %s', async (_name, config) => {
        const token = uuidv7()
        window.localStorage.setItem(`ph_${token}_posthog`, JSON.stringify(legacyBlob()))
        window.localStorage.setItem('ph_product_tour_shown_old-tour', 'true')
        const setItem = vi.spyOn(Storage.prototype, 'setItem')
        const removeItem = vi.spyOn(Storage.prototype, 'removeItem')

        await createPosthogInstance(token, { persistence: 'localStorage', ...config })

        const tourKeysTouched = [...setItem.mock.calls, ...removeItem.mock.calls]
            .map(([key]) => key)
            .filter((key) => key.includes('tour'))
        expect(tourKeysTouched).toEqual([])
        expect(window.localStorage.getItem('ph_product_tour_shown_old-tour')).toBe('true')
    })

    it('warns once when a deprecated method is called, and not on init', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const posthog = await createPosthogInstance()
        Config.DEBUG = true
        expect(warn.mock.calls.filter((args) => args.join(' ').includes('productTours'))).toEqual([])

        posthog.productTours!.showProductTour('tour-id')
        posthog.productTours!.resetAllTours()

        expect(warn.mock.calls.filter((args) => args.join(' ').includes('productTours'))).toHaveLength(1)
    })

    it('gives older cores loading the published product-tours bundle a manager with every method', () => {
        const manager = generateProductTours({} as PostHog, true)
        const callback = vi.fn()
        manager.getActiveProductTours(callback)
        expect(callback).toHaveBeenCalledWith([], { isLoaded: true })
        for (const method of [
            'start',
            'stop',
            'showTourById',
            'previewTour',
            'dismissTour',
            'nextStep',
            'previousStep',
            'resetTour',
            'resetAllTours',
            'cancelPendingTour',
        ] as const) {
            expect(() => (manager[method] as (...args: unknown[]) => void)('tour-id')).not.toThrow()
        }
    })
})
