import Anthropic from '@anthropic-ai/sdk'
import { GoogleGenAI } from '@google/genai'
import OpenAI, { AzureOpenAI, type ClientOptions } from 'openai'
import type { PostHog } from 'posthog-node'
import * as anthropicEntry from '../src/anthropic'
import * as geminiEntry from '../src/gemini'
import * as openaiEntry from '../src/openai'
import { flushPromises } from './test-utils'

const {
  PostHogOpenAI,
  AzureOpenAI: PostHogAzureOpenAI,
  WrappedChat,
  WrappedCompletions,
  WrappedResponses,
  WrappedEmbeddings,
  WrappedAudio,
  WrappedTranscriptions,
  wrapOpenAI,
} = openaiEntry
const { PostHogAnthropic, WrappedMessages, wrapAnthropic } = anthropicEntry
const { PostHogGoogleGenAI, WrappedModels, wrapGoogleGenAI } = geminiEntry

// The value exports of @posthog/ai 8.25.3, read from its published declarations.
const PUBLISHED_VALUE_EXPORTS: [string, Record<string, unknown>, string[]][] = [
  [
    'openai',
    openaiEntry,
    [
      'AzureOpenAI',
      'OpenAI',
      'PostHogOpenAI',
      'WrappedAudio',
      'WrappedChat',
      'WrappedCompletions',
      'WrappedEmbeddings',
      'WrappedResponses',
      'WrappedTranscriptions',
      'default',
    ],
  ],
  ['anthropic', anthropicEntry, ['Anthropic', 'PostHogAnthropic', 'WrappedMessages', 'default']],
  ['gemini', geminiEntry, ['Gemini', 'GoogleGenAI', 'PostHogGoogleGenAI', 'WrappedModels', 'default']],
]

const posthogClient = (): PostHog =>
  ({ capture: vi.fn(), captureImmediate: vi.fn(), privacy_mode: false }) as unknown as PostHog

const captures = (posthog: PostHog) => vi.mocked(posthog.capture).mock.calls.map(([event]) => event)

const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

const chatCompletion = {
  id: 'chatcmpl_legacy',
  object: 'chat.completion',
  created: 1,
  model: 'gpt-4o-mini',
  choices: [
    { index: 0, finish_reason: 'stop', logprobs: null, message: { role: 'assistant', content: 'Hi', refusal: null } },
  ],
  usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
}

