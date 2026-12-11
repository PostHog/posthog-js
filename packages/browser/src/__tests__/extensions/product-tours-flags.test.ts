import { ProductTourManager } from '../../extensions/product-tours/product-tours'
import { createMockPostHog } from '../helpers/posthog-instance'
import { PostHog } from '../../posthog-core'

describe('product tour flag checks', () => {
    const setup = () => {
        const featureFlags = {
            isFeatureEnabled: vi.fn(() => true),
            getFeatureFlag: vi.fn(() => 'test'),
        }
        const manager = new ProductTourManager(
            createMockPostHog({ featureFlags } as unknown as Partial<PostHog>)
        ) as unknown as {
            _isProductToursFeatureFlagEnabled(options: { flagKey?: string; flagVariant?: string }): boolean
        }
        return { featureFlags, manager }
    }

    it.each([
        { flagKey: 'plain-flag', flagVariant: undefined },
        { flagKey: 'product-tour-targeting-x', flagVariant: undefined },
        { flagKey: 'linked-flag', flagVariant: 'test' },
    ])('reads $flagKey with send_event false', ({ flagKey, flagVariant }) => {
        const { featureFlags, manager } = setup()

        expect(manager._isProductToursFeatureFlagEnabled({ flagKey, flagVariant })).toBe(true)

        expect(featureFlags.isFeatureEnabled).toHaveBeenCalledWith(flagKey, { send_event: false })
        for (const [, options] of featureFlags.getFeatureFlag.mock.calls as unknown as [string, unknown][]) {
            expect(options).toEqual({ send_event: false })
        }
    })
})
