import type { PostHog } from '../posthog-core'
import { createPosthogInstance } from './helpers/posthog-instance'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'

describe('getAnonymousId()', () => {
    let instance: PostHog

    beforeEach(async () => {
        instance = await createPosthogInstance(uuidv7(), { before_send: (cr) => cr })
    })

    it('returns the persisted device id', () => {
        const anonymousId = instance.getAnonymousId()

        expect(anonymousId).not.toEqual('')
        expect(anonymousId).toEqual(instance.get_property('$device_id'))
    })

    it('stays the same after identify, while the distinct id changes', () => {
        const anonymousId = instance.getAnonymousId()

        instance.identify('user-123')

        expect(instance.getAnonymousId()).toEqual(anonymousId)
        expect(instance.get_distinct_id()).toEqual('user-123')
    })

    it('rotates when reset regenerates the device id', () => {
        const anonymousId = instance.getAnonymousId()

        instance.reset({ resetDeviceID: true })

        expect(instance.getAnonymousId()).not.toEqual('')
        expect(instance.getAnonymousId()).not.toEqual(anonymousId)
    })

    it('is preserved by a reset that keeps the device id', () => {
        const anonymousId = instance.getAnonymousId()

        instance.reset()

        expect(instance.getAnonymousId()).toEqual(anonymousId)
    })

    it('returns an empty string when there is no anonymous id', async () => {
        const cookielessInstance = await createPosthogInstance(uuidv7(), {
            before_send: (cr) => cr,
            cookieless_mode: 'always',
        })

        expect(cookielessInstance.getAnonymousId()).toEqual('')
    })
})
