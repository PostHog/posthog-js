import { isUrlInHeatmapAllowlist } from '../../utils/heatmap-url-allowlist'

describe('isUrlInHeatmapAllowlist', () => {
    it.each([
        ['https://example.com/pricing', 'https://example.com/pricing', true],
        ['https://example.com/pricing/', 'https://example.com/pricing', false],
        ['https://example.com/pricing?utm_source=x', 'https://example.com/pricing', false],
        ['https://example.com/pricing#top', 'https://example.com/pricing', false],
        ['https://example.com/Pricing', 'https://example.com/pricing', false],
        ['https://example.com/pricing', 'https://example.com/pricing/more', false],
        ['https://example.com/docs/', 'https://example.com/docs/*', true],
        ['https://example.com/docs/setup', 'https://example.com/docs/*', true],
        ['https://example.com/docs', 'https://example.com/docs/*', false],
        ['https://example.com/docs/a/b?x=1#y', 'https://example.com/docs/*', true],
        ['https://app.example.com/docs/a', 'https://*.example.com/docs/*', true],
        ['https://example.com/docs/a', 'https://*.example.com/docs/*', false],
        ['https://example.com/a/x/b/y', 'https://example.com/*/x/*/y', true],
        ['https://example.com/a/y/b/x', 'https://example.com/*/x/*/y', false],
        ['https://example.com/ab', 'https://example.com/*ab*b', false],
        ['https://example.com/product/42/reviews', '*/product/*/reviews', true],
        ['https://example.com/anything', '*', true],
        ['', '*', true],
        ['https://example.com/a', 'https://example.com/**', true],
        ['a', 'a*a', false],
        ['aa', 'a*a', true],
        ['aba', 'a*b*a', true],
        ['aab', 'a*b*a', false],
        ['https://example.com/p.html', 'https://example.com/p.html', true],
        ['https://example.com/pxhtml', 'https://example.com/p.html', false],
        ['https://exampleXcom/a', 'https://example.com/a', false],
        ['https://example.com/(a)+[b]', 'https://example.com/(a)+[b]', true],
        ['https://example.com/?utm_source=<masked>', 'https://example.com/?utm_source=*', true],
    ])('url %p with pattern %p matches: %p', (url, pattern, expected) => {
        expect(isUrlInHeatmapAllowlist(url, [pattern])).toBe(expected)
    })

    it('rejects a long url against repeated wildcards without backtracking', () => {
        const url = `https://example.com/${'a'.repeat(5000)}`
        const pattern = `https://example.com/${'*a'.repeat(12)}b`

        expect(isUrlInHeatmapAllowlist(url, [pattern])).toBe(false)
    })

    const allowlist = ['https://example.com/pricing', 'https://example.com/docs/*']

    it.each([
        ['https://example.com/pricing', allowlist, true],
        ['https://example.com/docs/getting-started', allowlist, true],
        ['https://example.com/blog', allowlist, false],
        ['https://example.com/pricing', [], false],
    ])('url %p with allowlist %p is allowed: %p', (url, allowlist, expected) => {
        expect(isUrlInHeatmapAllowlist(url, allowlist)).toBe(expected)
    })
})
