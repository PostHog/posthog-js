/** @vitest-environment jsdom */
import React from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { TouchableOpacityProps } from 'react-native'
import { LinkQuestion } from '../src/surveys/components/QuestionTypes'
import { defaultSurveyAppearance } from '../src/surveys/surveys-utils'
import { LinkSurveyQuestion, SurveyQuestionType } from '@posthog/core'

// Exercise the real question; only translate native semantics for the DOM renderer.
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  View: ({ children }: React.PropsWithChildren) => React.createElement('div', null, children),
  Text: ({ children }: React.PropsWithChildren) => React.createElement('div', null, children),
  ScrollView: ({ children }: React.PropsWithChildren) => React.createElement('div', null, children),
  TouchableOpacity: ({ onPress, children }: TouchableOpacityProps) =>
    React.createElement('button', { type: 'button', onClick: onPress }, children),
}))

const announcement: LinkSurveyQuestion = {
  type: SurveyQuestionType.Link,
  question: 'New dashboards are here',
  description: 'Find them in the sidebar.',
  buttonText: 'Got it',
  link: null,
}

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

  it('hides the button when skipSubmitButton is true', () => {
    const { getByText, queryByRole } = render(
      <LinkQuestion
        question={{ ...announcement, skipSubmitButton: true }}
        appearance={defaultSurveyAppearance}
        onSubmit={vi.fn()}
      />
    )

    expect(getByText('New dashboards are here')).toBeTruthy()
    expect(queryByRole('button', { name: 'Got it' })).toBeNull()
  })
})
