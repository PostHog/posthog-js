import {
  Survey,
  SurveyQuestion,
  SurveyQuestionBranchingType,
  SurveyQuestionType,
  SurveyRatingDisplay,
  RatingSurveyQuestion,
  SurveyAppearance as CoreSurveyAppearance,
  SurveyPosition,
  SurveyQuestionDescriptionContentType,
  isNullish,
} from '@posthog/core'
import { Platform } from 'react-native'

export type { PropertyFilters, PropertyOperator, SurveyEventWithFilters } from '@posthog/core'
export {
  isMatchingRegex,
  matchPropertyFilters,
  propertyComparisons as surveyValidationMap,
} from '@posthog/core/surveys'

function isInteger(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value)
}

/**
 * Utility function to determine if a description should be rendered based on content type
 * Only renders text content, skips HTML content for React Native compatibility
 * Defaults to Text content type when not specified
 * @param description The description text
 * @param contentType The content type (text or html), defaults to Text if not provided
 * @returns True if the description should be rendered, false otherwise
 */
export function shouldRenderDescription(
  description?: string | null,
  contentType?: SurveyQuestionDescriptionContentType
): boolean {
  const effectiveContentType = contentType ?? SurveyQuestionDescriptionContentType.Text
  return Boolean(description && effectiveContentType === SurveyQuestionDescriptionContentType.Text)
}

export const defaultBackgroundColor = '#eeeded' as const
export const defaultDescriptionOpacity = 0.8
export const defaultRatingLabelOpacity = 0.7

/**
 * Side of the circular close button. The button is absolutely positioned in the modal's
 * top-right corner, so the content containers underneath it reserve this much padding on
 * their right edge to keep long text from wrapping into it.
 */
export const closeButtonSize = 40

/**
 * The distinct kinds of text a survey renders, each at its own base size. They
 * are separate because one ceiling cannot serve all of them: `question` is an
 * 18pt headline that can wrap freely, while `ratingNumber` sits inside a
 * fixed-width button and has nowhere to grow.
 */
export type SurveyTextRole =
  /** The question headline. */
  | 'question'
  /** Body copy under a question, an intro screen, or the thank-you screen. */
  | 'description'
  /** The intro-screen and thank-you-screen headers. */
  | 'header'
  /** A choice label in a single- or multiple-choice question. */
  | 'choice'
  /** Text the user types - the open-text answer and the open-choice field. */
  | 'input'
  /** The submit / next button label. */
  | 'button'
  /** The lower- and upper-bound labels under a rating scale. */
  | 'ratingLabel'
  /** The numeral inside a rating button, which cannot grow past the button. */
  | 'ratingNumber'
  /** The validation hint under an open-text answer. */
  | 'validationHint'

/** React Native survey appearance, including native-only text scaling options. */
export interface SurveyAppearance extends CoreSurveyAppearance {
  /**
   * Caps how far survey text may grow under the OS text-size setting, as a
   * multiple of its base size - React Native's `maxFontSizeMultiplier`, applied
   * to every semantic `Text` and `TextInput` the survey renders. Icon-only text
   * fallbacks do not scale because they occupy fixed-size icon boxes.
   *
   * Pass a number to cap every role at once, or an object to cap them
   * separately: a survey headline can usually take more scaling than a numeral
   * inside a rating button, and a host app that already caps its own text by
   * role will want to match those ceilings here.
   *
   * ```ts
   * maxFontSizeMultiplier: 1.6
   * // or
   * maxFontSizeMultiplier: { question: 1.5, description: 1.8, ratingNumber: 1.2 }
   * ```
   *
   * Roles left out of the object are uncapped, as they are today. Use `0` for
   * no maximum, or a value of `1` or greater to set a cap. Other values below
   * `1` (such as `0.8`) do not shrink text and are unsupported by React Native;
   * depending on the platform and version, they may be ignored or rejected.
   *
   * Leave it unset (the default) and survey text scales without a ceiling. That
   * is what the OS asks for, but not always what a fixed-size survey card can
   * hold - at the largest accessibility sizes an unbounded 18pt headline renders
   * roughly one word per line.
   *
   * React Native only inherits this prop through nested `Text`, so a host app
   * cannot apply it from the outside - it has to come in here.
   *
   * @default undefined (no ceiling)
   */
  maxFontSizeMultiplier?: number | Partial<Record<SurveyTextRole, number>>

