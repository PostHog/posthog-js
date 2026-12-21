/* oxlint-disable compat/compat -- Tests run in Node. */
// @vitest-environment jsdom
import '../helpers/surveys-setup'
import '@testing-library/jest-dom'

import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import {
    LinkQuestion,
    MultipleChoiceQuestion,
    OpenTextQuestion,
    RatingQuestion,
} from '../../src/surveys/components/QuestionTypes'
import { SurveyQuestionType } from '../../src/survey-constants'
import type {
    BasicSurveyQuestion,
    LinkSurveyQuestion,
    MultipleSurveyQuestion,
    RatingSurveyQuestion,
} from '../../src/types/surveys'

describe('MultipleChoiceQuestion', () => {
    const mockAppearance = {
        backgroundColor: '#fff',
        submitButtonText: 'Submit',
        ratingButtonColor: '#000',
        ratingButtonActiveColor: '#fff',
        borderColor: '#000',
    }

    const baseProps = {
        forceDisableHtml: false,
        appearance: mockAppearance,
        displayQuestionIndex: 1,
        onSubmit: vi.fn(),
        onPreviewSubmit: vi.fn(),
    }

    describe('SingleChoice', () => {
        const singleChoiceQuestion: MultipleSurveyQuestion = {
            type: SurveyQuestionType.SingleChoice,
            question: 'What is your favorite color?',
            description: 'Choose one color',
            choices: ['Red', 'Blue', 'Green', 'Other'],
            hasOpenChoice: true,
            optional: false,
        }

        it('submits the selected choice correctly', () => {
            const { getByLabelText, getByText } = render(
                <MultipleChoiceQuestion {...baseProps} question={singleChoiceQuestion} />
            )

            // Click on 'Blue' option
            fireEvent.click(getByLabelText('Blue'))

            // Click submit
            fireEvent.click(getByText('Submit'))

            expect(baseProps.onSubmit).toHaveBeenCalledWith('Blue')
        })

        it('submits open-ended choice correctly', () => {
            const { getByText, container } = render(
                <MultipleChoiceQuestion {...baseProps} question={singleChoiceQuestion} />
            )

            // Click on 'Other' option using the radio input id
            const otherRadio = getByText('Other')
            fireEvent.click(otherRadio)

            // Type in the open-ended input using its specific id
            const openInput = container.querySelector('#surveyQuestion1Choice3Open') as HTMLInputElement
            fireEvent.input(openInput, { target: { value: 'Purple' } })

            // Click submit
            fireEvent.click(getByText('Submit'))

            expect(baseProps.onSubmit).toHaveBeenCalledWith('Purple')
        })

        it('submits open-ended choice on Enter key', () => {
            const onSubmit = vi.fn()
            const { getByText, container } = render(
                <MultipleChoiceQuestion {...baseProps} onSubmit={onSubmit} question={singleChoiceQuestion} />
            )

            fireEvent.click(getByText('Other'))

            const openInput = container.querySelector('#surveyQuestion1Choice3Open') as HTMLInputElement
            fireEvent.input(openInput, { target: { value: 'Purple' } })
            fireEvent.keyDown(openInput, { key: 'Enter' })

            expect(onSubmit).toHaveBeenCalledWith('Purple')
        })

        it('focuses on open-ended input when selecting the option', async () => {
            const { container, getByText } = render(
                <MultipleChoiceQuestion {...baseProps} question={singleChoiceQuestion} />
            )

            // Click on 'Other' option using the radio input id
            const otherRadio = getByText('Other')
            fireEvent.click(otherRadio)

            // Get the input element using its specific id
            const openInput = container.querySelector('#surveyQuestion1Choice3Open') as HTMLInputElement

            // Focus is set on a short timeout to allow for the animation
            await waitFor(() => expect(document.activeElement).toBe(openInput))
        })

        it('shows the open-ended choice label as written, without adding a colon', () => {
            const { getByText, queryByText, rerender } = render(
                <MultipleChoiceQuestion {...baseProps} question={singleChoiceQuestion} />
            )
            expect(getByText('Other')).toBeInTheDocument()
            expect(queryByText('Other:')).not.toBeInTheDocument()

            // A colon the survey author typed is kept, and not doubled
            rerender(
                <MultipleChoiceQuestion
                    {...baseProps}
                    question={{ ...singleChoiceQuestion, choices: ['Red', 'Blue', 'Green', 'Something else:'] }}
                />
            )
            expect(getByText('Something else:')).toBeInTheDocument()
            expect(queryByText('Something else::')).not.toBeInTheDocument()
        })
    })

    describe('SingleChoice with skipSubmitButton', () => {
        const singleChoiceSkipQuestion: MultipleSurveyQuestion = {
            type: SurveyQuestionType.SingleChoice,
            question: 'What is your favorite color?',
            description: 'Choose one color',
            choices: ['Red', 'Blue', 'Green'],
            hasOpenChoice: false,
            optional: false,
            skipSubmitButton: true,
        }

        it('submits the selected choice immediately and hides button', () => {
            const onSubmitMock = vi.fn()
            const { getByLabelText, queryByText } = render(
                <MultipleChoiceQuestion {...baseProps} onSubmit={onSubmitMock} question={singleChoiceSkipQuestion} />
            )

            expect(queryByText('Submit')).not.toBeInTheDocument()
            // Click on 'Blue' option
            fireEvent.click(getByLabelText('Blue'))

            expect(onSubmitMock).toHaveBeenCalledWith('Blue')
        })

        it('shows submit button if skipSubmitButton is false', () => {
            const question = { ...singleChoiceSkipQuestion, skipSubmitButton: false }
            const { getByLabelText, queryByText } = render(
                <MultipleChoiceQuestion {...baseProps} question={question} />
            )
            expect(queryByText('Submit')).toBeInTheDocument()
            fireEvent.click(getByLabelText('Blue'))
            expect(baseProps.onSubmit).not.toHaveBeenCalled()
        })

        it('shows submit button if skipSubmitButton is true but hasOpenChoice is true', () => {
            const question = {
                ...singleChoiceSkipQuestion,
                hasOpenChoice: true,
                choices: [...singleChoiceSkipQuestion.choices, 'Other'],
            }
            const { getByLabelText, queryByText } = render(
                <MultipleChoiceQuestion {...baseProps} question={question} />
            )
            fireEvent.click(getByLabelText('Blue'))
            expect(baseProps.onSubmit).not.toHaveBeenCalled()
            expect(queryByText('Submit')).toBeInTheDocument()
        })

        it('shows submit button if skipSubmitButton but the type is multiple choice', () => {
            const question: MultipleSurveyQuestion = {
                ...singleChoiceSkipQuestion,
                type: SurveyQuestionType.MultipleChoice,
            }
            const { getByLabelText, queryByText } = render(
                <MultipleChoiceQuestion {...baseProps} question={question} />
            )
            expect(queryByText('Submit')).toBeInTheDocument()
            fireEvent.click(getByLabelText('Blue'))
            expect(baseProps.onSubmit).not.toHaveBeenCalled()
        })
    })

    describe('MultipleChoice', () => {
        const multipleChoiceQuestion: MultipleSurveyQuestion = {
            type: SurveyQuestionType.MultipleChoice,
            question: 'What colors do you like?',
            description: 'Choose multiple colors',
            choices: ['Red', 'Blue', 'Green', 'Other'],
            hasOpenChoice: true,
            optional: false,
        }

        it('submits multiple selected choices correctly', () => {
            const { getByLabelText, getByText } = render(
                <MultipleChoiceQuestion {...baseProps} question={multipleChoiceQuestion} />
            )

            // Click on multiple options
            fireEvent.click(getByLabelText('Red'))
            fireEvent.click(getByLabelText('Blue'))

            // Click submit
            fireEvent.click(getByText('Submit'))

            expect(baseProps.onSubmit).toHaveBeenCalledWith(['Red', 'Blue'])
        })

        it('submits multiple choices with open-ended choice correctly', () => {
            const { getByLabelText, getByText, container } = render(
                <MultipleChoiceQuestion {...baseProps} question={multipleChoiceQuestion} />
            )

            // Click on a regular option
            fireEvent.click(getByLabelText('Red'))

            // Click on 'Other' option using the radio input id
            const otherRadio = getByText('Other')
            fireEvent.click(otherRadio)

            // Type in the open-ended input using its specific id
            const openInput = container.querySelector('#surveyQuestion1Choice3Open') as HTMLInputElement
            fireEvent.input(openInput, { target: { value: 'Purple' } })

            // Click submit
            fireEvent.click(getByText('Submit'))

            expect(baseProps.onSubmit).toHaveBeenCalledWith(['Red', 'Purple'])
        })

        it('focuses on open-ended input when selecting the option', async () => {
            const { container, getByText } = render(
                <MultipleChoiceQuestion {...baseProps} question={multipleChoiceQuestion} />
            )

            // Click on 'Other' option using the radio input id
            const otherRadio = getByText('Other')
            fireEvent.click(otherRadio)

            // Get the input element using its specific id
            const openInput = container.querySelector('#surveyQuestion1Choice3Open') as HTMLInputElement

            // Focus is set on a short timeout to allow for the animation
            await waitFor(() => expect(document.activeElement).toBe(openInput))
        })

        it('does not propagate keydown events from open choice input', () => {
            const parentKeyDownHandler = vi.fn()
            const { container } = render(
                <div onKeyDown={parentKeyDownHandler}>
                    <MultipleChoiceQuestion {...baseProps} question={multipleChoiceQuestion} />
                </div>
            )

            // Find the open-ended input using its specific ID
            const openInput = container.querySelector('#surveyQuestion1Choice3Open') as HTMLInputElement
            if (!openInput) {
                throw new Error('Open choice input not found')
            }

            // Simulate typing 'C' into the open-ended input
            fireEvent.keyDown(openInput, { key: 'C', code: 'KeyC' })

            // Assert that the parent's keydown handler was NOT called
            expect(parentKeyDownHandler).not.toHaveBeenCalled()
        })
    })
})

