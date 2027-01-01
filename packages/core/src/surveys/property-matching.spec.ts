import type { MockInstance } from 'vitest'
import type { PropertyFilters, PropertyOperator } from '../types'
import {
  hasNestedQuantifier,
  isMatchingRegex,
  isValidRegex,
  matchPropertyFilters,
  propertyComparisons,
} from './property-matching'

const operators: PropertyOperator[] = [
  'exact',
  'is_not',
  'regex',
  'not_regex',
  'icontains',
  'not_icontains',
  'gt',
  'lt',
]

const filter = (operator: PropertyOperator, values: string[]): PropertyFilters => ({
  property: { operator, values },
})

describe('shared property matching contract', () => {
  describe('regex validation', () => {
    it('validates and matches regular expressions without throwing', () => {
      expect(isValidRegex('^/docs/.*')).toBe(true)
      expect(isMatchingRegex('/docs/getting-started', '^/docs/')).toBe(true)
      expect(isMatchingRegex('/pricing', '^/docs/')).toBe(false)
    })

    it('returns false for invalid regular expressions', () => {
      expect(isValidRegex('[invalid')).toBe(false)
      expect(isMatchingRegex('anything', '[invalid')).toBe(false)
    })

    it.each([
      ['^/docs/.*', '/docs/a', true],
      ['^(foo|bar)+$', 'foobarfoo', true],
      ['^(?:ab)+$', 'ababab', true],
      ['^a+b*$', 'aab', true],
      ['\\(a+\\)+', '(aa)))', true],
      ['[(a+)]+', 'a+)', true],
      ['^(a+)?b$', 'aab', true],
      ['^(a+){1}$', 'aaa', true],
      ['example\\.com', 'admin@example.org', false],
      ['^foo$', 'foo\n', false],
    ])('keeps matching for safe pattern %s against %j', (pattern, value, expected) => {
      expect(isMatchingRegex(value, pattern)).toBe(expected)
      expect(isMatchingRegex(value, pattern)).toBe(expected)
    })
  })

  describe('nested quantifier guard', () => {
    let warnSpy: MockInstance<Parameters<typeof console.warn>, void>

    // The shared setup fakes timers, which freezes Date.now and would make the timing checks vacuous.
    beforeAll(() => {
      vi.useRealTimers()
    })

    afterAll(() => {
      vi.useFakeTimers()
    })

    beforeEach(() => {
      warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
      warnSpy.mockRestore()
    })

    it.each([
      '^(a+)+$',
      '(a*)*',
      '(?:x+y?)+',
      '((ab)+)+',
      '(a+){2,}',
      '(a+){2}',
      '^(a?a?)+$',
      '^(a{0,1}a{0,1})+$',
      '(a{2,3})+',
      '(a+?)+',
      '(a{2,3}?)+',
      '^(a+){3}$',
      '^(a+){0,3}$',
      '(?:.+/)+',
      '([^/]+/?)+',
      '(a|b+)+',
      '(x+x+)+',
      '(?:[^:]+)+',
      '(?:a[^/]*/[^/]*)+',
      '(?:/[^/]+.)+',
      '(\\u0041[A-Z]+)+',
      '(?=a+)+',
      '(a{1,2})+',
      '^(a?){26}a{26}$',
      '^(a{1,10}){10}$',
      '^(?:a{1,3}){20}$',
      '^(\\w{1,8}){10}$',
      '^(a{1,10}){1,10}$',
      '^(\\d{1,3}\\d{1,3}){1,5}$',
      '(?:a?){24}b',
      '(?:a{1,2}){30}b',
      '(?:a{0,2}){20}b',
      '(?:[a-z]{1,3}){15}!',
    ])('flags %s', (pattern) => {
      expect(hasNestedQuantifier(pattern)).toBe(true)
    })

    it.each([
      '^(a+)?$',
      '(a+){1}',
      '(a)+',
      '(a+)b+',
      '\\(a+\\)+',
      '[(a+)]+',
      '(a|a)*',
      '(?<n>a)+',
      '(a+)?',
      'a+?',
      '(ab){2}',
      '^(\\d{3})+$',
      '(a{2})+',
      '(a{2,2})+',
      '(a)+?',
      '(\\d+\\.)+',
      '(a[)]+)+',
      '^https://example\\.com/admin(?:/[^/]+)*$',
      '^https?://([a-z0-9-]+\\.)+example\\.com$',
      '^([0-9]{1,3}\\.){3}[0-9]{1,3}$',
      '^(\\d{1,2}/){2}\\d{4}$',
      '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$',
      '(?<seg>/[^/]+)*',
    ])('does not flag %s', (pattern) => {
      expect(hasNestedQuantifier(pattern)).toBe(false)
    })

    it.each([
      ['^(?:/[^/]+/?)+$', true],
      ['^(?:/[^/]+/{0})+$', true],
      ['^(?:/[^/]+[^/]+/)+$', true],
      ['^(?:[^/]+//[^/]+)+$', true],
      ['^(?:/[^/]+/[^/]+)+$', false],
      ['^(?:/[^/]*/[^/]*)+$', false],
    ])('counts variable terms between every pair of delimiters in %s', (pattern, expected) => {
      expect(hasNestedQuantifier(pattern)).toBe(expected)
    })

    describe('guard cost on long patterns', () => {
      const distinctLiterals = (count: number, from = 0x4e00): string[] =>
        Array.from({ length: count }, (_, i) => String.fromCharCode(from + i))

      const countRegExpConstructions = (run: () => void): number => {
        const OriginalRegExp = globalThis.RegExp
        let constructions = 0
        globalThis.RegExp = new Proxy(OriginalRegExp, {
          construct(target, args, newTarget) {
            constructions++
            return Reflect.construct(target, args, newTarget)
          },
        })
        try {
          run()
        } finally {
          globalThis.RegExp = OriginalRegExp
        }
        return constructions
      }

      it.each([
        ['a long repeated literal run', '^(' + 'ab'.repeat(1000) + '.*)+$', true],
        ['a long single-literal run', '^(' + 'a'.repeat(16000) + '.*)+$', true],
        ['thousands of distinct literals', '^(' + distinctLiterals(3000).join('') + '.*)+$', true],
        [
          'thousands of paired literals',
          '^(' +
            distinctLiterals(2000)
              .map((literal) => literal + literal)
              .join('') +
            '[0-9]*[0-9]*)+$',
          true,
        ],
        ['a long delimiter-split group', '^(' + 'ab'.repeat(1000) + '[^/]+/)+$', false],
      ])('compiles each distinct term once for %s', (_, pattern, expected) => {
        let flagged: boolean | undefined
        const constructions = countRegExpConstructions(() => {
          flagged = hasNestedQuantifier(pattern)
        })
        expect(flagged).toBe(expected)
        expect(constructions).toBeLessThanOrEqual(1)
      })

      it('still matches a long delimiter-split group', () => {
        expect(isMatchingRegex('ab'.repeat(1000) + 'z/', '^(' + 'ab'.repeat(1000) + '[^/]+/)+$')).toBe(true)
      })

      it('rejects a delimiter-split group once its checks exceed the budget', () => {
        const pattern = (ranges: number): string =>
          '^(?:' +
          distinctLiterals(ranges)
            .map((end) => `[\\u4e00-${end}]`)
            .join('') +
          distinctLiterals(100, 0x100).join('') +
          '\\d+)+$'

        expect(hasNestedQuantifier(pattern(99))).toBe(false)
        expect(hasNestedQuantifier(pattern(100))).toBe(true)
      })
    })

    it('matches delimiter-split patterns without Array.prototype.findIndex', async () => {
      // A fresh module has an empty compile cache, so the guard really runs without findIndex.
      const isMatching = await freshIsMatchingRegex()
      const originalFindIndex = Array.prototype.findIndex
      try {
        ;(Array.prototype as { findIndex?: unknown }).findIndex = undefined
        expect(isMatching('https://example.com/admin/users', '^https://example\\.com/admin(?:/[^/]+)*$')).toBe(true)
        expect(isMatching('192.168.1.10', '^([0-9]{1,3}\\.){3}[0-9]{1,3}$')).toBe(true)
      } finally {
        Array.prototype.findIndex = originalFindIndex
      }
    })

    it.each([
      ['^(?i:(?:a[A-Z]+)+)$', true],
      ['^(?s:(?:\\n.+)+)x$', true],
      ['^(?i-s:(?:a[A-Z]+)+)$', true],
      ['^(?s-i:(?:\\n.+)+)x$', true],
      ['^(?i:(?:(?:a[A-Z]+)+)+)$', true],
      ['(?i:a[A-Z]+)+', true],
      ['^(?-i:(?:a[A-Z]+)+)$', false],
      ['^(?i:(?-i:(?:a[A-Z]+)+))$', false],
      ['^(?m:(?:a[A-Z]+)+)$', false],
      ['^(?i:(?:/[^/]+)*)$', false],
      ['^(?:a[A-Z]+)+(?i:b)$', false],
    ])('checks delimiters of %s under its inline modifiers', (pattern, expected) => {
      expect(hasNestedQuantifier(pattern)).toBe(expected)
    })

    it('treats case variants of a delimiter as other terms that can match it under the i modifier', () => {
      expect(hasNestedQuantifier('^(?:a[^a]+A)+$')).toBe(false)
      expect(hasNestedQuantifier('^(?i:(?:a[^a]+A)+)$')).toBe(true)
    })

    it('returns no match quickly for catastrophic backtracking input', () => {
      const start = Date.now()
      expect(isMatchingRegex('a'.repeat(40) + '!', '^(a+)+$')).toBe(false)
      expect(propertyComparisons.regex(['^(b+)+$'], ['b'.repeat(40) + '!'])).toBe(false)
      expect(propertyComparisons.not_regex(['^(c+)+$'], ['c'.repeat(40) + '!'])).toBe(false)
      expect(Date.now() - start).toBeLessThan(500)
    })

    it('returns no match quickly for catastrophic backtracking through optional terms', () => {
      const start = Date.now()
      expect(isMatchingRegex('a'.repeat(30) + '!', '^(a?a?)+$')).toBe(false)
      expect(Date.now() - start).toBeLessThan(500)
    })

    it.each([
      ['^([0-9]{1,3}\\.){3}[0-9]{1,3}$', '192.168.1.10', true],
      ['^([0-9]{1,3}\\.){3}[0-9]{1,3}$', '1'.repeat(5000) + '.', false],
      ['^https://example\\.com/admin(?:/[^/]+)*$', 'https://example.com/admin/users/42', true],
      ['^https://example\\.com/admin(?:/[^/]+)*$', 'https://example.com/admin' + '/aaaa'.repeat(5000) + '/', false],
      ['^https?://([a-z0-9-]+\\.)+example\\.com$', 'https://app.eu.example.com', true],
      ['^https?://([a-z0-9-]+\\.)+example\\.com$', 'https://' + 'a.'.repeat(5000) + 'example.co', false],
      ['^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$', 'en-US', true],
      ['^(\\d{1,2}/){2}\\d{4}$', '12/31/2026', true],
    ])('matches bounded or delimiter-split pattern %s quickly', (pattern, value, expected) => {
      const start = Date.now()
      expect(isMatchingRegex(value, pattern)).toBe(expected)
      expect(Date.now() - start).toBeLessThan(500)
    })

    it('returns no match quickly for a bounded repeat of a variable-length group', () => {
      const start = Date.now()
      expect(isMatchingRegex('a'.repeat(30) + '!', '^(\\w{1,8}){10}$')).toBe(false)
      expect(Date.now() - start).toBeLessThan(500)
    })

    it('lets not_regex pass for a delimiter-split pattern that does not match', () => {
      expect(
        propertyComparisons.not_regex(['^https://example\\.com/admin(?:/[^/]+)*$'], ['https://example.com/pricing'])
      ).toBe(true)
    })

    it('never lets an unsafe not_regex target pass, even with no values', () => {
      expect(propertyComparisons.not_regex(['^(a+)+$'], [])).toBe(false)
      expect(propertyComparisons.not_regex([], [])).toBe(true)
      expect(propertyComparisons.not_regex([], ['value'])).toBe(true)
    })

    it.each([null, undefined, 42, /^(a+)+$/])('treats a non-string pattern %s as invalid', (pattern) => {
      expect(() => isMatchingRegex('aa', pattern as unknown as string)).not.toThrow()
      expect(isMatchingRegex('aa', pattern as unknown as string)).toBe(false)
      expect(isMatchingRegex('Desktop', pattern as unknown as string)).toBe(false)
    })

    it('never lets a rejected pattern pass a regex or not_regex filter', () => {
      expect(isMatchingRegex('dd', '^(d+)+$')).toBe(false)
      expect(propertyComparisons.regex(['^(d+)+$'], ['dd'])).toBe(false)
      expect(propertyComparisons.not_regex(['^(d+)+$'], ['dd'])).toBe(false)
      expect(propertyComparisons.not_regex(['^(d+)+$'], ['zz'])).toBe(false)
    })

    it('does not let a rejected pattern pass not_regex on a protected URL', () => {
      const pattern = '^https://example\\.com/admin(?:/.+)*$'
      expect(new RegExp(pattern).test('https://example.com/admin/customer')).toBe(true)
      expect(propertyComparisons.not_regex([pattern], ['https://example.com/admin/customer'])).toBe(false)
    })

    it('keeps invalid patterns as non-matches that pass not_regex', () => {
      expect(propertyComparisons.regex(['('], ['value'])).toBe(false)
      expect(propertyComparisons.not_regex(['('], ['value'])).toBe(true)
    })

    // Warning suppression is module state, so each test needs a fresh module.
    const freshIsMatchingRegex = async (): Promise<typeof isMatchingRegex> => {
      vi.resetModules()
      return (await import('./property-matching')).isMatchingRegex
    }

    it('warns once per rejected pattern', async () => {
      const isMatching = await freshIsMatchingRegex()

      isMatching('x', '^(warn\\w+)+$')
      isMatching('y', '^(warn\\w+)+$')
      isMatching('z', '^(other\\w+)+$')

      expect(warnSpy).toHaveBeenCalledTimes(2)
      expect(warnSpy).toHaveBeenCalledWith('[PostHog]', expect.stringContaining('^(warn\\w+)+$'))
    })

    it('keeps warning suppression independent of cache eviction and bounded to 100 warnings', async () => {
      vi.resetModules()
      const { propertyComparisons: fresh } = await import('./property-matching')
      const patterns = Array.from({ length: 101 }, (_, i) => `^https://customer\\.example/(?:segment${i}\\w+)+$`)
      const cumulativeWarnings: number[] = []

      for (let sweep = 0; sweep < 3; sweep++) {
        patterns.forEach((pattern) => fresh.regex([pattern], ['https://customer.example/x']))
        cumulativeWarnings.push(warnSpy.mock.calls.length)
      }

      expect(cumulativeWarnings).toEqual([100, 100, 100])
    })

    it('does not throw when console methods are missing', async () => {
      const originalDebug = console.debug
      const originalWarn = console.warn
      try {
        ;(console as { debug?: unknown }).debug = undefined
        ;(console as { warn?: unknown }).warn = undefined
        const isMatching = await freshIsMatchingRegex()
        expect(() => isMatching('x', '^(nodebug\\w+)+$')).not.toThrow()
        expect(isMatching('x', '^(nodebug\\w+)+$')).toBe(false)
      } finally {
        console.debug = originalDebug
        console.warn = originalWarn
      }
    })

    it('warns through the original console method behind __rrweb_original__ wrappers', async () => {
      const wrapper = Object.assign(vi.fn(), { __rrweb_original__: warnSpy })
      const originalWarn = console.warn
      console.warn = wrapper as unknown as typeof console.warn
      try {
        const isMatching = await freshIsMatchingRegex()
        isMatching('x', '^(wrapped\\w+)+$')
      } finally {
        console.warn = originalWarn
      }

      expect(wrapper).not.toHaveBeenCalled()
      expect(warnSpy).toHaveBeenCalledWith('[PostHog]', expect.stringContaining('^(wrapped\\w+)+$'))
    })

    it('does not warn for invalid or safe patterns', async () => {
      const isMatching = await freshIsMatchingRegex()

      isMatching('x', '[invalid')
      isMatching('x', '^x+$')

      expect(warnSpy).not.toHaveBeenCalled()
    })
  })

  describe('property comparisons', () => {
    it.each<{
      operator: PropertyOperator
      targets: string[]
      values: string[]
      expected: boolean
    }>([
      { operator: 'exact', targets: ['premium'], values: ['basic', 'premium'], expected: true },
      { operator: 'exact', targets: ['premium'], values: ['basic', 'trial'], expected: false },
      { operator: 'is_not', targets: ['basic', 'trial'], values: ['premium', 'enterprise'], expected: true },
      { operator: 'is_not', targets: ['basic', 'trial'], values: ['premium', 'trial'], expected: false },
      { operator: 'regex', targets: ['^/app/', '^/docs/'], values: ['/home', '/docs/start'], expected: true },
      { operator: 'regex', targets: ['^/app/', '^/docs/'], values: ['/home', '/pricing'], expected: false },
      { operator: 'not_regex', targets: ['^/app/', '^/docs/'], values: ['/home', '/pricing'], expected: true },
      { operator: 'not_regex', targets: ['^/app/', '^/docs/'], values: ['/home', '/docs/start'], expected: false },
      { operator: 'icontains', targets: ['CHECKOUT'], values: ['home', 'Start Checkout'], expected: true },
      { operator: 'icontains', targets: ['CHECKOUT'], values: ['home', 'pricing'], expected: false },
      { operator: 'not_icontains', targets: ['SPAM', 'BOT'], values: ['welcome', 'human'], expected: true },
      { operator: 'not_icontains', targets: ['SPAM', 'BOT'], values: ['welcome', 'chatBot'], expected: false },
      { operator: 'gt', targets: ['10', '20'], values: ['9', '21'], expected: true },
      { operator: 'gt', targets: ['10', '20'], values: ['8', '9'], expected: false },
      { operator: 'lt', targets: ['10', '20'], values: ['21', '9'], expected: true },
      { operator: 'lt', targets: ['10', '20'], values: ['20', '21'], expected: false },
    ])('$operator preserves its array quantifier semantics', ({ operator, targets, values, expected }) => {
      expect(propertyComparisons[operator](targets, values)).toBe(expected)
    })

    it.each<{
      operator: PropertyOperator
      expected: boolean
    }>([
      { operator: 'exact', expected: false },
      { operator: 'is_not', expected: true },
      { operator: 'regex', expected: false },
      { operator: 'not_regex', expected: true },
      { operator: 'icontains', expected: false },
      { operator: 'not_icontains', expected: true },
      { operator: 'gt', expected: false },
      { operator: 'lt', expected: false },
    ])('$operator preserves empty-target behavior', ({ operator, expected }) => {
      expect(propertyComparisons[operator]([], ['value'])).toBe(expected)
    })

    it('preserves parseFloat numeric coercion', () => {
      expect(propertyComparisons.gt(['9widgets'], ['10items'])).toBe(true)
      expect(propertyComparisons.lt(['10items'], ['9widgets'])).toBe(true)
      expect(propertyComparisons.gt(['9'], ['not a number'])).toBe(false)
      expect(propertyComparisons.gt(['not a number'], ['10'])).toBe(false)
      expect(propertyComparisons.lt(['10'], ['10items'])).toBe(false)
    })

    it('treats invalid regexes as non-matches before applying negative quantifiers', () => {
      expect(propertyComparisons.regex(['[invalid'], ['value'])).toBe(false)
      expect(propertyComparisons.not_regex(['[invalid'], ['value'])).toBe(true)
    })
  })

  describe('map-level matching', () => {
    it('matches absent and empty filter maps', () => {
      expect(matchPropertyFilters(undefined, undefined)).toBe(true)
      expect(matchPropertyFilters({}, undefined)).toBe(true)
    })

    it('requires every configured property filter to match', () => {
      expect(
        matchPropertyFilters(
          {
            plan: { values: ['premium'], operator: 'exact' },
            role: { values: ['admin'], operator: 'is_not' },
          },
          { plan: 'premium', role: 'member' }
        )
      ).toBe(true)
      expect(
        matchPropertyFilters(
          {
            plan: { values: ['premium'], operator: 'exact' },
            role: { values: ['admin'], operator: 'is_not' },
          },
          { plan: 'premium', role: 'admin' }
        )
      ).toBe(false)
    })

    it.each(operators)('rejects missing and null values for %s, including negative operators', (operator) => {
      expect(matchPropertyFilters(filter(operator, ['target']), {})).toBe(false)
      expect(matchPropertyFilters(filter(operator, ['target']), { property: undefined })).toBe(false)
      expect(matchPropertyFilters(filter(operator, ['target']), { property: null })).toBe(false)
    })

    it('coerces each event property to one string value', () => {
      expect(matchPropertyFilters(filter('exact', ['5']), { property: 5 })).toBe(true)
      expect(matchPropertyFilters(filter('exact', ['true']), { property: true })).toBe(true)
      expect(matchPropertyFilters(filter('exact', ['premium,vip']), { property: ['premium', 'vip'] })).toBe(true)
    })

    it('coerces filter values to strings before matching', () => {
      // Filter values come off the /surveys JSON response untyped at runtime, so a
      // numeric filter value must not reach `.toLowerCase()` as a number.
      const numericFilter = filter('icontains', [100 as unknown as string])
      expect(matchPropertyFilters(numericFilter, { property: 100 })).toBe(true)
    })

    it.each<{
      operator: PropertyOperator
      value: string
      expected: boolean
    }>([
      { operator: 'exact', value: 'target', expected: true },
      { operator: 'is_not', value: 'other', expected: true },
      { operator: 'regex', value: '/docs/start', expected: true },
      { operator: 'not_regex', value: '/pricing', expected: true },
      { operator: 'icontains', value: 'TARGET value', expected: true },
      { operator: 'not_icontains', value: 'other value', expected: true },
      { operator: 'gt', value: '11items', expected: true },
      { operator: 'lt', value: '9items', expected: true },
    ])('uses the shared $operator comparison', ({ operator, value, expected }) => {
      const target =
        operator === 'regex' || operator === 'not_regex'
          ? '^/docs/'
          : operator === 'gt' || operator === 'lt'
            ? '10items'
            : 'target'
      expect(matchPropertyFilters(filter(operator, [target]), { property: value })).toBe(expected)
    })

    it('returns false for invalid regex and numeric targets', () => {
      expect(matchPropertyFilters(filter('regex', ['[invalid']), { property: 'value' })).toBe(false)
      expect(matchPropertyFilters(filter('gt', ['not a number']), { property: '10' })).toBe(false)
      expect(matchPropertyFilters(filter('lt', ['not a number']), { property: '10' })).toBe(false)
    })

    it('preserves empty-target behavior through the map matcher', () => {
      expect(matchPropertyFilters(filter('exact', []), { property: 'value' })).toBe(false)
      expect(matchPropertyFilters(filter('regex', []), { property: 'value' })).toBe(false)
      expect(matchPropertyFilters(filter('icontains', []), { property: 'value' })).toBe(false)
      expect(matchPropertyFilters(filter('gt', []), { property: '10' })).toBe(false)
      expect(matchPropertyFilters(filter('lt', []), { property: '10' })).toBe(false)
      expect(matchPropertyFilters(filter('is_not', []), { property: 'value' })).toBe(true)
      expect(matchPropertyFilters(filter('not_regex', []), { property: 'value' })).toBe(true)
      expect(matchPropertyFilters(filter('not_icontains', []), { property: 'value' })).toBe(true)
    })

    it('returns false for an unknown operator from malformed remote data', () => {
      const malformedFilters = filter('unknown' as PropertyOperator, ['target'])
      expect(matchPropertyFilters(malformedFilters, { property: 'target' })).toBe(false)
    })

    it.each(['constructor', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', '__proto__'])(
      'returns false for the inherited Object.prototype key %s as an operator',
      (operator) => {
        const malformedFilters = filter(operator as PropertyOperator, ['target'])
        expect(matchPropertyFilters(malformedFilters, { property: 'target' })).toBe(false)
      }
    )
  })
})
