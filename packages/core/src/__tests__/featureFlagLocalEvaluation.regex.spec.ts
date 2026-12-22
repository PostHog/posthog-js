import { InconclusiveMatchError, matchFeatureFlagProperty } from '../featureFlagLocalEvaluation'

describe('feature flag regex compatibility', () => {
  describe.each(['regex', 'not_regex'])('%s', (operator) => {
    test.each([
      ['inline flags', '(?i)^null$', 'NULL'],
      ['scoped flags', '(?i:^null$)', 'NULL'],
      ['Unicode digits', '^\\d+$', '١'],
      ['Unicode word characters', '^\\w+$', 'é'],
      ['Unicode word boundaries', '\\bé\\b', 'é'],
      ['Unicode whitespace', '^\\s$', '\ufeff'],
      ['Unicode property class', '^\\p{L}+$', 'é'],
      ['Unicode property class with ASCII input', '^\\p{L}+$', 'null'],
      ['Unicode property class with explicit null', '^\\p{L}+$', null],
      ['complement Unicode class', '^\\P{L}+$', '123'],
      ['Rust absolute anchors', '\\Afoo\\z', 'foo'],
      ['Unicode scalar matching', '^.$', '😀'],
      ['carriage-return matching', '^.$', '\r'],
      ['POSIX character class', '^[[:alpha:]]+$', 'foo'],
      ['nested character class intersection', '^[a-z&&[^aeiou]]+$', 'bcdf'],
      ['flat character class intersection', '^[a&&b]$', 'a'],
      ['character class difference', '^[a-z--b]$', 'b'],
      ['character class symmetric difference', '^[a~~b]$', '~'],
      ['non-ASCII pattern with ASCII input', '^😀?$', ''],
      ['empty character class', '[]', 'a'],
      ['negated empty character class', '[^]', 'a'],
      ['octal escape', '\\141', 'a'],
      ['identity escape', '\\q', 'q'],
      ['Rust hexadecimal scalar', '^\\x{41}$', 'A'],
      ['lookahead', 'a(?=b)', 'ab'],
      ['lookbehind', '(?<=a+)b', 'aab'],
      ['backreference', '(a)\\1', 'aa'],
      ['possessive repetition', 'a++', 'aa'],
      ['open-bound repetition', 'a{,2}', 'aa'],
      ['stacked repetition', 'a*{2}', 'aa'],
      ['unescaped literal braces', '{foo}', '{foo}'],
      ['legacy shorthand range start', '[\\s-9]', '-'],
      ['legacy shorthand range end', '[a-\\d]', '-'],
      ['quantified start anchor', '^?https?://', 'https://a'],
      ['quantified end anchor', '$?', 'x'],
      ['quantified word boundary', '\\b+', 'x'],
      ['leading repetition', '{2}', 'x'],
      ['leading alternation repetition', 'a|{2}', 'x'],
      ['leading capturing-group repetition', '({2})', 'x'],
      ['leading noncapturing-group repetition', '(?:{2})', 'x'],
      ['empty noncapturing-group repetition', '(?:)*', 'x'],
      ['empty capturing-group repetition', '()+', 'x'],
      ['empty-group bounded repetition', '(?:){2}', 'x'],
      ['nested empty-group repetition', '(?:(?:))*', 'x'],
      ['oversized maximum repetition', 'a{0,4294967296}', 'x'],
      ['oversized minimum repetition', 'a{4294967296,}', 'x'],
      ['word-boundary backtracking budget', '.*\\bbot\\b.*', 'a'.repeat(140)],
      ['non-word-boundary backtracking budget', '.*\\Bbot\\B.*', 'a'.repeat(140)],
      ['Rust word-start escape', '\\<foo', 'foo'],
      ['Rust word-end escape', 'foo\\>', 'foo'],
      ['escaped punctuation inside a class', '[\\@]', '@'],
      ['non-word-boundary escape inside a class', '[\\B]', 'B'],
      // The service matches these in linear time. JavaScript backtracks exponentially.
      ['nested repetition', '^(a+)+$', 'aaaaaaaaaaaaaaaaaaaaaaaaaaa\n'],
      ['nested star repetition', '^(?:a*)*b$', 'aaaa'],
      ['optional term in a counted group', '^(?:a?){3}$', 'aa'],
      ['range term in a counted group', '^(a{1,3}){20}$', 'a'],
      ['repetition two groups deep', '^((?:a+)b)*$', 'ab'],
      ['repeated label group', '^(?:[a-z0-9-]+\\.)+example\\.com$', 'www.example.com'],
      ['repeated overlapping alternation', '(?:a|a)*b', 'a'.repeat(24)],
      ['counted overlapping alternation', '^(a|aa){2,30}$', 'aaa'],
      ['alternation two groups deep', '^(?:(?:a|a)b)+$', 'ab'],
      // These alternatives cannot overlap, but the check does not compare them.
      ['repeated distinct alternation', '^(?:ab|cd){2,3}$', 'abcdab'],
      ['quantified anchor group', '(?:^)*x', 'x'],
      ['quantified capturing anchor group', '(^)+x', 'x'],
      ['counted end-anchor group', 'x(?:$){2}', 'x'],
      ['optional alternation of anchors', '(?:^|$)?x', 'x'],
      ['repeated empty alternation', '(?:|)*x', 'x'],
      ['repeated group holding an anchor', '(?:^a)*b', 'b'],
      ['repeated group holding an empty group', '^(a())+$', 'a'],
      // The service compiles at most 209 copies of \w within its 10 MiB program limit.
      ['oversized word-class repetition', '\\w{210}', 'a'.repeat(210)],
      ['word-class repetition above the bound', '^\\w{101}$', 'a'.repeat(101)],
      ['word-class range above the bound', '^\\w{0,101}$', 'a'],
      ['open word-class repetition above the bound', '^\\w{100,}$', 'a'.repeat(100)],
      ['lazy word-class repetition above the bound', '\\w{101}?', 'a'.repeat(101)],
      ['nested counts above the bound', '^(?:\\w{11}){10}$', 'a'.repeat(110)],
      ['concatenated word classes above the bound', `^${'\\w'.repeat(101)}$`, 'a'.repeat(101)],
      ['mixed Unicode classes above the bound', '^\\w{60}\\d{41}$', `${'a'.repeat(60)}${'1'.repeat(41)}`],
      ['digit-class repetition above the bound', '^\\d{101}$', '1'.repeat(101)],
      ['whitespace-class repetition above the bound', '^\\s{101}$', ' '.repeat(101)],
      ['dot repetition above the bound', '^.{101}$', 'a'.repeat(101)],
      ['negated class repetition above the bound', '^[^a]{101}$', 'b'.repeat(101)],
      ['shorthand class repetition above the bound', '^[\\w.-]{101}$', 'a'.repeat(101)],
      ['literal repetition above the bound', '^a{10001}$', 'a'.repeat(10001)],
      ['ASCII class repetition above the bound', '^[a-z]{10001}$', 'a'.repeat(10001)],
      ['nested literal counts above the bound', '^(?:a{1000}){11}$', 'a'.repeat(11000)],
      // The service rejects groups nested 64 deep. JavaScript accepts them.
      ['groups nested past the depth bound', `${'('.repeat(33)}a${')'.repeat(33)}`, 'a'],
      ['groups nested past the service depth limit', `${'(?:'.repeat(64)}a${')'.repeat(64)}`, 'a'],
    ])('defers %s instead of guessing a boolean', (_name, pattern, input) => {
      expect(() => matchFeatureFlagProperty({ key: 'key', operator, value: pattern }, { key: input })).toThrow(
        InconclusiveMatchError
      )
    })

    test.each([
      ['plain search', 'pro', 'a pro plan', true],
      ['explicit anchors', '^pro$', 'a pro plan', false],
      ['case-sensitive search', '^pro$', 'PRO', false],
      ['ASCII digits', '^\\d+$', '123', true],
      ['ASCII word characters', '^\\w+$', 'abc_123', true],
      ['ASCII email', '^[\\w.+-]+@example\\.com$', 'a.b+tag@example.com', true],
      ['alternation beside a repeated group', '^(?:ab|cd)(?:ef){2}$', 'cdefef', true],
      ['optional alternation', '^(?:www\\.|app\\.)?example\\.com$', 'app.example.com', true],
      ['escaped Unicode marker', '^\\\\p\\{L\\}$', '\\p{L}', true],
      ['escaped inline flags', '^\\(\\?i\\)$', '(?i)', true],
      ['hexadecimal byte', '^\\x41+$', 'AA', true],
      ['explicit null matching', '^nu', null, true],
      ['escaped literal repetition', '^\\++$', '++', true],
      ['class backspace', '[\\b]', '\b', true],
      ['escaped hyphen', '^a\\-b$', 'a-b', true],
      ['escaped at sign', '\\@example\\.com$', 'a@example.com', true],
      ['escaped colon', '^a\\:b$', 'a:b', true],
      ['escaped underscore', '^a\\_b$', 'a_b', true],
      ['escaped equals sign', '^a\\=b$', 'a=b', true],
      ['escaped space', '^a\\ b$', 'a b', true],
      ['quantified literal caret', '^\\^?$', '', true],
      ['quantified literal dollar', '^\\${2}$', '$$', true],
      ['quantified literal opening parenthesis', '^\\({2}$', '((', true],
      ['quantified literal alternation', '^\\|{2}$', '||', true],
      ['anchors inside a character class', '^[\\^$?]+$', '$?^', true],
      ['class trailing hyphen', '^[\\w-]+$', 'a-b', true],
      ['empty pattern', '', '', true],
      ['empty pattern with Unicode input', '', 'é', true],
      ['empty pattern with carriage-return input', '', '\r', true],
      ['strict end anchor', '^foo$', 'foo\n', false],
      ['optional group holding an optional term', '^(?:https?://)?example\\.com$', 'https://example.com', true],
      ['repeated fixed-length group', '^(?:\\d{3}-){2}\\d{4}$', '555-123-4567', true],
      ['word-class repetition at the bound', '^\\w{100}$', 'a'.repeat(100), true],
      ['open word-class repetition at the bound', '^\\w{99,}$', 'a'.repeat(99), true],
      ['nested counts at the bound', '^(?:\\w{10}){10}$', 'a'.repeat(100), true],
      ['literal repetition at the bound', '^a{10000}$', 'a'.repeat(10000), true],
      ['repeated pair at the bound', '^(?:ab){5000}$', 'ab'.repeat(5000), true],
      ['groups nested at the depth bound', `^${'('.repeat(32)}a${')'.repeat(32)}$`, 'a', true],
    ] as const)('keeps %s local', (_name, pattern, input, expected) => {
      expect(matchFeatureFlagProperty({ key: 'key', operator, value: pattern }, { key: input })).toBe(
        operator === 'regex' ? expected : !expected
      )
    })

    test.each(['[', '(', '*', '?*'])('keeps invalid portable pattern %p as a no-match', (pattern) => {
      expect(matchFeatureFlagProperty({ key: 'key', operator, value: pattern }, { key: 'value' })).toBe(false)
    })

    test.each(['é', '\r'])('keeps invalid patterns as no-matches for input %p', (input) => {
      expect(matchFeatureFlagProperty({ key: 'key', operator, value: '[' }, { key: input })).toBe(false)
    })

    test('keeps omitted property values inconclusive', () => {
      expect(() => matchFeatureFlagProperty({ key: 'key', operator, value: 'x' }, {})).toThrow(InconclusiveMatchError)
    })

    test('defers regex compilation failures that are not invalid syntax', () => {
      const NativeRegExp = RegExp
      const constructorSpy = vi
        .spyOn(globalThis, 'RegExp')
        .mockImplementation((pattern: string | RegExp, flags?: string) => {
          if (pattern === '^safe$') throw new RangeError('Regex compilation failed')
          return new NativeRegExp(pattern, flags)
        })
      try {
        expect(() => matchFeatureFlagProperty({ key: 'key', operator, value: '^safe$' }, { key: 'safe' })).toThrow(
          InconclusiveMatchError
        )
      } finally {
        constructorSpy.mockRestore()
      }
    })

    test('defers regex execution failures without negating them', () => {
      const nativeTest = RegExp.prototype.test
      const testSpy = vi.spyOn(RegExp.prototype, 'test').mockImplementation(function (this: RegExp, input: string) {
        if (this.source === '^safe$') throw new Error('Regex execution failed')
        return nativeTest.call(this, input)
      })
      try {
        expect(() => matchFeatureFlagProperty({ key: 'key', operator, value: '^safe$' }, { key: 'safe' })).toThrow(
          InconclusiveMatchError
        )
      } finally {
        testSpy.mockRestore()
      }
    })
  })
})
