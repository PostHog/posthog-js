import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  anchoredCCRegex,
  containsAnyCreditCardNumber,
  containsCreditCardNumberInText,
  containsSSNInText,
  passesLuhnCheck,
  removeCreditCardNumbers,
} from './sensitive-values'

describe('sensitive-values', () => {
  describe('Mastercard 2-series (2221-2720)', () => {
    it.each([
      ['canonical 2223 sample', '2223003122003222'],
      ['lower boundary 2221', '2221000000000009'],
      ['prefix 2229', '2229000000000001'],
      ['prefix 2230', '2230000000000008'],
      ['mid-range 2500', '2500000000000001'],
      ['prefix 2700', '2700000000000009'],
      ['prefix 2719', '2719000000000008'],
      ['upper boundary 2720', '2720000000000005'],
    ])('matches valid Luhn Mastercard 2-series (%s: %s)', (_label, card) => {
      expect(passesLuhnCheck(card)).toBe(true)
      expect(anchoredCCRegex.test(card)).toBe(true)
      expect(containsAnyCreditCardNumber(card)).toBe(true)
      expect(containsCreditCardNumberInText(`{"pan":"${card}"}`)).toBe(true)
      expect(removeCreditCardNumbers(`Pay ${card} now`)).toBe('Pay  now')
    })

    it.each([
      ['spaced 2223', '2223 0031 2200 3222'],
      ['hyphenated 2223', '2223-0031-2200-3222'],
      ['spaced lower boundary 2221', '2221 0000 0000 0009'],
      ['spaced upper boundary 2720', '2720 0000 0000 0005'],
    ])('detects grouped Mastercard 2-series (%s)', (_label, formatted) => {
      expect(containsAnyCreditCardNumber(formatted)).toBe(true)
      expect(containsCreditCardNumberInText(`{"pan":"${formatted}"}`)).toBe(true)
      expect(removeCreditCardNumbers(`Card ${formatted} ok`)).toBe('Card  ok')
    })

    it.each([
      ['below lower boundary 2220', '2220000000000000'],
      ['above upper boundary 2721', '2721000000000004'],
      ['too short (15 digits)', '222300312200322'],
    ])('rejects out-of-range or short 2-series prefixes (%s: %s)', (_label, value) => {
      expect(anchoredCCRegex.test(value)).toBe(false)
      expect(containsCreditCardNumberInText(`{"id":"${value}"}`)).toBe(false)
    })

    it('rejects 17-digit 2-series value in anchoredCCRegex', () => {
      expect(anchoredCCRegex.test('22230031220032220')).toBe(false)
    })

    it('rejects valid 2-series prefix that fails Luhn check', () => {
      const badLuhn = '2223003122003221'
      expect(anchoredCCRegex.test(badLuhn)).toBe(true)
      expect(passesLuhnCheck(badLuhn)).toBe(false)
      expect(containsCreditCardNumberInText(`{"pan":"${badLuhn}"}`)).toBe(false)
      expect(removeCreditCardNumbers(`Ref ${badLuhn} ok`)).toBe(`Ref ${badLuhn} ok`)
    })
  })

  describe('containsCreditCardNumberInText', () => {
    it.each([
      ['Visa 16-digit', '{"card":"4242 4242 4242 4242"}'],
      ['Visa 13-digit', '{"card":"4222222222222"}'],
      ['Visa 19-digit compact', '{"card":"4479667352342682672"}'],
      ['Visa 19-digit spaced', '{"card":"4479 6673 5234 2682 672"}'],
      ['Visa 19-digit hyphenated', '{"card":"4479-6673-5234-2682-672"}'],
      ['Mastercard 5-series', '{"card":"5500-0000-0000-0004"}'],
      ['Amex 15-digit', '{"card":"3782 822463 10005"}'],
      ['Discover 16-digit', '{"card":"6011 1111 1111 1117"}'],
      ['next to numeric metadata', '{"note":"card1 4242 4242 4242 4242 3rd floor"}'],
      ['standalone card spanning full string', '4242 4242 4242 4242'],
      ['inner run between identifier-attached digit groups', 'abc123 4242-4242-4242-4242-99abc'],
      ['hyphen-delimited inner run between identifier-attached digits', 'a1-4242-4242-4242-4242-1a'],
      ['hyphen-delimited run directly next to letters', 'a-4242-4242-4242-4242-b'],
      ['underscore-bounded outer digits with delimited inner card', '_1 4242 4242 4242 4242 1_'],
      ['punctuation-delimited runs', '12,4242 4242 4242 4242,34'],
    ])('detects %s in body text', (_label, body) => {
      expect(containsCreditCardNumberInText(body)).toBe(true)
    })

    it.each([
      ['invalid Luhn', '{"id":"4242 4242 4242 4241"}'],
      ['Visa 19-digit invalid Luhn', '{"card":"4479667352342682673"}'],
      ['identifier-attached digits', '{"id":"prefix4242424242424242suffix"}'],
      ['identifier prefix without separator', 'abc4242424242424242'],
      ['identifier suffix without separator', '4242424242424242xyz'],
      ['underscore prefix without separator', '_4242424242424242'],
      ['underscore suffix without separator', '4242424242424242_'],
      ['leading card group attached to identifier', 'abc4242 4242 4242 4242'],
      ['trailing card group attached to identifier', '4242 4242 4242 4242xyz'],
      ['timestamp', '{"createdAt":1760000000008}'],
      ['UUID', '{"optionId":"a2086e30-2564-40d2-b260-074641cd3b89"}'],
    ])('does not flag %s', (_label, body) => {
      expect(containsCreditCardNumberInText(body)).toBe(false)
    })

    it('handles long repeated " 0" inputs in linear time without regex backtracking', () => {
      const repeatedRun = '0' + ' 0'.repeat(50_000)

      expect(containsCreditCardNumberInText(repeatedRun + 'a')).toBe(false)
      expect(containsCreditCardNumberInText(repeatedRun + '!')).toBe(false)
      expect(containsCreditCardNumberInText(repeatedRun + ' 4242 4242 4242 4242')).toBe(true)
    })
  })

  describe('containsSSNInText', () => {
    it.each([
      ['dashed SSN', '{"ssn":"123-45-6789"}'],
      ['undashed SSN', '{"ssn":"123456789"}'],
      ['partial dash SSN', '{"ssn":"123-456789"}'],
      ['ITIN', '{"itin":"912-70-1234"}'],
      ['prefixed label', '{"note":"SSN123-45-6789"}'],
      ['suffixed label', '{"note":"123-45-6789SSN"}'],
    ])('detects %s', (_label, body) => {
      expect(containsSSNInText(body)).toBe(true)
    })

    it.each([
      ['timestamp', '{"createdAt":1760000000008}'],
      ['UUID fragment', '{"optionId":"a2086e30-2564-40d2-b260-074641cd3b89"}'],
      ['identifier-surrounded SSN', '{"id":"prefix123-45-6789suffix"}'],
      ['000 area', '{"ssn":"000-12-3456"}'],
      ['666 area', '{"ssn":"666-12-3456"}'],
      ['00 group', '{"ssn":"123-00-4567"}'],
      ['0000 serial', '{"ssn":"123-45-0000"}'],
    ])('ignores %s', (_label, body) => {
      expect(containsSSNInText(body)).toBe(false)
    })
  })

  it('uses no regex lookbehind for ES5 and older JSC compatibility', () => {
    const source = readFileSync(join(__dirname, 'sensitive-values.ts'), 'utf8')
    expect(source).not.toMatch(/\(\?<[=!]/)
  })
})
