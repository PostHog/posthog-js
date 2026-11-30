import { BrowserClientAdapter } from '../extensions/browser-client'
import { SurveyEventReceiver } from '@posthog/browser-common/survey-event-receiver'
import type { PostHog } from '../posthog-core'
import { SURVEYS_ACTIVATED, SURVEYS_ACTIVATED_SESSION } from '../constants'

it('clears stale activations during synchronous session subscription', () => {
    const props: Record<string, unknown> = { [SURVEYS_ACTIVATED]: ['item'], [SURVEYS_ACTIVATED_SESSION]: 'old' }
    const register = vi.fn((values) => Object.assign(props, values))
    const unregister = vi.fn((key) => delete props[key])
    const instance = {
        persistence: { props, register, unregister, get_property: (key: string) => props[key] },
        onSessionId: (callback: (sessionId: string) => void) => {
            callback('new')
            return () => {}
        },
    } as unknown as PostHog
    const receiver = new SurveyEventReceiver(new BrowserClientAdapter(instance), instance)
    expect(props[SURVEYS_ACTIVATED]).toEqual([])
    expect(props[SURVEYS_ACTIVATED_SESSION]).toBeUndefined()
    receiver.dispose()
})