describe('OpenTextQuestion', () => {
    const mockAppearance = {
        backgroundColor: '#fff',
        submitButtonText: 'Submit',
        placeholder: 'Enter your response',
    }

    const baseProps = {
        forceDisableHtml: false,
        appearance: mockAppearance,
        onSubmit: vi.fn(),
        onPreviewSubmit: vi.fn(),
        displayQuestionIndex: 0,
    }

    const openTextQuestion: BasicSurveyQuestion = {
        type: SurveyQuestionType.Open,
        question: 'What is your feedback?',
        description: 'Provide details below',
        optional: false,
    }

    it('does not propagate keydown events', () => {
        const parentKeyDownHandler = vi.fn()

        // Render the component within a div that has a keydown listener
        const { container } = render(
            <div onKeyDown={parentKeyDownHandler}>
                <OpenTextQuestion {...baseProps} question={openTextQuestion} />
            </div>
        )

        const textarea = container.querySelector('textarea')

        if (!textarea) {
            throw new Error('Textarea not found')
        }

        // Simulate typing 'C' into the textarea
        fireEvent.keyDown(textarea, { key: 'C', code: 'KeyC' })

        // Assert that the parent's keydown handler was NOT called
        expect(parentKeyDownHandler).not.toHaveBeenCalled()
    })

    it('does not submit on plain Enter (textarea inserts newline)', () => {
        const onSubmit = vi.fn()
        const { container } = render(
            <OpenTextQuestion {...baseProps} onSubmit={onSubmit} question={{ ...openTextQuestion, optional: true }} />
        )

        const textarea = container.querySelector('textarea')
        if (!textarea) throw new Error('Textarea not found')

        fireEvent.input(textarea, { target: { value: 'Hello world' } })
        fireEvent.keyDown(textarea, { key: 'Enter' })

        expect(onSubmit).not.toHaveBeenCalled()
    })

    it.each([
        ['metaKey', { metaKey: true }],
        ['ctrlKey', { ctrlKey: true }],
    ])('submits on Enter+%s when input is valid', (_label, modifier) => {
        const onSubmit = vi.fn()
        const { container } = render(
            <OpenTextQuestion {...baseProps} onSubmit={onSubmit} question={{ ...openTextQuestion, optional: true }} />
        )

        const textarea = container.querySelector('textarea')
        if (!textarea) throw new Error('Textarea not found')

        fireEvent.input(textarea, { target: { value: 'Hello world' } })
        fireEvent.keyDown(textarea, { key: 'Enter', ...modifier })

        expect(onSubmit).toHaveBeenCalledWith('Hello world')
        expect(onSubmit).toHaveBeenCalledTimes(1)
    })

    it('does not submit on Cmd/Ctrl+Enter when validation fails', () => {
        const onSubmit = vi.fn()
        const { container } = render(
            <OpenTextQuestion {...baseProps} onSubmit={onSubmit} question={openTextQuestion} />
        )

        const textarea = container.querySelector('textarea')
        if (!textarea) throw new Error('Textarea not found')

        // Required question, empty input → invalid.
        fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true })
        expect(onSubmit).not.toHaveBeenCalled()
    })

    it('autofocuses the input by default', async () => {
        const { container } = render(<OpenTextQuestion {...baseProps} question={openTextQuestion} />)

        const textarea = container.querySelector('textarea')
        if (!textarea) throw new Error('Textarea not found')

        await waitFor(() => expect(document.activeElement).toBe(textarea))
    })

    it('does not autofocus when appearance.disableAutofocus is true', async () => {
        const { container } = render(
            <OpenTextQuestion
                {...baseProps}
                appearance={{ ...mockAppearance, disableAutofocus: true }}
                question={openTextQuestion}
            />
        )

        const textarea = container.querySelector('textarea')
        if (!textarea) throw new Error('Textarea not found')

        // Give the (skipped) focus timeout time to fire, then assert focus never moved.
        await new Promise((resolve) => setTimeout(resolve, 150))
        expect(document.activeElement).not.toBe(textarea)
    })
})

