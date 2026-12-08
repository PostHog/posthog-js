/** @vitest-environment jsdom */
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { TextInputProps, TouchableOpacityProps } from 'react-native'
import { MultipleChoiceQuestion, OpenTextQuestion, RatingQuestion } from '../src/surveys/components/QuestionTypes'
import { defaultSurveyAppearance } from '../src/surveys/surveys-utils'
import {
  MultipleSurveyQuestion,
  RatingSurveyQuestion,
  SurveyQuestion,
  SurveyQuestionType,
  SurveyRatingDisplay,
} from '@posthog/core'

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  View: ({ children }: React.PropsWithChildren) => React.createElement('div', null, children),
  Text: ({ children }: React.PropsWithChildren) => React.createElement('span', null, children),
  ScrollView: ({ children }: React.PropsWithChildren) => React.createElement('div', null, children),
  Pressable: ({ accessibilityRole, accessibilityLabel, onPress, children }: any) =>
    React.createElement(
      'div',
      { role: accessibilityRole, 'aria-label': accessibilityLabel, onClick: onPress },
      children
    ),
  TouchableOpacity: ({ accessibilityRole, accessibilityLabel, disabled, onPress, children }: TouchableOpacityProps) =>
    React.createElement(
      'button',
      {
        role: accessibilityRole === 'radio' ? 'radio' : 'button',
        'aria-label': accessibilityLabel,
        disabled,
        onClick: onPress,
      },
      children
    ),
  TextInput: React.forwardRef<HTMLTextAreaElement, TextInputProps>(({ value, onChangeText }, ref) =>
    React.createElement('textarea', { ref, value, onChange: (event: any) => onChangeText?.(event.target.value) })
  ),
}))

const openQuestion: SurveyQuestion = { type: SurveyQuestionType.Open, question: 'Why?', optional: true }
const ratingQuestion: RatingSurveyQuestion = {
  type: SurveyQuestionType.Rating,
  question: 'Rate us',
  display: SurveyRatingDisplay.Number,
  scale: 5,
  lowerBoundLabel: 'Low',
  upperBoundLabel: 'High',
  optional: true,
}
const singleChoiceQuestion: MultipleSurveyQuestion = {
  type: SurveyQuestionType.SingleChoice,
  question: 'Pick one',
  choices: ['A', 'B'],
  optional: true,
}
const multipleChoiceQuestion: MultipleSurveyQuestion = {
  ...singleChoiceQuestion,
  type: SurveyQuestionType.MultipleChoice,
  question: 'Pick any',
}

const submitButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Submit' })
const skipButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Skip' })

const renderQuestion = (question: SurveyQuestion, onSubmit = vi.fn(), appearance = defaultSurveyAppearance) => {
  if (question.type === SurveyQuestionType.Open) {
    render(<OpenTextQuestion question={question} appearance={appearance} onSubmit={onSubmit} />)
  } else if (question.type === SurveyQuestionType.Rating) {
    render(<RatingQuestion question={question} appearance={appearance} onSubmit={onSubmit} />)
  } else {
    render(<MultipleChoiceQuestion question={question} appearance={appearance} onSubmit={onSubmit} />)
  }
  return onSubmit
}

afterEach(cleanup)

describe('surveys - skip button', () => {
  it('optional open question disables Submit until text is typed', () => {
    renderQuestion(openQuestion)

    expect(submitButton().disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '   ' } })
    expect(submitButton().disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'because' } })
    expect(submitButton().disabled).toBe(false)
  })

  it('optional open choice keeps Submit disabled until the custom answer has text', () => {
    renderQuestion({ ...singleChoiceQuestion, choices: ['A', 'Other'], hasOpenChoice: true })

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '   ' } })
    expect(submitButton().disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Mine' } })
    expect(submitButton().disabled).toBe(false)
  })

  it('optional rating question disables Submit until a rating is picked', () => {
    renderQuestion(ratingQuestion)

    expect(submitButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: '3, Rate us' }))
    expect(submitButton().disabled).toBe(false)
  })

  it('optional choice question disables Submit until a choice is picked', () => {
    renderQuestion(singleChoiceQuestion)

    expect(submitButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: 'A' }))
    expect(submitButton().disabled).toBe(false)
  })

  it.each([
    ['open', openQuestion],
    ['rating', ratingQuestion],
    ['single choice', singleChoiceQuestion],
    ['multiple choice', multipleChoiceQuestion],
  ] as [string, SurveyQuestion][])('Skip on a %s question records no answer', (_, question) => {
    const onSubmit = renderQuestion(question)

    fireEvent.click(skipButton())

    expect(onSubmit).toHaveBeenCalledWith(null)
  })

  it('Skip discards an answer already given', () => {
    const onSubmit = renderQuestion(openQuestion)

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'because' } })
    fireEvent.click(skipButton())

    expect(onSubmit).toHaveBeenCalledWith(null)
  })

  it('optional auto-submitting rating question still offers Skip', () => {
    renderQuestion({ ...ratingQuestion, skipSubmitButton: true })

    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull()
    expect(skipButton().disabled).toBe(false)
  })

  it('required question never shows Skip', () => {
    renderQuestion({ ...openQuestion, optional: false })

    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull()
    expect(submitButton().disabled).toBe(true)
  })

  it('skipButtonText relabels Skip', () => {
    renderQuestion(openQuestion, vi.fn(), { ...defaultSurveyAppearance, skipButtonText: 'Passer' })

    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Passer' }).disabled).toBe(false)
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull()
  })
})
