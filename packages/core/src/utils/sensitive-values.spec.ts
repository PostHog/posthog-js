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
  it('finds every number that anchoredCCRegex accepts in a text, for every four-digit prefix', () => {
    for (let prefix = 0; prefix < 10000; prefix++) {
      for (const length of [13, 14, 15, 16, 19]) {
        const withoutCheckDigit = String(prefix)
          .padStart(4, '0')
          .padEnd(length - 1, '0')
        const card = Array.from({ length: 10 }, (_, digit) => withoutCheckDigit + digit).find(passesLuhnCheck)!
        if (anchoredCCRegex.test(card)) {
          expect(containsCreditCardNumberInText(`pan=${card}`), card).toBe(true)
        }
      }
    }
  })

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
      expect(containsAnyCreditCardNumber(badLuhn)).toBe(false)
      expect(containsCreditCardNumberInText(`{"pan":"${badLuhn}"}`)).toBe(false)
      expect(removeCreditCardNumbers(`Ref ${badLuhn} ok`)).toBe(`Ref ${badLuhn} ok`)
    })
  })

  describe('19-digit Visa PANs', () => {
    it.each([
      ['compact', '4479667352342682672'],
      ['spaced', '4479 6673 5234 2682 672'],
      ['hyphenated', '4479-6673-5234-2682-672'],
    ])('detects and removes valid Luhn 19-digit Visa PAN (%s)', (_label, formatted) => {
      const compact = formatted.replace(/[- ]/g, '')
      expect(passesLuhnCheck(compact)).toBe(true)
      expect(anchoredCCRegex.test(compact)).toBe(true)
      expect(containsAnyCreditCardNumber(formatted)).toBe(true)
      expect(containsCreditCardNumberInText(`{"pan":"${formatted}"}`)).toBe(true)
      expect(removeCreditCardNumbers(`Card ${formatted} ok`)).toBe('Card  ok')
    })

    it('preserves Luhn-invalid 19-digit Visa-prefixed number', () => {
      const badLuhn = '4479667352342682673'
      expect(anchoredCCRegex.test(badLuhn)).toBe(true)
      expect(passesLuhnCheck(badLuhn)).toBe(false)
      expect(containsAnyCreditCardNumber(badLuhn)).toBe(false)
      expect(containsCreditCardNumberInText(`{"pan":"${badLuhn}"}`)).toBe(false)
      expect(removeCreditCardNumbers(`Ref ${badLuhn} ok`)).toBe(`Ref ${badLuhn} ok`)
    })

    it('still excludes UUIDs after widening maxCCLength to 19', () => {
      const uuidPath = '/projects/586aea1f-baa4-4111-8111-1118abcdefab/settings'
      expect(removeCreditCardNumbers(uuidPath)).toBe(uuidPath)
    })
  })

  describe('containsAnyCreditCardNumber', () => {
    it.each([
      ['19-digit Visa', '4479667352342682673'],
      ['hyphenated 19-digit Visa', '4479-6673-5234-2682-673'],
      ['spaced 19-digit Visa', '4479 6673 5234 2682 673'],
      ['Mastercard 2-series', '2223003122003221'],
      ['hyphenated Mastercard 2-series', '2223-0031-2200-3221'],
      ['hyphenated 16-digit Visa', '4111-1111-1111-1112'],
      ['compact 16-digit Visa', '4111111111111112'],
      ['>5-group 16-digit Visa', '41-11-11-11-11-11-11-12'],
      ['empty value', ''],
    ])('returns false for Luhn-invalid or non-card values (%s)', (_label, value) => {
      expect(containsAnyCreditCardNumber(value)).toBe(false)
    })

    it.each([
      ['>5-group 16-digit Visa', '41-11-11-11-11-11-11-11'],
      ['compact 19-digit Visa', '4479667352342682672'],
      ['hyphenated 19-digit Visa', '4479-6673-5234-2682-672'],
      ['embedded 19-digit Visa in text', 'Order 4479-6673-5234-2682-672'],
    ])('returns true for Luhn-valid card numbers across groupings (%s)', (_label, value) => {
      expect(containsAnyCreditCardNumber(value)).toBe(true)
    })

    it('still catches Luhn-valid cards split into more than 5 groups that removeCreditCardNumbers skips', () => {
      const manyGroups = '41-11-11-11-11-11-11-11'
      expect(removeCreditCardNumbers(manyGroups)).toBe(manyGroups)
      expect(containsAnyCreditCardNumber(manyGroups)).toBe(true)
    })
  })

  describe('containsCreditCardNumberInText', () => {
    it.each([
      ['Visa 16-digit', '{"card":"4242 4242 4242 4242"}'],
      ['Visa 13-digit', '{"card":"4222222222222"}'],
      ['Mastercard 5-series', '{"card":"5500-0000-0000-0004"}'],
      ['Amex 15-digit', '{"card":"3782 822463 10005"}'],
      ['Discover 16-digit', '{"card":"6011 1111 1111 1117"}'],
      ['next to numeric metadata', '{"note":"card1 4242 4242 4242 4242 3rd floor"}'],
      ['bare card at string boundaries', '4242 4242 4242 4242'],
      ['surrounded by leading and trailing hyphens/spaces', ' - 4242 - 4242 - 4242 - 4242 - '],
      ['after identifier-prefixed digit and space', 'a0 4242 4242 4242 4242'],
      ['before trailing identifier-suffixed group', '4242 4242 4242 4242 1234a'],
      ['after failed identifier-terminated run', '0 4242424242424242a 4242 4242 4242 4242'],
      ['after split alphanumeric groups', '12 34a 56 78, pan 4242 4242 4242 4242'],
      ...['/', ':', '@', '[', '^', '`', '{'].map((d): [string, string] => [
        `delimited by ${d} between identifiers`,
        `a${d}4242424242424242${d}a`,
      ]),
    ])('detects %s in body text', (_label, body) => {
      expect(containsCreditCardNumberInText(body)).toBe(true)
    })

    it.each([
      ['empty text', ''],
      ['single digit', '4'],
      ['spaces and hyphens only', '   ---   '],
      ['invalid Luhn', '{"id":"4242 4242 4242 4241"}'],
      ['identifier-attached digits', '{"id":"prefix4242424242424242suffix"}'],
      ['leading uppercase identifier', 'A4242424242424242'],
      ['leading lowercase identifier', 'z4242424242424242'],
      ['leading underscore identifier', '_4242424242424242'],
      ['leading digit-in-identifier attachment', 'x04242424242424242'],
      ['trailing uppercase identifier', '4242424242424242Z'],
      ['trailing lowercase identifier', '4242424242424242z'],
      ['trailing underscore identifier', '4242424242424242_'],
      ['trailing digit-in-identifier attachment', '42424242424242420x'],
      ['spaced prefix with trailing identifier on last card group', '0 4242 4242 4242 4242a'],
      ['single-digit prefix before identifier-suffixed card digits', '0 4242424242424242a'],
      ['card split across identifier character', '4242 4242a 4242 4242'],
      ['short groups split by letter', '12 34a 56 78'],
      ['tab-separated groups (only space and hyphen join a run)', '4242\t4242\t4242\t4242'],
      ['newline-separated groups', '4242\n4242\n4242\n4242'],
      ['NBSP-separated groups', '4242\u00a04242\u00a04242\u00a04242'],
      ['timestamp', '{"createdAt":1760000000008}'],
      ['UUID', '{"optionId":"a2086e30-2564-40d2-b260-074641cd3b89"}'],
    ])('does not flag %s', (_label, body) => {
      expect(containsCreditCardNumberInText(body)).toBe(false)
    })

    it('handles large repeated space-zero runs without false positives or missed trailing cards', () => {
      const repeatedZeroes = '0' + ' 0'.repeat(50_000)
      expect(containsCreditCardNumberInText(repeatedZeroes)).toBe(false)
      expect(containsCreditCardNumberInText(`${repeatedZeroes}a`)).toBe(false)
      expect(containsCreditCardNumberInText(`${'0' + ' 0'.repeat(25_000)} 4242 4242 4242 4242`)).toBe(true)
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