  /**
   * Font family for survey text. Use a font bundled with the app; other names
   * fall back to the system font. On Android the survey editor's web fonts
   * (`Georgia`, `Courier New`, ...) use the matching system font.
   *
   * `inherit` (the editor's default) or an empty value uses
   * `defaultSurveyAppearance.fontFamily`, then the system font. `system-ui`
   * uses the system font.
   */
  fontFamily?: string
}

// textColor and inputTextColor are optional overrides (auto-calculated if not provided)
// placeholder is optional too: open text questions only show placeholder text when the survey's
// appearance sets one, so clearing the field in the survey editor clears it here too.
export type SurveyAppearanceTheme = Omit<
  Required<SurveyAppearance>,
  | 'widgetSelector'
  | 'widgetType'
  | 'widgetColor'
  | 'widgetLabel'
  | 'shuffleQuestions'
  | 'textColor'
  | 'inputTextColor'
  | 'placeholder'
  | 'maxFontSizeMultiplier'
  | 'fontFamily'
> & {
  textColor?: string
  inputTextColor?: string
  placeholder?: string
  maxFontSizeMultiplier?: SurveyAppearance['maxFontSizeMultiplier']
  fontFamily?: string
}

// Web fonts the survey editor offers. Android's system font aliases match these only by lowercase name.
const ANDROID_WEB_FONTS = [
  'arial',
  'verdana',
  'tahoma',
  'trebuchet ms',
  'helvetica',
  'times new roman',
  'georgia',
  'courier new',
]

/**
 * The first family of a CSS `font-family` value, without quotes (`"Times New Roman", serif`
 * gives `Times New Roman`), and whether it means the app's font: empty or `inherit`.
 */
export function parseFontFamily(value: unknown): { name: string; inherits: boolean } {
  const css = typeof value === 'string' ? value.trim() : ''
  const quote = css[0] === '"' || css[0] === "'" ? css[0] : ''
  const name = (quote ? css.slice(1).split(quote)[0] : css.split(',')[0]).trim()
  return { name, inherits: ['', 'inherit'].includes(name.toLowerCase()) }
}

/**
 * The font family for survey text, or `undefined` for the system font, which is
 * what `inherit` and `system-ui` mean here. On Android the editor's web fonts are
 * lowercased to match the system font aliases.
 */
export function getFontFamily(appearance: Pick<SurveyAppearance, 'fontFamily'>): string | undefined {
  const { name, inherits } = parseFontFamily(appearance.fontFamily)
  const lower = name.toLowerCase()
  if (inherits || lower === 'system-ui') {
    return undefined
  }
  return Platform.OS === 'android' && ANDROID_WEB_FONTS.includes(lower) ? lower : name
}

/**
 * The ceiling for one role, from either form of `maxFontSizeMultiplier`.
 *
 * Returns `undefined` when nothing is configured for that role, which is also
 * React Native's "no ceiling" - so an unset appearance renders exactly as it
 * did before this option existed.
 */
export function getMaxFontSizeMultiplier(
  appearance: Pick<SurveyAppearance, 'maxFontSizeMultiplier'>,
  role: SurveyTextRole
): number | undefined {
  const configured = appearance.maxFontSizeMultiplier
  if (typeof configured === 'number') {
    return configured
  }
  return configured?.[role]
}
export const defaultSurveyAppearance: SurveyAppearanceTheme = {
  backgroundColor: defaultBackgroundColor,
  submitButtonColor: 'black',
  submitButtonTextColor: 'white',
  ratingButtonColor: 'white',
  ratingButtonActiveColor: 'black',
  inputBackground: 'white',
  borderColor: '#c9c6c6',
  displayThankYouMessage: true,
  thankYouMessageHeader: 'Thank you for your feedback!',
  position: SurveyPosition.Center,
  submitButtonText: 'Submit',
  autoDisappear: false,
  thankYouMessageDescription: '',
  thankYouMessageDescriptionContentType: SurveyQuestionDescriptionContentType.Text,
  thankYouMessageCloseButtonText: 'Close',
  displayIntroScreen: false,
  introScreenHeader: '',
  introScreenDescription: '',
  introScreenDescriptionContentType: SurveyQuestionDescriptionContentType.Text,
  introScreenButtonText: 'Get started',
  surveyPopupDelaySeconds: 0,
  allowGoBack: false,
  backButtonText: 'Back',
  skipButtonText: 'Skip',
}

