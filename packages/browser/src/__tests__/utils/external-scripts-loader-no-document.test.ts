// @vitest-environment node
import { RequestRouter } from '../../utils/request-router'
import { assignableWindow } from '../../utils/globals'
import { PostHog } from '../../posthog-core'
import '../../entrypoints/external-scripts-loader'

describe('external-scripts-loader without a document', () => {
    it('calls back with an error instead of waiting for a body that never comes', () => {
        expect(typeof document).toBe('undefined')
        const posthog = { config: { api_host: 'https://us.posthog.com' }, version: '1.0.0' } as PostHog
        posthog.requestRouter = new RequestRouter(posthog)
        const callback = vi.fn()

        assignableWindow.__PosthogExtensions__.loadExternalDependency(posthog, 'metrics', callback)

        expect(callback).toHaveBeenCalledWith('document not found')
    })
})
