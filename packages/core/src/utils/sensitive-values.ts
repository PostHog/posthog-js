// Card number and SSN detection shared by the browser and React Native autocapture, so both SDKs
// treat the same string the same way.

// Define the core pattern for matching credit card numbers (Visa 13/16/19, Mastercard 51-55 & 2221-2720, Discover, Amex, Diners, JCB)
const coreCCPattern = `(4[0-9]{12}(?:[0-9]{3}){0,2})|(5[1-5][0-9]{14})|(2(?:22[1-9]|2[3-9][0-9]|[3-6][0-9]{2}|7[01][0-9]|720)[0-9]{12})|(6(?:011|5[0-9]{2})[0-9]{12})|(3[47][0-9]{13})|(3(?:0[0-5]|[68][0-9])[0-9]{11})|((?:2131|1800|35[0-9]{3})[0-9]{11})`
/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export const anchoredCCRegex = new RegExp(`^(?:${coreCCPattern})$`)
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

// Define the core pattern for matching SSNs with optional dashes
const coreSSNPattern = `\\d{3}-?\\d{2}-?\\d{4}`
/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export const anchoredSSNRegex = new RegExp(`^(${coreSSNPattern})$`)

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
 * Whether a value is shaped like a card number as a whole, or holds one in its digit groups.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const containsAnyCreditCardNumber = (value: string): boolean =>
  anchoredCCRegex.test(value.replace(/[- ]/g, '')) || removeCreditCardNumbers(value) !== value

const networkCCLengths = [19, 16, 15, 14, 13]
const minNetworkCCLength = 13

// Network bodies exclude invalid SSN/ITIN groups and candidates within longer digit runs.
const networkSSNCandidateRegex = /(^|[^0-9])((?!000|666)[0-9]{3}-?(?!00)[0-9]{2}-?(?!0000)[0-9]{4})(?=$|([^0-9]))/g
const identifierCharacterRegex = /[0-9A-Za-z_]/

const isAsciiDigitCode = (code: number): boolean => code >= 48 && code <= 57

const isIdentifierCharCode = (code: number): boolean =>
  isAsciiDigitCode(code) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95

const isNetworkCCCandidateCharCode = (code: number): boolean => isAsciiDigitCode(code) || code === 32 || code === 45

function hasValidCreditCardNumber(digits: string): boolean {
  if (digits.length < minNetworkCCLength) {
    return false
  }

  for (let start = 0; start <= digits.length - minNetworkCCLength; start++) {
    for (const length of networkCCLengths) {
      const end = start + length
      if (end <= digits.length) {
        const possibleCardNumber = digits.slice(start, end)
        if (anchoredCCRegex.test(possibleCardNumber) && passesLuhnCheck(possibleCardNumber)) {
          return true
        }
      }
    }
  }

  return false
}

/**
 * Checks whether free-form text (such as a captured network body) contains a Luhn-valid payment
 * card number inside a delimited digit/space/hyphen run.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function containsCreditCardNumberInText(value: string): boolean {
  const valueLength = value.length
  let i = 0

  // Scan maximal [0-9 -] runs linearly so repeated " 0" inputs cannot trigger polynomial regex backtracking.
  while (i < valueLength) {
    if (!isNetworkCCCandidateCharCode(value.charCodeAt(i))) {
      i++
      continue
    }

    const runStart = i
    while (i < valueLength && isNetworkCCCandidateCharCode(value.charCodeAt(i))) {
      i++
    }
    const runEnd = i

    let start = runStart
    if (runStart > 0 && isIdentifierCharCode(value.charCodeAt(runStart - 1))) {
      while (start < runEnd && isAsciiDigitCode(value.charCodeAt(start))) {
        start++
      }
    }
    while (start < runEnd && !isAsciiDigitCode(value.charCodeAt(start))) {
      start++
    }

    let end = runEnd - 1
    if (runEnd < valueLength && isIdentifierCharCode(value.charCodeAt(runEnd))) {
      while (end >= start && isAsciiDigitCode(value.charCodeAt(end))) {
        end--
      }
    }
    while (end >= start && !isAsciiDigitCode(value.charCodeAt(end))) {
      end--
    }

    if (end - start + 1 < minNetworkCCLength) {
      continue
    }

    const candidate = value.slice(start, end + 1).replace(/[- ]/g, '')
    if (hasValidCreditCardNumber(candidate)) {
      return true
    }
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
