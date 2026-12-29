import { expect } from 'vitest'
import { NetworkRecordOptions } from '../../../../types'
import { isHostOnDenyList } from '@posthog/browser-common/replay/denylist'

describe('network host denylist', () => {
    const testCases = [
        { url: 'https://www.google.com', denyList: ['.google.com'], isDenied: true, expectedHost: 'www.google.com' },
        {
            url: 'https://www.google.com',
            denyList: ['.ask.jeeves.com'],
            isDenied: false,
            expectedHost: 'www.google.com',
        },
        { url: 'google.com', denyList: ['.google.com'], isDenied: false, expectedHost: null },
        {
            url: ' https://api.segment.io/v1/t',
            denyList: ['segment.io'],
            isDenied: true,
            expectedHost: 'api.segment.io',
        },
        {
            url: 'https:/api.segment.io/v1/t',
            denyList: ['segment.io'],
            isDenied: true,
            expectedHost: 'api.segment.io',
        },
        {
            url: 'https:api.segment.io/v1/t',
            denyList: ['segment.io'],
            isDenied: true,
            expectedHost: 'api.segment.io',
        },
    ]
    it.each(testCases)(
        '$url when denylist is $denyList should have denied as $isDenied',
        ({ url, denyList, isDenied, expectedHost }) => {
            const { hostname, isHostDenied } = isHostOnDenyList(url, {
                payloadHostDenyList: denyList,
            } as unknown as NetworkRecordOptions)
            expect(hostname).toBe(expectedHost)
            expect(isHostDenied).toBe(isDenied)
        }
    )

    it('never throws on primitive URLs or non-string deny-list entries', () => {
        expect(
            isHostOnDenyList(
                123 as unknown as string,
                {
                    payloadHostDenyList: ['segment.io'],
                } as unknown as NetworkRecordOptions
            )
        ).toEqual({ hostname: null, isHostDenied: false })

        expect(
            isHostOnDenyList('https://api.example.com/v1', {
                payloadHostDenyList: [null, undefined, 123] as unknown as string[],
            } as unknown as NetworkRecordOptions)
        ).toEqual({ hostname: 'api.example.com', isHostDenied: false })
    })
})
