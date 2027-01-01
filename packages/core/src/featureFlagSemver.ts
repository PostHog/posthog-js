/**
 * Semantic versions the way the flags service reads them.
 *
 * It compares versions with full semantic version ordering, so a pre-release sorts below its
 * release, and a range matches a pre-release only when the range names one for the same version.
 */

export const SEMVER_OPERATORS = [
  'semver_eq',
  'semver_neq',
  'semver_gt',
  'semver_gte',
  'semver_lt',
  'semver_lte',
  'semver_tilde',
  'semver_caret',
  'semver_wildcard',
]

const MAX_U64 = '18446744073709551615'
// What the flags service trims from a version string: the Unicode White_Space characters.
const WHITESPACE =
  '\t\n\v\f\r \x85\xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000'
const INTEGER = '(?:0|[1-9][0-9]*)'
const PRE_RELEASE_PART = `(?:${INTEGER}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)`
const PRE_RELEASE = `${PRE_RELEASE_PART}(?:\\.${PRE_RELEASE_PART})*`
const BUILD = '[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*'
const VERSION_PATTERN = /* @__PURE__ */ new RegExp(
  `^(${INTEGER})\\.(${INTEGER})\\.(${INTEGER})(?:-(${PRE_RELEASE}))?(?:\\+(${BUILD}))?$`
)
// A version requirement: a version that may end early, or in wildcard components.
const REQUIREMENT_PATTERN = /* @__PURE__ */ new RegExp(
  `^(?<major>${INTEGER})` +
    `(?:(?<anyMinor>\\.[xX*](?:\\.[xX*])?)` +
    `|\\.(?<minor>${INTEGER})` +
    `(?:(?<anyPatch>\\.[xX*])` +
    `|\\.(?<patch>${INTEGER})(?:-(?<pre>${PRE_RELEASE}))?(?:\\+${BUILD})?)?)?$`
)

export type SemverVersion = {
  readonly major: bigint
  readonly minor: bigint
  readonly patch: bigint
  readonly pre: string
  readonly build: string
}

// A sort key: numbers, bigints, strings and nested keys, compared in order.
type SortKey = readonly (number | bigint | string | SortKey)[]
type VersionKey = { readonly kind: 'version'; readonly key: SortKey }

/** What a filter compares with: the sort key of one version, or a range. */
export type SemverOperand = VersionKey | Requirement

/** A version range. `major`, `minor` and `patch` are `null` where any number matches. */
type Requirement = {
  readonly kind: 'tilde' | 'caret' | 'wildcard'
  readonly major: bigint | null
  readonly minor: bigint | null
  readonly patch: bigint | null
  readonly pre: string
}

function compareKeys(left: SortKey, right: SortKey): number {
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const a = left[index]
    const b = right[index]
    const difference =
      Array.isArray(a) && Array.isArray(b)
        ? compareKeys(a, b)
        : (a as number) < (b as number)
          ? -1
          : (a as number) > (b as number)
            ? 1
            : 0
    if (difference !== 0) {
      return difference
    }
  }
  return left.length - right.length
}

function isU64(digits: string): boolean {
  const significant = digits.replace(/^0+/, '')
  // Digit strings of one length sort like their numbers, so loading this module needs no BigInt.
  return significant.length < MAX_U64.length || (significant.length === MAX_U64.length && significant <= MAX_U64)
}

function stripWhitespace(text: string): string {
  let start = 0
  let end = text.length
  while (start < end && WHITESPACE.includes(text[start])) {
    start++
  }
  while (end > start && WHITESPACE.includes(text[end - 1])) {
    end--
  }
  return text.slice(start, end)
}

/**
 * Reads a version the way the flags service does, or `null` when it is not one. One leading `v` is
 * dropped, a missing minor or patch number is zero, and leading zeros of the three numbers are
 * ignored.
 */
export function parseSemverVersion(text: string): SemverVersion | null {
  const match = VERSION_PATTERN.exec(canonicalVersion(trimVersion(text)))
  if (match === null || ![match[1], match[2], match[3]].every(isU64)) {
    return null
  }
  return {
    major: BigInt(match[1]),
    minor: BigInt(match[2]),
    patch: BigInt(match[3]),
    pre: match[4] ?? '',
    build: match[5] ?? '',
  }
}

function trimVersion(text: string): string {
  return stripWhitespace(text.startsWith('v') ? text.slice(1) : text)
}

function canonicalVersion(version: string): string {
  const suffix = version.search(/[-+]/)
  const core = suffix === -1 ? version : version.slice(0, suffix)
  const parts = core.split('.').map(stripLeadingZeros)
  while (parts.length < 3) {
    parts.push('0')
  }
  return parts.join('.') + version.slice(core.length)
}

function stripLeadingZeros(part: string): string {
  if (!/^[0-9]+$/.test(part)) {
    return part
  }
  return part.replace(/^0+/, '') || '0'
}

