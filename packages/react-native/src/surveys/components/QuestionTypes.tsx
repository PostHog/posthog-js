import React, { ReactNode, useMemo, useRef, useState } from 'react'
import { LayoutChangeEvent, Pressable, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native'

import { createSafeStyleSheet } from '../safeStyleSheet'
import {
  CheckSVG,
  DissatisfiedEmoji,
  NeutralEmoji,
  SatisfiedEmoji,
  ThumbsDownEmoji,
  ThumbsUpEmoji,
  VeryDissatisfiedEmoji,
  VerySatisfiedEmoji,
} from '../icons'
import {
  defaultRatingLabelOpacity,
  getContrastingTextColor,
  getFontFamily,
  getMaxFontSizeMultiplier,
  SurveyAppearanceTheme,
} from '../surveys-utils'
import { getDisplayOrderChoices } from '../survey-shuffling'
import {
  SurveyQuestion,
  SurveyRatingDisplay,
  SurveyQuestionType,
  LinkSurveyQuestion,
  RatingSurveyQuestion,
  MultipleSurveyQuestion,
  SurveyValidationType,
} from '@posthog/core'
import { getValidationError, getLengthFromRules, getRequirementsHint } from '@posthog/core/surveys'
import { BottomSection } from './BottomSection'
import { QuestionHeader } from './QuestionHeader'

interface QuestionCommonProps {
  question: SurveyQuestion
  appearance: SurveyAppearanceTheme
}

// Wraps question content in a scrollable region with a sticky BottomSection
// (Submit button) at the bottom. The ScrollView has flexShrink: 1 so it
// shrinks to fit when the parent modal is capped at its keyboard-aware
// maxHeight, keeping Submit visible regardless of survey length. Scrolling is
// enabled only while the content overflows the viewport, so short surveys don't
// scroll or bounce.
function QuestionLayout({ children, footer }: { children: ReactNode; footer: ReactNode }): JSX.Element {
  const [viewportHeight, setViewportHeight] = useState(0)
  const [contentHeight, setContentHeight] = useState(0)
  // 1px threshold absorbs sub-pixel layout rounding.
  const isOverflowing = contentHeight > viewportHeight + 1

  return (
    <View style={questionLayoutStyles.container}>
      <ScrollView
        style={questionLayoutStyles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        scrollEnabled={isOverflowing}
        bounces={isOverflowing}
        onLayout={(e: LayoutChangeEvent) => setViewportHeight(e.nativeEvent.layout.height)}
        onContentSizeChange={(_width, height) => setContentHeight(height)}
      >
        {children}
      </ScrollView>
      {footer}
    </View>
  )
}

const questionLayoutStyles = createSafeStyleSheet({
  container: {
    flexShrink: 1,
  },
  scroll: {
    flexShrink: 1,
  },
})

export function OpenTextQuestion({
  question,
  appearance,
  onSubmit,
}: QuestionCommonProps & {
  onSubmit: (text: string | null) => void
}): JSX.Element {
  const [text, setText] = useState('')

  // Memoize validation error to avoid recalculating on every render
  const validationError = useMemo(
    () => getValidationError(text, question.validation, question.optional),
    [text, question.validation, question.optional]
  )

  // Build requirements hint message
  const minLength = getLengthFromRules(question.validation, SurveyValidationType.MinLength)
  const maxLength = getLengthFromRules(question.validation, SurveyValidationType.MaxLength)
  const requirementsHint = useMemo(() => getRequirementsHint(minLength, maxLength), [minLength, maxLength])

  const isSubmitDisabled = !!validationError || text.trim() === ''

  const handleSubmit = () => {
    if (isSubmitDisabled) {
      return
    }
    onSubmit(text.trim())
  }

  return (
    <QuestionLayout
      footer={
        <BottomSection
          text={question.buttonText ?? appearance.submitButtonText}
          submitDisabled={isSubmitDisabled}
          appearance={appearance}
          onSubmit={handleSubmit}
          onSkip={question.optional ? () => onSubmit(null) : undefined}
        />
      }
    >
      <QuestionHeader
        question={question.question}
        description={question.description}
        descriptionContentType={question.descriptionContentType}
        appearance={appearance}
      />
      <View style={styles.textInputContainer}>
        <TextInput
          maxFontSizeMultiplier={getMaxFontSizeMultiplier(appearance, 'input')}
          style={[
            styles.textInput,
            {
              backgroundColor: appearance.inputBackground,
              color: appearance.inputTextColor ?? getContrastingTextColor(appearance.inputBackground),
              borderColor: appearance.borderColor,
              fontFamily: getFontFamily(appearance),
            },
          ]}
          multiline
          numberOfLines={4}
          placeholder={appearance.placeholder}
          placeholderTextColor={
            getContrastingTextColor(
              appearance.inputTextColor ?? getContrastingTextColor(appearance.inputBackground)
            ) === 'white'
              ? 'rgba(0, 0, 0, 0.5)'
              : 'rgba(255, 255, 255, 0.5)'
          }
          onChangeText={setText}
          value={text}
        />
        {requirementsHint && (
          <Text
            maxFontSizeMultiplier={getMaxFontSizeMultiplier(appearance, 'validationHint')}
            style={[
              styles.validationHint,
              {
                color: appearance.textColor ?? getContrastingTextColor(appearance.backgroundColor),
                fontFamily: getFontFamily(appearance),
              },
            ]}
          >
            {requirementsHint}
          </Text>
        )}
      </View>
    </QuestionLayout>
  )
}

export function LinkQuestion({
  question,
  appearance,
  onSubmit,
  hideButton,
}: QuestionCommonProps & {
  onSubmit: (clicked: string) => void
  hideButton?: boolean
}): JSX.Element {
  question = question as LinkSurveyQuestion

  return (
    <QuestionLayout
      footer={
        <BottomSection
          text={question.buttonText ?? appearance.submitButtonText ?? 'Submit'}
          submitDisabled={false}
          link={question.link}
          appearance={appearance}
          onSubmit={() => onSubmit('link clicked')}
          skipSubmitButton={hideButton}
        />
      }
    >
      <QuestionHeader
        question={question.question}
        description={question.description}
        descriptionContentType={question.descriptionContentType}
        appearance={appearance}
      />
    </QuestionLayout>
  )
}

export function RatingQuestion({
  question,
  appearance,
  onSubmit,
}: QuestionCommonProps & {
  onSubmit: (rating: number | null) => void
}): JSX.Element {
  //const starting = question.scale === 10 ? 0 : 1;
  const [rating, setRating] = useState<number | null>(null)
  question = question as RatingSurveyQuestion

  return (
    <QuestionLayout
      footer={
        <BottomSection
          text={question.buttonText ?? appearance.submitButtonText}
          submitDisabled={rating === null}
          appearance={appearance}
          onSubmit={() => onSubmit(rating)}
          skipSubmitButton={question.skipSubmitButton}
          onSkip={question.optional ? () => onSubmit(null) : undefined}
        />
      }
    >
      <QuestionHeader
        question={question.question}
        description={question.description}
        descriptionContentType={question.descriptionContentType}
        appearance={appearance}
      />
      <View style={styles.ratingSection}>
        <View style={styles.ratingOptions}>
          {question.display === SurveyRatingDisplay.Emoji && (
            <View style={styles.ratingOptionsEmoji}>
              {emojiScaleLists[question.scale]?.map((Emoji, idx) => {
                const active = idx + 1 === rating
                return (
                  <TouchableOpacity
                    key={idx}
                    style={styles.ratingsEmoji}
                    onPress={() => {
                      const response = idx + 1
                      setRating(response)
                      if (question.skipSubmitButton) {
                        onSubmit(response)
                      }
                    }}
                  >
                    <Emoji fill={active ? appearance.ratingButtonActiveColor : appearance.ratingButtonColor} />
                  </TouchableOpacity>
                )
              })}
            </View>
          )}
          {question.display === SurveyRatingDisplay.Number && (
            <View style={[styles.ratingOptionsNumber, { borderColor: appearance.borderColor }]}>
              {getScaleNumbers(question.scale).map((number, idx, numbers) => {
                const active = rating === number
                return (
                  <RatingButton
                    key={idx}
                    index={idx}
                    active={active}
                    appearance={appearance}
                    num={number}
                    accessibilityLabel={[
                      String(number),
                      question.question,
                      idx === 0 ? question.lowerBoundLabel : idx === numbers.length - 1 ? question.upperBoundLabel : '',
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    setActiveNumber={(response) => {
                      setRating(response)
                      if (question.skipSubmitButton) {
                        onSubmit(response)
                      }
                    }}
                  />
                )
              })}
            </View>
          )}
        </View>
        <View style={styles.ratingText}>
          <Text
            maxFontSizeMultiplier={getMaxFontSizeMultiplier(appearance, 'ratingLabel')}
            style={{
              color: appearance.textColor ?? getContrastingTextColor(appearance.backgroundColor),
              opacity: defaultRatingLabelOpacity,
              fontFamily: getFontFamily(appearance),
              flexShrink: 1,
              maxWidth: question.upperBoundLabel ? '50%' : undefined,
              textAlign: 'left',
            }}
          >
            {question.lowerBoundLabel}
          </Text>
          <Text
            maxFontSizeMultiplier={getMaxFontSizeMultiplier(appearance, 'ratingLabel')}
            style={{
              color: appearance.textColor ?? getContrastingTextColor(appearance.backgroundColor),
              opacity: defaultRatingLabelOpacity,
              fontFamily: getFontFamily(appearance),
              flexShrink: 1,
              maxWidth: question.lowerBoundLabel ? '50%' : undefined,
              textAlign: 'right',
            }}
          >
            {question.upperBoundLabel}
          </Text>
        </View>
      </View>
    </QuestionLayout>
  )
}

export function RatingButton({
  index,
  num,
  active,
  appearance,
  setActiveNumber,
  accessibilityLabel,
}: {
  index: number
  num: number
  active: boolean
  appearance: SurveyAppearanceTheme
  setActiveNumber: (num: number) => void
  accessibilityLabel?: string
}): JSX.Element {
  const backgroundColor = active ? appearance.ratingButtonActiveColor : appearance.ratingButtonColor
  // Active state always auto-calculates for contrast; inactive uses inputTextColor override if provided
  const textColor = active
    ? getContrastingTextColor(backgroundColor)
    : (appearance.inputTextColor ?? getContrastingTextColor(backgroundColor))

  return (
    <TouchableOpacity
      accessibilityRole="radio"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: active }}
      style={[
        styles.ratingsNumber,
        index === 0 && { borderLeftWidth: 0 },
        { backgroundColor, borderColor: appearance.borderColor },
      ]}
      onPress={() => setActiveNumber(num)}
    >
      <Text
        maxFontSizeMultiplier={getMaxFontSizeMultiplier(appearance, 'ratingNumber')}
        style={{ color: textColor, fontFamily: getFontFamily(appearance) }}
      >
        {num}
      </Text>
    </TouchableOpacity>
  )
}

export function MultipleChoiceQuestion({
  question,
  appearance,
  onSubmit,
}: QuestionCommonProps & {
  onSubmit: (choices: string | string[] | null) => void
}): JSX.Element {
  question = question as MultipleSurveyQuestion
  const isSingleChoice = question.type === SurveyQuestionType.SingleChoice
  const allowMultiple = question.type === SurveyQuestionType.MultipleChoice
  const openChoiceIndex = question.hasOpenChoice ? question.choices.length - 1 : -1
  const choices = useMemo(() => getDisplayOrderChoices(question as MultipleSurveyQuestion), [question])
  // Choice labels change with survey translations; keep selection tied to the original order.
  const [selectedChoiceIndices, setSelectedChoiceIndices] = useState<number[]>([])
  const [openEndedInput, setOpenEndedInput] = useState('')
  const openEndedInputRef = useRef<TextInput>(null)
  const selectOpenChoice = () => {
    setSelectedChoiceIndices((prev) =>
      prev.includes(openChoiceIndex) ? prev : allowMultiple ? [...prev, openChoiceIndex] : [openChoiceIndex]
    )
  }

  // Only skip submit for single-choice questions without open choice
  const shouldSkipSubmit = question.skipSubmitButton && isSingleChoice && !question.hasOpenChoice

  return (
    <QuestionLayout
      footer={
        <BottomSection
          text={question.buttonText ?? appearance.submitButtonText}
          submitDisabled={
            selectedChoiceIndices.length === 0 ||
            (selectedChoiceIndices.includes(openChoiceIndex) && openEndedInput.trim().length === 0)
          }
          appearance={appearance}
          onSubmit={() => {
            const result = selectedChoiceIndices.map((index) =>
              index === openChoiceIndex ? openEndedInput : choices[index]
            )
            onSubmit(allowMultiple ? result : result[0])
          }}
          skipSubmitButton={shouldSkipSubmit}
          onSkip={question.optional ? () => onSubmit(null) : undefined}
        />
      }
    >
      <QuestionHeader
        question={question.question}
        description={question.description}
        descriptionContentType={question.descriptionContentType}
        appearance={appearance}
      />
      <View style={styles.multipleChoiceOptions}>
        {choices.map((choice: string, choiceIndex: number) => {
          const isOpenChoice = choiceIndex === openChoiceIndex
          const isSelected = selectedChoiceIndices.includes(choiceIndex)

          const choiceTextColor = appearance.inputTextColor ?? getContrastingTextColor(appearance.inputBackground)

          return (
            <View
              key={choiceIndex}
              style={[
                styles.choiceOption,
                { backgroundColor: appearance.inputBackground },
                isSelected ? { borderColor: getContrastingTextColor(appearance.backgroundColor) } : {},
              ]}
            >
              <Pressable
                style={[styles.choiceText, isOpenChoice && { paddingBottom: 0 }]}
                accessibilityRole={isSingleChoice ? 'radio' : 'checkbox'}
                accessibilityLabel={choice}
                accessibilityState={{ checked: isSelected }}
                onPress={() => {
                  if (allowMultiple) {
                    setSelectedChoiceIndices(
                      isSelected
                        ? selectedChoiceIndices.filter((index) => index !== choiceIndex)
                        : [...selectedChoiceIndices, choiceIndex]
                    )
                  } else {
                    setSelectedChoiceIndices([choiceIndex])
                    if (shouldSkipSubmit && !isOpenChoice) {
                      onSubmit(choice)
                    }
                  }
                  if (isOpenChoice && (!allowMultiple || !isSelected)) {
                    openEndedInputRef.current?.focus()
                  } else {
                    openEndedInputRef.current?.blur()
                  }
                }}
              >
                <Text
                  maxFontSizeMultiplier={getMaxFontSizeMultiplier(appearance, 'choice')}
                  style={{ flexGrow: 1, color: choiceTextColor, fontFamily: getFontFamily(appearance) }}
                >
                  {choice}
                  {isOpenChoice ? ':' : ''}
                </Text>
                <View style={styles.rightCheckArea}>{isSelected && <CheckSVG />}</View>
              </Pressable>
              {isOpenChoice && (
                <TextInput
                  ref={openEndedInputRef}
                  accessibilityLabel={choice}
                  maxFontSizeMultiplier={getMaxFontSizeMultiplier(appearance, 'input')}
                  style={[styles.openEndedInput, { fontFamily: getFontFamily(appearance) }]}
                  onFocus={selectOpenChoice}
                  onChangeText={(userValue) => {
                    setOpenEndedInput(userValue)
                    if (!isSelected) {
                      setSelectedChoiceIndices(allowMultiple ? [...selectedChoiceIndices, choiceIndex] : [choiceIndex])
                    }
                  }}
                />
              )}
            </View>
          )
        })}
      </View>
    </QuestionLayout>
  )
}

const emojiScaleLists: Record<number, (typeof ThumbsUpEmoji)[]> = {
  2: [ThumbsUpEmoji, ThumbsDownEmoji],
  3: [DissatisfiedEmoji, NeutralEmoji, SatisfiedEmoji],
  5: [VeryDissatisfiedEmoji, DissatisfiedEmoji, NeutralEmoji, SatisfiedEmoji, VerySatisfiedEmoji],
}
const fiveScaleNumbers = [1, 2, 3, 4, 5]
const sevenScaleNumbers = [1, 2, 3, 4, 5, 6, 7]
const tenScaleNumbers = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

function getScaleNumbers(scale: number): number[] {
  switch (scale) {
    case 5:
      return fiveScaleNumbers
    case 7:
      return sevenScaleNumbers
    case 10:
      return tenScaleNumbers
    default:
      return fiveScaleNumbers
  }
}

const styles = createSafeStyleSheet({
  textInputContainer: {
    padding: 10,
  },
  textInput: {
    borderColor: '#ccc',
    borderWidth: 1,
    padding: 10,
    marginVertical: 10,
    fontSize: 16,
    // Fixed height keeps the surrounding layout stable as the user types —
    // the TextInput scrolls its own content internally
    height: 80,
    textAlignVertical: 'top',
  },
  ratingSection: {
    marginVertical: 10,
  },
  ratingOptions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  ratingOptionsEmoji: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    flexWrap: 'nowrap',
    flex: 1,
  },
  ratingsEmoji: {
    padding: 4,
  },
  ratingOptionsNumber: {
    margin: 10,
    flexGrow: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderRadius: 5,
    borderWidth: 1,
    overflow: 'hidden',
  },
  ratingsNumber: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderLeftWidth: 1,
  },
  ratingText: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    padding: 10,
  },
  multipleChoiceOptions: {
    padding: 10,
  },
  choiceOption: {
    flexDirection: 'column',
    marginVertical: 5,
    borderWidth: 1,
    borderColor: 'grey',
    borderRadius: 5,
  },
  choiceText: {
    flexDirection: 'row',
    padding: 10,
  },
  rightCheckArea: {
    flexGrow: 0,
  },
  openEndedInput: {
    paddingTop: 5,
    paddingHorizontal: 15,
    paddingBottom: 15,
  },
  validationHint: {
    fontSize: 12,
    opacity: 0.7,
    marginTop: 4,
  },
})
