// @vitest-environment jsdom
import '../helpers/surveys-setup'
import type { Mock } from 'vitest'
import { createSurveyRenderContext } from '../helpers/survey-render-context'

import '@testing-library/jest-dom'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { SurveyPopup } from '../../src/surveys-renderer'
import * as surveyUtils from '../../src/surveys/surveys-extension-utils'
import { SurveyQuestionBranchingType, SurveyQuestionType, SurveyType } from '../../src/survey-constants'
import type { Survey } from '../../src/types/surveys'
import * as uuid from '../../src/utils/uuidv7'

vi.mock('../../src/surveys/surveys-extension-utils', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../src/surveys/surveys-extension-utils')>()),
    getInProgressSurveyState: vi.fn(),
    setInProgressSurveyState: vi.fn(),
    sendSurveyEvent: vi.fn(),
    dismissedSurveyEvent: vi.fn(),
}))

const mockedSendSurveyEvent = surveyUtils.sendSurveyEvent as Mock

vi.mock('../../src/utils/uuidv7')

const host = createSurveyRenderContext({
    capture: vi.fn(),
    canCapture: true,
    reloadFlags: vi.fn(),
})

const baseSurvey: Survey = {
    id: 'back-survey',
    name: 'Back Survey',
    description: '',
    type: SurveyType.Popover,
    feature_flag_keys: null,
    linked_flag_key: null,
    targeting_flag_key: null,
    internal_targeting_flag_key: null,
    questions: [
        { type: SurveyQuestionType.Open, question: 'Question 1', id: 'q1' },
        { type: SurveyQuestionType.Open, question: 'Question 2', id: 'q2' },
        { type: SurveyQuestionType.Open, question: 'Question 3', id: 'q3' },
    ],
    appearance: {
        backgroundColor: '#ffffff',
        borderColor: '#e5e5e5',
        submitButtonText: 'Next',
        whiteLabel: true,
        allowGoBack: true,
    },
    conditions: null,
    start_date: null,
    end_date: null,
    current_iteration: null,
    current_iteration_start_date: null,
    schedule: null,
}

const mockedGetInProgressSurveyState = surveyUtils.getInProgressSurveyState as Mock
const mockedSetInProgressSurveyState = surveyUtils.setInProgressSurveyState as Mock
const mockedUuidv7 = uuid.uuidv7 as Mock

