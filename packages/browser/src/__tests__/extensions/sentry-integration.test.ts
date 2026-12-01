import { vi } from 'vitest'
import { SESSION_RECORDING_FLUSHED_SIZE } from '../../constants'
import { createEventProcessor } from '../../extensions/sentry-integration'
import { PostHog } from '../../posthog-core'
import { createPosthogInstance } from '../helpers/posthog-instance'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'

describe('sentry integration', () => {
    let posthog: PostHog

    beforeEach(async () => {
        posthog = await createPosthogInstance(uuidv7(), { disable_session_recording: true })
        // a started recorder can still withhold the recording, e.g. below the minimum duration
        vi.spyOn(posthog, 'sessionRecordingStarted').mockReturnValue(true)
    })

    const processEvent = () =>
        createEventProcessor(posthog, { sendExceptionsToPostHog: false })({ level: 'error', exception: {} })

    it('omits the recording URL when no recording was flushed for the session', () => {
        const event = processEvent()

        expect(event.tags['PostHog Person URL']).toBeDefined()
        expect(event.tags).not.toHaveProperty('PostHog Recording URL')
    })

    it('omits the recording URL when the flushed recording belongs to another session', () => {
        posthog.persistence!.set_property(SESSION_RECORDING_FLUSHED_SIZE, { sessionId: 'other-session', size: 100 })

        expect(processEvent().tags).not.toHaveProperty('PostHog Recording URL')
    })

    it('adds the recording URL once a recording was flushed for the current session', () => {
        posthog.persistence!.set_property(SESSION_RECORDING_FLUSHED_SIZE, {
            sessionId: posthog.get_session_id(),
            size: 100,
        })

        expect(processEvent().tags['PostHog Recording URL']).toContain(`/replay/${posthog.get_session_id()}`)
    })
})
