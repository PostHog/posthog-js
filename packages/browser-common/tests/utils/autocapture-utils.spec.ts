import { makeSafeText, shouldCaptureValue, splitClassString } from '../../src/utils/autocapture-utils'

describe('autocapture utils', () => {
    describe('splitClassString', () => {
        it('splits classes on whitespace and trims empty values', () => {
            expect(splitClassString('  foo   bar\n baz  ')).toEqual(['foo', 'bar', 'baz'])
        })

        it('returns an empty array for an empty string', () => {
            expect(splitClassString('')).toEqual([])
        })
    })

    describe('makeSafeText', () => {
        it('normalizes whitespace', () => {
            expect(makeSafeText('  Why\n hello   there  ')).toBe('Why hello there')
        })

        it('removes values that look sensitive', () => {
            expect(makeSafeText('card 4111111111111111 ok')).toBe('card ok')
        })

        it.each([
            ['spaces', 'Pay with 4111 1111 1111 1111 now'],
            ['dashes', 'Pay with 4111-1111-1111-1111 now'],
            ['mixed whitespace', 'Pay with 4111\n1111\t1111\xa01111 now'],
            ['uneven groups', 'Pay with 3782 822463 10005 now'],
        ])('removes a card number grouped by %s', (_grouping, text) => {
            expect(makeSafeText(text)).toBe('Pay with now')
        })

        it('drops text too long to check, even when every word is short', () => {
            expect(makeSafeText('1 '.repeat(50001))).toBe('')
            expect(makeSafeText('1 '.repeat(50000))).toMatch(/^1 1 1/)
        })

        it.each([
            ['Card 4111 1111 1111 1111USD', 'Card USD'],
            ['Visa4111 1111 1111 1111', 'Visa'],
            ['Card:4111 1111 1111 1111', 'Card:'],
            ['Qty 2 4111 1111 1111 1111 now', 'Qty 2 now'],
            ['Ref 400000004 4111 1111 1111 1111 now', 'Ref now'],
            ['Card 4111 1111 1111 1111 12-month plan', 'Card 12-month plan'],
            ['INV-2024 4111 1111 1111 1111 paid', 'INV-2024 paid'],
            ['Card 4111 1111 1111 1111-USD', 'Card -USD'],
            ['Visa-4111 1111 1111 1111', 'Visa-'],
        ])('removes only the card number from %s', (text, expected) => {
            expect(makeSafeText(text)).toBe(expected)
        })

        it.each([
            'Order 4242 4242 4242 4241 shipped',
            'Call 020 7946 0958 today',
            'Seasons 2023 2024 2025 2026',
            '10 20 30 40 50 60 70 80 90 100',
            '2024-01-15 - 2024-02-20',
            '12 45 3 78 41 9 33 100 250 7 18 64 5 2',
        ])('keeps grouped numbers that are not card numbers: %s', (text) => {
            expect(makeSafeText(text)).toBe(text)
        })

        it.each([
            'Order 4479667352342682673',
            'Order 4479-6673-5234-2682-673',
            'Order 4479 6673 5234 2682 673',
            'Order 2223003122003221',
            'Order 2223-0031-2200-3221',
            'Order 4111-1111-1111-1112',
        ])('keeps Luhn-invalid card-shaped IDs in text: %s', (text) => {
            expect(makeSafeText(text)).toBe(text)
        })

        it.each(['Order 4479667352342682672', 'Order 4479-6673-5234-2682-672', 'Order 41-11-11-11-11-11-11-11'])(
            'removes Luhn-valid 19-digit and multi-group card numbers from text: %s',
            (text) => {
                expect(makeSafeText(text)).toBe('Order')
            }
        )

        it.each([
            'order-4111-1111-1111-1111',
            'ref-4111-1111-1111-1111',
            '4111-1111-1111-1111-ref',
            'a-4111-1111-1111-1111-b',
        ])('removes a card number joined to a word by a dash: %s', (text) => {
            expect(makeSafeText(`Paid ${text} today`)).toBe('Paid today')
            expect(shouldCaptureValue(text)).toBe(false)
        })

        it.each([
            ['Tracking 4012 8888 8888 1881', 'Tracking'],
            ['4012 8888 8888 1881 tracking', 'tracking'],
        ])('leaves no edge space after removing a card number from %s', (text, expected) => {
            expect(makeSafeText(text)).toBe(expected)
        })

        it.each(['Pay 4111%201111 1111%201111', '4111%20 1111 1111%201111', 'Pay 4111+1111 1111+1111'])(
            'removes a card number with only some groups URL-encoded: %s',
            (text) => {
                expect(makeSafeText(text)).toBe('')
            }
        )

        it('keeps text with a malformed escape and no card number', () => {
            expect(makeSafeText('Save 50%FF on 2 items')).toBe('Save 50%FF on 2 items')
        })

        it('returns null for nullish input', () => {
            expect(makeSafeText(null)).toBeNull()
            expect(makeSafeText(undefined)).toBeNull()
        })
    })

    describe('shouldCaptureValue', () => {
        it('decodes the valid escapes next to a malformed one', () => {
            expect(shouldCaptureValue('https://ex.com/?card=%FF%204111%201111%201111%201111')).toBe(false)
            expect(shouldCaptureValue('https://ex.com/?q=%FF%20hello')).toBe(true)
        })

        it('decodes a multibyte escape next to a malformed one', () => {
            expect(shouldCaptureValue('/p?c=%FF%C3%A9%204111%201111%201111%201111')).toBe(false)
        })

        it.each([
            ['a narrow no-break space', '4111%E2%80%AF1111%E2%80%AF1111%E2%80%AF1111'],
            ['an ideographic space', '4111%E3%80%801111%E3%80%801111%E3%80%801111'],
        ])('does not capture a card number split by %s escape', (_char, value) => {
            expect(shouldCaptureValue(value)).toBe(false)
        })

        it.each([
            ['one run', '%FF'.repeat(33000)],
            ['many runs', '%FFa'.repeat(24000)],
        ])('does not call decodeURIComponent for malformed escapes in %s', (_shape, value) => {
            const decode = vi.spyOn(globalThis, 'decodeURIComponent')
            try {
                expect(shouldCaptureValue(value)).toBe(true)
                expect(decode).not.toHaveBeenCalled()
            } finally {
                decode.mockRestore()
            }
        })

        it('drops a value too long to check, and still checks one just under the limit', () => {
            expect(shouldCaptureValue('a'.repeat(100001))).toBe(false)
            expect(shouldCaptureValue('a'.repeat(100000))).toBe(true)
            expect(shouldCaptureValue('a'.repeat(99980) + ' 4111 1111 1111 1111')).toBe(false)
        })

        it('keeps checking long network bodies in full', () => {
            expect(shouldCaptureValue('a'.repeat(200000), false)).toBe(true)
            expect(shouldCaptureValue('a'.repeat(200000) + ' 4111 1111 1111 1111', false)).toBe(false)
        })

        it('does not capture likely credit card numbers or SSNs', () => {
            expect(shouldCaptureValue('4111111111111111')).toBe(false)
            expect(shouldCaptureValue('123-45-6789')).toBe(false)
        })

        it('captures Luhn-invalid card-shaped IDs while dropping Luhn-valid cards across all lengths and groupings', () => {
            expect(shouldCaptureValue('4479667352342682673')).toBe(true)
            expect(shouldCaptureValue('4479-6673-5234-2682-673')).toBe(true)
            expect(shouldCaptureValue('4479%2D6673%2D5234%2D2682%2D673')).toBe(true)
            expect(shouldCaptureValue('2223003122003221')).toBe(true)
            expect(shouldCaptureValue('4111-1111-1111-1112')).toBe(true)
            expect(shouldCaptureValue('4111111111111112')).toBe(true)
            expect(shouldCaptureValue('4479667352342682672')).toBe(false)
            expect(shouldCaptureValue('4479%2D6673%2D5234%2D2682%2D672')).toBe(false)
            expect(shouldCaptureValue('41-11-11-11-11-11-11-11')).toBe(false)
        })

        it('detects delimited credit card numbers in network bodies', () => {
            expect(shouldCaptureValue('{"card":"4242 4242 4242 4242"}', false)).toBe(false)
            expect(shouldCaptureValue('{"card":"4242-4242-4242-4242"}', false)).toBe(false)
            expect(shouldCaptureValue('{"card":"4556 617 778 508"}', false)).toBe(false)
            expect(shouldCaptureValue('{"card":"4222222222222"}', false)).toBe(false)
        })

        it('detects credit card numbers next to numeric metadata', () => {
            expect(shouldCaptureValue('{"card":"4242 4242 4242 4242 123"}', false)).toBe(false)
            expect(shouldCaptureValue('{"card":"123 4242 4242 4242 4242"}', false)).toBe(false)
            expect(shouldCaptureValue('{"card":"4242 4242 4242 4242 12345678901234567"}', false)).toBe(false)
        })

        it('does not treat invalid or identifier-like card numbers as sensitive in network bodies', () => {
            expect(shouldCaptureValue('{"id":"4242 4242 4242 4241"}', false)).toBe(true)
            expect(shouldCaptureValue('{"id":"prefix4242424242424242suffix"}', false)).toBe(true)
        })

        it('detects structurally valid, delimited SSNs and ITINs in network bodies', () => {
            expect(shouldCaptureValue('{"ssn":"123-45-6789"}', false)).toBe(false)
            expect(shouldCaptureValue('{"ssn":"123456789"}', false)).toBe(false)
            expect(shouldCaptureValue('{"ssn":"123-456789"}', false)).toBe(false)
            expect(shouldCaptureValue('{"ssn":"12345-6789"}', false)).toBe(false)
            expect(shouldCaptureValue('{"note":"SSN123-45-6789"}', false)).toBe(false)
            expect(shouldCaptureValue('{"note":"123-45-6789SSN"}', false)).toBe(false)
            expect(shouldCaptureValue('{"itin":"912-70-1234"}', false)).toBe(false)
        })

        it('does not treat timestamps, UUID fragments, or invalid SSN groups as sensitive in network bodies', () => {
            expect(shouldCaptureValue('{"version":"1785400913428"}', false)).toBe(true)
            expect(shouldCaptureValue('{"id":"a2086e30-2564-40d2-b260-074641cd3b89"}', false)).toBe(true)
            expect(shouldCaptureValue('{"id":"prefix123-45-6789suffix"}', false)).toBe(true)
            expect(shouldCaptureValue('{"ssn":"000-12-3456"}', false)).toBe(true)
            expect(shouldCaptureValue('{"ssn":"666-12-3456"}', false)).toBe(true)
            expect(shouldCaptureValue('{"ssn":"123-00-4567"}', false)).toBe(true)
            expect(shouldCaptureValue('{"ssn":"123-45-0000"}', false)).toBe(true)
        })

        it('does not capture a value that contains a grouped card number', () => {
            expect(shouldCaptureValue('Card 4111 1111 1111 1111')).toBe(false)
            expect(shouldCaptureValue('10 20 30 40 50 60 70 80 90 100')).toBe(true)
            expect(shouldCaptureValue('/projects/586aea1f-b65f-4074-9103-53342f97dde7/settings')).toBe(true)
            expect(shouldCaptureValue('/projects/586aea1f-baa4-4111-8111-1118abcdefab/settings')).toBe(true)
        })

        it.each([
            'card4111111111111111',
            '4111111111111111x',
            'order_4111111111111111',
            'hello5500000000000004world',
            'PAN4111-1111-1111-1111',
            'card4111-1111-1111-1111s',
            'id_4111-1111-1111-1111_v2',
        ])('does not capture a card number that touches a word: %s', (value) => {
            expect(shouldCaptureValue(value)).toBe(false)
        })

        it.each([
            'https://other.example/pay?c=4242%204242%204242%204242',
            'https://other.example/pay?c=4242%2D4242%2D4242%2D4242',
            'https://other.example/pay?c=4242+4242+4242+4242',
        ])('does not capture a URL-encoded grouped card number: %s', (value) => {
            expect(shouldCaptureValue(value)).toBe(false)
        })

        it('captures a value with a malformed or harmless URL encoding', () => {
            expect(shouldCaptureValue('https://other.example/pay?c=%E0%A4%A')).toBe(true)
            expect(shouldCaptureValue('https://other.example/search?q=red%20shoes%20size%2042')).toBe(true)
        })

        it('does not capture a URL-encoded grouped card number next to a malformed escape', () => {
            expect(shouldCaptureValue('/pay?c=4111%201111%201111%201111&d=100%')).toBe(false)
            expect(shouldCaptureValue('/pay?d=%E0%A4%A&c=4111%201111%201111%201111')).toBe(false)
        })

        describe('a link nested in another link', () => {
            const inner = 'https://y.example/p?card=4111%201111%201111%201111'
            const encodeTimes = (value: string, times: number): string =>
                times ? encodeTimes(encodeURIComponent(value), times - 1) : value

            it.each([1, 2, 3])(
                'does not capture a nested parameter whose card number is encoded %i extra time(s)',
                (times) => {
                    expect(shouldCaptureValue('https://x.example/?next=' + encodeTimes(inner, times))).toBe(false)
                }
            )

            it('does not capture a dash-grouped card number encoded twice in a nested parameter', () => {
                expect(shouldCaptureValue('https://x/?n=' + encodeTimes('c=4111-1111-1111-1111', 2))).toBe(false)
            })

            it('captures a nested link encoded twice that holds no card number', () => {
                expect(shouldCaptureValue('https://x.example/?next=' + encodeTimes('https://y/p?id=12%2034', 2))).toBe(
                    true
                )
            })

            it('does not capture a value that is still encoded after the decoding stops', () => {
                expect(shouldCaptureValue('https://x/?n=' + encodeTimes('a%20b', 5))).toBe(false)
            })

            it('does not capture a long value that is encoded more than once', () => {
                const value = 'https://x/?pad=' + 'a'.repeat(5000) + '&n=' + encodeTimes('a%20b', 2)
                expect(shouldCaptureValue(value)).toBe(false)
            })

            it('captures a long value that is encoded once', () => {
                expect(shouldCaptureValue('https://x/?pad=' + 'a'.repeat(5000) + '&q=red%20shoes')).toBe(true)
            })

            it('captures a long value that is encoded once and holds an encoded plus sign', () => {
                const value = 'https://x/?pad=' + 'a'.repeat(5000) + '&t=2024-01-01T00%3A00%3A00%2B00%3A00'
                expect(shouldCaptureValue(value)).toBe(true)
            })

            it('captures a long value that is encoded once and holds a plus sign', () => {
                expect(shouldCaptureValue('https://x/?pad=' + 'a'.repeat(5000) + '&q=red+shoes%20sale')).toBe(true)
            })

            it('does not capture a card number with plus separators encoded twice', () => {
                expect(shouldCaptureValue('https://x/?n=' + encodeTimes('c=4111+1111+1111+1111', 2))).toBe(false)
            })
        })

        it('captures regular text values', () => {
            expect(shouldCaptureValue('save changes')).toBe(true)
        })
    })
})