describe('RatingQuestion', () => {
    const mockAppearance = {
        backgroundColor: '#fff',
        submitButtonText: 'Submit',
        ratingButtonColor: '#ccc',
        ratingButtonActiveColor: '#007bff',
        borderColor: '#ddd',
    }

    const baseProps = {
        forceDisableHtml: false,
        appearance: mockAppearance,
        displayQuestionIndex: 1,
        onSubmit: vi.fn(),
        onPreviewSubmit: vi.fn(),
    }

    const ratingQuestion: RatingSurveyQuestion = {
        type: SurveyQuestionType.Rating,
        question: 'How would you rate your experience?',
        description: 'Scale from 1 to 5',
        display: 'number',
        scale: 5,
        lowerBoundLabel: 'Bad',
        upperBoundLabel: 'Good',
        optional: false,
    }

    const getRatingButton = (value: number) => {
        return screen.getByText(value.toString())
    }

    it('renders correctly with no initial value', () => {
        render(<RatingQuestion {...baseProps} question={ratingQuestion} initialValue={null} />)
        const buttons = screen.getAllByRole('button')
        const ratingButtons = buttons.filter((btn) => btn.textContent !== mockAppearance.submitButtonText)
        ratingButtons.forEach((button) => {
            expect(button).not.toHaveClass('rating-active')
        })
    })

    it('renders correctly with a valid numeric initial value', () => {
        render(<RatingQuestion {...baseProps} question={ratingQuestion} initialValue={3} />)
        const button3 = getRatingButton(3)
        expect(button3).toHaveClass('rating-active')
    })

    it('renders correctly with a valid string initial value', () => {
        render(<RatingQuestion {...baseProps} question={ratingQuestion} initialValue={'4'} />)
        const button4 = getRatingButton(4)
        expect(button4).toHaveClass('rating-active')
    })

    it('renders correctly with a valid array initial value', () => {
        render(<RatingQuestion {...baseProps} question={ratingQuestion} initialValue={['2']} />)
        const button2 = getRatingButton(2)
        expect(button2).toHaveClass('rating-active')
    })

    it('renders correctly with an invalid string initial value', () => {
        render(<RatingQuestion {...baseProps} question={ratingQuestion} initialValue={'invalid'} />)
        const buttons = screen.getAllByRole('button')
        const ratingButtons = buttons.filter((btn) => btn.textContent !== mockAppearance.submitButtonText)
        ratingButtons.forEach((button) => {
            expect(button).not.toHaveClass('rating-active')
        })
    })

    it('renders correctly with an empty array initial value', () => {
        render(<RatingQuestion {...baseProps} question={ratingQuestion} initialValue={[]} />)
        const buttons = screen.getAllByRole('button')
        const ratingButtons = buttons.filter((btn) => btn.textContent !== mockAppearance.submitButtonText)
        ratingButtons.forEach((button) => {
            expect(button).not.toHaveClass('rating-active')
        })
    })

    it('renders correctly with an array containing an invalid string', () => {
        render(<RatingQuestion {...baseProps} question={ratingQuestion} initialValue={['invalid']} />)
        const buttons = screen.getAllByRole('button')
        const ratingButtons = buttons.filter((btn) => btn.textContent !== mockAppearance.submitButtonText)
        ratingButtons.forEach((button) => {
            expect(button).not.toHaveClass('rating-active')
        })
    })

    const ratingQuestion10Scale: RatingSurveyQuestion = {
        ...ratingQuestion,
        scale: 10,
        description: 'Scale from 0 to 10',
    }

    it('renders 10-scale correctly with initial value 0', () => {
        render(<RatingQuestion {...baseProps} question={ratingQuestion10Scale} initialValue={0} />)
        const button0 = getRatingButton(0)
        expect(button0).toHaveClass('rating-active')
    })

    it('renders 10-scale correctly with initial value 10', () => {
        render(<RatingQuestion {...baseProps} question={ratingQuestion10Scale} initialValue={'10'} />)
        const button10 = getRatingButton(10)
        expect(button10).toHaveClass('rating-active')
    })

    it('updates rating on click', () => {
        render(<RatingQuestion {...baseProps} question={ratingQuestion} initialValue={null} />)
        const button2 = getRatingButton(2)
        const button4 = getRatingButton(4)

        expect(button2).not.toHaveClass('rating-active')
        expect(button4).not.toHaveClass('rating-active')

        fireEvent.click(button4)
        expect(button2).not.toHaveClass('rating-active')
        expect(button4).toHaveClass('rating-active')

        fireEvent.click(button2)
        expect(button4).not.toHaveClass('rating-active')
        expect(button2).toHaveClass('rating-active')
    })

    it('calls onSubmit with the selected rating', () => {
        render(<RatingQuestion {...baseProps} question={ratingQuestion} initialValue={null} />)
        const button3 = getRatingButton(3)
        const submitButton = screen.getByText(mockAppearance.submitButtonText)

        fireEvent.click(button3)
        fireEvent.click(submitButton)

        expect(baseProps.onSubmit).toHaveBeenCalledWith(3)
    })

    it('submit button is disabled initially if question is not optional', () => {
        render(<RatingQuestion {...baseProps} question={ratingQuestion} initialValue={null} />)
        const submitButton = screen.getByText(mockAppearance.submitButtonText)
        expect(submitButton).toBeDisabled()
    })

    it('optional question keeps submit disabled and offers skip until a rating is picked', () => {
        const optionalQuestion = { ...ratingQuestion, optional: true }
        render(<RatingQuestion {...baseProps} question={optionalQuestion} initialValue={null} />)
        expect(screen.getByText(mockAppearance.submitButtonText)).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Skip' })).toBeEnabled()
    })

    it('submit button is enabled after selecting a rating', () => {
        render(<RatingQuestion {...baseProps} question={ratingQuestion} initialValue={null} />)
        const button3 = getRatingButton(3)
        const submitButton = screen.getByText(mockAppearance.submitButtonText)

        fireEvent.click(button3)
        expect(submitButton).not.toBeDisabled()
    })

    describe('RatingQuestion with skipSubmitButton', () => {
        const ratingSkipQuestion: RatingSurveyQuestion = {
            type: SurveyQuestionType.Rating,
            question: 'How would you rate your experience?',
            description: 'Scale from 1 to 5',
            display: 'number',
            scale: 5,
            lowerBoundLabel: 'Bad',
            upperBoundLabel: 'Good',
            optional: false,
            skipSubmitButton: true,
        }

        const ratingEmojiSkipQuestion: RatingSurveyQuestion = {
            ...ratingSkipQuestion,
            display: 'emoji',
        }

        it('submits rating immediately and hides button for number display', async () => {
            const onSubmitMock = vi.fn()
            render(<RatingQuestion {...baseProps} onSubmit={onSubmitMock} question={ratingSkipQuestion} />)
            const button3 = getRatingButton(3)

            expect(screen.queryByText(mockAppearance.submitButtonText)).not.toBeInTheDocument()
            fireEvent.click(button3)

            await waitFor(() => {
                expect(onSubmitMock).toHaveBeenCalledWith(3)
            })
        })

        it('submits rating immediately and hides button for emoji display', async () => {
            const onSubmitMock = vi.fn()
            render(<RatingQuestion {...baseProps} onSubmit={onSubmitMock} question={ratingEmojiSkipQuestion} />)

            // Click the emoji button that corresponds to rating value 1
            const specificEmojiButton = screen.getByRole('button', { name: 'Rate 1' })

            expect(screen.queryByText(mockAppearance.submitButtonText)).not.toBeInTheDocument()
            fireEvent.click(specificEmojiButton)

            await waitFor(() => {
                expect(onSubmitMock).toHaveBeenCalledWith(1)
            })
        })

        it('shows submit button if skipSubmitButton is false for number display', () => {
            const question = { ...ratingSkipQuestion, skipSubmitButton: false }
            const onSubmitMock = vi.fn()
            render(<RatingQuestion {...baseProps} onSubmit={onSubmitMock} question={question} />)
            const button3 = getRatingButton(3)

            fireEvent.click(button3)

            expect(onSubmitMock).not.toHaveBeenCalled()
            expect(screen.queryByText(mockAppearance.submitButtonText)).toBeInTheDocument()
        })

        it('shows submit button if skipSubmitButton is false for emoji display', () => {
            const question = { ...ratingEmojiSkipQuestion, skipSubmitButton: false }
            const onSubmitMock = vi.fn()
            render(<RatingQuestion {...baseProps} onSubmit={onSubmitMock} question={question} />)

            // Click the emoji button that corresponds to rating value 1
            const specificEmojiButton = screen.getByRole('button', { name: 'Rate 1' })

            fireEvent.click(specificEmojiButton)

            expect(onSubmitMock).not.toHaveBeenCalled()
            expect(screen.queryByText(mockAppearance.submitButtonText)).toBeInTheDocument()
        })
    })
})

