import { isUrlInHeatmapAllowlist, urlMatchesHeatmapAllowlistPattern } from '../../utils/heatmap-url-allowlist'

describe('urlMatchesHeatmapAllowlistPattern', () => {
    it.each([
        ['https://example.com/pricing', 'https://example.com/pricing', true],
        ['https://example.com/pricing/', 'https://example.com/pricing', false],
        ['https://example.com/pricing?utm_source=x', 'https://example.com/pricing', false],
        ['https://example.com/pricing#top', 'https://example.com/pricing', false],
        ['https://example.com/Pricing', 'https://example.com/pricing', false],
        ['https://example.com/pricing', 'https://example.com/pricing/more', false],
        ['https://example.com/docs/', 'https://example.com/docs/*', true],
        ['https://example.com/docs', 'https://example.com/docs/*', false],
        ['https://example.com/docs/a/b?x=1#y', 'https://example.com/docs/*', true],
        ['https://app.example.com/docs/a', 'https://*.example.com/docs/*', true],
        ['https://example.com/docs/a', 'https://*.example.com/docs/*', false],
        ['https://example.com/a/b/c', 'https://example.com/*/b/*', true],
        ['https://example.com/a/c/b/', 'https://example.com/*/b/*', true],
        ['https://example.com/a/c', 'https://example.com/*/b/*', false],
        ['https://example.com/product/42/reviews', '*/product/*/reviews', true],
        ['https://example.com/anything', '*', true],
        ['', '*', true],
        ['a', 'a*a', false],
        ['aa', 'a*a', true],
        ['aba', 'a*b*a', true],
        ['aab', 'a*b*a', false],
        ['https://example.com/p.html', 'https://example.com/p.html', true],
        ['https://example.com/pxhtml', 'https://example.com/p.html', false],
        ['https://example.com/(a)+[b]', 'https://example.com/(a)+[b]', true],
        ['https://example.com/?utm_source=<masked>', 'https://example.com/?utm_source=*', true],
    ])('url %p with pattern %p matches: %p', (url, pattern, expected) => {
        expect(urlMatchesHeatmapAllowlistPattern(url, pattern)).toBe(expected)
    })
})

describe('isUrlInHeatmapAllowlist', () => {
    const allowlist = ['https://example.com/pricing', 'https://example.com/docs/*']

    it.each([
        ['https://example.com/pricing', true],
        ['https://example.com/docs/getting-started', true],
        ['https://example.com/blog', false],
    ])('url %p is allowed: %p', (url, expected) => {
        expect(isUrlInHeatmapAllowlist(url, allowlist)).toBe(expected)
    })

    it('allows nothing when the allowlist is empty', () => {
        expect(isUrlInHeatmapAllowlist('https://example.com/pricing', [])).toBe(false)
    })
})
