import type { Properties } from '@posthog/types'

import type { PropertyFilters, PropertyOperator } from '../types'

export const isValidRegex = (pattern: string): boolean => {
  try {
    new RegExp(pattern)
  } catch {
    return false
  }
  return true
}

interface Quantifier {
  length: number
  min: number
  max: number
}

const quantifierAt = (pattern: string, index: number): Quantifier | null => {
  const character = pattern[index]
  if (character === '*') {
    return { length: 1, min: 0, max: Infinity }
  }
  if (character === '+') {
    return { length: 1, min: 1, max: Infinity }
  }
  if (character === '?') {
    return { length: 1, min: 0, max: 1 }
  }
  if (character !== '{') {
    return null
  }
  const repetition = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(index))
  if (!repetition) {
    return null
  }
  const min = Number(repetition[1])
  const max = repetition[2] ? (repetition[3] === '' ? Infinity : Number(repetition[3])) : min
  return { length: repetition[0].length, min, max }
}

interface Atom {
  source: string
  literal?: string
  zeroWidth?: boolean
  min: number
  max: number
}

interface Group {
  atoms: Atom[]
  variable: boolean
  // Alternation, nested groups and escapes we can't evaluate rule out the delimiter exemption.
  complex: boolean
}

const newGroup = (): Group => ({ atoms: [], variable: false, complex: false })

const ESCAPED_CONTROL_CHARACTERS: Record<string, string> = { n: '\n', r: '\r', t: '\t', f: '\f', v: '\v' }

const atomCanMatch = (atom: Atom, character: string): boolean => {
  if (atom.zeroWidth) {
    return false
  }
  try {
    return new RegExp(`^(?:${atom.source})$`).test(character)
  } catch {
    return true
  }
}

const isRequiredLiteral = (atom: Atom): boolean => atom.literal !== undefined && atom.min === atom.max && atom.min > 0

/**
 * A repeated group is linear when one required literal splits every iteration and no other term can
 * match it, with at most one variable term between consecutive occurrences, as in `(?:/[^/]+)*`.
 */
const isDelimiterSplit = (group: Group): boolean => {
  if (group.complex) {
    return false
  }
  const delimiters = group.atoms.filter(isRequiredLiteral).map((atom) => atom.literal as string)
  return delimiters.some((delimiter) => {
    const isDelimiter = (atom: Atom): boolean => isRequiredLiteral(atom) && atom.literal === delimiter
    if (!group.atoms.every((atom) => isDelimiter(atom) || !atomCanMatch(atom, delimiter))) {
      return false
    }
    const first = group.atoms.findIndex(isDelimiter)
    let variableTerms = 0
    for (let offset = 1; offset <= group.atoms.length; offset++) {
      const atom = group.atoms[(first + offset) % group.atoms.length]
      if (isDelimiter(atom)) {
        variableTerms = 0
      } else if (atom.max > atom.min && ++variableTerms > 1) {
        return false
      }
    }
    return true
  })
}

/**
 * Detects repeated groups that can backtrack exponentially or polynomially, which would stall the
 * synchronous capture path. A group repeated more than once that contains a variable-length term, as in
 * `(a+)+` or `(a{1,3}){20}`, is flagged unless a required delimiter that no other term can match splits
 * every iteration, as in `(?:/[^/]+)*` or `([0-9]{1,3}\.){3}`.
 * Overlapping alternation such as `(a|a)*` is not detected.
 */
