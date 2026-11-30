import type { Properties } from '@posthog/types'

import type { Logger, PropertyFilters, PropertyOperator } from '../types'
import { createLogger } from '../utils/logger'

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
  variable: boolean
  repeating: boolean
}

const quantifierAt = (pattern: string, index: number): Quantifier | null => {
  const character = pattern[index]
  if (character === '*' || character === '+') {
    return { length: 1, variable: true, repeating: true }
  }
  if (character === '?') {
    return { length: 1, variable: true, repeating: false }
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
  return { length: repetition[0].length, variable: max > min, repeating: max > 1 }
}

/**
 * Detects a repeated group containing a variable-length term, such as `(a+)+`, `(?:x*y)*` or `(a?a?)+`.
 * JavaScript's backtracking engine can take exponential time on these, which would stall the
 * synchronous capture path. Overlapping alternation such as `(a|a)*` is not detected.
 */
export const hasNestedQuantifier = (pattern: string): boolean => {
  const groupIsVariable: boolean[] = [false]
  let previousWasVariableGroup = false
  let previousWasQuantifier = false

  for (let index = 0; index < pattern.length; index++) {
    const character = pattern[index]
    const closedVariableGroup = previousWasVariableGroup
    const isLazyModifier = previousWasQuantifier && character === '?'
    previousWasVariableGroup = false
    previousWasQuantifier = false

    if (isLazyModifier) {
      continue
    }
    if (character === '\\') {
      index++
    } else if (character === '[') {
      for (index++; index < pattern.length && pattern[index] !== ']'; index++) {
        if (pattern[index] === '\\') {
          index++
        }
      }
    } else if (character === '(') {
      groupIsVariable.push(false)
      if (pattern[index + 1] === '?') {
        index++
      }
    } else if (character === ')') {
      const isVariable = groupIsVariable.length > 1 && !!groupIsVariable.pop()
      groupIsVariable[groupIsVariable.length - 1] ||= isVariable
      previousWasVariableGroup = isVariable
    } else {
      const quantifier = quantifierAt(pattern, index)
      if (quantifier) {
        if (closedVariableGroup && quantifier.repeating) {
          return true
        }
        if (quantifier.variable) {
          groupIsVariable[groupIsVariable.length - 1] = true
        }
        index += quantifier.length - 1
        previousWasQuantifier = true
      }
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
let regexLogger: Logger | undefined

const compilePattern = (pattern: string): CompiledPattern => {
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
      regexLogger ??= createLogger('[PostHog]')
      regexLogger.warn(
        `Ignoring regex "${pattern}": a repeated group containing repetition can stall matching, so filters using it never match.`
      )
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
    values.every((value) => targets.every((target) => !isUnsafePattern(target) && !isMatchingRegex(value, target))),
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
