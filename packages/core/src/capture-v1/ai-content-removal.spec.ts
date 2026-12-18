import { removeAiContent } from './ai-content-removal'

const CONTENT = {
  $ai_input: 'in',
  $ai_output: 'out',
  $ai_output_choices: [],
  $ai_input_state: {},
  $ai_output_state: {},
  $ai_tools: [],
}

describe('removeAiContent', () => {
  it('drops the six content properties, keeps the rest and marks the removal with the size before it', () => {
    const message = { event: '$ai_generation', uuid: 'u1', properties: { ...CONTENT, $ai_model: 'm', custom: 1 } }

    expect(removeAiContent(message, 1234)).toEqual({
      event: '$ai_generation',
      uuid: 'u1',
      properties: {
        $ai_model: 'm',
        custom: 1,
        $ai_content_removal_reason: 'event_too_large',
        $ai_event_bytes_before_removal: 1234,
      },
    })
  })

  it('overwrites removal markers the caller set', () => {
    const message = {
      properties: { $ai_input: 'in', $ai_content_removal_reason: 'mine', $ai_event_bytes_before_removal: 1 },
    }

    expect(removeAiContent(message, 99)?.properties).toEqual({
      $ai_content_removal_reason: 'event_too_large',
      $ai_event_bytes_before_removal: 99,
    })
  })

  it('leaves the message it was given unchanged', () => {
    const message = { properties: { ...CONTENT } }

    removeAiContent(message, 10)

    expect(message).toEqual({ properties: CONTENT })
  })

  it.each([
    ['no content property', { properties: { $ai_model: 'm' } }],
    ['no properties', {}],
    ['properties that are not an object', { properties: 'text' }],
  ])('has nothing to remove from a message with %s', (_name, message) => {
    expect(removeAiContent(message, 10)).toBeUndefined()
  })
})
