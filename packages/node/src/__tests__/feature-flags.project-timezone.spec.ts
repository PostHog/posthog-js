import { PostHog } from '@/entrypoints/index.node'
import { InconclusiveMatchError, matchProperty } from '@/extensions/feature-flags/feature-flags'
import { apiImplementation } from './utils'

// The flags service reads a date without a UTC offset, in a filter and in a person property, in the
// project's timezone, and counts a relative filter back on that timezone's wall clock. When the
// definitions name a timezone this runtime knows, version 1 local evaluation does the same. Without
// one it reads dates as before: a date and time without an offset in the host's timezone (the tests
// run in America/Los_Angeles), a bare date and a relative date in UTC. In Europe/Oslo, 2024-03-31
// starts at 2024-03-30T23:00:00Z, the clocks skip 02:00 to 03:00 that night, and they repeat 02:00
// to 03:00 on 2024-10-27.

const OSLO = 'Europe/Oslo'

const filter = (operator: string, value: unknown): any => ({ key: 'joined', type: 'person', operator, value })

const inOslo = (operator: string, value: unknown, joined: unknown): boolean =>
  matchProperty(filter(operator, value), { joined }, undefined, undefined, undefined, OSLO)

/** The match in Oslo, or the reason it is undecided. */
function outcomeInOslo(operator: string, value: unknown, properties: Record<string, unknown>): unknown {
  try {
    return matchProperty(filter(operator, value), properties, undefined, undefined, undefined, OSLO)
  } catch (error) {
    expect(error).toBeInstanceOf(InconclusiveMatchError)
    return (error as InconclusiveMatchError).reason
  }
}

