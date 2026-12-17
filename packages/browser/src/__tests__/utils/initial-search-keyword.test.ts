import { getInitialPersonPropsFromInfo } from '@posthog/browser-common/utils/event-utils'
import * as globals from '@posthog/browser-common/utils/globals'

describe('getInitialPersonPropsFromInfo search keyword', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('reads the keyword from the stored referrer, not the current page referrer', () => {
        // the person landed from a Bing search on an earlier page; this page was reached by an internal link
        vi.spyOn(globals, 'document', 'get').mockReturnValue({
            referrer: 'https://www.example.com/pricing',
        } as unknown as Document)

        const props = getInitialPersonPropsFromInfo({
            r: 'https://www.bing.com/search?q=posthog',
            u: 'https://www.example.com/',
        })

        expect(props['$initial_search_engine']).toBe('bing')
        expect(props['$initial_ph_keyword']).toBe('posthog')
    })

    it('does not take the keyword of a later search visit', () => {
        vi.spyOn(globals, 'document', 'get').mockReturnValue({
            referrer: 'https://www.bing.com/search?q=second+visit',
        } as unknown as Document)

        const props = getInitialPersonPropsFromInfo({
            r: 'https://www.bing.com/search?q=first+visit',
            u: 'https://www.example.com/',
        })

        expect(props['$initial_ph_keyword']).toBe('first visit')
    })
})