// The confirmation message needs both the setting in PostHog and some copy to put on the screen,
// the same pair `shouldShowIntro` asks for. A survey with the confirmation message turned off
// keeps its copy, so the copy alone does not show the screen.
// Only an explicit `false` hides the screen: the theme is survey JSON spread over the defaults
// above, so a survey saved without the setting can still carry `null` here, and that is not the
// author turning it off.
export function shouldShowConfirmationMessage(
  appearance: Pick<
    SurveyAppearance,
    | 'displayThankYouMessage'
    | 'thankYouMessageHeader'
    | 'thankYouMessageDescription'
    | 'thankYouMessageDescriptionContentType'
  >
): boolean {
  return (
    (appearance.displayThankYouMessage ?? true) &&
    (Boolean(appearance.thankYouMessageHeader) ||
      shouldRenderDescription(appearance.thankYouMessageDescription, appearance.thankYouMessageDescriptionContentType))
  )
}

export type SurveyFlexAlign = 'flex-start' | 'center' | 'flex-end'

const KNOWN_SURVEY_POSITIONS: ReadonlySet<string> = new Set(Object.values(SurveyPosition))
const warnedUnknownPositions = new Set<string>()

// Some survey API clients use CSS-style names such as `bottom-right`, while
// SurveyPosition represents the bottom row as `left`, `center`, and `right`.
function normalizeSurveyPosition(position: string): string {
  return position.replace(/-/g, '_').replace(/^bottom_/, '')
}

// Mirrors web SDK semantics: `.ph-survey` is bottom-anchored by default and
// getPopoverPosition only overrides `top` for top_* / middle_* variants. So
// `left` / `right` / `center` (no prefix) anchor to the bottom edge — they
// are NOT shorthand for middle.
export function resolveSurveyAlignment(position: string | undefined): {
  vertical: SurveyFlexAlign
  horizontal: SurveyFlexAlign
} {
  let resolvedPosition: SurveyPosition = defaultSurveyAppearance.position
  if (position) {
    const normalizedPosition = typeof position === 'string' ? normalizeSurveyPosition(position) : ''
    if (KNOWN_SURVEY_POSITIONS.has(normalizedPosition)) {
      resolvedPosition = normalizedPosition as SurveyPosition
    } else if (!warnedUnknownPositions.has(normalizedPosition)) {
      warnedUnknownPositions.add(normalizedPosition)
      console.warn(
        `[PostHog.surveys] Unknown survey position ${JSON.stringify(position)} — falling back to ${defaultSurveyAppearance.position}. Expected one of: ${Object.values(SurveyPosition).join(', ')}.`
      )
    }
  }
  const isTop =
    resolvedPosition === SurveyPosition.TopLeft ||
    resolvedPosition === SurveyPosition.TopCenter ||
    resolvedPosition === SurveyPosition.TopRight
  const isMiddle =
    resolvedPosition === SurveyPosition.MiddleLeft ||
    resolvedPosition === SurveyPosition.MiddleCenter ||
    resolvedPosition === SurveyPosition.MiddleRight
  const isLeft =
    resolvedPosition === SurveyPosition.TopLeft ||
    resolvedPosition === SurveyPosition.MiddleLeft ||
    resolvedPosition === SurveyPosition.Left
  const isRight =
    resolvedPosition === SurveyPosition.TopRight ||
    resolvedPosition === SurveyPosition.MiddleRight ||
    resolvedPosition === SurveyPosition.Right
  return {
    vertical: isTop ? 'flex-start' : isMiddle ? 'center' : 'flex-end',
    horizontal: isLeft ? 'flex-start' : isRight ? 'flex-end' : 'center',
  }
}

export const getDisplayOrderQuestions = (survey: Survey): SurveyQuestion[] => {
  // retain the original questionIndex so we can correlate values in the webapp
  survey.questions.forEach((question: SurveyQuestion, idx: number) => {
    question.originalQuestionIndex = idx
  })

  // TODO: shuffle questions
  return survey.questions

  // if (!survey.appearance?.shuffleQuestions) {
  //   return survey.questions
  // }

  // return reverseIfUnshuffled(survey.questions, shuffle(survey.questions))
}