describe('a version 1 date filter in the project timezone', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date('2024-03-31T12:00:00Z'))
  })

  it('reads a bare date as midnight in the timezone', () => {
    expect(inOslo('is_date_before', '2024-03-31', '2024-03-30T22:59:59Z')).toBe(true)
    expect(inOslo('is_date_before', '2024-03-31', '2024-03-30T23:00:00Z')).toBe(false)
    expect(inOslo('is_date_after', '2024-03-31', '2024-03-30T23:00:01Z')).toBe(true)
    // Without the timezone, midnight UTC, as before.
    expect(matchProperty(filter('is_date_before', '2024-03-31'), { joined: '2024-03-30T23:00:01Z' })).toBe(true)
  })

  it.each(['2024-03-31 01:30', '2024-03-31 01:30:00', '2024-03-31T01:30', '2024-03-31T01:30:00.000'])(
    'reads the date and time %s in the timezone',
    (value) => {
      expect(inOslo('is_date_before', value, '2024-03-31T00:29:59Z')).toBe(true)
      expect(inOslo('is_date_before', value, '2024-03-31T00:30:00Z')).toBe(false)
      expect(inOslo('is_date_after', value, '2024-03-31T00:30:01Z')).toBe(true)
    }
  )

  it('reads a person property without an offset in the timezone', () => {
    expect(inOslo('is_date_before', '2024-03-31T00:00:00Z', '2024-03-31 00:59:59')).toBe(true)
    expect(inOslo('is_date_before', '2024-03-31T00:00:00Z', '2024-03-31 01:00')).toBe(false)
    expect(inOslo('is_date_after', '2024-03-30T22:59:59Z', '2024-03-31')).toBe(true)
  })

  it('honors an offset whatever the timezone', () => {
    expect(inOslo('is_date_before', '2024-03-31T00:00:00+02:00', '2024-03-30T21:59:59Z')).toBe(true)
    expect(inOslo('is_date_before', '2024-03-31T00:00:00+02:00', '2024-03-30T22:00:00Z')).toBe(false)
    expect(inOslo('is_date_after', '2024-03-31T00:00:00Z', '2024-03-31 02:00:00 GMT')).toBe(true)
  })

  it.each(['is_date_before', 'is_date_after'])('leaves a wall clock the timezone skips undecided (%s)', (operator) => {
    expect(outcomeInOslo(operator, '2024-03-31 02:30', { joined: '2024-03-30T00:00:00Z' })).toBe(
      'unsupported_definition'
    )
    expect(outcomeInOslo(operator, '2024-03-31T02:00:00', { joined: '2024-04-30T00:00:00Z' })).toBe(
      'unsupported_definition'
    )
    expect(outcomeInOslo(operator, '2024-03-31T00:00:00Z', { joined: '2024-03-31 02:30' })).toBe('missing_context')
    // The filter value is checked before the property value, as for any date filter.
    expect(outcomeInOslo(operator, '2024-03-31 02:30', { joined: '2024-03-31 02:30' })).toBe('unsupported_definition')
    expect(outcomeInOslo(operator, 'abcd123', { joined: '2024-03-31 02:30' })).toBe('unsupported_definition')
    // A filter value it cannot read outranks an absent property, and a null one does not match, as
    // for any date filter.
    expect(outcomeInOslo(operator, '2024-03-31 02:30', {})).toBe('unsupported_definition')
    expect(outcomeInOslo(operator, '2024-03-31 02:30:00', {})).toBe('unsupported_definition')
    expect(outcomeInOslo(operator, '2024-03-31 03:00', {})).toBe('missing_context')
    expect(outcomeInOslo(operator, '2024-03-31 02:30', { joined: null })).toBe(false)
    // 03:00 is the first wall clock after the skipped hour.
    expect(outcomeInOslo(operator, '2024-03-31 03:00', { joined: '2024-03-31T00:59:59Z' })).toBe(
      operator === 'is_date_before'
    )
  })

  it('takes the earlier instant of a wall clock the timezone repeats', () => {
    // 02:30 is 00:30Z in summer time and 01:30Z after the clocks go back.
    expect(inOslo('is_date_after', '2024-10-27 02:30', '2024-10-27T00:45:00Z')).toBe(true)
    expect(inOslo('is_date_before', '2024-10-27 02:30', '2024-10-27T00:29:59Z')).toBe(true)
  })

  it("counts a relative date back on the timezone's wall clock", () => {
    // 14:00 in Oslo, summer time. A day earlier is 14:00 in winter time, 13:00Z.
    expect(inOslo('is_date_after', '-1d', '2024-03-30T13:00:01Z')).toBe(true)
    expect(inOslo('is_date_after', '-1d', '2024-03-30T12:30:00Z')).toBe(false)
    expect(matchProperty(filter('is_date_after', '-1d'), { joined: '2024-03-30T12:30:00Z' })).toBe(true)
    // Twelve hours before 14:00 is 02:00, which the clocks skip that night, so the filter is
    // undecided. Eleven hours before is 03:00, 01:00Z.
    expect(() => inOslo('is_date_after', '-12h', '2024-03-30T00:00:00Z')).toThrow(InconclusiveMatchError)
    expect(inOslo('is_date_after', '-11h', '2024-03-31T01:00:01Z')).toBe(true)
    expect(inOslo('is_date_after', '-11h', '2024-03-31T01:00:00Z')).toBe(false)
    // A month earlier is February 29, 14:00 in winter time, 13:00Z.
    expect(inOslo('is_date_before', '-1m', '2024-02-29T12:59:59Z')).toBe(true)
    expect(inOslo('is_date_before', '-1m', '2024-02-29T13:00:00Z')).toBe(false)
  })

  it('reads a date and time without an offset in UTC whatever the host timezone', () => {
    const inUtc = (joined: string): boolean =>
      matchProperty(filter('is_date_before', '2024-03-31 10:00:00'), { joined }, undefined, undefined, undefined, 'UTC')

    expect(inUtc('2024-03-31T09:59:59Z')).toBe(true)
    expect(inUtc('2024-03-31T10:00:00Z')).toBe(false)
    // Without the timezone, in the host's: 10:00 in Los Angeles is 17:00Z.
    expect(matchProperty(filter('is_date_before', '2024-03-31 10:00:00'), { joined: '2024-03-31T16:59:59Z' })).toBe(
      true
    )
  })

  it('reads other values as before', () => {
    expect(inOslo('is_date_before', '2024-03-31', new Date('2024-03-30T22:59:59Z'))).toBe(true)
    // A number is milliseconds since the epoch, as `Date` reads it.
    expect(inOslo('is_date_before', '2024-03-31', Date.parse('2024-03-30T22:59:59Z'))).toBe(true)
    expect(inOslo('is_date_before', 'Sat, 30 Mar 2024 23:00:00 GMT', '2024-03-30T22:59:59Z')).toBe(true)
    // A relative date in a person property is not read; the flags service decides.
    expect(() => inOslo('is_date_before', '2024-03-31', '-1d')).toThrow(InconclusiveMatchError)
    expect(() => inOslo('is_date_before', 'abcd123', '2024-03-30')).toThrow(InconclusiveMatchError)
    expect(() => inOslo('is_date_before', true, '2024-03-30')).toThrow(InconclusiveMatchError)
    expect(() => inOslo('is_date_before', '2024-03-31', undefined)).toThrow(InconclusiveMatchError)
    expect(inOslo('is_date_before', '2024-03-31', null)).toBe(false)
    expect(outcomeInOslo('is_date_before', '2024-03-31', {})).toBe('missing_context')
  })

  it('resolves a known-absent key without reading a date, as without the timezone', () => {
    const knownAbsent = (value: string, properties: Record<string, unknown>): boolean =>
      matchProperty(filter('is_date_before', value), properties, undefined, undefined, new Set(['joined']), OSLO)

    // Each of these wall clocks is one the timezone skips.
    expect(knownAbsent('2024-03-31 02:30', {})).toBe(false)
    expect(knownAbsent('2024-03-31', { joined: '2024-03-31 02:30' })).toBe(false)
  })

  it('drops the digits of a fraction past nanoseconds, as the flags service does', () => {
    const tenDigits = '2024-03-31T01:30:00.1234567890'
    // 00:30Z in Oslo; `Date` would read 08:30Z in the host's timezone.
    expect(inOslo('is_date_before', tenDigits, '2024-03-31T05:00:00Z')).toBe(false)
    expect(inOslo('is_date_before', tenDigits, '2024-03-31T00:30:00.122Z')).toBe(true)
    expect(inOslo('is_date_after', '2024-03-31T00:30:00Z', '2024-03-31 01:30:00.1234567890')).toBe(true)
    expect(inOslo('is_date_before', '2024-03-31T00:31:00Z', '2024-03-31 01:30:00.1234567890')).toBe(true)
    expect(outcomeInOslo('is_date_before', '2024-03-31 02:30:00.1234567890', { joined: '2024-03-30' })).toBe(
      'unsupported_definition'
    )
    expect(outcomeInOslo('is_date_before', '2024-03-31T00:00:00Z', { joined: '2024-03-31 02:30:00.1234567890' })).toBe(
      'missing_context'
    )
  })

  it.each([
    '2024-3-31',
    '2024-02-30',
    '2024',
    '2024-03',
    '2024/03/31',
    'March 31, 2024',
    '2024-03-31T24:00',
    '2024-03-31 1:30',
    // `Date` skips a comment, also one without its `)`, so these have no zone it reads.
    '2024-03-31 01:30 (02:00 UTC',
    '2024-03-31 01:30 (02:00 PM UTC)',
  ])('leaves %j undecided, a form without a zone that only `Date` reads', (text) => {
    expect(outcomeInOslo('is_date_before', text, { joined: '2024-03-30T00:00:00Z' })).toBe('unsupported_definition')
    expect(outcomeInOslo('is_date_before', '2024-03-31T00:00:00Z', { joined: text })).toBe('missing_context')
    expect(outcomeInOslo('is_date_before', text, { joined: null })).toBe(false)
  })

  it('leaves the filter and the property value out of the message of an undecided date', () => {
    expect(() => inOslo('is_date_before', '2024-03-31T00:00:00Z', '1990/05/17')).toThrow(
      /^A property date can't be read in Europe\/Oslo locally$/
    )
    expect(() => inOslo('is_date_before', '2024/03/31', '2024-03-30T00:00:00Z')).toThrow(
      /^A filter date can't be read in Europe\/Oslo locally$/
    )
  })

  it.each([
    ['2024-03-31T10:00:00.123+02:00', '2024-03-31T08:00:00.123Z'],
    ['2024-03-31T01:30:00.1234567890Z', '2024-03-31T01:30:00.123Z'],
    ['2024-03-31 10:00:00+02:00', '2024-03-31T08:00:00Z'],
    ['2024-03-31 10:00:00 +01:00', '2024-03-31T09:00:00Z'],
    ['2024-03-31T10:00:00+0200', '2024-03-31T08:00:00Z'],
    ['2024-03-31 10:00:00+02', '2024-03-31T08:00:00Z'],
    ['2024-03-31 10:00 Z', '2024-03-31T10:00:00Z'],
    ['2022-05-01 00:00:00 GMT', '2022-05-01T00:00:00Z'],
    ['Sat, 30 Mar 2024 23:00:00 GMT', '2024-03-30T23:00:00Z'],
    ['Sat Mar 30 2024 16:00:00 GMT-0700 (Pacific Daylight Time)', '2024-03-30T23:00:00Z'],
    ['31 March 2024 10:00 UTC', '2024-03-31T10:00:00Z'],
    ['2024-03-31 10:00:00 UTC+2', '2024-03-31T08:00:00Z'],
    ['2024-03-31 10:00 PST', '2024-03-31T18:00:00Z'],
    ['Mar 31 2024 10:00 PM GMT+0200', '2024-03-31T20:00:00Z'],
    ['31 March 2024 10:00 am UTC', '2024-03-31T10:00:00Z'],
    ['2024-03-31 10:00:00+02:00 ', '2024-03-31T08:00:00Z'],
    ['Sat Mar 30 2024 16:00:00 GMT-0700 (Pacific Daylight Time)\n', '2024-03-30T23:00:00Z'],
  ])('reads %j, a form with a zone, as `Date` does', (text, instant) => {
    const before = new Date(Date.parse(instant) - 1).toISOString()
    expect(inOslo('is_date_before', text, before)).toBe(true)
    expect(inOslo('is_date_before', text, instant)).toBe(false)
    expect(inOslo('is_date_before', '2099-01-01T00:00:00Z', text)).toBe(true)
  })

  it('reads a long value with many times and zones quickly', () => {
    // `Date` reads a `(` without its `)` as a comment to the end, so it reads this value as
    // 01:00Z, the time and zone before the first `(`.
    const text = '2024-03-31 ' + '1:00Z('.repeat(50_000)
    const start = process.hrtime.bigint()

    expect(outcomeInOslo('is_date_before', '2024-03-31T01:00:01Z', { joined: text })).toBe(true)
    expect(outcomeInOslo('is_date_before', text, { joined: '2024-03-31T00:59:59Z' })).toBe(true)
    expect(outcomeInOslo('is_date_before', text, { joined: '2024-03-31T01:00:00Z' })).toBe(false)
    expect(Number(process.hrtime.bigint() - start) / 1e6).toBeLessThan(1000)
  })

  it('leaves a relative date before the year 1 undecided', () => {
    expect(outcomeInOslo('is_date_before', '-9999y', { joined: '2024-03-30T00:00:00Z' })).toBe('unsupported_definition')
  })
})

