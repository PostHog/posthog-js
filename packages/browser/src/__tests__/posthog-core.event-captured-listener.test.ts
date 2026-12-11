import { mockLogger } from './helpers/mock-logger'

import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { defaultPostHog } from './helpers/posthog-instance'

describe('posthog core - eventCaptured listeners', () => {
    it('sends the event and calls the other listeners when one listener throws', () => {
        const posthog = defaultPostHog().init('testtoken', {}, uuidv7())!
        const send = vi.fn()
        Object.assign(posthog, { _send_retriable_request: send, _send_request: send })
        const enqueue = vi.spyOn(posthog._requestQueue!, 'enqueue')
        const error = new Error('listener failed')
        const next = vi.fn()
        posthog.on('eventCaptured', () => {
            throw error
        })
        posthog.on('eventCaptured', next)

        const result = posthog.capture('my event')

        expect(result?.event).toEqual('my event')
        expect(next).toHaveBeenCalledWith(expect.objectContaining({ event: 'my event' }))
        expect(enqueue).toHaveBeenCalledTimes(1)
        expect(mockLogger.critical).toHaveBeenCalledWith(expect.stringContaining('eventCaptured'), error)
    })
})
