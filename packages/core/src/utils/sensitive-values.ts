// Card number and SSN detection shared by browser/React Native autocapture and session replay body scrubbing.

// Matches credit card numbers (Visa 13/16/19, Mastercard 51-55 & 2221-2720, Discover, Amex, Diners, JCB)
/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export const anchoredCCRegex =
  /^(?:(4[0-9]{12}(?:[0-9]{3}){0,2})|(5[1-5][0-9]{14})|(2(?:22[1-9]|2[3-9][0-9]|[3-6][0-9]{2}|7[01][0-9]|720)[0-9]{12})|(6(?:011|5[0-9]{2})[0-9]{12})|(3[47][0-9]{13})|(3(?:0[0-5]|[68][0-9])[0-9]{11})|((?:2131|1800|35[0-9]{3})[0-9]{11}))$/
// Visible text can group a card number with any whitespace, such as a non-breaking space.
const groupedDigitsRegex = /[0-9][0-9\s-]*[0-9]/g
const digitGroupSeparatorRegex = /([\s-]+)/
/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export const maxCCLength = 19
// a card number is written in at most 5 groups; more groups means a list of numbers
const maxCCGroups = 5
const uuidLength = 36

/**
 * Longer element values are dropped rather than scanned, so one large attribute or text cannot slow a click.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const maxCheckedElementValueLength = 100000

// Matches US SSNs with optional dashes
/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export const anchoredSSNRegex = /^(\d{3}-?\d{2}-?\d{4})$/

/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export function passesLuhnCheck(value: string): boolean {
  let sum = 0
  let shouldDouble = false

  for (let i = value.length - 1; i >= 0; i--) {
    let digit = value.charCodeAt(i) - 48
    if (shouldDouble) {
      digit *= 2
      if (digit > 9) {
        digit -= 9
      }
    }
    sum += digit
    shouldDouble = !shouldDouble
  }

  return sum % 10 === 0
}

// The digit groups of a UUID can look like a card number.
function isInsideUuid(text: string, start: number, end: number): boolean {
  if (end - start > uuidLength) {
    return false
  }
  const windowStart = Math.max(0, start - uuidLength)
  const uuidRegex = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
  const nearbyText = text.slice(windowStart, end + uuidLength)
  let match: RegExpExecArray | null
  while ((match = uuidRegex.exec(nearbyText))) {
    const uuidStart = windowStart + match.index
    if (uuidStart <= start && end <= uuidStart + uuidLength) {
      return true
    }
    uuidRegex.lastIndex = match.index + 1
  }
  return false
}

/**
 * Removes the card numbers in a text. Only whole digit groups can form a card number, so a list of
 * unrelated numbers is kept.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function removeCreditCardNumbers(text: string): string {
  return text.replace(groupedDigitsRegex, (run: string, offset: number) => {
    const end = offset + run.length

    // digit groups are at the even indexes, their separators at the odd ones
    const parts = run.split(digitGroupSeparatorRegex)
    // every group that a match covers is removed, so an overlapping match leaves no card digits
    let removeUpTo = -1
    let kept = ''
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 0) {
        let digits = ''
        const lastGroup = Math.min(parts.length, i + 2 * maxCCGroups)
        for (let j = i; j < lastGroup && digits.length < maxCCLength; j += 2) {
          digits += parts[j]
          if (anchoredCCRegex.test(digits) && passesLuhnCheck(digits) && !isInsideUuid(text, offset, end)) {
            removeUpTo = Math.max(removeUpTo, j)
          }
        }
      }
      if (i > removeUpTo) {
        kept += parts[i]
      }
    }
    return kept
  })
}

/**
 * Whether a value is a Luhn-valid card number as a whole, or holds one in its digit groups.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const containsAnyCreditCardNumber = (value: string): boolean => {
  const compact = value.replace(/[- ]/g, '')
  return (anchoredCCRegex.test(compact) && passesLuhnCheck(compact)) || removeCreditCardNumbers(value) !== value
}

const networkCCLengths = [19, 16, 15, 14, 13]

// Whether anchoredCCRegex can match a number with these first two digits. Skips most positions of a long digit run.
function canStartCardNumber(first: number, second: number): boolean {
  return (
    first === 4 ||
    (first === 5 && second >= 1 && second <= 5) ||
    (first === 3 && (second === 0 || (second >= 4 && second <= 8))) ||
    (first === 2 && second >= 1 && second <= 7) ||
    (first === 6 && (second === 0 || second === 5)) ||
    (first === 1 && second === 8)
  )
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57
}

function isAsciiIdentifier(code: number): boolean {
  return isAsciiDigit(code) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95
}

// Network bodies exclude invalid SSN/ITIN groups and candidates within longer digit runs.
const networkSSNCandidateRegex = /(^|[^0-9])((?!000|666)[0-9]{3}-?(?!00)[0-9]{2}-?(?!0000)[0-9]{4})(?=$|([^0-9]))/g
const identifierCharacterRegex = /[0-9A-Za-z_]/

/**
 * Checks whether free-form text (such as a captured network body) contains a Luhn-valid payment
 * card number inside a delimited digit/space/hyphen run.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function containsCreditCardNumberInText(value: string): boolean {
  const len = value.length
  let i = 0

  // Scans runs matching (^|[^0-9A-Za-z_])([0-9][0-9 -]*[0-9])(?=$|[^0-9A-Za-z_]) in one pass to avoid CodeQL js/polynomial-redos backtracking.
  while (i < len) {
    if (!isAsciiDigit(value.charCodeAt(i)) || (i > 0 && isAsciiIdentifier(value.charCodeAt(i - 1)))) {
      i++
      continue
    }

    let j = i
    let lastValidEnd = -1
    while (j < len) {
      const code = value.charCodeAt(j)
      if (isAsciiDigit(code)) {
        if (j + 1 === len || !isAsciiIdentifier(value.charCodeAt(j + 1))) {
          lastValidEnd = j
        }
      } else if (code !== 32 && code !== 45) {
        break
      }
      j++
    }

    if (lastValidEnd > i) {
      const candidate = value.slice(i, lastValidEnd + 1).replace(/[- ]/g, '')

      for (let start = 0; start < candidate.length - 1; start++) {
        if (!canStartCardNumber(candidate.charCodeAt(start) - 48, candidate.charCodeAt(start + 1) - 48)) {
          continue
        }
        for (const length of networkCCLengths) {
          const end = start + length
          if (end <= candidate.length) {
            const possibleCardNumber = candidate.slice(start, end)
            if (anchoredCCRegex.test(possibleCardNumber) && passesLuhnCheck(possibleCardNumber)) {
              return true
            }
          }
        }
      }
    }

    i = j
  }

  return false
}

/**
 * Checks whether free-form text (such as a captured network body) contains a structurally valid
 * US SSN/ITIN outside longer digit runs and identifier/UUID fragments.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function containsSSNInText(value: string): boolean {
  networkSSNCandidateRegex.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = networkSSNCandidateRegex.exec(value))) {
    const characterBefore = match[1]
    const characterAfter = match[3]

    // UUID fragments and similar identifiers have identifier characters on both sides.
    if (
      characterBefore &&
      characterAfter &&
      identifierCharacterRegex.test(characterBefore) &&
      identifierCharacterRegex.test(characterAfter)
    ) {
      continue
    }

    return true
  }

  return false
}
