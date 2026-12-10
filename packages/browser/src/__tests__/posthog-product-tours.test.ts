import { PostHog } from '../posthog-core'
import { PostHogProductTours } from '../posthog-product-tours'
import { createPosthogInstance, createRemoteConfig } from './helpers/posthog-instance'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { assignableWindow } from '../utils/globals'
import {
    PRODUCT_TOURS,
    PRODUCT_TOURS_ACTIVATED,
    PRODUCT_TOURS_ACTIVATED_SESSION,
    PRODUCT_TOURS_ENABLED_SERVER_SIDE,
} from '../constants'
import type { ProductTour } from '../posthog-product-tours-types'

describe('deprecated product tours stub', () => {
    const tourRequests = (spy: ReturnType<typeof vi.spyOn>) =>
        spy.mock.calls.filter(([options]: any[]) => String(options?.url).includes('product_tour'))

    const originalExtensions = assignableWindow.__PosthogExtensions__

    afterEach(() => {
        assignableWindow.__PosthogExtensions__ = originalExtensions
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

    it('clears tour state persisted by earlier SDK versions', async () => {
        const posthog = await createPosthogInstance()
        posthog.persistence!.register({
            [PRODUCT_TOURS]: [{ id: 'old-tour' }],
            [PRODUCT_TOURS_ENABLED_SERVER_SIDE]: true,
            [PRODUCT_TOURS_ACTIVATED]: ['old-tour'],
            [PRODUCT_TOURS_ACTIVATED_SESSION]: 'old-session',
        })

        new PostHogProductTours(posthog).initialize()

        for (const key of [
            PRODUCT_TOURS,
            PRODUCT_TOURS_ENABLED_SERVER_SIDE,
            PRODUCT_TOURS_ACTIVATED,
            PRODUCT_TOURS_ACTIVATED_SESSION,
        ]) {
            expect(posthog.persistence!.props).not.toHaveProperty(key)
        }
    })
})
