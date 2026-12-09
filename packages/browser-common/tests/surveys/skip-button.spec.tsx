// @vitest-environment jsdom
import '../helpers/surveys-setup'
import { createSurveyRenderContext } from '../helpers/survey-render-context'

import '@testing-library/jest-dom'
import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { applySurveyTranslation } from '@posthog/core/surveys'
import { SurveyPopup } from '../../src/surveys-renderer'
import { SurveyQuestionType, SurveyType } from '../../src/survey-constants'
import type { Survey, SurveyQuestion } from '../../src/types/surveys'
import { sendSurveyEvent, setInProgressSurveyState } from '../../src/surveys/surveys-extension-utils'

vi.mock('../../src/surveys/surveys-extension-utils', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../src/surveys/surveys-extension-utils')>()),
    sendSurveyEvent: vi.fn(),
    dismissedSurveyEvent: vi.fn(),
}))

const host = createSurveyRenderContext({
    capture: vi.fn(),
    canCapture: true,
    reloadFlags: vi.fn(),
})

const buildSurvey = (question: SurveyQuestion): Survey => ({
    id: 'skip-survey',
    name: 'Skip Survey',
    description: '',
    type: SurveyType.Popover,
    feature_flag_keys: null,
    linked_flag_key: null,
    targeting_flag_key: null,
    internal_targeting_flag_key: null,
    questions: [question],
    appearance: { submitButtonText: 'Submit', whiteLabel: true },
    conditions: null,
    start_date: null,
    end_date: null,
    current_iteration: null,
    current_iteration_start_date: null,
    schedule: null,
})

const renderSurvey = (question: SurveyQuestion) =>
    render(<SurveyPopup survey={buildSurvey(question)} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />)

