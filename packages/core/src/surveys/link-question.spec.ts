import { describe, expect, it } from 'vitest'
import { SurveyQuestionType } from '../types'
import { shouldHideLinkQuestionButton } from './link-question'

describe('shouldHideLinkQuestionButton', () => {
  const hidesButton = { type: SurveyQuestionType.Link, hideButton: true }
  // Switching a template's rating question to Link keeps its auto-submit flag.
  const fromRatingTemplate = { type: SurveyQuestionType.Link, skipSubmitButton: true }

  it.each([
    {
      name: "the survey's one question, with a close button",
      questions: [hidesButton],
      hasCloseButton: true,
      hidden: true,
    },
    { name: 'no close button', questions: [hidesButton], hasCloseButton: false, hidden: false },
    {
      name: 'another question after it',
      questions: [hidesButton, { type: SurveyQuestionType.Open }],
      hasCloseButton: true,
      hidden: false,
    },
    {
      name: 'only a skipSubmitButton left from a rating question',
      questions: [fromRatingTemplate],
      hasCloseButton: true,
      hidden: false,
    },
  ])('$name: hidden is $hidden', ({ questions, hasCloseButton, hidden }) => {
    expect(shouldHideLinkQuestionButton({ questions }, questions[0], hasCloseButton)).toBe(hidden)
  })
})
