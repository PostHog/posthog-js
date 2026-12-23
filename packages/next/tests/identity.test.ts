import { generateAnonymousId, isNextControlFlowError } from '../src/shared/identity'

const UUIDV7_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('generateAnonymousId', () => {
    it('returns a valid UUIDv7 string', () => {
        const id = generateAnonymousId()
        expect(id).toMatch(UUIDV7_REGEX)
    })

    it('generates unique IDs', () => {
        const ids = new Set(Array.from({ length: 100 }, () => generateAnonymousId()))
        expect(ids.size).toBe(100)
    })
})

describe('isNextControlFlowError', () => {
    it.each([
        'NEXT_NOT_FOUND',
        'NEXT_REDIRECT',
        'NEXT_REDIRECT;replace;/login;307;',
        'NEXT_REDIRECT;push;/dashboard;308;',
        'NEXT_HTTP_ERROR_FALLBACK;404',
        'NEXT_HTTP_ERROR_FALLBACK;403',
        'NEXT_HTTP_ERROR_FALLBACK;401',
        'DYNAMIC_SERVER_USAGE',
        'BAILOUT_TO_CLIENT_SIDE_RENDERING',
    ])('returns true for Next.js control-flow digest %s', (digest) => {
        const error = Object.assign(new Error(digest), { digest })
        expect(isNextControlFlowError(error)).toBe(true)
    })

    it.each([
        'NEXT_REDIRECT_TIMEOUT',
        'NEXT_HTTP_ERROR_FALLBACK_CUSTOM',
        'NEXT_HTTP_ERROR_FALLBACK',
        'NEXT_NOT_FOUND_2',
    ])('returns false for near-match digest %s', (digest) => {
        const error = Object.assign(new Error(digest), { digest })
        expect(isNextControlFlowError(error)).toBe(false)
    })

    it('returns false for non-errors, missing digest, and non-string digest', () => {
        expect(isNextControlFlowError(null)).toBe(false)
        expect(isNextControlFlowError(undefined)).toBe(false)
        expect(isNextControlFlowError('NEXT_NOT_FOUND')).toBe(false)
        expect(isNextControlFlowError(new Error('ordinary'))).toBe(false)
        expect(isNextControlFlowError({ digest: 404 })).toBe(false)
    })

    it('returns false without throwing when reading error.digest throws', () => {
        const error = new Error('lazy digest failure')
        Object.defineProperty(error, 'digest', {
            get() {
                throw new TypeError('digest getter failed')
            },
        })

        expect(isNextControlFlowError(error)).toBe(false)
    })
})