describe('LinkQuestion', () => {
    const announcement: LinkSurveyQuestion = {
        type: SurveyQuestionType.Link,
        question: 'New dashboards are here',
        description: 'Find them in the sidebar.',
        buttonText: 'Got it',
        link: null,
    }

    const baseProps = {
        forceDisableHtml: false,
        appearance: { backgroundColor: '#fff', submitButtonText: 'Submit', borderColor: '#000' },
        displayQuestionIndex: 0,
        onSubmit: vi.fn(),
        onPreviewSubmit: vi.fn(),
    }

    afterEach(() => {
        document.body.classList.remove('PostHogHostedSurvey')
        vi.unstubAllGlobals()
    })

    it.each([
        ['an ordinary site', false, false],
        ['a site with hosted styling', true, false],
        ['a sandboxed customer page', false, true],
    ] as const)('keeps the URL out of the page on %s', (_label, styled, sandboxed) => {
        document.body.classList.toggle('PostHogHostedSurvey', styled)
        vi.stubGlobal('origin', sandboxed ? 'null' : 'https://example.com')
        render(<LinkQuestion {...baseProps} question={{ ...announcement, link: 'https://example.com/review' }} />)
        expect(screen.getByRole('button', { name: 'Got it' })).not.toHaveAttribute('href')
        expect(screen.queryByRole('link', { name: 'Got it' })).not.toBeInTheDocument()
    })

    it('shows the button and submits when it is clicked', () => {
        const onSubmitMock = vi.fn()
        render(<LinkQuestion {...baseProps} onSubmit={onSubmitMock} question={announcement} />)

        fireEvent.click(screen.getByRole('button', { name: 'Got it' }))

        expect(onSubmitMock).toHaveBeenCalledWith('link clicked')
    })

    it.each([
        ['a web destination', 'https://example.com/review'],
        ['an email destination', 'mailto:feedback@example.com'],
    ])('renders %s as a link that opens in an isolated tab and submits once', (_label, destination) => {
        document.body.classList.add('PostHogHostedSurvey')
        vi.stubGlobal('origin', 'null')
        const onSubmitMock = vi.fn()
        render(
            <LinkQuestion
                {...baseProps}
                onSubmit={onSubmitMock}
                question={{ ...announcement, buttonText: 'Leave a review', link: destination }}
            />
        )

        const link = screen.getByRole('link', { name: 'Leave a review' })
        expect(link).toHaveAttribute('href', destination)
        expect(link).toHaveAttribute('target', '_blank')
        expect(link).toHaveAttribute('rel', 'noopener noreferrer')
        expect(link).toHaveClass('form-submit')
        expect(screen.queryByRole('button', { name: 'Leave a review' })).not.toBeInTheDocument()

        fireEvent.click(link)

        expect(onSubmitMock).toHaveBeenCalledTimes(1)
        expect(onSubmitMock).toHaveBeenCalledWith('link clicked')
    })

    it('renders no link when the question hides its button', () => {
        document.body.classList.add('PostHogHostedSurvey')
        vi.stubGlobal('origin', 'null')
        render(
            <LinkQuestion
                {...baseProps}
                hideButton
                question={{ ...announcement, buttonText: 'Leave a review', link: 'https://example.com/review' }}
            />
        )

        expect(screen.queryByRole('link', { name: 'Leave a review' })).not.toBeInTheDocument()
    })
})