describe('Surveys: skip button', () => {
    beforeEach(() => {
        cleanup()
        localStorage.clear()
        vi.mocked(sendSurveyEvent).mockClear()
    })

    const lastResponses = () => vi.mocked(sendSurveyEvent).mock.calls.at(-1)?.[0].responses

    test('optional rating question disables Submit until a rating is picked and offers Skip', () => {
        renderSurvey({
            type: SurveyQuestionType.Rating,
            question: 'Rate us',
            id: 'q1',
            display: 'number',
            scale: 5,
            optional: true,
        } as SurveyQuestion)

        expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Skip' })).toBeEnabled()
        fireEvent.click(screen.getByRole('button', { name: 'Rate 3' }))
        expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled()
        expect(screen.getByRole('button', { name: 'Skip' })).toBeEnabled()
    })

    test('optional open question disables Submit until text is typed', () => {
        renderSurvey({ type: SurveyQuestionType.Open, question: 'Why?', id: 'q1', optional: true })

        expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled()
        fireEvent.input(screen.getByRole('textbox'), { target: { value: '   ' } })
        expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled()
        fireEvent.input(screen.getByRole('textbox'), { target: { value: 'because' } })
        expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled()
    })

    test('optional single choice question disables Submit until a choice is picked', () => {
        renderSurvey({
            type: SurveyQuestionType.SingleChoice,
            question: 'Pick',
            id: 'q1',
            choices: ['A', 'B'],
            optional: true,
        })

        expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled()
        fireEvent.click(screen.getByRole('radio', { name: 'A' }))
        expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled()
    })

    test.each([
        { type: SurveyQuestionType.Open, question: 'Why?', id: 'q1', optional: true },
        {
            type: SurveyQuestionType.Rating,
            question: 'Rate',
            id: 'q1',
            display: 'number',
            scale: 5,
            optional: true,
        },
        { type: SurveyQuestionType.SingleChoice, question: 'Pick', id: 'q1', choices: ['A'], optional: true },
        { type: SurveyQuestionType.MultipleChoice, question: 'Pick', id: 'q1', choices: ['A'], optional: true },
    ] as SurveyQuestion[])('Skip on $type records no answer', (question) => {
        renderSurvey(question)

        fireEvent.click(screen.getByRole('button', { name: 'Skip' }))

        expect(lastResponses()).toEqual({ $survey_response_q1: null })
    })

    test('with partial responses, skipping before any answer sends nothing until an answer exists', () => {
        render(
            <SurveyPopup
                survey={{
                    ...buildSurvey({ type: SurveyQuestionType.Open, question: 'Why?', id: 'q1', optional: true }),
                    questions: [
                        { type: SurveyQuestionType.Open, question: 'Why?', id: 'q1', optional: true },
                        { type: SurveyQuestionType.Open, question: 'How?', id: 'q2', optional: true },
                        { type: SurveyQuestionType.Open, question: 'When?', id: 'q3' },
                    ],
                    enable_partial_responses: true,
                }}
                removeSurveyFromFocus={vi.fn()}
                isPopup
                posthog={host as any}
            />
        )

        fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
        expect(sendSurveyEvent).not.toHaveBeenCalled()

        fireEvent.input(screen.getByRole('textbox'), { target: { value: 'because' } })
        fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
        expect(sendSurveyEvent).toHaveBeenCalledTimes(1)
        expect(lastResponses()).toEqual({ $survey_response_q1: null, $survey_response_q2: 'because' })
    })

    test('with partial responses, skipping before a prefilled but unsent later answer sends nothing', () => {
        const survey: Survey = {
            ...buildSurvey({ type: SurveyQuestionType.Open, question: 'Why?', id: 'q1', optional: true }),
            questions: [
                { type: SurveyQuestionType.Open, question: 'Why?', id: 'q1', optional: true },
                { type: SurveyQuestionType.Open, question: 'How?', id: 'q2' },
            ],
            enable_partial_responses: true,
        }
        setInProgressSurveyState(survey, {
            surveySubmissionId: 'prefilled-submission',
            responses: { $survey_response_q2: 'prefilled' },
            lastQuestionIndex: 0,
            visitedIndices: [],
            hasSentAnswer: false,
        })

        render(<SurveyPopup survey={survey} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />)
        fireEvent.click(screen.getByRole('button', { name: 'Skip' }))

        expect(sendSurveyEvent).not.toHaveBeenCalled()
    })

    test('Skip discards an answer already given', () => {
        renderSurvey({ type: SurveyQuestionType.Open, question: 'Why?', id: 'q1', optional: true })

        fireEvent.input(screen.getByRole('textbox'), { target: { value: 'because' } })
        fireEvent.click(screen.getByRole('button', { name: 'Skip' }))

        expect(lastResponses()).toEqual({ $survey_response_q1: null })
    })

    test('optional auto-submitting rating question still offers Skip', () => {
        renderSurvey({
            type: SurveyQuestionType.Rating,
            question: 'Rate us',
            id: 'q1',
            display: 'number',
            scale: 5,
            optional: true,
            skipSubmitButton: true,
        } as SurveyQuestion)

        expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull()
        expect(screen.getByRole('button', { name: 'Skip' })).toBeEnabled()
    })

    test('required question never shows Skip', () => {
        renderSurvey({ type: SurveyQuestionType.Open, question: 'Why?', id: 'q1' })

        expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull()
        expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled()
    })

    test('skipButtonText relabels Skip', () => {
        render(
            <SurveyPopup
                survey={{
                    ...buildSurvey({ type: SurveyQuestionType.Open, question: 'Why?', id: 'q1', optional: true }),
                    appearance: { whiteLabel: true, skipButtonText: 'Not now' },
                }}
                removeSurveyFromFocus={vi.fn()}
                isPopup
                posthog={host as any}
            />
        )

        expect(screen.getByRole('button', { name: 'Not now' })).toBeEnabled()
        expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull()
    })

    test('translated survey shows the translated Skip label', () => {
        const survey = {
            ...buildSurvey({
                type: SurveyQuestionType.Open,
                question: 'Why?',
                id: 'q1',
                optional: true,
                buttonText: 'Submit',
                translations: { fr: { question: 'Pourquoi ?', buttonText: 'Envoyer' } },
            } as SurveyQuestion),
            appearance: { submitButtonText: 'Submit', whiteLabel: true },
            translations: { fr: { submitButtonText: 'Envoyer', skipButtonText: 'Passer' } },
        } as unknown as Survey
        const { survey: translated } = applySurveyTranslation(survey as any, 'fr')

        render(
            <SurveyPopup survey={translated as Survey} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />
        )

        expect(screen.getByText('Pourquoi ?')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Envoyer' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Passer' })).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull()
    })

    test('custom buttonText labels Submit and leaves Skip alone', () => {
        renderSurvey({ type: SurveyQuestionType.Open, question: 'Why?', id: 'q1', optional: true, buttonText: 'Go' })

        expect(screen.getByRole('button', { name: 'Go' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Skip' })).toBeEnabled()
    })
})