/**
 * Use the Fisher-yates algorithm to shuffle this array
 * https://en.wikipedia.org/wiki/Fisher%E2%80%93Yates_shuffle
 */
// export const shuffle = <T>(array: T[]): T[] => {
//   return array
//     .map((a) => ({ sort: Math.floor(Math.random() * 10), value: a }))
//     .sort((a, b) => a.sort - b.sort)
//     .map((a) => a.value)
// }

// const reverseIfUnshuffled = <T>(unshuffled: T[], shuffled: T[]): T[] => {
//   if (unshuffled.length === shuffled.length && unshuffled.every((val, index) => val === shuffled[index])) {
//     return shuffled.reverse()
//   }

//   return shuffled
// }

/**
 * Get the rating bucket for a response value based on the scale
 * @param responseValue The numeric rating value
 * @param scale The scale of the rating (3, 5, 7, or 10)
 * @returns The bucket name for the rating
 */
function getRatingBucketForResponseValue(responseValue: number, scale: number): string {
  if (scale === 3) {
    if (responseValue < 1 || responseValue > 3) {
      console.warn('PostHog Debug: Rating response out of range for scale 3:', responseValue)
      return 'neutral' // Default to neutral for out-of-range values
    }

    return responseValue === 1 ? 'negative' : responseValue === 2 ? 'neutral' : 'positive'
  } else if (scale === 5) {
    if (responseValue < 1 || responseValue > 5) {
      console.warn('PostHog Debug: Rating response out of range for scale 5:', responseValue)
      return 'neutral' // Default to neutral for out-of-range values
    }

    return responseValue <= 2 ? 'negative' : responseValue === 3 ? 'neutral' : 'positive'
  } else if (scale === 7) {
    if (responseValue < 1 || responseValue > 7) {
      console.warn('PostHog Debug: Rating response out of range for scale 7:', responseValue)
      return 'neutral' // Default to neutral for out-of-range values
    }

    return responseValue <= 3 ? 'negative' : responseValue === 4 ? 'neutral' : 'positive'
  } else if (scale === 10) {
    if (responseValue < 0 || responseValue > 10) {
      console.warn('PostHog Debug: Rating response out of range for scale 10:', responseValue)
      return 'passives' // Default to passives for out-of-range values
    }

    return responseValue <= 6 ? 'detractors' : responseValue <= 8 ? 'passives' : 'promoters'
  }

  console.warn('PostHog Debug: Unsupported rating scale:', scale)
  return 'neutral' // Default fallback for unsupported scales
}

/**
 * Determines the next question to show based on the survey's branching logic
 * @param survey The survey object
 * @param currentQuestionIndex The current question index
 * @param response The user's response to the current question
 * @returns The index of the next question or SurveyQuestionBranchingType.End if the survey should end
 */
