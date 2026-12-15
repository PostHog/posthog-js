/** @vitest-environment jsdom */
import React from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { TouchableOpacityProps } from 'react-native'
import { LinkQuestion } from '../src/surveys/components/QuestionTypes'
import { Questions } from '../src/surveys/components/Surveys'
import { SurveyModal } from '../src/surveys/components/SurveyModal'
import { defaultSurveyAppearance } from '../src/surveys/surveys-utils'
import { LinkSurveyQuestion, Survey, SurveyQuestion, SurveyQuestionType, SurveyType } from '@posthog/core'

// Exercise the real components; only translate native semantics for the DOM renderer.
vi.mock('react-native', async (importOriginal) => {
  const Box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children)
  return {
    ...(await importOriginal<typeof import('react-native')>()),
    View: Box,
    Text: Box,
    ScrollView: Box,
    Modal: Box,
    KeyboardAvoidingView: Box,
    TouchableOpacity: ({ onPress, accessibilityLabel, children }: TouchableOpacityProps) =>
      React.createElement('button', { type: 'button', onClick: onPress, 'aria-label': accessibilityLabel }, children),
    Keyboard: { dismiss: vi.fn(), addListener: () => ({ remove: vi.fn() }) },
    useWindowDimensions: () => ({ width: 375, height: 800 }),
  }
})

vi.mock('../src/hooks/usePostHog', () => ({ usePostHog: () => ({ capture: vi.fn() }) }))

const announcement: LinkSurveyQuestion = {
  id: 'q1',
  type: SurveyQuestionType.Link,
  question: 'New dashboards are here',
  description: 'Find them in the sidebar.',
  buttonText: 'Got it',
  link: null,
}

const makeSurvey = (question: SurveyQuestion): Survey => ({
  id: 'survey-1',
  name: 'Announcement',
  type: SurveyType.Popover,
  questions: [question],
})

afterEach(cleanup)

describe('LinkQuestion', () => {
  it('shows the button and submits when it is pressed', () => {
    const onSubmit = vi.fn()
    const { getByRole } = render(
      <LinkQuestion question={announcement} appearance={defaultSurveyAppearance} onSubmit={onSubmit} />
    )

    fireEvent.click(getByRole('button', { name: 'Got it' }))

    expect(onSubmit).toHaveBeenCalledWith('link clicked')
  })

  it('with hideButton, the survey modal shows only the text and the close button', () => {
    const { getByText, getByRole, queryByRole } = render(
      <SurveyModal
        survey={makeSurvey({ ...announcement, hideButton: true })}
        surveyLanguage={null}
        appearance={defaultSurveyAppearance}
        onShow={vi.fn()}
        onClose={vi.fn()}
      />
    )

    expect(getByText('New dashboards are here')).toBeTruthy()
    expect(queryByRole('button', { name: 'Got it' })).toBeNull()
    expect(getByRole('button', { name: 'Close survey' })).toBeTruthy()
  })

  it.each([
    {
      name: 'Questions rendered without a close button',
      question: { ...announcement, hideButton: true },
      hasCloseButton: false,
    },
    {
      name: 'a skipSubmitButton left from a rating question',
      question: { ...announcement, skipSubmitButton: true },
      hasCloseButton: true,
    },
  ])('keeps the button for $name', ({ question, hasCloseButton }) => {
    const { getByRole } = render(
      <Questions
        survey={makeSurvey(question)}
        appearance={defaultSurveyAppearance}
        onSubmit={vi.fn()}
        hasCloseButton={hasCloseButton}
      />
    )

    expect(getByRole('button', { name: 'Got it' })).toBeTruthy()
  })
})
