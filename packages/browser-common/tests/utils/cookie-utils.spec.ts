// @vitest-environment jsdom
import { describe, expect, it, afterEach, vi } from 'vitest'
import { getCookieValue, parseCookieValue } from '../../src/utils/cookie-utils'

describe('cookie-utils', () => {
    afterEach(() => {
        document.cookie = 'ph_test=; max-age=0; path=/'
        document.cookie = 'other_fbc=; max-age=0; path=/'
        document.cookie = '_fbc=; max-age=0; path=/'
        vi.restoreAllMocks()
    })

    describe('parseCookieValue', () => {
        it('returns undefined when rawCookie is undefined and null when empty or absent', () => {
            expect(parseCookieValue(undefined, '_fbc')).toBeUndefined()
            expect(parseCookieValue(null, '_fbc')).toBeNull()
            expect(parseCookieValue('', '_fbc')).toBeNull()
            expect(parseCookieValue('foo=1; bar=2', '_fbc')).toBeNull()
        })

        it('does not match a cookie whose name only ends with the target name', () => {
            expect(parseCookieValue('other_fbc=wrong; _fbp=right', '_fbc')).toBeNull()
            expect(parseCookieValue('other_fbc=wrong; _fbc=right', '_fbc')).toBe('right')
        })

        it('decodes URI-encoded values and returns null on malformed percent-encoding', () => {
            expect(parseCookieValue('a=1; ph_test=%7B%22a%22%3A1%7D', 'ph_test')).toBe('{"a":1}')
            expect(parseCookieValue('bad=%E0%A4%A', 'bad')).toBeNull()
        })
    })

    describe('getCookieValue', () => {
        it('reads and decodes a cookie from document.cookie', () => {
            document.cookie = 'other_fbc=wrong; path=/'
            document.cookie = '_fbc=right; path=/'
            document.cookie = `ph_test=${encodeURIComponent('{"a":1}')}; path=/`

            expect(getCookieValue('_fbc')).toBe('right')
            expect(getCookieValue('ph_test')).toBe('{"a":1}')
            expect(getCookieValue('missing')).toBeNull()
        })

        it('returns null when reading document.cookie throws', () => {
            vi.spyOn(document, 'cookie', 'get').mockImplementation(() => {
                throw new Error('SecurityError')
            })

            expect(getCookieValue('ph_test')).toBeNull()
        })
    })
})