export function getNextSurveyStep(
  survey: Survey,
  currentQuestionIndex: number,
  response: string | string[] | number | null
): number | typeof SurveyQuestionBranchingType.End {
  const question = survey.questions[currentQuestionIndex]
  const nextQuestionOrEnd =
    currentQuestionIndex + 1 < survey.questions.length ? currentQuestionIndex + 1 : SurveyQuestionBranchingType.End

  if (!question.branching?.type || question.branching.type === SurveyQuestionBranchingType.NextQuestion) {
    return nextQuestionOrEnd
  }

  if (question.branching.type === SurveyQuestionBranchingType.End) {
    return SurveyQuestionBranchingType.End
  } else if (question.branching.type === SurveyQuestionBranchingType.SpecificQuestion) {
    if (isInteger(question.branching.index)) {
      return question.branching.index
    }
  } else if (question.branching.type === SurveyQuestionBranchingType.ResponseBased) {
    // Single choice
    if (question.type === SurveyQuestionType.SingleChoice) {
      if (question.optional && isNullish(response)) {
        return nextQuestionOrEnd
      }

      // Look up the choiceIndex based on the response
      let selectedChoiceIndex = question.choices.indexOf(`${response}`)

      if (selectedChoiceIndex === -1 && question.hasOpenChoice) {
        // if the response is not found in the choices, it must be the open choice,
        // which is always the last choice
        selectedChoiceIndex = question.choices.length - 1
      }

      if (question.branching?.responseValues?.hasOwnProperty(selectedChoiceIndex)) {
        const nextStep = question.branching.responseValues[selectedChoiceIndex]

        // Specific question
        if (isInteger(nextStep)) {
          return nextStep
        }

        if (nextStep === SurveyQuestionBranchingType.End) {
          return SurveyQuestionBranchingType.End
        }

        return nextQuestionOrEnd
      }
    } else if (question.type === SurveyQuestionType.Rating) {
      if (question.optional && isNullish(response)) {
        return nextQuestionOrEnd
      }

      if (!isInteger(response)) {
        console.warn('PostHog Debug: Expected integer response for rating question but received:', response)
        return nextQuestionOrEnd // Fail gracefully by continuing to next question
      }

      const ratingQuestion = question as RatingSurveyQuestion
      const ratingBucket = getRatingBucketForResponseValue(response as number, ratingQuestion.scale)

      if (question.branching?.responseValues?.hasOwnProperty(ratingBucket)) {
        const nextStep = question.branching.responseValues[ratingBucket]

        // Specific question
        if (isInteger(nextStep)) {
          return nextStep
        }

        if (nextStep === SurveyQuestionBranchingType.End) {
          return SurveyQuestionBranchingType.End
        }

        return nextQuestionOrEnd
      }
    }

    return nextQuestionOrEnd
  }

  console.warn('Falling back to next question index due to unexpected branching type')
  return nextQuestionOrEnd
}

export function getContrastingTextColor(color: string): 'black' | 'white' {
  let rgb: string | undefined
  if (color.startsWith('#')) {
    rgb = hex2rgb(color)
  }
  if (color.startsWith('rgb')) {
    rgb = color
  }
  // otherwise it's a color name
  const nameColorToHex = nameToHex(color)
  if (nameColorToHex) {
    rgb = hex2rgb(nameColorToHex)
  }
  if (!rgb) {
    return 'black'
  }
  const colorMatch = rgb.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*(\d+(?:\.\d+)?))?\)$/)
  if (colorMatch) {
    const r = parseInt(colorMatch[1], 10)
    const g = parseInt(colorMatch[2], 10)
    const b = parseInt(colorMatch[3], 10)
    const hsp = Math.sqrt(0.299 * (r * r) + 0.587 * (g * g) + 0.114 * (b * b))
    return hsp > 127.5 ? 'black' : 'white'
  }
  return 'black'
}

