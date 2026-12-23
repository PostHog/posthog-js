/**
 * @vitest-environment jsdom
 */
import React from 'react'
import { render } from '@testing-library/react'
import { posthog as realPostHog } from 'posthog-js'
import { PostHogProvider as PagesPostHogProvider } from '../src/pages/PostHogProvider'
import { getClientPostHog } from '../src/client/getClientPostHog'
import { usePostHog } from '../src/client/hooks'
import type { ClientPostHog } from '../src/index'

describe('getClientPostHog (real posthog-js integration)', () => {
    it('transitions from undefined to the real initialized singleton even when opted out by default', () => {
        expect(realPostHog.__loaded).toBe(false)
        expect(getClientPostHog()).toBeUndefined()

        let hookClient: ClientPostHog | undefined

        function Consumer() {
            hookClient = usePostHog()
            return <div>Ready</div>
        }

        render(
            <PagesPostHogProvider
                projectToken="phc_integration_test_token"
                clientOptions={{
                    api_host: 'https://us.i.posthog.com',
                    opt_out_capturing_by_default: true,
                    disable_external_dependency_loading: true,
                    advanced_disable_flags: true,
                    disable_session_recording: true,
                    disable_surveys: true,
                    autocapture: false,
                    capture_exceptions: false,
                    bootstrap: {
                        distinctID: 'user_integration',
                        featureFlags: { 'integration-flag': 'variant-a' },
                    },
                }}
            >
                <Consumer />
            </PagesPostHogProvider>
        )

        const client = getClientPostHog()
        expect(client).toBe(realPostHog)
        expect(client).toBe(hookClient)
        expect(client?.__loaded).toBe(true)
        expect(client?.has_opted_out_capturing()).toBe(true)
        expect(client?.getFeatureFlagResult('integration-flag', { send_event: false })).toMatchObject({
            key: 'integration-flag',
            enabled: true,
            variant: 'variant-a',
        })
    })
})
