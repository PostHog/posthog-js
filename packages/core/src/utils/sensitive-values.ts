// Card number and SSN detection shared by the browser and React Native autocapture, so both SDKs
// treat the same string the same way.

// Define the core pattern for matching credit card numbers
const coreCCPattern = `(4[0-9]{12}(?:[0-9]{3})?)|(5[1-5][0-9]{14})|(6(?:011|5[0-9]{2})[0-9]{12})|(3[47][0-9]{13})|(3(?:0[0-5]|[68][0-9])[0-9]{11})|((?:2131|1800|35[0-9]{3})[0-9]{11})`
/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export const anchoredCCRegex = /* @__PURE__ */ new RegExp(`^(?:${coreCCPattern})$`)
// Visible text can group a card number with any whitespace, such as a non-breaking space.
const groupedDigitsRegex = /[0-9][0-9\s-]*[0-9]/g
const digitGroupSeparatorRegex = /([\s-]+)/
/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export const maxCCLength = 16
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
export const anchoredSSNRegex = /* @__PURE__ */ new RegExp(`^(${coreSSNPattern})$`)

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