function hex2rgb(c: string): string {
  if (c.startsWith('#')) {
    let hexColor = c.replace(/^#/, '')
    // Handle 3-character shorthand (e.g., #111 -> #111111, #abc -> #aabbcc)
    if (/^[0-9A-Fa-f]{3}$/.test(hexColor)) {
      hexColor = hexColor[0] + hexColor[0] + hexColor[1] + hexColor[1] + hexColor[2] + hexColor[2]
    }
    if (!/^[0-9A-Fa-f]{6}$/.test(hexColor)) {
      return 'rgb(255, 255, 255)'
    }
    const r = parseInt(hexColor.slice(0, 2), 16)
    const g = parseInt(hexColor.slice(2, 4), 16)
    const b = parseInt(hexColor.slice(4, 6), 16)
    return `rgb(${r},${g},${b})`
  }
  return 'rgb(255, 255, 255)'
}

function nameToHex(name: string): string | undefined {
  return {
    aliceblue: '#f0f8ff',
    antiquewhite: '#faebd7',
    aqua: '#00ffff',
    aquamarine: '#7fffd4',
    azure: '#f0ffff',
    beige: '#f5f5dc',
    bisque: '#ffe4c4',
    black: '#000000',
    blanchedalmond: '#ffebcd',
    blue: '#0000ff',
    blueviolet: '#8a2be2',
    brown: '#a52a2a',
    burlywood: '#deb887',
    cadetblue: '#5f9ea0',
    chartreuse: '#7fff00',
    chocolate: '#d2691e',
    coral: '#ff7f50',
    cornflowerblue: '#6495ed',
    cornsilk: '#fff8dc',
    crimson: '#dc143c',
    cyan: '#00ffff',
    darkblue: '#00008b',
    darkcyan: '#008b8b',
    darkgoldenrod: '#b8860b',
    darkgray: '#a9a9a9',
    darkgreen: '#006400',
    darkkhaki: '#bdb76b',
    darkmagenta: '#8b008b',
    darkolivegreen: '#556b2f',
    darkorange: '#ff8c00',
    darkorchid: '#9932cc',
    darkred: '#8b0000',
    darksalmon: '#e9967a',
    darkseagreen: '#8fbc8f',
    darkslateblue: '#483d8b',
    darkslategray: '#2f4f4f',
    darkturquoise: '#00ced1',
    darkviolet: '#9400d3',
    deeppink: '#ff1493',
    deepskyblue: '#00bfff',
    dimgray: '#696969',
    dodgerblue: '#1e90ff',
    firebrick: '#b22222',
    floralwhite: '#fffaf0',
    forestgreen: '#228b22',
    fuchsia: '#ff00ff',
    gainsboro: '#dcdcdc',
    ghostwhite: '#f8f8ff',
    gold: '#ffd700',
    goldenrod: '#daa520',
    gray: '#808080',
    green: '#008000',
    greenyellow: '#adff2f',
    honeydew: '#f0fff0',
    hotpink: '#ff69b4',
    'indianred ': '#cd5c5c',
    indigo: '#4b0082',
    ivory: '#fffff0',
    khaki: '#f0e68c',
    lavender: '#e6e6fa',
    lavenderblush: '#fff0f5',
    lawngreen: '#7cfc00',
    lemonchiffon: '#fffacd',
    lightblue: '#add8e6',
    lightcoral: '#f08080',
    lightcyan: '#e0ffff',
    lightgoldenrodyellow: '#fafad2',
    lightgrey: '#d3d3d3',
    lightgreen: '#90ee90',
    lightpink: '#ffb6c1',
    lightsalmon: '#ffa07a',
    lightseagreen: '#20b2aa',
    lightskyblue: '#87cefa',
    lightslategray: '#778899',
    lightsteelblue: '#b0c4de',
    lightyellow: '#ffffe0',
    lime: '#00ff00',
    limegreen: '#32cd32',
    linen: '#faf0e6',
    magenta: '#ff00ff',
    maroon: '#800000',
    mediumaquamarine: '#66cdaa',
    mediumblue: '#0000cd',
    mediumorchid: '#ba55d3',
    mediumpurple: '#9370d8',
    mediumseagreen: '#3cb371',
    mediumslateblue: '#7b68ee',
    mediumspringgreen: '#00fa9a',
    mediumturquoise: '#48d1cc',
    mediumvioletred: '#c71585',
    midnightblue: '#191970',
    mintcream: '#f5fffa',
    mistyrose: '#ffe4e1',
    moccasin: '#ffe4b5',
    navajowhite: '#ffdead',
    navy: '#000080',
    oldlace: '#fdf5e6',
    olive: '#808000',
    olivedrab: '#6b8e23',
    orange: '#ffa500',
    orangered: '#ff4500',
    orchid: '#da70d6',
    palegoldenrod: '#eee8aa',
    palegreen: '#98fb98',
    paleturquoise: '#afeeee',
    palevioletred: '#d87093',
    papayawhip: '#ffefd5',
    peachpuff: '#ffdab9',
    peru: '#cd853f',
    pink: '#ffc0cb',
    plum: '#dda0dd',
    powderblue: '#b0e0e6',
    purple: '#800080',
    red: '#ff0000',
    rosybrown: '#bc8f8f',
    royalblue: '#4169e1',
    saddlebrown: '#8b4513',
    salmon: '#fa8072',
    sandybrown: '#f4a460',
    seagreen: '#2e8b57',
    seashell: '#fff5ee',
    sienna: '#a0522d',
    silver: '#c0c0c0',
    skyblue: '#87ceeb',
    slateblue: '#6a5acd',
    slategray: '#708090',
    snow: '#fffafa',
    springgreen: '#00ff7f',
    steelblue: '#4682b4',
    tan: '#d2b48c',
    teal: '#008080',
    thistle: '#d8bfd8',
    tomato: '#ff6347',
    turquoise: '#40e0d0',
    violet: '#ee82ee',
    wheat: '#f5deb3',
    white: '#ffffff',
    whitesmoke: '#f5f5f5',
    yellow: '#ffff00',
    yellowgreen: '#9acd32',
  }[name.toLowerCase()]
}