describe('Surveys: back button', () => {
    beforeEach(() => {
        cleanup()
        vi.clearAllMocks()
        mockedUuidv7.mockReturnValue('generated-uuid')
        mockedGetInProgressSurveyState.mockReturnValue(null)
        HTMLFormElement.prototype.submit = vi.fn()
    })

    afterEach(() => {
        delete (HTMLFormElement.prototype as any).submit
    })

    test('back button is hidden on the first question', () => {
        render(<SurveyPopup survey={baseSurvey} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />)

        expect(screen.getByText('Question 1')).toBeVisible()
        expect(screen.queryByRole('button', { name: /go to previous question/i })).not.toBeInTheDocument()
    })

    test('back button is hidden when allowGoBack is not set', async () => {
        const survey = { ...baseSurvey, appearance: { ...baseSurvey.appearance, allowGoBack: false } }
        render(<SurveyPopup survey={survey} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />)

        fireEvent.input(screen.getByRole('textbox'), { target: { value: 'a' } })
        fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))

        await waitFor(() => expect(screen.getByText('Question 2')).toBeVisible())
        expect(screen.queryByRole('button', { name: /go to previous question/i })).not.toBeInTheDocument()
    })

    test('back button appears after advancing and returns to the previous question with prior answer prefilled', async () => {
        render(<SurveyPopup survey={baseSurvey} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />)

        fireEvent.input(screen.getByRole('textbox'), { target: { value: 'first answer' } })
        fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))

        await waitFor(() => expect(screen.getByText('Question 2')).toBeVisible())
        const backButton = screen.getByRole('button', { name: /go to previous question/i })
        expect(backButton).toBeVisible()

        fireEvent.click(backButton)

        await waitFor(() => expect(screen.getByText('Question 1')).toBeVisible())
        expect(screen.getByRole('textbox')).toHaveValue('first answer')
        expect(screen.queryByRole('button', { name: /go to previous question/i })).not.toBeInTheDocument()
    })

    test('navigation history survives a re-render (resume from persisted state)', async () => {
        // First mount: advance Q1 -> Q2, capture whatever state the SDK persisted.
        const { unmount } = render(
            <SurveyPopup survey={baseSurvey} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />
        )

        fireEvent.input(screen.getByRole('textbox'), { target: { value: 'first answer' } })
        fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))
        await waitFor(() => expect(screen.getByText('Question 2')).toBeVisible())

        const persistedState = mockedSetInProgressSurveyState.mock.calls.at(-1)![1]
        unmount()

        // Second mount: feed the captured state back in (simulating a reload).
        mockedGetInProgressSurveyState.mockReturnValue(persistedState)
        render(<SurveyPopup survey={baseSurvey} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />)

        // Behavior: we resume on Q2 AND the back button is available because Q1 is in history.
        expect(screen.getByText('Question 2')).toBeVisible()
        const backButton = screen.getByRole('button', { name: /go to previous question/i })
        fireEvent.click(backButton)

        await waitFor(() => expect(screen.getByText('Question 1')).toBeVisible())
        expect(screen.getByRole('textbox')).toHaveValue('first answer')
    })

    test('respects branching: back lands on the actual previous question, not currentIndex - 1', async () => {
        const branchedSurvey: Survey = {
            ...baseSurvey,
            questions: [
                {
                    type: SurveyQuestionType.Open,
                    question: 'Question 1',
                    id: 'q1',
                    branching: { type: SurveyQuestionBranchingType.SpecificQuestion, index: 2 },
                },
                { type: SurveyQuestionType.Open, question: 'Question 2', id: 'q2' },
                { type: SurveyQuestionType.Open, question: 'Question 3', id: 'q3' },
            ],
        }

        render(<SurveyPopup survey={branchedSurvey} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />)

        fireEvent.input(screen.getByRole('textbox'), { target: { value: 'skip to q3' } })
        fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))

        await waitFor(() => expect(screen.getByText('Question 3')).toBeVisible())
        fireEvent.click(screen.getByRole('button', { name: /go to previous question/i }))

        await waitFor(() => expect(screen.getByText('Question 1')).toBeVisible())
        expect(screen.queryByText('Question 2')).not.toBeInTheDocument()
    })

    test.each([false, true])(
        'completes when the final optional rating is skipped with partial responses %s',
        async (enablePartialResponses) => {
            const survey: Survey = {
                ...baseSurvey,
                enable_partial_responses: enablePartialResponses,
                questions: [
                    { type: SurveyQuestionType.Open, question: 'Question 1', id: 'q1' },
                    {
                        type: SurveyQuestionType.Rating,
                        question: 'Final rating',
                        id: 'q2',
                        display: 'number',
                        scale: 5,
                        lowerBoundLabel: 'Unhappy',
                        upperBoundLabel: 'Happy',
                        optional: true,
                        branching: {
                            type: SurveyQuestionBranchingType.ResponseBased,
                            responseValues: {
                                negative: SurveyQuestionBranchingType.End,
                                neutral: SurveyQuestionBranchingType.End,
                                positive: SurveyQuestionBranchingType.End,
                            },
                        },
                    },
                ],
            }

            render(<SurveyPopup survey={survey} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />)

            fireEvent.input(screen.getByRole('textbox'), { target: { value: 'first answer' } })
            fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))
            await waitFor(() => expect(screen.getByText('Final rating')).toBeVisible())
            mockedSendSurveyEvent.mockClear()

            fireEvent.click(screen.getByRole('button', { name: /^skip$/i }))

            await waitFor(() =>
                expect(mockedSendSurveyEvent).toHaveBeenCalledWith(
                    expect.objectContaining({
                        isSurveyCompleted: true,
                        responses: {
                            $survey_response_q1: 'first answer',
                            $survey_response_q2: null,
                        },
                    })
                )
            )
            expect(mockedSetInProgressSurveyState).not.toHaveBeenCalledWith(
                survey,
                expect.objectContaining({ lastQuestionIndex: 2 })
            )
        }
    )

    test('resuming an in-progress survey without visitedIndices does not crash and hides back', () => {
        mockedGetInProgressSurveyState.mockReturnValue({
            surveySubmissionId: 'legacy-id',
            lastQuestionIndex: 1,
            responses: { $survey_response_q1: 'previous answer' },
        })

        render(<SurveyPopup survey={baseSurvey} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />)

        expect(screen.getByText('Question 2')).toBeVisible()
        expect(screen.queryByRole('button', { name: /go to previous question/i })).not.toBeInTheDocument()
    })

    test('prunes responses from abandoned branches when path changes after backing up', async () => {
        const branchedSurvey: Survey = {
            ...baseSurvey,
            enable_partial_responses: true,
            questions: [
                {
                    type: SurveyQuestionType.SingleChoice,
                    question: 'Question 1',
                    id: 'q1',
                    choices: ['a', 'b'],
                    // choice index 0 ('a') -> Q2; choice index 1 ('b') -> Q3
                    branching: {
                        type: SurveyQuestionBranchingType.ResponseBased,
                        responseValues: { 0: 1, 1: 2 },
                    },
                } as any,
                { type: SurveyQuestionType.Open, question: 'Question 2', id: 'q2' },
                { type: SurveyQuestionType.Open, question: 'Question 3', id: 'q3' },
            ],
        }

        render(<SurveyPopup survey={branchedSurvey} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />)

        // Q1: pick 'a' -> routes to Q2
        fireEvent.click(screen.getByLabelText('a'))
        fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))
        await waitFor(() => expect(screen.getByText('Question 2')).toBeVisible())

        // Answer Q2, advance to Q3 so a response is recorded for q2.
        fireEvent.input(screen.getByRole('textbox'), { target: { value: 'q2 answer' } })
        fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))
        await waitFor(() => expect(screen.getByText('Question 3')).toBeVisible())

        // Back twice to Q1.
        fireEvent.click(screen.getByRole('button', { name: /go to previous question/i }))
        await waitFor(() => expect(screen.getByText('Question 2')).toBeVisible())
        fireEvent.click(screen.getByRole('button', { name: /go to previous question/i }))
        await waitFor(() => expect(screen.getByText('Question 1')).toBeVisible())

        // Now switch answer to 'b' which routes to Q3 (skipping Q2 entirely).
        fireEvent.click(screen.getByLabelText('b'))
        mockedSendSurveyEvent.mockClear()
        fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))
        await waitFor(() => expect(screen.getByText('Question 3')).toBeVisible())

        // The emitted responses should only contain Q1's answer — not the stale Q2 answer.
        const lastCall = mockedSendSurveyEvent.mock.calls.at(-1)![0]
        expect(lastCall.responses).toEqual({ $survey_response_q1: 'b' })
        expect(lastCall.responses).not.toHaveProperty('$survey_response_q2')
    })

    test('skipping a question answered before going back replaces the earlier partial response', async () => {
        const survey = {
            ...baseSurvey,
            enable_partial_responses: true,
            questions: [
                { type: SurveyQuestionType.Open, question: 'Question 1', id: 'q1', optional: true },
                { type: SurveyQuestionType.Open, question: 'Question 2', id: 'q2' },
            ],
        }
        render(<SurveyPopup survey={survey} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />)

        fireEvent.input(screen.getByRole('textbox'), { target: { value: 'withdrawn' } })
        fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))
        await waitFor(() => expect(screen.getByText('Question 2')).toBeVisible())
        fireEvent.click(screen.getByRole('button', { name: /go to previous question/i }))
        await waitFor(() => expect(screen.getByText('Question 1')).toBeVisible())

        mockedSendSurveyEvent.mockClear()
        fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
        await waitFor(() => expect(screen.getByText('Question 2')).toBeVisible())

        expect(mockedSendSurveyEvent).toHaveBeenCalledOnce()
        expect(mockedSendSurveyEvent.mock.calls[0][0].responses).toEqual({ $survey_response_q1: null })
    })

    test('uses custom backButtonText from appearance', async () => {
        const survey = {
            ...baseSurvey,
            appearance: { ...baseSurvey.appearance, backButtonText: 'Previous' },
        }
        render(<SurveyPopup survey={survey} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />)

        fireEvent.input(screen.getByRole('textbox'), { target: { value: 'a' } })
        fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))

        await waitFor(() => expect(screen.getByText('Question 2')).toBeVisible())
        expect(screen.getByRole('button', { name: /go to previous question/i })).toHaveTextContent('Previous')
    })

    test('preview mode: back button is hidden on the first question', () => {
        render(
            <SurveyPopup
                survey={baseSurvey}
                removeSurveyFromFocus={vi.fn()}
                previewPageIndex={0}
                posthog={host as any}
            />
        )

        expect(screen.getByText('Question 1')).toBeVisible()
        expect(screen.queryByRole('button', { name: /go to previous question/i })).not.toBeInTheDocument()
    })

    test('preview mode: back button is shown on questions after the first, with custom text', () => {
        const survey = { ...baseSurvey, appearance: { ...baseSurvey.appearance, backButtonText: 'Previous' } }
        render(
            <SurveyPopup survey={survey} removeSurveyFromFocus={vi.fn()} previewPageIndex={1} posthog={host as any} />
        )

        expect(screen.getByText('Question 2')).toBeVisible()
        expect(screen.getByRole('button', { name: /go to previous question/i })).toHaveTextContent('Previous')
    })

    test('preview mode: clicking back delegates to onPreviewBack instead of mutating local state', () => {
        const onPreviewBack = vi.fn()
        render(
            <SurveyPopup
                survey={baseSurvey}
                removeSurveyFromFocus={vi.fn()}
                previewPageIndex={1}
                onPreviewBack={onPreviewBack}
                posthog={host as any}
            />
        )

        fireEvent.click(screen.getByRole('button', { name: /go to previous question/i }))

        expect(onPreviewBack).toHaveBeenCalledTimes(1)
        // The parent owns navigation in preview, so the rendered question shouldn't change on its own.
        expect(screen.getByText('Question 2')).toBeVisible()
    })

    test('preview mode: back button stays hidden when allowGoBack is not set', () => {
        const survey = { ...baseSurvey, appearance: { ...baseSurvey.appearance, allowGoBack: false } }
        render(
            <SurveyPopup survey={survey} removeSurveyFromFocus={vi.fn()} previewPageIndex={1} posthog={host as any} />
        )

        expect(screen.getByText('Question 2')).toBeVisible()
        expect(screen.queryByRole('button', { name: /go to previous question/i })).not.toBeInTheDocument()
    })
})
