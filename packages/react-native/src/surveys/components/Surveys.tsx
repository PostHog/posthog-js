import React, { useMemo, useRef, useState } from 'react'
import { StyleProp, ViewStyle } from 'react-native'

import { getNextSurveyStep, SurveyAppearanceTheme } from '../surveys-utils'
import { shouldShuffleQuestions } from '../survey-shuffling'
import { canCaptureSurvey, createSurveyProgress, SurveyProgress } from '../survey-progress'
import { Survey, SurveyQuestion, type SurveyResponses, maybeAdd, SurveyQuestionBranchingType } from '@posthog/core'
import {
  buildSurveyResponseEventProperties,
  getSurveyInteractionProperty,
  getSurveyResponseKey,
  recordSurveyAnswer,
  shouldHideLinkQuestionButton,
  surveyHasResponses,
  SURVEY_LANGUAGE_PROPERTY,
} from '@posthog/core/surveys'
import { LinkQuestion, MultipleChoiceQuestion, OpenTextQuestion, RatingQuestion } from './QuestionTypes'
import { PostHog } from '../../posthog-rn'
import { usePostHog } from '../../hooks/usePostHog'

// Events receive the configured survey, not its shuffled display copies. Supply
// positional indices here so legacy response properties do not depend on rendering.
const withOriginalQuestionIndices = (survey: Survey) => ({
  questions: survey.questions.map((question, originalQuestionIndex) => ({
    ...question,
    originalQuestionIndex,
  })),
})

export const sendSurveyShownEvent = (survey: Survey, posthog: PostHog, surveyLanguage?: string | null): void => {
  posthog.capture('survey shown', {
    $survey_name: survey.name,
    $survey_id: survey.id,
    ...maybeAdd('$survey_iteration', survey.current_iteration),
    ...maybeAdd('$survey_iteration_start_date', survey.current_iteration_start_date),
    ...(surveyLanguage ? { [SURVEY_LANGUAGE_PROPERTY]: surveyLanguage } : {}),
  })
}

export const sendSurveyEvent = (
  responses: SurveyResponses = {},
  survey: Survey,
  posthog: PostHog,
  surveyLanguage?: string | null,
  progress?: SurveyProgress,
  completed = true
): void => {
  posthog.capture('survey sent', {
    $survey_name: survey.name,
    $survey_id: survey.id,
    ...maybeAdd('$survey_iteration', survey.current_iteration),
    ...maybeAdd('$survey_iteration_start_date', survey.current_iteration_start_date),
    ...buildSurveyResponseEventProperties({
      event: 'sent',
      survey: withOriginalQuestionIndices(survey),
      responses,
      submissionId: progress?.submissionId,
      completed: progress ? completed : undefined,
      surveyLanguage,
      questionSnapshots: progress?.questionSnapshots,
    }),
    $set: {
      [getSurveyInteractionProperty(survey, 'responded')]: true,
    },
  })
}

export const dismissedSurveyEvent = (
  survey: Survey,
  responses: SurveyResponses = {},
  posthog: PostHog,
  surveyLanguage?: string | null,
  progress?: SurveyProgress
): void => {
  posthog.capture('survey dismissed', {
    $survey_name: survey.name,
    $survey_id: survey.id,
    ...maybeAdd('$survey_iteration', survey.current_iteration),
    ...maybeAdd('$survey_iteration_start_date', survey.current_iteration_start_date),
    ...buildSurveyResponseEventProperties({
      event: 'dismissed',
      survey: withOriginalQuestionIndices(survey),
      responses,
      submissionId: progress?.submissionId,
      surveyLanguage,
      questionSnapshots: progress?.questionSnapshots,
    }),
    $set: {
      [getSurveyInteractionProperty(survey, 'dismissed')]: true,
    },
  })
}

function nextQuestion(
  survey: Survey,
  progress: SurveyProgress,
  originalQuestionIndex: number,
  response: string | string[] | number | null
) {
  if (!shouldShuffleQuestions(survey)) return getNextSurveyStep(survey, originalQuestionIndex, response)
  // Shuffled surveys cannot use branching and must advance through display order.
  // Non-shuffled surveys retain the configured/original-index branching semantics.
  return progress.questionIndex === progress.questionOrder.length - 1
    ? SurveyQuestionBranchingType.End
    : progress.questionIndex + 1
}

