/* oxlint-disable compat/compat -- Tests run in Node. */
// @vitest-environment jsdom
import '../helpers/surveys-setup'
import type { Mock } from 'vitest'
import { createSurveyRenderContext } from '../helpers/survey-render-context'

import '@testing-library/jest-dom'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { SurveyPopup } from '../../src/surveys-renderer'
import * as surveyUtils from '../../src/surveys/surveys-extension-utils' // Import all utils
import { SurveyQuestionType, SurveyType } from '../../src/survey-constants'
import type { Survey } from '../../src/types/surveys'
import * as uuid from '../../src/utils/uuidv7' // Import uuidv7

// Mock the utility functions
vi.mock('../../src/surveys/surveys-extension-utils', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../src/surveys/surveys-extension-utils')>()), // Keep original implementations for non-mocked parts
    getInProgressSurveyState: vi.fn(),
    sendSurveyEvent: vi.fn(),
    dismissedSurveyEvent: vi.fn(),
}))

// Mock uuidv7
vi.mock('../../src/utils/uuidv7')

// Mock survey runtime host needed by event handlers
const host = createSurveyRenderContext({
    capture: vi.fn(),
    canCapture: true,
    reloadFlags: vi.fn(),
})

describe('SurveyPopup', () => {
    const mockSurvey: Survey = {
        id: 'test-survey-partial',
        name: 'Test Partial Survey',
        description: 'A test survey for partial responses',
        type: SurveyType.Popover,
        feature_flag_keys: null,
        linked_flag_key: null,
        targeting_flag_key: null,
        internal_targeting_flag_key: null,
        questions: [
            {
                type: SurveyQuestionType.Open,
                question: 'Question 1',
                description: 'First question',
                id: 'q1',
            },
            {
                type: SurveyQuestionType.Open,
                question: 'Question 2',
                description: 'Second question',
                id: 'q2',
            },
        ],
        appearance: {
            displayThankYouMessage: true,
            thankYouMessageHeader: 'Thank you!',
            thankYouMessageDescription: 'Done.',
            backgroundColor: '#ffffff',
            borderColor: '#e5e5e5',
            submitButtonText: 'Next', // Consistent button text
            whiteLabel: true,
        },
        conditions: null,
        start_date: null,
        end_date: null,
        current_iteration: null,
        current_iteration_start_date: null,
        schedule: null,
    }

    // Mock functions passed as props
    let mockRemoveSurveyFromFocus: Mock
    let mockOnCloseConfirmationMessage: Mock

    // Type cast mocks for easier usage
    const mockedGetInProgressSurveyState = surveyUtils.getInProgressSurveyState as Mock
    // Removed unused mocks for set/clear state
    // const mockedSetInProgressSurveyState = surveyUtils.setInProgressSurveyState as Mock
    // const mockedClearInProgressSurveyState = surveyUtils.clearInProgressSurveyState as Mock
    const mockedSendSurveyEvent = surveyUtils.sendSurveyEvent as Mock
    const mockedDismissedSurveyEvent = surveyUtils.dismissedSurveyEvent as Mock
    const mockedUuidv7 = uuid.uuidv7 as Mock

    beforeEach(() => {
        cleanup()
        vi.clearAllMocks()
        localStorage.clear()
        mockedSendSurveyEvent.mockReset()
        mockedDismissedSurveyEvent.mockReset()
        // Mock uuidv7 to return a predictable value
        mockedUuidv7.mockReturnValue('new-uuid-generated')
        // Default mock for getInProgressSurveyState (no state)
        mockedGetInProgressSurveyState.mockReturnValue(null)

        mockRemoveSurveyFromFocus = vi.fn()
        mockOnCloseConfirmationMessage = vi.fn()

        // Mock form.submit to prevent JSDOM error
        HTMLFormElement.prototype.submit = vi.fn()
    })

    afterEach(() => {
        delete (HTMLFormElement.prototype as any).submit
    })

    test.each([
        { label: 'no appearance configured', appearance: undefined, expected: '' },
        { label: 'null appearance', appearance: null, expected: '' },
        { label: 'empty appearance', appearance: {}, expected: '' },
        { label: 'cleared placeholder', appearance: { placeholder: '' }, expected: '' },
        { label: 'custom placeholder', appearance: { placeholder: 'Tell us more...' }, expected: 'Tell us more...' },
    ])('renders open text with $label', ({ appearance, expected }) => {
        render(
            <SurveyPopup
                survey={{ ...mockSurvey, appearance }}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={true}
                posthog={host as any}
            />
        )

        expect((screen.getByRole('textbox') as HTMLTextAreaElement).placeholder).toBe(expected)
    })

    // --- Existing Tests --- (Keep as is)
    test('calls onCloseConfirmationMessage when X button is clicked in the confirmation message', () => {
        render(
            <SurveyPopup
                survey={mockSurvey}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={true}
                onCloseConfirmationMessage={mockOnCloseConfirmationMessage}
                posthog={host as any}
            />
        )
        act(() => {
            window.dispatchEvent(new CustomEvent('PHSurveySent', { detail: { surveyId: mockSurvey.id } }))
        })
        expect(screen.getByText('Thank you!')).toBeVisible()
        const cancelButton = screen.getByRole('button', { name: /close survey/i })
        expect(cancelButton).toBeEnabled()
        fireEvent.click(cancelButton)
        expect(mockOnCloseConfirmationMessage).toHaveBeenCalledTimes(1)
    })

    test('calls onCloseConfirmationMessage when survey is closed via button in the confirmation message', () => {
        render(
            <SurveyPopup
                survey={mockSurvey}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={true}
                onCloseConfirmationMessage={mockOnCloseConfirmationMessage}
                posthog={host as any}
            />
        )
        act(() => {
            window.dispatchEvent(new CustomEvent('PHSurveySent', { detail: { surveyId: mockSurvey.id } }))
        })
        expect(screen.getByText('Thank you!')).toBeVisible()
        const closeButton = screen.getByRole('button', { name: /^close$/i })
        expect(closeButton).toBeEnabled()
        fireEvent.click(closeButton)
        expect(mockOnCloseConfirmationMessage).toHaveBeenCalledTimes(1)
    })

    const announcement = {
        type: SurveyQuestionType.Link,
        question: 'New dashboards are here',
        id: 'q1',
        link: null,
        buttonText: 'Got it',
    } as const

    test.each([
        { label: 'keeps the close button when a link question hides its button', hideButton: true, shown: true },
        { label: 'hides the close button when a link question shows its button', hideButton: false, shown: false },
    ])('with hideCancelButton, $label', ({ hideButton, shown }) => {
        render(
            <SurveyPopup
                survey={{
                    ...mockSurvey,
                    questions: [{ ...announcement, hideButton }],
                    appearance: { ...mockSurvey.appearance, hideCancelButton: true },
                }}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={true}
                posthog={host as any}
            />
        )

        expect(screen.getByText('New dashboards are here')).toBeVisible()
        expect(!!screen.queryByRole('button', { name: /close survey/i })).toBe(shown)
    })

    test.each([
        {
            label: 'hides the button in a popup',
            question: { ...announcement, hideButton: true },
            isPopup: true,
            buttonShown: false,
        },
        {
            label: 'keeps the button inline, where there is no close button',
            question: { ...announcement, hideButton: true },
            isPopup: false,
            buttonShown: true,
        },
        {
            label: 'keeps the button for a skipSubmitButton left from a rating question',
            question: { ...announcement, skipSubmitButton: true },
            isPopup: true,
            buttonShown: true,
        },
    ])('a lone link question $label', ({ question, isPopup, buttonShown }) => {
        render(
            <SurveyPopup
                survey={{ ...mockSurvey, questions: [question] }}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={isPopup}
                posthog={host as any}
            />
        )

        expect(screen.getByText('New dashboards are here')).toBeVisible()
        expect(!!screen.queryByRole('button', { name: 'Got it' })).toBe(buttonShown)
    })

    // --- Tests for Partial Responses --- (Keep as is, except final submission test)
    test('initializes with new submissionId and empty responses when no state in localStorage', () => {
        mockedGetInProgressSurveyState.mockReturnValue(null)
        render(
            <SurveyPopup
                survey={mockSurvey}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={true}
                posthog={host as any}
            />
        )
        expect(screen.getByText('Question 1')).toBeVisible()
        expect(screen.getByRole('textbox')).toHaveValue('')
        expect(mockedGetInProgressSurveyState).toHaveBeenCalledWith(mockSurvey, host.config.persistence)
        expect(mockedUuidv7).toHaveBeenCalledTimes(1)
    })

    test('initializes with existing submissionId and responses from localStorage', () => {
        const existingState = {
            surveySubmissionId: 'existing-uuid-123',
            responses: { $survey_response_q1: 'Previous answer' },
        }
        mockedGetInProgressSurveyState.mockReturnValue(existingState)
        render(
            <SurveyPopup
                survey={mockSurvey}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={true}
                posthog={host as any}
            />
        )
        expect(screen.getByText('Question 1')).toBeVisible()
        expect(screen.getByRole('textbox')).toHaveValue('Previous answer')
        expect(mockedGetInProgressSurveyState).toHaveBeenCalledWith(mockSurvey, host.config.persistence)
        expect(mockedUuidv7).not.toHaveBeenCalled()
    })

    // A persisted index that is absent or non-numeric predates the persisted-index feature and
    // must keep the restored responses, while an index that is present but out of range means the
    // record is stale (e.g. left over from a completion) and its responses should be dropped.
    test.each([
        { label: 'missing index', lastQuestionIndex: undefined, keepsResponses: true },
        { label: 'NaN index', lastQuestionIndex: NaN, keepsResponses: true },
        { label: 'negative index', lastQuestionIndex: -1, keepsResponses: false },
        { label: 'index at questions.length', lastQuestionIndex: mockSurvey.questions.length, keepsResponses: false },
        {
            label: 'index past questions.length',
            lastQuestionIndex: mockSurvey.questions.length + 10,
            keepsResponses: false,
        },
    ])('restores responses only for an absent or in-range index ($label)', ({ lastQuestionIndex, keepsResponses }) => {
        mockedGetInProgressSurveyState.mockReturnValue({
            surveySubmissionId: 'existing-uuid-range',
            lastQuestionIndex,
            responses: { $survey_response_q1: 'Previous answer' },
        } as any)
        render(
            <SurveyPopup
                survey={mockSurvey}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={true}
                posthog={host as any}
            />
        )
        // Either way the first question renders (never an empty container).
        expect(screen.getByText('Question 1')).toBeVisible()
        expect(screen.getByRole('textbox')).toHaveValue(keepsResponses ? 'Previous answer' : '')
    })

    test('saves partial response to localStorage when moving to next question', async () => {
        const realUtils = await vi.importActual<typeof surveyUtils>('../../src/surveys/surveys-extension-utils')
        const initialState = null
        const generatedId = 'newly-generated-id'
        mockedGetInProgressSurveyState.mockReturnValue(initialState)
        mockedUuidv7.mockReturnValue(generatedId)
        const partialResponsesSurvey = {
            ...mockSurvey,
            enable_partial_responses: true,
        }

        render(
            <SurveyPopup
                survey={partialResponsesSurvey}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={true}
                posthog={host as any}
            />
        )

        const input1 = screen.getByRole('textbox')
        fireEvent.input(input1, { target: { value: 'Answer Q1' } })

        // Use consistent button text from appearance
        const nextButton = screen.getByRole('button', { name: /^submit$/i })
        fireEvent.click(nextButton)

        expect(mockedSendSurveyEvent).toHaveBeenCalledWith({
            responses: {
                $survey_response_q1: 'Answer Q1',
            },
            survey: partialResponsesSurvey,
            surveySubmissionId: generatedId,
            isSurveyCompleted: false,
            posthog: expect.objectContaining({ client: expect.objectContaining({ canCapture: true }) }),
            properties: undefined,
            surveyLanguage: undefined,
            questionSnapshots: {
                q1: 'Question 1',
            },
        })
        expect(screen.getByText('Question 2')).toBeVisible()
        expect(realUtils.getInProgressSurveyState(partialResponsesSurvey)).toEqual(
            expect.objectContaining({
                surveySubmissionId: generatedId,
                responses: { $survey_response_q1: 'Answer Q1' },
                lastQuestionIndex: 1,
            })
        )
    })

    test('preserves questionSnapshots when navigating back', () => {
        const generatedId = 'newly-generated-id'
        mockedGetInProgressSurveyState.mockReturnValue(null)
        mockedUuidv7.mockReturnValue(generatedId)
        const goBackSurvey = {
            ...mockSurvey,
            appearance: { ...mockSurvey.appearance, allowGoBack: true },
        }
        render(
            <SurveyPopup
                survey={goBackSurvey}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={true}
                posthog={host as any}
            />
        )

        fireEvent.input(screen.getByRole('textbox'), { target: { value: 'Answer Q1' } })
        fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))
        expect(screen.getByText('Question 2')).toBeVisible()

        fireEvent.click(screen.getByRole('button', { name: /go to previous question/i }))
        expect(screen.getByText('Question 1')).toBeVisible()

        const storageKey = Object.keys(localStorage).find((key) => key.includes(goBackSurvey.id))
        expect(storageKey).toBeDefined()
        const persisted = JSON.parse(localStorage.getItem(storageKey!)!)
        expect(persisted.questionSnapshots).toEqual({ q1: 'Question 1' })
    })

    test('clears localStorage on final submission', async () => {
        const realUtils = await vi.importActual<typeof surveyUtils>('../../src/surveys/surveys-extension-utils')
        const existingState = {
            surveySubmissionId: 'existing-uuid-final',
            responses: { $survey_response_q1: 'Answer Q1' },
        }
        mockedGetInProgressSurveyState.mockReturnValue(existingState)
        realUtils.setInProgressSurveyState(mockSurvey, { ...existingState, lastQuestionIndex: 0 })
        expect(realUtils.getInProgressSurveyState(mockSurvey)).not.toBeNull()
        mockedSendSurveyEvent.mockImplementation(realUtils.sendSurveyEvent)

        render(
            <SurveyPopup
                survey={mockSurvey}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={true}
                posthog={host as any}
            />
        )

        expect(screen.getByRole('textbox')).toHaveValue('Answer Q1')

        // Click Next (using consistent button text)
        fireEvent.click(screen.getByRole('button', { name: /^submit$/i }))

        await waitFor(() => expect(screen.getByText('Question 2')).toBeVisible())
        const input2 = screen.getByRole('textbox')
        fireEvent.input(input2, { target: { value: 'Answer Q2' } })

        // Submit final question (using consistent button text)
        const submitButton = screen.getByRole('button', { name: /^submit$/i })
        fireEvent.click(submitButton)

        // Verify final sendSurveyEvent call
        expect(mockedSendSurveyEvent).toHaveBeenCalledWith({
            responses: {
                $survey_response_q1: 'Answer Q1',
                $survey_response_q2: 'Answer Q2',
            },
            survey: mockSurvey,
            surveySubmissionId: existingState.surveySubmissionId,
            isSurveyCompleted: true,
            posthog: expect.objectContaining({ client: expect.objectContaining({ canCapture: true }) }),
            properties: undefined,
            surveyLanguage: undefined,
            questionSnapshots: {
                q1: 'Question 1',
                q2: 'Question 2',
            },
        })

        await waitFor(() => expect(screen.getByText('Thank you!')).toBeVisible())
        expect(realUtils.getInProgressSurveyState(mockSurvey)).toBeNull()
        expect(host.capture).toHaveBeenCalledWith(
            'survey sent',
            expect.objectContaining({
                $survey_completed: true,
                $survey_response_q1: 'Answer Q1',
                $survey_response_q2: 'Answer Q2',
            })
        )
    })

    test('clears the auto-disappear timer when unmounted', () => {
        const clearTimeoutSpy = vi.spyOn(global, 'clearTimeout')
        const { unmount } = render(
            <SurveyPopup
                survey={{
                    ...mockSurvey,
                    appearance: { ...mockSurvey.appearance, autoDisappear: true },
                }}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={true}
                posthog={host as any}
            />
        )

        window.dispatchEvent(new CustomEvent('PHSurveySent', { detail: { surveyId: mockSurvey.id } }))
        window.dispatchEvent(new CustomEvent('PHSurveySent', { detail: { surveyId: mockSurvey.id } }))
        unmount()

        expect(clearTimeoutSpy).toHaveBeenCalledTimes(2)
        clearTimeoutSpy.mockRestore()
    })

    test('clears localStorage on dismissal', async () => {
        const realUtils = await vi.importActual<typeof surveyUtils>('../../src/surveys/surveys-extension-utils')
        const existingState = {
            surveySubmissionId: 'existing-uuid-dismiss',
            responses: { $survey_response_q1: 'Partial answer' },
        }
        mockedGetInProgressSurveyState.mockReturnValue(existingState)
        realUtils.setInProgressSurveyState(mockSurvey, { ...existingState, lastQuestionIndex: 0 })
        expect(realUtils.getInProgressSurveyState(mockSurvey)).not.toBeNull()
        mockedDismissedSurveyEvent.mockImplementation(realUtils.dismissedSurveyEvent)

        render(
            <SurveyPopup
                survey={mockSurvey}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={true}
                posthog={host as any}
            />
        )

        expect(screen.getByRole('textbox')).toHaveValue('Partial answer')

        const dismissButton = screen.getByRole('button', { name: /close survey/i })
        fireEvent.click(dismissButton)

        await waitFor(() => expect(screen.queryByRole('form')).not.toBeInTheDocument())

        expect(mockedDismissedSurveyEvent).toHaveBeenCalledWith(
            mockSurvey,
            expect.objectContaining({ client: expect.objectContaining({ canCapture: true }) }),
            false
        )
        expect(realUtils.getInProgressSurveyState(mockSurvey)).toBeNull()
        expect(host.capture).toHaveBeenCalledWith(
            'survey dismissed',
            expect.objectContaining({ $survey_response_q1: 'Partial answer' })
        )
    })

    test('always shows external surveys even if millisecondDelay is set', () => {
        const survey = {
            ...mockSurvey,
            type: SurveyType.ExternalSurvey,
            appearance: {
                surveyPopupDelaySeconds: 1000,
            },
        }
        render(
            <SurveyPopup
                survey={survey}
                removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                isPopup={true}
                posthog={host as any}
            />
        )
        expect(screen.getByRole('textbox')).toBeVisible()
    })

    describe('survey shown event', () => {
        test('emits survey shown event on mount by default', async () => {
            render(
                <SurveyPopup
                    survey={mockSurvey}
                    removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                    posthog={host as any}
                />
            )

            await waitFor(() => {
                expect(host.capture).toHaveBeenCalledWith(
                    'survey shown',
                    expect.objectContaining({
                        $survey_id: mockSurvey.id,
                        $survey_name: mockSurvey.name,
                    })
                )
            })
        })

        test('does not emit survey shown event when skipShownEvent is true', async () => {
            render(
                <SurveyPopup
                    survey={mockSurvey}
                    removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                    posthog={host as any}
                    skipShownEvent={true}
                />
            )

            // Give it a tick to run the effect
            await new Promise((resolve) => setTimeout(resolve, 0))

            expect(host.capture).not.toHaveBeenCalledWith('survey shown', expect.anything())
        })
    })

    describe('intro screen', () => {
        const introSurvey: Survey = {
            ...mockSurvey,
            appearance: {
                ...mockSurvey.appearance,
                displayIntroScreen: true,
                introScreenHeader: 'Welcome!',
                introScreenDescription: 'Two quick questions.',
                introScreenButtonText: 'Get started',
            },
        }

        test('renders the intro screen before the first question and advances without survey events', async () => {
            render(
                <SurveyPopup
                    survey={introSurvey}
                    removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                    isPopup={true}
                    posthog={host as any}
                />
            )

            expect(screen.getByText('Welcome!')).toBeVisible()
            expect(screen.getByText('Two quick questions.')).toBeVisible()
            expect(screen.queryByText('Question 1')).not.toBeInTheDocument()

            // "survey shown" fires once for the popup, intro included
            await waitFor(() => expect(host.capture).toHaveBeenCalledWith('survey shown', expect.anything()))

            const startButton = screen.getByText('Get started')
            fireEvent.click(startButton)

            expect(screen.getByText('Question 1')).toBeVisible()
            // Advancing past the intro records nothing: no response event, no dismissal, and no
            // second "survey shown"
            expect(mockedSendSurveyEvent).not.toHaveBeenCalled()
            expect(mockedDismissedSurveyEvent).not.toHaveBeenCalled()
            expect(host.capture).toHaveBeenCalledTimes(1)
        })

        test('names the intro and question buttons by their visible text', () => {
            render(
                <SurveyPopup
                    survey={{
                        ...introSurvey,
                        appearance: { ...introSurvey.appearance, introScreenButtonText: 'Feedback starten' },
                    }}
                    removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                    isPopup={true}
                    posthog={host as any}
                />
            )

            // The accessible name follows the configured (possibly translated) text, so a screen
            // reader does not announce a submission when the button only opens the first question
            const startButton = screen.getByRole('button', { name: 'Feedback starten' })
            expect(screen.queryByRole('button', { name: /submit survey/i })).not.toBeInTheDocument()

            fireEvent.click(startButton)

            expect(screen.getByText('Question 1')).toBeVisible()
            expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument()
            expect(screen.queryByRole('button', { name: /submit survey/i })).not.toBeInTheDocument()
        })

        test('does not advance the intro screen on a window-level Enter press', () => {
            render(
                <SurveyPopup
                    survey={introSurvey}
                    removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                    isPopup={true}
                    posthog={host as any}
                />
            )

            expect(screen.getByText('Welcome!')).toBeVisible()
            // An Enter aimed at the host page (e.g. an unrelated form input) must not skip the intro
            fireEvent.keyDown(window, { key: 'Enter' })
            expect(screen.getByText('Welcome!')).toBeVisible()
            expect(screen.queryByText('Question 1')).not.toBeInTheDocument()
        })

        test('does not show the intro screen when the survey has in-progress state', () => {
            mockedGetInProgressSurveyState.mockReturnValue({
                surveySubmissionId: 'existing-uuid-intro',
                lastQuestionIndex: 1,
                responses: { $survey_response_q1: 'Previous answer' },
            })
            render(
                <SurveyPopup
                    survey={introSurvey}
                    removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                    isPopup={true}
                    posthog={host as any}
                />
            )

            expect(screen.queryByText('Welcome!')).not.toBeInTheDocument()
            expect(screen.getByText('Question 2')).toBeVisible()
        })

        test('does not show the intro screen when displayIntroScreen is not set', () => {
            render(
                <SurveyPopup
                    survey={mockSurvey}
                    removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                    isPopup={true}
                    posthog={host as any}
                />
            )

            expect(screen.queryByText('Welcome!')).not.toBeInTheDocument()
            expect(screen.getByText('Question 1')).toBeVisible()
        })

        test('skips the intro screen when it has neither a header nor a description', () => {
            // Unlike the thank-you screen there is no default intro header, so an intro with no
            // copy at all would render an empty box with only a button.
            render(
                <SurveyPopup
                    survey={{
                        ...mockSurvey,
                        appearance: {
                            ...mockSurvey.appearance,
                            displayIntroScreen: true,
                            introScreenButtonText: 'Get started',
                        },
                    }}
                    removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                    isPopup={true}
                    posthog={host as any}
                />
            )

            expect(screen.queryByText('Get started')).not.toBeInTheDocument()
            expect(screen.getByText('Question 1')).toBeVisible()
        })

        test('shows the confirmation message, not the intro, when the survey is already completed', () => {
            render(
                <SurveyPopup
                    survey={introSurvey}
                    removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                    isPopup={true}
                    posthog={host as any}
                    isSurveyCompleted={true}
                />
            )

            expect(screen.getByText('Thank you!')).toBeVisible()
            expect(screen.queryByText('Welcome!')).not.toBeInTheDocument()
        })

        test('dismissing the survey from the intro screen fires the dismissed event', async () => {
            mockedDismissedSurveyEvent.mockImplementation(() => {
                window.dispatchEvent(new CustomEvent('PHSurveyClosed', { detail: { surveyId: introSurvey.id } }))
            })
            render(
                <SurveyPopup
                    survey={introSurvey}
                    removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                    isPopup={true}
                    posthog={host as any}
                />
            )

            const dismissButton = screen.getByRole('button', { name: /close survey/i })
            fireEvent.click(dismissButton)

            expect(mockedDismissedSurveyEvent).toHaveBeenCalledWith(
                introSurvey,
                expect.objectContaining({ client: expect.objectContaining({ canCapture: true }) }),
                false
            )
            expect(mockedSendSurveyEvent).not.toHaveBeenCalled()
        })

        test('renders the intro screen in preview mode only for the intro sentinel page', () => {
            const { unmount } = render(
                <SurveyPopup
                    survey={introSurvey}
                    removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                    isPopup={true}
                    posthog={host as any}
                    previewPageIndex={-1}
                />
            )
            expect(screen.getByText('Welcome!')).toBeVisible()
            expect(screen.queryByText('Question 1')).not.toBeInTheDocument()
            unmount()

            render(
                <SurveyPopup
                    survey={introSurvey}
                    removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                    isPopup={true}
                    posthog={host as any}
                    previewPageIndex={0}
                />
            )
            expect(screen.queryByText('Welcome!')).not.toBeInTheDocument()
            expect(screen.getByText('Question 1')).toBeVisible()
        })

        test('in preview mode the intro advance button delegates to onPreviewSubmit', () => {
            const onPreviewSubmit = vi.fn()
            render(
                <SurveyPopup
                    survey={introSurvey}
                    removeSurveyFromFocus={mockRemoveSurveyFromFocus}
                    isPopup={true}
                    posthog={host as any}
                    previewPageIndex={-1}
                    onPreviewSubmit={onPreviewSubmit}
                />
            )

            fireEvent.click(screen.getByText('Get started'))
            expect(onPreviewSubmit).toHaveBeenCalledWith(null)
            // Parent owns preview navigation: local state must not advance
            expect(screen.getByText('Welcome!')).toBeVisible()
        })
    })
})
