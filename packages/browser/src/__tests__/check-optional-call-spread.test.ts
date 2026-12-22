import { findUnsafeOptionalCalls } from '../../scripts/check-optional-call-spread'

describe('optional calls that Chrome 80 to 90 misread', () => {
    it.each(['a?.b(...c,d)', 'a?.(...c,d)', 'a?.b.c(...d,1)', 'a?.b(...c,...d)'])('rejects %s', (code) => {
        expect(findUnsafeOptionalCalls(code)).toEqual([code])
    })

    it.each(['a?.b(...c)', 'a?.b(d,...c)', 'a.b(...c,d)', 'a?.b(c,d)'])('accepts %s', (code) => {
        expect(findUnsafeOptionalCalls(code)).toEqual([])
    })
})
