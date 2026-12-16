import { getSearchInfo } from '@posthog/browser-common/utils/event-utils'
import * as globals from '@posthog/browser-common/utils/globals'

describe('getSearchInfo', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    const withReferrer = (referrer: string) =>
        vi.spyOn(globals, 'document', 'get').mockReturnValue({ referrer } as unknown as Document)

    it.each([
        ['https://www.google.com/search?q=bar', 'google'],
        ['https://www.google.co.uk/', 'google'],
        ['https://www.bing.com/search?q=bar', 'bing'],
        ['https://search.yahoo.com/search?p=bar', 'yahoo'],
        ['https://duckduckgo.com/', 'duckduckgo'],
    ])('detects %s as %s', (referrer, engine) => {
        withReferrer(referrer)
        expect(getSearchInfo()['$search_engine']).toBe(engine)
    })

    it.each([
        'https://github.com/google/zx',
        'https://www.reddit.com/r/bing.com/',
        'https://example.com/?ref=yahoo.com',
        'https://example.com/blog/duckduckgo.com-review',
        'https://notgoogle.io/',
    ])('does not detect a search engine from the path or query of %s', (referrer) => {
        withReferrer(referrer)
        expect(getSearchInfo()['$search_engine']).toBeUndefined()
    })
})