export function Questions({
  survey,
  client,
  surveyLanguage,
  appearance,
  styleOverrides,
  initialProgress,
  onProgressChange = () => true,
  onResponsesChange = () => {},
  onSubmit,
  hasCloseButton = false,
}: {
  survey: Survey
  client?: PostHog
  surveyLanguage?: string | null
  appearance: SurveyAppearanceTheme
  styleOverrides?: StyleProp<ViewStyle>
  initialProgress?: SurveyProgress
  onProgressChange?: (progress: SurveyProgress, completed: boolean) => boolean
  onResponsesChange?: (responses: SurveyResponses) => void
  onSubmit: () => void
  /**
   * Set when the surrounding UI renders a close button. A link question with `hideButton` hides its
   * button only then, because closing is the respondent's only way out of it.
   */
  hasCloseButton?: boolean
}): JSX.Element {
  const [progress, setProgress] = useState(() => initialProgress ?? createSurveyProgress(survey))
  const completedRef = useRef(false)
  const progressRef = useRef(progress)
  const currentQuestionIndex = progress.questionIndex
  const surveyQuestions = useMemo(
    () =>
      progress.questionOrder.map((index) => ({
        ...survey.questions[index],
        originalQuestionIndex: index,
      })),
    [survey, progress.questionOrder]
  )
  const posthogFromHook = usePostHog()
  const posthog = client ?? posthogFromHook

  const onNextButtonClick = ({
    res,
    originalQuestionIndex,
    questionId,
  }: {
    res: string | string[] | number | null
    originalQuestionIndex: number
    questionId: string
  }): void => {
    if (completedRef.current || progressRef.current !== progress || !canCaptureSurvey(posthog)) return
    const answer = recordSurveyAnswer(progress, questionId, res, surveyQuestions[currentQuestionIndex])
    const nextStep = nextQuestion(
      survey,
      progress,
      originalQuestionIndex,
      answer.responses[getSurveyResponseKey(questionId)] ?? null
    )
    const completed = nextStep === SurveyQuestionBranchingType.End
    const nextProgress: SurveyProgress = {
      ...progress,
      ...answer,
      questionIndex: completed ? currentQuestionIndex : nextStep,
      surveyLanguage,
    }
    if (onProgressChange(nextProgress, completed) === false) return
    progressRef.current = nextProgress
    completedRef.current = completed
    setProgress(nextProgress)
    onResponsesChange(answer.responses)
    if (completed || (survey.enable_partial_responses && surveyHasResponses(answer.responses))) {
      sendSurveyEvent(answer.responses, survey, posthog, surveyLanguage, nextProgress, completed)
    }
    if (completed) onSubmit()
  }

  const question = surveyQuestions[currentQuestionIndex]

  return getQuestionComponent({
    question,
    appearance,
    styleOverrides,
    hideButton: shouldHideLinkQuestionButton(survey, question, hasCloseButton),
    onSubmit: (res) =>
      onNextButtonClick({
        res,
        originalQuestionIndex: question.originalQuestionIndex,
        questionId: question.id,
      }),
  })
}

type GetQuestionComponentProps = {
  question: SurveyQuestion
  // The question components each declare `SurveyAppearanceTheme`; typing this
  // intermediate as the shared `SurveyAppearance` dropped every React
  // Native-only field, which the `as any` below then hid.
  appearance: SurveyAppearanceTheme
  styleOverrides?: StyleProp<ViewStyle>
  hideButton: boolean
  onSubmit: (res: string | string[] | number | null) => void
}

const getQuestionComponent = (props: GetQuestionComponentProps): JSX.Element => {
  const questionComponents = {
    open: OpenTextQuestion,
    link: LinkQuestion,
    rating: RatingQuestion,
    multiple_choice: MultipleChoiceQuestion,
    single_choice: MultipleChoiceQuestion,
  }

  const Component = questionComponents[props.question.type]

  return <Component key={props.question.originalQuestionIndex} {...(props as any)} />
}
