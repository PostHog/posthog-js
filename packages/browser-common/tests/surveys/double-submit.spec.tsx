// @vitest-environment jsdom
import '../helpers/surveys-setup'
import { createSurveyRenderContext } from '../helpers/survey-render-context'

import '@testing-library/jest-dom'
import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { SurveyPopup } from '../../src/surveys-renderer'
import { SurveyEventName, SurveyQuestionType, SurveyType } from '../../src/survey-constants'
import type { Survey, SurveyQuestion } from '../../src/types/surveys'

const buildSurvey = (question: SurveyQuestion): Survey => ({
    id: 'double-submit-survey',
    name: 'Double Submit Survey',
    description: '',
    type: SurveyType.Popover,
    feature_flag_keys: null,
    linked_flag_key: null,
    targeting_flag_key: null,
    internal_targeting_flag_key: null,
    questions: [question],
    appearance: { displayThankYouMessage: true, submitButtonText: 'Submit', whiteLabel: true },
    conditions: null,
    start_date: null,
    end_date: null,
    current_iteration: null,
    current_iteration_start_date: null,
    schedule: null,
})

describe('Surveys: double submit', () => {
    beforeEach(() => {
        cleanup()
        localStorage.clear()
    })

    test.each([
        {
            name: 'two auto-submitting choice taps',
            question: {
                type: SurveyQuestionType.SingleChoice,
                question: 'Pick one',
                id: 'q1',
                choices: ['Yes', 'No'],
                hasOpenChoice: false,
                skipSubmitButton: true,
            } as SurveyQuestion,
            submitTwice: () => {
                const radios = screen.getAllByRole('radio')
                radios[0]!.click()
                radios[1]!.click()
            },
            response: 'Yes',
        },
        {
            name: 'a double-clicked Submit button',
            question: { type: SurveyQuestionType.Open, question: 'Why?', id: 'q1' } as SurveyQuestion,
            submitTwice: () => {
                fireEvent.input(screen.getByRole('textbox'), { target: { value: 'because' } })
                const submit = screen.getByRole('button', { name: 'Submit' })
                submit.click()
                submit.click()
            },
            response: 'because',
        },
    ])('$name in the same tick send one completed survey sent event', ({ question, submitTwice, response }) => {
        const host = createSurveyRenderContext({ capture: vi.fn(), canCapture: true })
        render(<SurveyPopup survey={buildSurvey(question)} removeSurveyFromFocus={vi.fn()} isPopup posthog={host} />)

        submitTwice()

        const completedSends = vi
            .mocked(host.capture)
            .mock.calls.filter(([event, props]) => event === SurveyEventName.SENT && props?.$survey_completed === true)
        expect(completedSends).toHaveLength(1)
        expect(completedSends[0]![1]).toMatchObject({ $survey_response_q1: response })
    })

    test('a submit whose capture throws can be retried', () => {
        let failNextSend = true
        const capture = vi.fn((event: string) => {
            if (event === SurveyEventName.SENT && failNextSend) {
                failNextSend = false
                throw new Error('listener failed')
            }
        })
        const host = createSurveyRenderContext({ capture, canCapture: true })
        const question = { type: SurveyQuestionType.Open, question: 'Why?', id: 'q1' } as SurveyQuestion
        render(<SurveyPopup survey={buildSurvey(question)} removeSurveyFromFocus={vi.fn()} isPopup posthog={host} />)

        fireEvent.input(screen.getByRole('textbox'), { target: { value: 'because' } })
        const submit = screen.getByRole('button', { name: 'Submit' })
        // the browser reports a listener's exception on window; catch it here so it isn't unhandled
        const reported: unknown[] = []
        const onError = (event: ErrorEvent) => {
            event.preventDefault()
            reported.push(event.error)
        }
        // preventDefault needs a non-passive listener, which the addEventListener helper never registers
        // oxlint-disable-next-line posthog-js/no-add-event-listener
        window.addEventListener('error', onError)
        try {
            fireEvent.click(submit)
            fireEvent.click(submit)
        } finally {
            window.removeEventListener('error', onError)
        }

        expect(reported).toEqual([expect.objectContaining({ message: 'listener failed' })])

        const sends = capture.mock.calls.filter(([event]) => event === SurveyEventName.SENT)
        expect(sends).toHaveLength(2)
        expect(sends[1]![1]).toMatchObject({ $survey_completed: true, $survey_response_q1: 'because' })
    })
})
