import { InconclusiveMatchError, matchFeatureFlagProperty } from '../featureFlagLocalEvaluation'
import { matchSemverOperand, parseSemverVersion, readSemverOperand, SEMVER_OPERATORS } from '../featureFlagSemver'

const matches = (operator: string, filter: string, version: string | number): boolean =>
  matchFeatureFlagProperty({ key: 'version', operator, value: filter }, { version })

describe('feature flag semver matching', () => {
  // Expected results are those of the flags service (`property_matching.rs` with the `semver` crate).
  test.each([
    // A pre-release sorts below its release.
    ['semver_gte', '2.0.0', '2.0.0-beta.1', false],
    ['semver_gt', '1.2.3-alpha.2', '1.2.3-alpha.10', true],
    ['semver_gt', '1.2.3-alpha', '1.2.3-alpha.1', true],
    ['semver_gt', '1.2.3-1', '1.2.3-alpha', true],
    ['semver_eq', '1.2.3', '1.2.3-alpha', false],
    // Build metadata takes part in the ordering, but not in ranges.
    ['semver_lt', '1.2.3+build.2', '1.2.3+build.1', true],
    ['semver_eq', '1.2.3', '1.2.3+build.1', false],
    ['semver_tilde', '1.2.3', '1.2.3+build.1', true],
    ['semver_caret', '1.2.3+build.2', '1.2.3+build.1', true],
    ['semver_wildcard', '1.2.*', '1.2.3+build.1', true],
    // A leading "v", outer whitespace, leading zeros and missing numbers.
    ['semver_eq', 'v 1.02', '1.2.0', true],
    ['semver_eq', '1.2.0', ' 1.02 ', true],
    ['semver_eq', '3.8.0', '3.08', true],
    ['semver_eq', '1.2.0', ' v1.02 ', false],
    ['semver_eq', '1.2.0', 1.2, true],
    ['semver_tilde', '1.2.0', 1.2, true],
    // Tilde and caret pad a short filter value with zeros.
    ['semver_tilde', '1', '1.0.9', true],
    ['semver_tilde', '1', '1.1.0', false],
    ['semver_caret', '0', '0.0.0', true],
    ['semver_caret', '0', '0.0.1', false],
    ['semver_caret', '0.2.3', '0.2.9', true],
    ['semver_caret', '0.2.3', '0.3.0', false],
    ['semver_caret', '1.2.3', '2.0.0', false],
    // A range matches a pre-release only if it names one of the same version.
    ['semver_caret', '1.2.3', '1.3.0-alpha', false],
    ['semver_caret', '1.2.3-alpha', '1.2.3-beta', true],
    ['semver_caret', '1.2.3-alpha', '1.2.4-beta', false],
    ['semver_tilde', '1.2.3-beta.1', '1.2.3-beta.2', true],
    ['semver_tilde', '1.2.3-beta.1', '1.2.4-beta.1', false],
    // Without a wildcard, a wildcard filter is a caret range.
    ['semver_wildcard', '1.2', '1.9.0', true],
    ['semver_wildcard', '1.2', '1.1.0', false],
    ['semver_wildcard', '1.2.*', '1.3.0', false],
    ['semver_wildcard', '1.X', '1.9.0', true],
    ['semver_wildcard', '1.*.*', '1.9.0', true],
    ['semver_wildcard', '1.*', '1.2.3-alpha', false],
    // Numbers go up to the largest u64.
    ['semver_eq', '18446744073709551615.0.0', '18446744073709551615.0.0', true],
    ['semver_gt', '18446744073709551614.0.0', '18446744073709551615.0.0', true],
    ['semver_gt', '1.0.0', '18446744073709551616.0.0', false],
  ])('%s with filter %j and version %j returns %j', (operator, filter, version, expected) => {
    expect(matches(operator, filter, version)).toBe(expected)
  })

  test.each(['*', 'x', 'X', ' * ', 'v*'])('the wildcard %j matches every release', (filter) => {
    expect(matches('semver_wildcard', filter, '1.0.0')).toBe(true)
    expect(matches('semver_wildcard', filter, '99.99.99')).toBe(true)
    expect(matches('semver_wildcard', filter, '1.2.3-beta.1')).toBe(false)
    expect(matches('semver_wildcard', filter, 'not-a-version')).toBe(false)
  })

  test.each(['*.*', 'x.1', '1.*.3', '1.2.3.*', 'xx', '18446744073709551616.*'])(
    'the wildcard filter %j is inconclusive',
    (filter) => {
      expect(() => matches('semver_wildcard', filter, '1.0.0')).toThrow(InconclusiveMatchError)
    }
  )

  test('an empty pre-release in the filter is inconclusive', () => {
    expect(() => matches('semver_eq', '1.2.3-', '1.2.3')).toThrow(InconclusiveMatchError)
  })

  test.each(SEMVER_OPERATORS)('%s does not match a property that is not a version', (operator) => {
    for (const version of ['not-semver', '1.2.3.4', 'V1.2.3', '', '1..3', '1.2.3-01']) {
      expect(matches(operator, '1.2.3', version)).toBe(false)
    }
  })

  test('an operator that is not a semver operator reads and matches nothing', () => {
    const version = parseSemverVersion('1.2.3')!
    const operand = readSemverOperand('semver_eq', '1.2.3')!

    expect(readSemverOperand('unknown', '1.2.3')).toBeNull()
    expect(matchSemverOperand('unknown', version, operand)).toBe(false)
  })

  test.each([
    ['semver_tilde', '1.2.3', ['semver_tilde']],
    ['semver_caret', '1.2.3', ['semver_caret', 'semver_wildcard']],
    ['semver_wildcard', '1.2.*', ['semver_wildcard']],
    // Read as a caret range.
    ['semver_wildcard', '1.2', ['semver_caret', 'semver_wildcard']],
  ])('a range read by %s from %j matches only with an operator of that range', (reader, filter, expected) => {
    const version = parseSemverVersion('1.2.3')!
    const operand = readSemverOperand(reader, filter)!

    expect(
      [...SEMVER_OPERATORS, 'unknown'].filter((operator) => matchSemverOperand(operator, version, operand))
    ).toEqual(expected)
  })
})