export const hasNestedQuantifier = (pattern: string): boolean => {
  const groups: Group[] = [newGroup()]
  let closedGroup: Group | undefined
  let lastAtom: Atom | undefined
  let previousWasQuantifier = false

  for (let index = 0; index < pattern.length; index++) {
    const character = pattern[index]
    const justClosed = closedGroup
    const atomBefore = lastAtom
    const isLazyModifier = previousWasQuantifier && character === '?'
    closedGroup = undefined
    lastAtom = undefined
    previousWasQuantifier = false
    const current = groups[groups.length - 1]

    if (isLazyModifier) {
      continue
    }

    const quantifier = justClosed || atomBefore ? quantifierAt(pattern, index) : null
    if (quantifier) {
      if (justClosed && quantifier.max > 1 && justClosed.variable && !isDelimiterSplit(justClosed)) {
        return true
      }
      if (atomBefore) {
        atomBefore.min *= quantifier.min
        atomBefore.max *= quantifier.max
      }
      current.variable ||= quantifier.max > quantifier.min
      index += quantifier.length - 1
      previousWasQuantifier = true
      continue
    }

    let atom: Atom | undefined
    if (character === '\\') {
      const escaped = pattern[index + 1] ?? ''
      index++
      if (/[uxckpP0-9]/.test(escaped)) {
        current.complex = true
        atom = { source: '[^]', min: 1, max: 1 }
      } else if (escaped === 'b' || escaped === 'B') {
        atom = { source: '', zeroWidth: true, min: 1, max: 1 }
      } else if (/[dDwWsS]/.test(escaped)) {
        atom = { source: `\\${escaped}`, min: 1, max: 1 }
      } else {
        atom = { source: `\\${escaped}`, literal: ESCAPED_CONTROL_CHARACTERS[escaped] ?? escaped, min: 1, max: 1 }
      }
    } else if (character === '[') {
      const start = index
      for (index++; index < pattern.length && pattern[index] !== ']'; index++) {
        if (pattern[index] === '\\') {
          index++
        }
      }
      atom = { source: pattern.slice(start, index + 1), min: 1, max: 1 }
    } else if (character === '(') {
      const group = newGroup()
      if (pattern[index + 1] === '?') {
        const prefix = /^\(\?(?::|=|!|<=|<!|<[^>]*>)/.exec(pattern.slice(index))
        if (prefix) {
          index += prefix[0].length - 1
          group.complex = /^\(\?<?[=!]/.test(prefix[0])
        } else {
          index++
          group.complex = true
        }
      }
      groups.push(group)
    } else if (character === ')') {
      if (groups.length > 1) {
        const group = groups.pop() as Group
        const parent = groups[groups.length - 1]
        parent.variable ||= group.variable
        parent.complex = true
        closedGroup = group
      }
    } else if (character === '|') {
      current.complex = true
    } else if (character === '^' || character === '$') {
      atom = { source: '', zeroWidth: true, min: 1, max: 1 }
    } else if (character === '.') {
      atom = { source: '.', min: 1, max: 1 }
    } else {
      atom = { source: character, literal: character, min: 1, max: 1 }
    }

    if (atom) {
      current.atoms.push(atom)
      lastAtom = atom
    }
  }
  return false
}

const MAX_COMPILED_PATTERNS = 100
const INVALID = 'invalid'
const UNSAFE = 'unsafe'
type CompiledPattern = RegExp | typeof INVALID | typeof UNSAFE
const compiledPatterns = new Map<string, CompiledPattern>()
const warnedPatterns = new Set<string>()

// Reads console.warn at call time and skips console plugins (session replay, logs capture) that
// mark their wrappers with `__rrweb_original__`, so the warning never becomes a captured customer log.
const warnRejectedPattern = (pattern: string): void => {
  try {
    let warn: unknown = typeof console !== 'undefined' ? console.warn : undefined
    while (typeof warn === 'function' && '__rrweb_original__' in warn) {
      warn = (warn as { __rrweb_original__?: unknown }).__rrweb_original__
    }
    if (typeof warn === 'function') {
      warn.call(
        console,
        '[PostHog]',
        `Ignoring regex "${pattern}": a repeated group containing repetition can stall matching, so filters using it never match.`
      )
    }
  } catch {
    // Logging must never interrupt matching.
  }
}

const compilePattern = (pattern: string): CompiledPattern => {
  if (typeof pattern !== 'string') {
    return INVALID
  }
  const cached = compiledPatterns.get(pattern)
  if (cached !== undefined) {
    return cached
  }

  let compiled: CompiledPattern
  try {
    compiled = new RegExp(pattern)
  } catch {
    compiled = INVALID
  }
  if (compiled !== INVALID && hasNestedQuantifier(pattern)) {
    compiled = UNSAFE
    if (!warnedPatterns.has(pattern) && warnedPatterns.size < MAX_COMPILED_PATTERNS) {
      warnedPatterns.add(pattern)
      warnRejectedPattern(pattern)
    }
  }

  // Map.prototype.keys is unavailable in IE11, so drop the whole cache instead of the oldest entry.
  if (compiledPatterns.size >= MAX_COMPILED_PATTERNS) {
    compiledPatterns.clear()
  }
  compiledPatterns.set(pattern, compiled)
  return compiled
}

const isUnsafePattern = (pattern: string): boolean => compilePattern(pattern) === UNSAFE

export const isMatchingRegex = (value: string, pattern: string): boolean => {
  const regex = compilePattern(pattern)
  if (regex === INVALID || regex === UNSAFE) {
    return false
  }

  try {
    return regex.test(value)
  } catch {
    return false
  }
}

const toLowerCase = (value: string): string => value.toLowerCase()

export const propertyComparisons: Record<PropertyOperator, (targets: string[], values: string[]) => boolean> = {
  exact: (targets, values) => values.some((value) => targets.some((target) => value === target)),
  is_not: (targets, values) => values.every((value) => targets.every((target) => value !== target)),
  regex: (targets, values) => values.some((value) => targets.some((target) => isMatchingRegex(value, target))),
  not_regex: (targets, values) =>
    !targets.some(isUnsafePattern) &&
    values.every((value) => targets.every((target) => !isMatchingRegex(value, target))),
  icontains: (targets, values) =>
    values.map(toLowerCase).some((value) => targets.map(toLowerCase).some((target) => value.includes(target))),
  not_icontains: (targets, values) =>
    values.map(toLowerCase).every((value) => targets.map(toLowerCase).every((target) => !value.includes(target))),
  gt: (targets, values) =>
    values.some((value) => {
      const numValue = parseFloat(value)
      return !isNaN(numValue) && targets.some((target) => numValue > parseFloat(target))
    }),
  lt: (targets, values) =>
    values.some((value) => {
      const numValue = parseFloat(value)
      return !isNaN(numValue) && targets.some((target) => numValue < parseFloat(target))
    }),
}

/**
 * Matches every configured filter against event properties. Missing and null
 * properties never match, including for negative operators.
 */
export function matchPropertyFilters(
  propertyFilters: PropertyFilters | undefined,
  eventProperties: Properties | undefined
): boolean {
  if (!propertyFilters) {
    return true
  }

  return Object.entries(propertyFilters).every(([propertyName, filter]) => {
    const eventPropertyValue = eventProperties?.[propertyName]

    if (eventPropertyValue === undefined || eventPropertyValue === null) {
      return false
    }

    const comparisonFunction = propertyComparisons[filter.operator]
    if (!comparisonFunction) {
      return false
    }

    return comparisonFunction(filter.values.map(String), [String(eventPropertyValue)])
  })
}
