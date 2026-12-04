import { getQueryParam, formDataToQuery, maskQueryParams } from '@posthog/browser-common/utils/request-utils'
import { isMatchingRegex } from '@posthog/browser-common/utils/regex-utils'

describe('request utils', () => {
    describe('_HTTPBuildQuery', () => {
        const exampleFormData = new FormData()
        exampleFormData.append('x', 'y')
        exampleFormData.append('a', 'b')
        exampleFormData.append('undefined', 'c')
        exampleFormData.append('undefined', undefined)
        test.each([
            ['builds query string', { x: 'y', a: 'b' }, 'x=y&a=b'],
            ['skips undefined values', { x: 'y', a: undefined }, 'x=y'],
            ['skips undefined keys', { x: 'y', a: 'b', undefined: 'c' }, 'x=y&a=b'],
            ['handles empty form data', new FormData(), ''],
            ['handles form data', exampleFormData, 'x=y&a=b'],
        ])('%s', (_name, formData, expected) => {
            expect(formDataToQuery(formData)).toEqual(expected)
        })
    })

    describe('getQueryParam', () => {
        test.each([
            ['gets query param', '?name=something', 'name', 'something'],
            [
                'gets first query param when multiple matches',
                '?name=something&name=another&name=third',
                'name',
                'something',
            ],
            ['gets query param where there is no key in the URL', '?=something', 'name', ''],
            ['gets query param where there is no value in the URL', '?name=', 'name', ''],
            ['gets query param where there is no value or = in the URL', '?name', 'name', ''],
            ['ignores params after the hash', '?name=something#hash?invalid=here', 'invalid', ''],
            ['ignores params after the hash even with no valid query params', '#hash?invalid=here', 'invalid', ''],
            ['decodes query param spaces', '?name=something%20encoded', 'name', 'something encoded'],
            ['decodes query param ampersand', '?name=something%26encoded', 'name', 'something&encoded'],
            ['decodes query param with +', '?name=something+encoded', 'name', 'something encoded'],
            ['keeps an encoded + (%2B) as a literal +', '?utm_term=c%2B%2B', 'utm_term', 'c++'],
            ['decodes + as a space and %2B as + in the same value', '?q=a+%2B+b', 'q', 'a + b'],
            ['keeps = characters in the value', '?utm_content=YWJj==', 'utm_content', 'YWJj=='],
            ['keeps an encoded = (%3D) in the value', '?name=a%3Db', 'name', 'a=b'],
            ['ignores invalid encoding', '?name=something%2Gencoded', 'name', 'something%2Gencoded'],
            ['gets query param with trailing slash', '/?name=something', 'name', 'something'],
            ['gets first query param with multiple params', '/?name=something&test=123', 'name', 'something'],
            ['gets second query param with multiple params', '/?name=something&test=123', 'test', '123'],
            ['gets param when no match', '', 'name', ''],
            ['gets param when no match with trailing slash', '/', 'name', ''],
            ['gets param when no match and there are params', '/?test=123', 'name', ''],
            ['gets param when no match and there are params with trailing slash', '/?test=123', 'name', ''],
            ['gets param when we have duplicate question marks', '??test=123', 'test', '123'],
            ['gets trailing param when we have duplicate question marks', '??test=123&name=john', 'name', 'john'],
        ])('%s', (_name, url, param, expected) => {
            expect(getQueryParam(`https://example.com${url}`, param)).toEqual(expected)
        })
    })

    describe('maskQueryParams', () => {
        test.each([
            [
                'passes through when no params to mask',
                'https://www.example.com/?query=1#hash',
                [],
                'https://www.example.com/?query=1#hash',
            ],
            ['passes through empty string', '', [], ''],
            [
                'masks a query param',
                'https://www.example.com/?query=1#hash',
                ['query'],
                'https://www.example.com/?query=<masked>#hash',
            ],
            [
                'masks a query param with no value',
                'https://www.example.com/?query=#hash',
                ['query'],
                'https://www.example.com/?query=<masked>#hash',
            ],
            [
                'masks a query param with no value or equals',
                'https://www.example.com/?query#hash',
                ['query'],
                'https://www.example.com/?query=<masked>#hash',
            ],
            [
                'masks a query param multiple times',
                'https://www.example.com/?query=1&query=2',
                ['query'],
                'https://www.example.com/?query=<masked>&query=<masked>',
            ],
            [
                'does not mask other query params',
                'https://www.example.com/?query=1&other=2#hash',
                ['query'],
                'https://www.example.com/?query=<masked>&other=2#hash',
            ],
            [
                'does not mask in the pathname',
                'https://www.example.com/query=1/?query=1#hash',
                ['query'],
                'https://www.example.com/query=1/?query=<masked>#hash',
            ],
            [
                'does not modify malformed query params',
                'https://www.example.com/?other%=%',
                ['query'],
                'https://www.example.com/?other%=%',
            ],
            [
                'does not mask in the hash',
                'https://www.example.com/?foo=1#query=2',
                ['query'],
                'https://www.example.com/?foo=1#query=2',
            ],
            [
                "does not add a hash when there isn't one",
                'https://www.example.com/?foo=1',
                ['query'],
                'https://www.example.com/?foo=1',
            ],
            [
                "does not add a query when there isn't one",
                'https://www.example.com',
                ['query'],
                'https://www.example.com',
            ],
            ['works without domain too', 'pathname/?query=1#hash', ['query'], 'pathname/?query=<masked>#hash'],
            [
                'can mask multiple query params',
                'pathname/?gclid=1&fbclid=2',
                ['gclid', 'fbclid'],
                'pathname/?gclid=<masked>&fbclid=<masked>',
            ],
            [
                'keeps a question mark inside a query value',
                'https://www.example.com/?next=/cart?step=2&query=1&utm_source=newsletter',
                ['query'],
                'https://www.example.com/?next=/cart?step=2&query=<masked>&utm_source=newsletter',
            ],
            [
                'masks a query param that follows a nested question mark',
                'https://www.example.com/?next=/cart?query=1&other=2',
                ['query'],
                'https://www.example.com/?next=/cart?query=<masked>&other=2',
            ],
            [
                'masks the whole value of a listed param that contains a question mark',
                'https://www.example.com/?query=https://y.com/cb?code=1&other=2',
                ['query'],
                'https://www.example.com/?query=<masked>&other=2',
            ],
            [
                'masks a sensitive suffix without an equals sign',
                'https://www.example.com/?gclid=public?SECRET&other=2',
                ['gclid'],
                'https://www.example.com/?gclid=<masked>&other=2',
            ],
            [
                'masks the whole value after a nested listed param',
                'https://www.example.com/?next=/cart?query=public?SECRET?code=1&other=2',
                ['query'],
                'https://www.example.com/?next=/cart?query=<masked>&other=2',
            ],
            [
                'keeps a hash that contains another #',
                'https://www.example.com/?query=1#/route#section',
                ['query'],
                'https://www.example.com/?query=<masked>#/route#section',
            ],
            [
                'masks percent-encoded query param keys',
                'https://www.example.com/callback?access%5Ftoken=secret&%61ccess_token=secret2&safe=1',
                ['access_token'],
                'https://www.example.com/callback?access%5Ftoken=<masked>&%61ccess_token=<masked>&safe=1',
            ],
            [
                'masks plus-encoded query param keys',
                'https://www.example.com/callback?user+email=person@example.com&safe=1',
                ['user email'],
                'https://www.example.com/callback?user+email=<masked>&safe=1',
            ],
        ])('%s', (_name, url, params, expected) => {
            expect(maskQueryParams(url, params, '<masked>')).toEqual(expected)
        })
    })

    describe('isUrlMatchingRegex', () => {
        test.each([
            ['match query params', 'https://example.com?name=something', '(\\?|\\&)(name.*)\\=([^&]+)', true],
            [
                'match query params with trailing slash',
                'https://example.com/?name=something',
                '(\\?|\\&)(name.*)\\=([^&]+)',
                true,
            ],
            ['match subdomain wildcard', 'https://app.example.com', '(.*.)?example.com', true],
            ['match route wildcard', 'https://example.com/something/test', 'example.com/(.*.)/test', true],
            ['match domain', 'https://example.com', 'example.com', true],
            ['match domain with protocol', 'https://example.com', 'https://example.com', true],
            ['match domain with protocol and wildcard', 'https://example.com', 'https://(.*.)?example.com', true],
            ['does not match query params', 'https://example.com', '(\\?|\\&)(name.*)\\=([^&]+)', false],
            ['does not match route', 'https://example.com', 'example.com/test', false],
            ['does not match domain', 'https://example.com', 'anotherone.com', false],
        ])('%s', (_name, url, regex, expected) => {
            expect(isMatchingRegex(url, regex)).toEqual(expected)
        })
    })
})