/** Orders pre-releases: a release is above each of its pre-releases. */
function preReleaseKey(pre: string): SortKey {
  if (pre === '') {
    return [1]
  }
  // A numeric part is below a text part, and numeric parts compare as numbers.
  return [0, pre.split('.').map((part) => (/^[0-9]+$/.test(part) ? [0, part.length, part] : [1, part]))]
}

function buildKey(build: string): SortKey {
  return build.split('.').map((part) => {
    if (part === '' || /^[0-9]+$/.test(part)) {
      const digits = part.replace(/^0+/, '')
      return [0, digits.length, digits, part.length]
    }
    return [1, part]
  })
}

function versionKey(version: SemverVersion): SortKey {
  return [version.major, version.minor, version.patch, preReleaseKey(version.pre), buildKey(version.build)]
}

/** Reads the value of a `semver_*` filter, or `null` when the operator cannot use it or is not one of them. */
export function readSemverOperand(operator: string, text: string): SemverOperand | null {
  if (!SEMVER_OPERATORS.includes(operator)) {
    return null
  }
  if (operator === 'semver_wildcard') {
    // The flags service writes "*" as "x", which is a letter inside a pre-release.
    const parts = trimVersion(text).split('.').map(stripLeadingZeros)
    return parseRequirement(parts.join('.').replace(/\*/g, 'x'), null)
  }
  if (operator === 'semver_tilde' || operator === 'semver_caret') {
    return parseRequirement(canonicalVersion(trimVersion(text)), operator === 'semver_tilde' ? 'tilde' : 'caret')
  }
  const version = parseSemverVersion(text)
  return version && { kind: 'version', key: versionKey(version) }
}

/** Compares a version with what {@link readSemverOperand} returned for the same operator. */
export function matchSemverOperand(operator: string, version: SemverVersion, operand: SemverOperand): boolean {
  if (operand.kind !== 'version') {
    // A `semver_wildcard` filter without a wildcard is read as a caret range.
    const readsKind =
      operator === `semver_${operand.kind}` || (operator === 'semver_wildcard' && operand.kind === 'caret')
    return readsKind && satisfies(version, operand)
  }
  const order = compareKeys(versionKey(version), operand.key)
  switch (operator) {
    case 'semver_eq':
      return order === 0
    case 'semver_neq':
      return order !== 0
    case 'semver_gt':
      return order > 0
    case 'semver_gte':
      return order >= 0
    case 'semver_lt':
      return order < 0
    case 'semver_lte':
      return order <= 0
    default:
      return false
  }
}

function parseRequirement(text: string, kind: Requirement['kind'] | null): Requirement | null {
  if (kind === null && /^[xX]$/.test(text)) {
    return { kind: 'wildcard', major: null, minor: null, patch: null, pre: '' }
  }
  const groups = REQUIREMENT_PATTERN.exec(text)?.groups
  if (groups === undefined) {
    return null
  }
  const { major, minor, patch } = groups
  if (![major, minor, patch].every((number) => !number || isU64(number))) {
    return null
  }
  // Without a wildcard the flags service reads a bare version as a caret range.
  const resolvedKind = kind ?? (groups.anyMinor || groups.anyPatch ? 'wildcard' : 'caret')
  return {
    kind: resolvedKind,
    major: BigInt(major),
    minor: minor ? BigInt(minor) : null,
    patch: patch ? BigInt(patch) : null,
    pre: groups.pre ?? '',
  }
}

function satisfies(version: SemverVersion, requirement: Requirement): boolean {
  if (!inRange(version, requirement)) {
    return false
  }
  // A pre-release matches only a range that names a pre-release of the same version.
  return (
    version.pre === '' ||
    (requirement.pre !== '' &&
      version.major === requirement.major &&
      version.minor === requirement.minor &&
      version.patch === requirement.patch)
  )
}

function inRange(version: SemverVersion, requirement: Requirement): boolean {
  const { kind, major, minor, patch, pre } = requirement
  if (major === null) {
    return true
  }
  if (version.major !== major) {
    return false
  }
  if (kind === 'wildcard') {
    return (
      (minor === null || minor === version.minor) && (patch === null || patch === version.patch) && version.pre === pre
    )
  }
  const reached = compareKeys(preReleaseKey(version.pre), preReleaseKey(pre)) >= 0
  if (kind === 'tilde') {
    if (minor !== null && version.minor !== minor) {
      return false
    }
    if (patch !== null && version.patch !== patch) {
      return version.patch > patch
    }
    return reached
  }
  // A caret range keeps the leftmost number that is not zero.
  if (minor === null) {
    return true
  }
  if (patch === null) {
    return major > BigInt(0) ? version.minor >= minor : version.minor === minor
  }
  if (major > BigInt(0)) {
    if (version.minor !== minor) {
      return version.minor > minor
    }
    if (version.patch !== patch) {
      return version.patch > patch
    }
  } else if (minor > BigInt(0)) {
    if (version.minor !== minor) {
      return false
    }
    if (version.patch !== patch) {
      return version.patch > patch
    }
  } else if (version.minor !== minor || version.patch !== patch) {
    return false
  }
  return reached
}