// --- Through the client ------------------------------------------------------------------------

const mockedFetch = vi.spyOn(globalThis, 'fetch')

function dateFlag(key: string, properties: object[]): object {
  return { id: 1, key, active: true, filters: { groups: [{ properties, rollout_percentage: 100 }] } }
}

const DEFINITIONS = {
  flags: [
    dateFlag('joined-before-march-31', [filter('is_date_before', '2024-03-31')]),
    dateFlag('joined-before-ten', [filter('is_date_before', '2024-03-31 10:00:00')]),
    dateFlag('in-recent-cohort', [{ key: 'id', type: 'cohort', value: 7 }]),
  ],
  cohorts: { '7': { type: 'AND', values: [{ type: 'AND', values: [filter('is_date_after', '2024-03-31')] }] } },
  group_type_mapping: {},
}

describe('the project timezone of the definitions', () => {
  const clients: PostHog[] = []

  beforeEach(() => {
    vi.setSystemTime(new Date('2024-03-31T12:00:00Z'))
  })

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.shutdown()))
  })

  /** A client with local evaluation of `localFlags`, whose `/flags` answers with `decideFlags`. */
  const setUp = (localFlags: object | undefined, options: object = {}, decideFlags?: object): PostHog => {
    mockedFetch.mockImplementation(apiImplementation({ localFlags, decideFlags }))
    const client = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      personalApiKey: 'TEST_PERSONAL_API_KEY',
      fetchRetryCount: 0,
      ...options,
    })
    clients.push(client)
    return client
  }

  const read = (definitions: object, joined: string): Promise<Record<string, unknown>> =>
    setUp(definitions).getAllFlags('reader', { personProperties: { joined }, onlyEvaluateLocally: true })

  it('reads the dates of filters and cohorts in the timezone', async () => {
    expect(await read({ ...DEFINITIONS, timezone: OSLO }, '2024-03-30T23:30:00Z')).toEqual({
      'joined-before-march-31': false,
      'joined-before-ten': true,
      'in-recent-cohort': true,
    })
  })

  it('leaves a flag whose date the timezone skips to the server', async () => {
    const definitions = {
      flags: [dateFlag('joined-in-skipped-hour', [filter('is_date_before', '2024-03-31 02:30')])],
      cohorts: {},
      group_type_mapping: {},
      timezone: OSLO,
    }
    const posthog = setUp(definitions, {}, { 'joined-in-skipped-hour': 'server-result' })
    const personProperties = { joined: '2024-03-30T00:00:00Z' }

    const snapshot = await posthog.evaluateFlags('reader', { personProperties, onlyEvaluateLocally: true })
    expect(snapshot.unresolvedFlags).toEqual({ 'joined-in-skipped-hour': 'unsupported_definition' })
    // Also without the property: the filter value is one local evaluation cannot read.
    const withoutProperty = await posthog.evaluateFlags('reader', { onlyEvaluateLocally: true })
    expect(withoutProperty.unresolvedFlags).toEqual({ 'joined-in-skipped-hour': 'unsupported_definition' })
    expect(await posthog.getFeatureFlag('joined-in-skipped-hour', 'reader', { personProperties })).toBe('server-result')
    // A known-absent key resolves without reading the filter value.
    expect(
      await posthog.getFeatureFlag('joined-in-skipped-hour', 'reader', {
        personPropertyKeysKnownAbsent: ['joined'],
        onlyEvaluateLocally: true,
      })
    ).toBe(false)
  })

  it('lets a later rule decide only when an undecided date rule could not change the value', async () => {
    const beforeApril = filter('is_date_before', '2024-04-01')
    const twoRules = (key: string, first: object, filters: object = {}): object => ({
      id: 1,
      key,
      active: true,
      filters: { groups: [first, { properties: [], rollout_percentage: 100 }], ...filters },
    })
    const posthog = setUp({
      flags: [
        // With early exit, a person the first rule matches gets false.
        twoRules('early-exit', { properties: [beforeApril], rollout_percentage: 0 }, { early_exit: true }),
        twoRules(
          'early-exit-cohort',
          { properties: [{ key: 'id', type: 'cohort', value: 8 }], rollout_percentage: 0 },
          { early_exit: true }
        ),
        twoRules(
          'early-exit-skipped-hour',
          { properties: [filter('is_date_before', '2024-03-31 02:30')], rollout_percentage: 0 },
          { early_exit: true }
        ),
        twoRules(
          'variant-of-its-own',
          { properties: [beforeApril], rollout_percentage: 100, variant: 'early' },
          {
            multivariate: {
              variants: [
                { key: 'early', rollout_percentage: 0 },
                { key: 'late', rollout_percentage: 100 },
              ],
            },
          }
        ),
        // Both rules give true.
        twoRules('either-rule', { properties: [beforeApril], rollout_percentage: 100 }),
      ],
      cohorts: { '8': { type: 'AND', values: [{ type: 'AND', values: [beforeApril] }] } },
      group_type_mapping: {},
      timezone: OSLO,
    })
    const evaluate = (joined: string): ReturnType<PostHog['evaluateFlags']> =>
      posthog.evaluateFlags('reader', { personProperties: { joined }, onlyEvaluateLocally: true })

    // `Date` reads the hour without its leading zero; this evaluator does not.
    const undecided = await evaluate('2024-03-31 1:30')
    expect(undecided.unresolvedFlags).toEqual({
      'early-exit': 'missing_context',
      'early-exit-cohort': 'missing_context',
      'early-exit-skipped-hour': 'unsupported_definition',
      'variant-of-its-own': 'missing_context',
    })
    expect(undecided.getFlag('either-rule')).toBe(true)
    const decided = await evaluate('2024-03-31 01:30')
    expect(decided.unresolvedFlags).toEqual({ 'early-exit-skipped-hour': 'unsupported_definition' })
    expect(decided.getFlag('early-exit')).toBe(false)
    expect(decided.getFlag('early-exit-cohort')).toBe(false)
    expect(decided.getFlag('variant-of-its-own')).toBe('early')
  })

  it('reads the person dates of a group condition in the timezone', async () => {
    const organizationFlag = (key: string, properties: object[]): object => ({
      ...dateFlag(key, properties),
      filters: { aggregation_group_type_index: 0, groups: [{ properties, rollout_percentage: 100 }] },
    })
    const posthog = setUp({
      flags: [
        organizationFlag('organization-of-early-joiner', [filter('is_date_before', '2024-03-31')]),
        organizationFlag('organization-in-recent-cohort', [{ key: 'id', type: 'cohort', value: 7 }]),
        organizationFlag('organization-of-skipped-hour-joiner', [filter('is_date_before', '2024-03-31 02:30')]),
      ],
      cohorts: DEFINITIONS.cohorts,
      group_type_mapping: { '0': 'organization' },
      timezone: OSLO,
    })
    const groups = { organization: 'acme' }

    // The person joined after midnight in Oslo. The organization's date is not the one read.
    const flags = await posthog.getAllFlags('reader', {
      groups,
      personProperties: { joined: '2024-03-30T23:30:00Z' },
      groupProperties: { organization: { joined: '2024-03-30T00:00:00Z' } },
      onlyEvaluateLocally: true,
    })
    expect(flags).toEqual({ 'organization-of-early-joiner': false, 'organization-in-recent-cohort': true })
    // Without the person's date, a filter value the timezone skips is the reason, whatever the
    // organization has.
    const withoutDate = await posthog.evaluateFlags('reader', {
      groups,
      groupProperties: { organization: { joined: null } },
      onlyEvaluateLocally: true,
    })
    expect(withoutDate.unresolvedFlags).toEqual({
      'organization-of-early-joiner': 'missing_context',
      'organization-in-recent-cohort': 'missing_context',
      'organization-of-skipped-hour-joiner': 'unsupported_definition',
    })
  })

  it.each([
    ['without a timezone', {}],
    ['with a timezone this runtime does not know', { timezone: 'Mars/Olympus_Mons' }],
    ['with a timezone that is not a string', { timezone: 60 }],
  ])('reads dates as before %s', async (_name, fields) => {
    // Midnight UTC for the bare date, 17:00Z for 10:00 in Los Angeles.
    expect(await read({ ...DEFINITIONS, ...fields }, '2024-03-30T23:30:00Z')).toEqual({
      'joined-before-march-31': true,
      'joined-before-ten': true,
      'in-recent-cohort': false,
    })
    expect(await read({ ...DEFINITIONS, ...fields }, '2024-03-31T16:59:59Z')).toEqual({
      'joined-before-march-31': false,
      'joined-before-ten': true,
      'in-recent-cohort': true,
    })
  })

  it('takes the timezone from cached definitions', async () => {
    const posthog = setUp(undefined, {
      flagDefinitionCacheProvider: {
        getFlagDefinitions: () => ({ ...DEFINITIONS, groupTypeMapping: {}, timezone: OSLO }),
        shouldFetchFlagDefinitions: () => false,
        onFlagDefinitionsReceived: () => {},
        shutdown: () => {},
      },
    })

    expect(
      await posthog.getFeatureFlag('joined-before-march-31', 'reader', {
        personProperties: { joined: '2024-03-30T23:30:00Z' },
        onlyEvaluateLocally: true,
      })
    ).toBe(false)
    expect(mockedFetch).not.toHaveBeenCalled()
  })
})