const anthropicMessage = {
  id: 'msg_legacy',
  type: 'message',
  role: 'assistant',
  model: 'claude-sonnet-4-20250514',
  content: [{ type: 'text', text: 'Hi' }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: { input_tokens: 4, output_tokens: 1 },
}

const geminiResponse = {
  candidates: [{ content: { role: 'model', parts: [{ text: 'Hi' }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 1, totalTokenCount: 5 },
}

interface RecordingFetch {
  fetch: ClientOptions['fetch'] & ReturnType<typeof vi.fn>
  bodies: Record<string, unknown>[]
}

function recordingFetch(respond: (url: string) => Response): RecordingFetch {
  const bodies: Record<string, unknown>[] = []
  const fetch = vi.fn(async (request: RequestInfo | URL, init?: RequestInit) => {
    const url = request instanceof Request ? request.url : String(request)
    const body = request instanceof Request ? await request.clone().text() : init?.body
    if (typeof body === 'string' && body.length > 0) {
      bodies.push(JSON.parse(body))
    }
    return respond(url)
  })
  return { fetch, bodies }
}

const postHogKeys = (bodies: Record<string, unknown>[]) =>
  bodies.flatMap((body) => Object.keys(body).filter((key) => key.toLowerCase().startsWith('posthog')))

const chat = { model: 'gpt-4o-mini', messages: [{ role: 'user' as const, content: 'Hi' }] }
const message = {
  model: 'claude-sonnet-4-20250514',
  max_tokens: 16,
  messages: [{ role: 'user' as const, content: 'Hi' }],
}
const geminiParams = { model: 'gemini-2.5-flash', contents: 'Hi' }

function stubGeminiFetch(): RecordingFetch {
  const recording = recordingFetch((url) =>
    url.includes('streamGenerateContent')
      ? new Response(`data: ${JSON.stringify(geminiResponse)}\n\n`, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        })
      : json(geminiResponse)
  )
  vi.stubGlobal('fetch', recording.fetch)
  return recording
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('8.25.3 value exports', () => {
  test.each(PUBLISHED_VALUE_EXPORTS)('%s keeps every value export as a class', (_entry, module, names) => {
    for (const name of names) {
      expect({ name, type: typeof module[name] }).toEqual({ name, type: 'function' })
    }
  })

  test('aliases point at the deprecated classes', () => {
    expect(openaiEntry.OpenAI).toBe(PostHogOpenAI)
    expect(openaiEntry.default).toBe(PostHogOpenAI)
    expect(anthropicEntry.Anthropic).toBe(PostHogAnthropic)
    expect(anthropicEntry.default).toBe(PostHogAnthropic)
    expect(geminiEntry.Gemini).toBe(PostHogGoogleGenAI)
    expect(geminiEntry.GoogleGenAI).toBe(PostHogGoogleGenAI)
    expect(geminiEntry.default).toBe(PostHogGoogleGenAI)
  })

  test.each([
    ['PostHogOpenAI', PostHogOpenAI, OpenAI],
    ['AzureOpenAI', PostHogAzureOpenAI, AzureOpenAI],
    ['WrappedChat', WrappedChat, OpenAI.Chat],
    ['WrappedCompletions', WrappedCompletions, OpenAI.Chat.Completions],
    ['WrappedResponses', WrappedResponses, OpenAI.Responses],
    ['WrappedEmbeddings', WrappedEmbeddings, OpenAI.Embeddings],
    ['WrappedAudio', WrappedAudio, OpenAI.Audio],
    ['WrappedTranscriptions', WrappedTranscriptions, OpenAI.Audio.Transcriptions],
    ['PostHogAnthropic', PostHogAnthropic, Anthropic],
    ['WrappedMessages', WrappedMessages, Anthropic.Messages],
  ] as const)('%s still extends the SDK class it extended', (_name, Class, Base) => {
    expect(Class.prototype).toBeInstanceOf(Base)
  })
})

describe('8.25.3 deprecated client resources', () => {
  test('PostHogOpenAI resources are the Wrapped classes', () => {
    const client = new PostHogOpenAI({ apiKey: 'x', posthog: posthogClient() })

    expect(client.chat).toBeInstanceOf(WrappedChat)
    expect(client.chat.completions).toBeInstanceOf(WrappedCompletions)
    expect(client.responses).toBeInstanceOf(WrappedResponses)
    expect(client.embeddings).toBeInstanceOf(WrappedEmbeddings)
    expect(client.audio).toBeInstanceOf(WrappedAudio)
    expect(client.audio.transcriptions).toBeInstanceOf(WrappedTranscriptions)
  })

  test('PostHogOpenAI clones from withOptions keep the Wrapped classes', () => {
    const clone = new PostHogOpenAI({ apiKey: 'x', posthog: posthogClient() }).withOptions({ timeout: 1 })

    expect(clone.chat.completions).toBeInstanceOf(WrappedCompletions)
    expect(clone.responses).toBeInstanceOf(WrappedResponses)
  })

  test('PostHogAnthropic messages are WrappedMessages', () => {
    const client = new PostHogAnthropic({ apiKey: 'x', posthog: posthogClient() })

    expect(client.messages).toBeInstanceOf(WrappedMessages)
  })

  test('PostHogGoogleGenAI models are WrappedModels', () => {
    const client = new PostHogGoogleGenAI({ apiKey: 'x', posthog: posthogClient() })

    expect(client.models).toBeInstanceOf(WrappedModels)
  })
})

describe('8.25.3 subclasses', () => {
  test('a PostHogOpenAI subclass keeps its private fields and captures once', async () => {
    class Mine extends PostHogOpenAI {
      #secret = 1
      helper() {
        return this.#secret
      }
      ask() {
        return this.chat.completions.create({ ...chat, posthogDistinctId: 'u' })
      }
    }
    const { fetch, bodies } = recordingFetch(() => json(chatCompletion))
    const posthog = posthogClient()
    const client = new Mine({ apiKey: 'x', posthog, fetch })

    expect(client.helper()).toBe(1)
    expect((await client.ask()).id).toBe(chatCompletion.id)
    expect(captures(posthog)).toHaveLength(1)
    expect(postHogKeys(bodies)).toEqual([])
  })

  test('a PostHogAzureOpenAI subclass keeps its private fields and captures once', async () => {
    class Mine extends PostHogAzureOpenAI {
      #secret = 1
      helper() {
        return this.#secret
      }
      ask() {
        return this.embeddings.create({ model: 'text-embedding-3-small', input: 'Hi', posthogDistinctId: 'u' })
      }
    }
    const { fetch, bodies } = recordingFetch(() =>
      json({
        object: 'list',
        model: 'text-embedding-3-small',
        data: [{ object: 'embedding', index: 0, embedding: [0.1] }],
        usage: { prompt_tokens: 1, total_tokens: 1 },
      })
    )
    const posthog = posthogClient()
    const client = new Mine({
      apiKey: 'x',
      posthog,
      fetch,
      apiVersion: '2024-10-21',
      baseURL: 'https://example.openai.azure.com/openai',
    })

    expect(client.helper()).toBe(1)
    await client.ask()
    expect(captures(posthog)).toHaveLength(1)
    expect(postHogKeys(bodies)).toEqual([])
  })

  test('a PostHogAnthropic subclass keeps its private fields and captures once', async () => {
    class Mine extends PostHogAnthropic {
      #secret = 1
      helper() {
        return this.#secret
      }
      ask() {
        return this.messages.create({ ...message, posthogDistinctId: 'u' })
      }
    }
    const { fetch, bodies } = recordingFetch(() => json(anthropicMessage))
    const posthog = posthogClient()
    const client = new Mine({ apiKey: 'x', posthog, fetch })

    expect(client.helper()).toBe(1)
    await client.ask()
    expect(captures(posthog)).toHaveLength(1)
    expect(postHogKeys(bodies)).toEqual([])
  })

  test('a PostHogGoogleGenAI subclass keeps its private fields and captures once', async () => {
    class Mine extends PostHogGoogleGenAI {
      #secret = 1
      helper() {
        return this.#secret
      }
      ask() {
        return this.models.generateContent({ ...geminiParams, posthogDistinctId: 'u' })
      }
    }
    const { bodies } = stubGeminiFetch()
    const posthog = posthogClient()
    const client = new Mine({ apiKey: 'x', posthog })

    expect(client.helper()).toBe(1)
    expect((await client.ask()).text).toBe('Hi')
    expect(captures(posthog)).toHaveLength(1)
    expect(postHogKeys(bodies)).toEqual([])
  })

  test('a WrappedCompletions subclass overriding create through super captures once', async () => {
    class Logged extends WrappedCompletions {
      #calls = 0
      calls() {
        return this.#calls
      }
      override create(body: Parameters<WrappedCompletions['create']>[0]) {
        this.#calls += 1
        return super.create(body)
      }
    }
    const { fetch, bodies } = recordingFetch(() => json(chatCompletion))
    const posthog = posthogClient()
    const completions = new Logged(new OpenAI({ apiKey: 'x', fetch }), posthog)

    await completions.create({ ...chat, posthogDistinctId: 'u' })
    expect(completions.calls()).toBe(1)
    expect(completions).toBeInstanceOf(OpenAI.Chat.Completions)
    expect(captures(posthog)).toHaveLength(1)
    expect(postHogKeys(bodies)).toEqual([])
  })

  test('a WrappedMessages subclass overriding create through super captures once', async () => {
    class Logged extends WrappedMessages {
      #calls = 0
      calls() {
        return this.#calls
      }
      override create(body: Parameters<WrappedMessages['create']>[0]) {
        this.#calls += 1
        return super.create(body)
      }
    }
    const { fetch, bodies } = recordingFetch(() => json(anthropicMessage))
    const posthog = posthogClient()
    const messages = new Logged(new Anthropic({ apiKey: 'x', fetch }), posthog)

    await messages.create({ ...message, posthogDistinctId: 'u' })
    expect(messages.calls()).toBe(1)
    expect(captures(posthog)).toHaveLength(1)
    expect(postHogKeys(bodies)).toEqual([])
  })

  test('a WrappedModels subclass overriding generateContentStream through super captures once', async () => {
    class Logged extends WrappedModels {
      #calls = 0
      calls() {
        return this.#calls
      }
      override generateContentStream(params: Parameters<WrappedModels['generateContentStream']>[0]) {
        this.#calls += 1
        return super.generateContentStream(params)
      }
    }
    const { bodies } = stubGeminiFetch()
    const posthog = posthogClient()
    const models = new Logged(new GoogleGenAI({ apiKey: 'x' }), posthog)

    const texts: (string | undefined)[] = []
    for await (const chunk of models.generateContentStream({ ...geminiParams, posthogDistinctId: 'u' })) {
      texts.push(chunk.text)
    }
    await flushPromises()

    expect(texts).toEqual(['Hi'])
    expect(models.calls()).toBe(1)
    expect(captures(posthog)).toHaveLength(1)
    expect(postHogKeys(bodies)).toEqual([])
  })
})

describe('mixing the deprecated and wrapX APIs on one PostHog client', () => {
  test('WrappedModels over a wrapGoogleGenAI client streams through a generator and captures once', async () => {
    stubGeminiFetch()
    const posthog = posthogClient()
    const models = new WrappedModels(wrapGoogleGenAI(new GoogleGenAI({ apiKey: 'x' }), { posthog }), posthog)

    const stream = models.generateContentStream(geminiParams)
    expect(typeof stream.next).toBe('function')
    expect(stream[Symbol.asyncIterator]()).toBe(stream)
    for await (const _ of stream) {
      // drain
    }
    await flushPromises()

    expect(captures(posthog)).toHaveLength(1)
  })

  test('wrapGoogleGenAI over PostHogGoogleGenAI returns an SDK-shaped client that captures once', async () => {
    stubGeminiFetch()
    const posthog = posthogClient()
    const legacy = new PostHogGoogleGenAI({ apiKey: 'x', posthog })

    const wrapped = wrapGoogleGenAI(legacy, { posthog })
    expect(wrapGoogleGenAI(wrapped, { posthog })).toBe(wrapped)
    const pending = wrapped.models.generateContentStream(geminiParams)
    expect(pending).toBeInstanceOf(Promise)
    for await (const _ of await pending) {
      // drain
    }
    await flushPromises()

    expect(captures(posthog)).toHaveLength(1)
  })

  test('PostHogGoogleGenAI keeps its generator after the same PostHog client wrapped an SDK client', async () => {
    stubGeminiFetch()
    const posthog = posthogClient()
    wrapGoogleGenAI(new GoogleGenAI({ apiKey: 'x' }), { posthog })
    const legacy = new PostHogGoogleGenAI({ apiKey: 'x', posthog })

    for await (const _ of legacy.models.generateContentStream(geminiParams)) {
      // drain
    }
    await flushPromises()

    expect(captures(posthog)).toHaveLength(1)
  })

  test('WrappedCompletions over a wrapOpenAI client captures once', async () => {
    const { fetch } = recordingFetch(() => json(chatCompletion))
    const posthog = posthogClient()

    await new WrappedCompletions(wrapOpenAI(new OpenAI({ apiKey: 'x', fetch }), { posthog }), posthog).create(chat)

    expect(captures(posthog)).toHaveLength(1)
  })

  test('WrappedChat over a PostHogOpenAI client captures once', async () => {
    const { fetch } = recordingFetch(() => json(chatCompletion))
    const posthog = posthogClient()

    await new WrappedChat(new PostHogOpenAI({ apiKey: 'x', posthog, fetch }), posthog).completions.create(chat)

    expect(captures(posthog)).toHaveLength(1)
  })

  test('WrappedCompletions over a PostHogOpenAI client of another PostHog client captures to its own only', async () => {
    const { fetch } = recordingFetch(() => json(chatCompletion))
    const posthog = posthogClient()
    const other = posthogClient()

    await new WrappedCompletions(new PostHogOpenAI({ apiKey: 'x', posthog, fetch }), other).create(chat)

    expect(captures(posthog)).toHaveLength(0)
    expect(captures(other)).toHaveLength(1)
  })

  test('wrapOpenAI over PostHogOpenAI with another PostHog client captures to it only', async () => {
    const { fetch } = recordingFetch(() => json(chatCompletion))
    const posthog = posthogClient()
    const other = posthogClient()
    const legacy = new PostHogOpenAI({ apiKey: 'x', posthog, fetch })

    expect(wrapOpenAI(legacy, { posthog })).toBe(legacy)
    await wrapOpenAI(legacy, { posthog: other }).chat.completions.create(chat)

    expect(captures(posthog)).toHaveLength(0)
    expect(captures(other)).toHaveLength(1)
  })

  test('WrappedMessages over a PostHogAnthropic client captures once', async () => {
    const { fetch } = recordingFetch(() => json(anthropicMessage))
    const posthog = posthogClient()

    await new WrappedMessages(new PostHogAnthropic({ apiKey: 'x', posthog, fetch }), posthog).create(message)

    expect(captures(posthog)).toHaveLength(1)
  })

  test('wrapAnthropic over PostHogAnthropic with another PostHog client captures to it only', async () => {
    const { fetch } = recordingFetch(() => json(anthropicMessage))
    const posthog = posthogClient()
    const other = posthogClient()
    const legacy = new PostHogAnthropic({ apiKey: 'x', posthog, fetch })

    expect(wrapAnthropic(legacy, { posthog })).toBe(legacy)
    await wrapAnthropic(legacy, { posthog: other }).messages.create(message)

    expect(captures(posthog)).toHaveLength(0)
    expect(captures(other)).toHaveLength(1)
  })
})

describe('Wrapped classes over an Azure client', () => {
  const azureSdkClient = (fetch: ClientOptions['fetch']) =>
    new AzureOpenAI({
      apiKey: 'x',
      apiVersion: '2024-10-21',
      baseURL: 'https://example.openai.azure.com/openai',
      fetch,
    })
  const transcriptionParams = { file: new File(['audio'], 'speech.mp3'), model: 'whisper-1' }

  test('WrappedCompletions reports openai, as on 8.25.3', async () => {
    const { fetch } = recordingFetch(() => json(chatCompletion))
    const posthog = posthogClient()

    await new WrappedCompletions(azureSdkClient(fetch), posthog).create(chat)

    expect(captures(posthog)).toHaveLength(1)
    expect(captures(posthog)[0].properties?.$ai_provider).toBe('openai')
  })

  test('WrappedTranscriptions captures, as on 8.25.3', async () => {
    const { fetch } = recordingFetch(() => json({ text: 'Hi' }))
    const posthog = posthogClient()

    const transcription = await new WrappedTranscriptions(azureSdkClient(fetch), posthog).create(transcriptionParams)

    expect(transcription.text).toBe('Hi')
    expect(captures(posthog)).toHaveLength(1)
    expect(captures(posthog)[0].properties?.$ai_provider).toBe('openai')
  })

  test('PostHogAzureOpenAI reports azure and leaves transcriptions uncaptured', async () => {
    const { fetch } = recordingFetch((url) => (url.includes('/audio/') ? json({ text: 'Hi' }) : json(chatCompletion)))
    const posthog = posthogClient()
    const client = new PostHogAzureOpenAI({
      apiKey: 'x',
      posthog,
      fetch,
      apiVersion: '2024-10-21',
      baseURL: 'https://example.openai.azure.com/openai',
    })

    await client.chat.completions.create(chat)
    expect((await client.audio.transcriptions.create(transcriptionParams)).text).toBe('Hi')

    expect(captures(posthog)).toHaveLength(1)
    expect(captures(posthog)[0].properties?.$ai_provider).toBe('azure')
  })
})

describe('withOptions on the deprecated classes', () => {
  test.each([
    [
      'PostHogOpenAI',
      (posthog: PostHog, fetch: ClientOptions['fetch']) => new PostHogOpenAI({ apiKey: 'x', posthog, fetch }),
      'https://b.example/v1',
    ],
    [
      'AzureOpenAI',
      (posthog: PostHog, fetch: ClientOptions['fetch']) =>
        new PostHogAzureOpenAI({
          apiKey: 'x',
          posthog,
          fetch,
          apiVersion: '2024-10-21',
          baseURL: 'https://a.openai.azure.com/openai',
        }),
      'https://b.openai.azure.com/openai',
    ],
  ] as const)('%s clones capture once with the clone base URL', async (_name, build, baseURL) => {
    const { fetch } = recordingFetch(() => json(chatCompletion))
    const posthog = posthogClient()
    const client = build(posthog, fetch)

    const clone = client.withOptions({ baseURL })
    await clone.chat.completions.create({ ...chat, posthogDistinctId: 'u' })

    expect(clone).toBeInstanceOf(client.constructor)
    expect(captures(posthog)).toHaveLength(1)
    expect(captures(posthog)[0].properties?.$ai_base_url).toBe(baseURL)
  })

  test('PostHogAnthropic clones capture once with the clone base URL', async () => {
    const { fetch } = recordingFetch(() => json(anthropicMessage))
    const posthog = posthogClient()

    const clone = new PostHogAnthropic({ apiKey: 'x', posthog, fetch }).withOptions({ baseURL: 'https://b.example' })
    await clone.messages.create({ ...message, posthogDistinctId: 'u' })

    expect(clone).toBeInstanceOf(PostHogAnthropic)
    expect(clone.messages).toBeInstanceOf(WrappedMessages)
    expect(captures(posthog)).toHaveLength(1)
    expect(captures(posthog)[0].properties?.$ai_base_url).toBe('https://b.example')
  })
})
