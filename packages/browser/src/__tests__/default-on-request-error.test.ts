import { mockLogger } from './helpers/mock-logger'
import { defaultConfig } from '../posthog-core'

describe('default on_request_error', () => {
    beforeEach(() => {
        mockLogger.warn.mockClear()
        mockLogger.error.mockClear()
    })

    it('does not log "Bad HTTP status: 0" for a request that got no HTTP response', () => {
        defaultConfig().on_request_error?.({ statusCode: 0, error: new TypeError('Failed to fetch') })

        expect(mockLogger.warn).not.toHaveBeenCalled()
        expect(mockLogger.error).not.toHaveBeenCalled()
    })

    it('keeps logging HTTP errors as errors', () => {
        defaultConfig().on_request_error?.({ statusCode: 502, text: 'Bad Gateway' })

        expect(mockLogger.error).toHaveBeenCalledWith('Bad HTTP status: 502 Bad Gateway')
        expect(mockLogger.warn).not.toHaveBeenCalled()
    })
})
