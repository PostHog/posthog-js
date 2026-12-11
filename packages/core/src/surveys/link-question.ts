import { SurveyQuestionType } from '../types'

type QuestionWithHideButton = { type: string; hideButton?: boolean }

/**
 * A link question without its button cannot advance, so the respondent can only close the survey.
 * The button is hidden only when that cannot strand anyone: the link question is the survey's one
 * question, so no later question becomes unreachable, and the caller renders a close button.
 */
export function shouldHideLinkQuestionButton(
  survey: { questions: readonly unknown[] },
  question: QuestionWithHideButton,
  hasCloseButton: boolean
): boolean {
  return (
    hasCloseButton &&
    question.type === SurveyQuestionType.Link &&
    question.hideButton === true &&
    survey.questions.length === 1
  )
}
