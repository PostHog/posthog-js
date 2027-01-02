import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { PostHog, fileSubjectToken, gcpSubjectToken, WorkloadIdentityError } from '@/entrypoints/index.node'
import type { FlagDefinitionCacheProvider, PostHogOptions, WorkloadExchangeEvent } from '@/entrypoints/index.node'

const START = Date.parse('2025-01-01T00:00:00Z')
const SECOND = 1000
const MINUTE = 60 * SECOND

type FakeResponse = { status: number; body?: unknown; headers?: Record<string, string>; delayMs?: number }
type Request = { url: string; options: any; at: number }

const issue = (token: string, expiresIn: unknown = 3600): FakeResponse => ({
  status: 200,
  body: { access_token: token, expires_in: expiresIn, token_type: 'Bearer' },
})
const flags = (...keys: string[]): FakeResponse => ({
  status: 200,
  body: {
    flags: keys.map((key, id) => ({
      id,
      key,
      name: key,
      active: true,
      filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
    })),
    group_type_mapping: {},
    cohorts: {},
  },
})

/** Answers each endpoint with its queued responses in order, then with its default. */
class FakePostHog {
  exchangeQueue: FakeResponse[] = []
  definitionsQueue: FakeResponse[] = []
  exchangeDefault: FakeResponse | Error = issue('workload-token-1')
  definitionsDefault: FakeResponse = flags('beta-ui')
  requests: Request[] = []

  fetch = async (url: string, options: any): Promise<any> => {
    this.requests.push({ url, options, at: Date.now() })
    if (url.endsWith('/oauth/token')) {
      return this.respond(this.exchangeQueue.shift() ?? this.exchangeDefault, options.signal)
    }
    if (url.includes('/flags/definitions')) {
      return this.respond(this.definitionsQueue.shift() ?? this.definitionsDefault, options.signal)
    }
    return this.respond(
      { status: 200, body: url.includes('/flags/') ? { flags: {} } : { results: {} } },
      options.signal
    )
  }

  private async respond(response: FakeResponse | Error, signal?: AbortSignal): Promise<any> {
    if (response instanceof Error) {
      throw response
    }
    if (response.delayMs) {
      await new Promise<void>((resolve, reject) => {
        setTimeout(resolve, response.delayMs)
        signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    }
    const text = typeof response.body === 'string' ? response.body : JSON.stringify(response.body ?? {})
    return {
      status: response.status,
      headers: new Headers(response.headers),
      text: async () => text,
      json: async () => JSON.parse(text),
    }
  }

  get exchanges(): Request[] {
    return this.requests.filter(({ url }) => url.endsWith('/oauth/token'))
  }
  get definitions(): Request[] {
    return this.requests.filter(({ url }) => url.includes('/flags/definitions'))
  }
  get sentTokens(): string[] {
    return this.definitions.map(({ options }) => options.headers.Authorization.replace('Bearer ', ''))
  }
  form(index: number): Record<string, string> {
    return Object.fromEntries(new URLSearchParams(this.exchanges.at(index)!.options.body))
  }
}

describe('workload identity', () => {
  let posthog: FakePostHog
  let client: PostHog | undefined
  let events: WorkloadExchangeEvent[]
  let errors: Error[]
  let logs: { error: string[]; warn: string[] }
  let subjectToken: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers({ now: START })
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    posthog = new FakePostHog()
    events = []
    errors = []
    logs = { error: [], warn: [] }
    vi.spyOn(console, 'error').mockImplementation((line) => void logs.error.push(String(line)))
    vi.spyOn(console, 'warn').mockImplementation((line) => void logs.warn.push(String(line)))
    subjectToken = vi.fn(async () => 'subject-token-1')
  })

  afterEach(async () => {
    const stopped = client?.shutdown()
    await vi.runAllTimersAsync()
    await stopped
    client = undefined
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const options = (
    identity: Partial<NonNullable<PostHogOptions['workloadIdentity']>> = {},
    overrides: PostHogOptions = {}
  ): PostHogOptions => ({
    host: 'https://us.i.posthog.com',
    fetch: posthog.fetch,
    disableCompression: true,
    // Only the test refreshes, unless it sets an interval of its own.
    featureFlagsPollingInterval: 24 * 60 * MINUTE,
    ...overrides,
    workloadIdentity: {
      projectId: 12345,
      subjectToken: subjectToken as any,
      onExchange: (event) => events.push(event),
      ...identity,
    },
  })

  /** Creates the client and finishes its initial definitions load. */
  async function start(...args: Parameters<typeof options>): Promise<PostHog> {
    client = new PostHog('test-token', options(...args))
    client.on('error', (error: Error) => errors.push(error))
    await vi.advanceTimersByTimeAsync(0)
    return client
  }
  const advance = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
  async function refresh(): Promise<void> {
    await client!.reloadFeatureFlags()
  }
  const readFlag = (key = 'beta-ui'): Promise<unknown> =>
    client!.getFeatureFlag(key, 'user-123', { onlyEvaluateLocally: true, sendFeatureFlagEvents: false })

  describe('configuration errors', () => {
    it.each<[string, PostHogOptions, string]>([
      ['a secret key', { secretKey: 'phs_key' }, 'secretKey'],
      ['a personal API key', { personalApiKey: 'phx_key' }, 'personalApiKey'],
      ['a custom host only', { host: 'https://proxy.example.com' }, 'workloadIdentity.exchangeHost'],
      ['an http cloud host only', { host: 'http://us.i.posthog.com' }, 'workloadIdentity.exchangeHost'],
      ['a cloud host with a port', { host: 'https://us.i.posthog.com:8443' }, 'workloadIdentity.exchangeHost'],
      ['a cloud host with a path', { host: 'https://us.i.posthog.com/ingest' }, 'workloadIdentity.exchangeHost'],
      ['an app host with credentials', { appHost: 'https://user:pass@us.posthog.com' }, 'appHost'],
      ['an http app host', { appHost: 'http://posthog.example.com' }, 'appHost'],
      ['a disabled client with a secret key', { secretKey: 'phs_key', disabled: true }, 'secretKey'],
    ])('rejects %s', (_, overrides, setting) => {
      expect(() => new PostHog('test-token', options({}, overrides))).toThrow(setting)
      expect(posthog.requests).toEqual([])
    })

    it.each([undefined, null, 0, -1, 1.5, NaN, '', 'abc', '12a', '-1', '0', true])(
      'rejects projectId %s',
      (projectId) => {
        expect(() => new PostHog('test-token', options({ projectId: projectId as any }))).toThrow(
          'workloadIdentity.projectId'
        )
      }
    )

    it('rejects a missing token source', () => {
      expect(() => new PostHog('test-token', options({ subjectToken: undefined }))).toThrow(
        'workloadIdentity.subjectToken'
      )
    })

    it.each([
      'https://user:pass@us.i.posthog.com?x=1#y',
      'https://us.posthog.com?',
      'https://us.posthog.com#',
      'https://us.posthog.com/path',
      'https://us.posthog.com\\path',
      'http://posthog.example.com',
      'ftp://posthog.example.com',
      'posthog.example.com',
      'https://',
      'https://bad host',
    ])('rejects exchange host %s without repeating credentials', (exchangeHost) => {
      let message = ''
      try {
        new PostHog('test-token', options({ exchangeHost }))
      } catch (error) {
        message = (error as Error).message
      }
      expect(message).toContain('workloadIdentity.exchangeHost')
      expect(message).not.toContain('user:pass')
      expect(posthog.requests).toEqual([])
    })
  })

  describe('exchange host', () => {
    it.each<[string, string | undefined, PostHogOptions, string]>([
      ['the US ingestion host', undefined, {}, 'https://us.posthog.com'],
      ['the EU ingestion host', undefined, { host: 'https://eu.i.posthog.com/' }, 'https://eu.posthog.com'],
      ['the legacy app host', undefined, { host: 'https://APP.posthog.com:443' }, 'https://us.posthog.com'],
      [
        'appHost',
        undefined,
        { host: 'https://proxy.example.com', appHost: 'https://posthog.example.com/' },
        'https://posthog.example.com',
      ],
      [
        'exchangeHost over an invalid appHost',
        'https://eu.i.posthog.com//',
        { appHost: 'https://user:pass@x' },
        'https://eu.posthog.com',
      ],
      ['a self-hosted origin with a port', 'https://posthog.example.com:8443', {}, 'https://posthog.example.com:8443'],
    ])('comes from %s', async (_, exchangeHost, overrides, expected) => {
      await start({ exchangeHost }, overrides)

      expect(subjectToken.mock.calls).toEqual([[expected, expect.any(AbortSignal)]])
      expect(posthog.exchanges.map(({ url }) => url)).toEqual([`${expected}/oauth/token`])
      expect(posthog.form(0).resource).toBe(`${expected}/api/projects/12345`)
      const host = (overrides.host ?? 'https://us.i.posthog.com').replace(/\/$/, '')
      expect(posthog.definitions[0].url).toContain(`${host}/flags/definitions?token=test-token`)
    })

    it('allows http with allowHttp, without mapping it to PostHog Cloud', async () => {
      await start({ exchangeHost: 'http://us.posthog.com', allowHttp: true })
      expect(posthog.exchanges[0].url).toBe('http://us.posthog.com/oauth/token')
    })
  })

  it('exchanges the subject token, then loads definitions with the workload token', async () => {
    subjectToken.mockResolvedValue(' subject-token-1\n')
    await start({ projectId: '12345' })

    const [{ options: request }] = posthog.exchanges
    expect(request.method).toBe('POST')
    expect(request.redirect).toBe('manual')
    expect(request.headers['Content-Type']).toBe('application/x-www-form-urlencoded')
    expect(request.headers).not.toHaveProperty('Authorization')
    expect(posthog.form(0)).toEqual({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: 'subject-token-1',
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
      resource: 'https://us.posthog.com/api/projects/12345',
    })
    expect(posthog.sentTokens).toEqual(['workload-token-1'])
    expect(await readFlag()).toBe(true)
    expect(client!.isLocalEvaluationReady()).toBe(true)
  })

  it('keeps capture and remote flags on the project token', async () => {
    await start()
    client!.capture({ event: 'Save', distinctId: 'user-123' })
    await client!.getFeatureFlag('remote-only', 'user-123')
    await client!.flush()

    const others = posthog.requests.filter((request) => !posthog.definitions.includes(request))
    expect(others.length).toBeGreaterThan(2)
    expect(JSON.stringify(others)).not.toContain('workload-token-1')
    expect(posthog.exchanges).toHaveLength(1)
  })

  it('leaves features that need a key unavailable', async () => {
    await start()
    await expect(client!.getRemoteConfigPayload('flag')).rejects.toThrow('Personal API key is required')
    const { error } = await client!.emails.get('0190a6b8-0000-7000-8000-000000000000')
    expect(error?.code).toBe('missing_secret_key')
  })

  it.each<[string, PostHogOptions]>([
    ['local evaluation is off', { enableLocalEvaluation: false }],
    ['the client is disabled', { disabled: true }],
  ])('makes no exchange when %s', async (_, overrides) => {
    await start({}, overrides)
    await refresh()
    expect(posthog.requests).toEqual([])
  })

  describe('refresh point', () => {
    it('reuses a fresh token and refreshes it once 20% of its life and the jitter is left', async () => {
      await start()
      posthog.exchangeDefault = issue('workload-token-2')

      // 3600s - 720s - 0.5 * 360s of jitter
      await advance(45 * MINUTE - 1)
      await refresh()
      expect(posthog.sentTokens).toEqual(['workload-token-1', 'workload-token-1'])

      await advance(1)
      await refresh()
      expect(posthog.sentTokens.at(-1)).toBe('workload-token-2')
      expect(posthog.exchanges).toHaveLength(2)
    })

    it('keeps a 60 second margin for a short-lived token', async () => {
      posthog.exchangeDefault = issue('short', 120)
      await start()
      await advance(53 * SECOND)
      await refresh()
      expect(posthog.exchanges).toHaveLength(1)
      await advance(1 * SECOND)
      await refresh()
      expect(posthog.exchanges).toHaveLength(2)
    })

    it('counts the expiry from when the request was sent', async () => {
      posthog.exchangeDefault = { ...issue('slow', 900), delayMs: 5 * SECOND }
      await start()
      await advance(5 * SECOND)
      expect(events).toEqual([{ expiresAt: new Date(START + 15 * MINUTE) }])
    })

    it('asks the source for a new token on every exchange', async () => {
      posthog.exchangeDefault = issue('workload-token', 600)
      subjectToken.mockResolvedValueOnce('subject-token-1').mockResolvedValueOnce('subject-token-2')
      await start()
      await advance(10 * MINUTE)
      await refresh()
      expect([posthog.form(0).subject_token, posthog.form(1).subject_token]).toEqual([
        'subject-token-1',
        'subject-token-2',
      ])
    })
  })

  it('shares one exchange between a poll and a manual refresh', async () => {
    await start({}, { featureFlagsPollingInterval: 50 * MINUTE })
    posthog.exchangeDefault = { ...issue('workload-token-2'), delayMs: 2 * SECOND }
    await advance(50 * MINUTE)
    const manual = refresh()
    await advance(2 * SECOND)
    await manual
    expect(posthog.exchanges).toHaveLength(2)
    expect(posthog.sentTokens.at(-1)).toBe('workload-token-2')
  })

  describe('a 401 on a definitions request', () => {
    const unauthorized: FakeResponse = { status: 401 }

    it('replaces the token and sends the request once more', async () => {
      await start()
      posthog.definitionsQueue = [unauthorized, flags('beta-ui', 'new-flag')]
      posthog.exchangeDefault = issue('workload-token-2')
      await refresh()

      expect(posthog.sentTokens).toEqual(['workload-token-1', 'workload-token-1', 'workload-token-2'])
      expect(await readFlag('new-flag')).toBe(true)
      expect(errors).toEqual([])
    })

    it('starts one exchange every 5 minutes, and keeps definitions and the poll schedule', async () => {
      await start({}, { featureFlagsPollingInterval: MINUTE })
      posthog.definitionsDefault = unauthorized
      posthog.exchangeQueue = [issue('workload-token-2'), issue('workload-token-3')]

      await advance(5 * MINUTE)
      expect(posthog.sentTokens.slice(1)).toEqual([
        'workload-token-1',
        ...Array.from({ length: 5 }, () => 'workload-token-2'),
      ])
      expect(posthog.exchanges).toHaveLength(2)
      expect(errors).toHaveLength(5)
      expect(errors[0].message).toContain('rejected the workload identity token')
      expect(await readFlag()).toBe(true)

      await advance(MINUTE)
      expect(posthog.exchanges).toHaveLength(3)
      expect(posthog.sentTokens.slice(-2)).toEqual(['workload-token-2', 'workload-token-3'])
    })

    it('does not start the 5 minute window while an exchange retry is pending', async () => {
      await start()
      posthog.exchangeQueue = [
        { status: 429, headers: { 'Retry-After': '30' } },
        issue('workload-token-2'),
        issue('workload-token-3'),
      ]
      posthog.definitionsQueue = [unauthorized]
      await advance(50 * MINUTE)
      await refresh()
      expect(posthog.exchanges).toHaveLength(2)
      expect(posthog.sentTokens).toEqual(['workload-token-1', 'workload-token-1'])

      await advance(10 * SECOND)
      await refresh()
      expect(posthog.exchanges).toHaveLength(2)
      expect(posthog.definitions).toHaveLength(2)

      posthog.definitionsQueue = [unauthorized]
      await advance(20 * SECOND)
      await refresh()
      expect(posthog.exchanges).toHaveLength(4)
      expect(posthog.sentTokens.slice(-2)).toEqual(['workload-token-2', 'workload-token-3'])
    })

    it('reports the exchange error rather than the 401 when the exchange fails', async () => {
      await start()
      posthog.definitionsQueue = [unauthorized]
      posthog.exchangeDefault = { status: 400, body: { error_code: 'workload_no_matching_policy' } }
      await refresh()
      expect(posthog.definitions).toHaveLength(2)
      expect(errors).toEqual([expect.objectContaining({ code: 'workload_no_matching_policy', terminal: true })])
      expect(await readFlag()).toBe(true)
    })

    it('does not send the rejected token again on every flag read before the first load', async () => {
      posthog.definitionsDefault = unauthorized
      await start({}, { featureFlagsPollingInterval: 30 * SECOND })
      const sent = posthog.definitions.length
      for (let read = 0; read < 5; read++) {
        await readFlag()
      }
      expect(posthog.definitions).toHaveLength(sent)
      await advance(30 * SECOND)
      expect(posthog.definitions).toHaveLength(sent + 1)
    })
  })

  describe('a failed exchange', () => {
    it('keeps the definitions and the current token while it is valid, then skips requests', async () => {
      await start()
      posthog.exchangeDefault = { status: 503 }
      await advance(50 * MINUTE)
      await refresh()
      expect(posthog.sentTokens).toEqual(['workload-token-1', 'workload-token-1'])
      // The refresh succeeded with the cached token, so it reports no error.
      expect(errors).toEqual([])

      await advance(11 * MINUTE)
      await refresh()
      expect(posthog.definitions).toHaveLength(2)
      expect(errors).toEqual([expect.objectContaining({ code: 'server_error', statusCode: 503 })])
      expect(await readFlag()).toBe(true)
    })

    it('retries a terminal error every 5 minutes, logs it once and carries the details', async () => {
      posthog.exchangeDefault = {
        status: 400,
        body: {
          error: 'invalid_grant',
          error_code: 'workload_policy_request_pending',
          error_description: 'Approve it first',
          approval_url: 'https://us.posthog.com/approve/example',
        },
      }
      await start()
      expect(events).toEqual([
        {
          error: expect.objectContaining({
            code: 'workload_policy_request_pending',
            message: 'Approve it first',
            terminal: true,
            statusCode: 400,
            details: { approval_url: 'https://us.posthog.com/approve/example' },
          }),
          nextRetry: new Date(START + 5 * MINUTE),
        },
      ])
      expect(events[0].error).toBeInstanceOf(WorkloadIdentityError)

      await advance(5 * MINUTE - 1)
      await refresh()
      expect(posthog.exchanges).toHaveLength(1)
      // It still reports why there is no token.
      expect(errors.at(-1)).toBe(events[0].error)

      await advance(1)
      await refresh()
      expect(posthog.exchanges).toHaveLength(2)
      expect(logs.error).toHaveLength(1)
      expect(logs.error[0]).toContain('https://us.posthog.com/approve/example')
      expect(posthog.definitions).toEqual([])
    })

    it('logs an error again when its code changes or after a success', async () => {
      const refuse = (code: string): FakeResponse => ({ status: 400, body: { error_code: code } })
      posthog.exchangeQueue = [refuse('a'), refuse('a'), refuse('b'), { status: 503 }, refuse('b'), issue('t', 60)]
      posthog.exchangeDefault = refuse('b')
      await start()
      for (let i = 0; i < 6; i++) {
        await advance(5 * MINUTE)
        await refresh()
      }
      expect(logs.error.map((line) => line.match(/: (\w):/)?.[1])).toEqual(['a', 'b', 'b'])
    })

    it('does not advance the backoff on a terminal failure', async () => {
      posthog.exchangeQueue = [{ status: 400 }, { status: 400 }, { status: 503 }]
      await start()
      await advance(5 * MINUTE)
      await refresh()
      await advance(5 * MINUTE)
      await refresh()
      expect(events[2].nextRetry).toEqual(new Date(Date.now() + SECOND))
    })

    it('backs off transient failures up to 5 minutes and ignores Retry-After on a 5xx', async () => {
      posthog.exchangeDefault = { status: 503, headers: { 'Retry-After': '3600' } }
      await start({}, { featureFlagsPollingInterval: 10 * SECOND })
      await advance(40 * MINUTE)

      const waits = events.map(({ nextRetry }, i) => nextRetry!.getTime() - posthog.exchanges[i].at)
      expect(waits.slice(0, 4)).toEqual([1000, 2000, 4000, 8000])
      expect(waits.at(-1)).toBe(5 * MINUTE)
      expect(Math.max(...waits)).toBe(5 * MINUTE)
      events.slice(0, -1).forEach(({ error, nextRetry }, i) => {
        expect(error).toMatchObject({ code: 'server_error', terminal: false })
        expect(posthog.exchanges[i + 1].at).toBeGreaterThanOrEqual(nextRetry!.getTime())
      })
    })

    it.each([
      ['120', 2 * MINUTE],
      ['Wed, 01 Jan 2025 00:03:00 GMT', 3 * MINUTE],
      ['86400', 60 * MINUTE],
      ['0', SECOND],
      ['soon', SECOND],
      ['Tue, 31 Dec 2024 00:00:00 GMT', SECOND],
    ])('waits for a 429 with Retry-After %s', async (retryAfter, wait) => {
      posthog.exchangeDefault = { status: 429, headers: { 'Retry-After': retryAfter } }
      await start()
      expect(events).toEqual([
        {
          error: expect.objectContaining({ code: 'rate_limited', terminal: false }),
          nextRetry: new Date(START + wait),
        },
      ])
    })

    it.each<[string, FakeResponse | Error, string, boolean]>([
      ['no expires_in', { status: 200, body: { access_token: 'secret' } }, 'server_error', false],
      ['a string expires_in', issue('secret', '3600'), 'server_error', false],
      ['an expires_in of 0', issue('secret', 0), 'server_error', false],
      ['an expires_in past any date', issue('secret', 1e300), 'server_error', false],
      ['an empty access_token', issue(''), 'server_error', false],
      ['a body that is not JSON', { status: 200, body: '<html>' }, 'server_error', false],
      ['a body that is not an object', { status: 200, body: '[]' }, 'server_error', false],
      [
        'a redirect',
        { status: 302, headers: { Location: 'https://elsewhere.example.com' } },
        'exchange_rejected',
        true,
      ],
      ['a 403 with only an OAuth error', { status: 403, body: { error: 'access_denied' } }, 'access_denied', true],
      ['a 503 with a code', { status: 503, body: { error_code: 'busy' } }, 'busy', false],
      ['a network error', new TypeError('fetch failed secret'), 'network_error', false],
    ])('reads %s', async (_, response, code, terminal) => {
      posthog.exchangeDefault = response
      await start()
      expect(events).toEqual([{ error: expect.objectContaining({ code, terminal }), nextRetry: expect.any(Date) }])
      expect(events[0].error!.message).not.toContain('secret')
      expect(posthog.definitions).toEqual([])
      expect(posthog.exchanges).toHaveLength(1)
    })

    it.each<[string, () => unknown]>([
      [
        'throws',
        () => {
          throw new Error('subject-token-secret')
        },
      ],
      ['rejects', () => Promise.reject(new Error('subject-token-secret'))],
      ['returns nothing', () => undefined],
      ['returns only whitespace', () => ' \n'],
    ])('reports a source that %s, without its error text', async (_, source) => {
      subjectToken.mockImplementation(source as any)
      await start()
      expect(events).toEqual([
        {
          error: expect.objectContaining({ code: 'subject_token_unavailable', terminal: false }),
          nextRetry: expect.any(Date),
        },
      ])
      expect(logs.error).toHaveLength(1)
      expect(logs.error[0] + events[0].error!.message).not.toContain('subject-token-secret')
      expect(posthog.requests).toEqual([])
    })

    it('times out a hung source, and ignores what it returns later', async () => {
      let release!: (token: string) => void
      subjectToken.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
      await start({}, { requestTimeout: 3 * SECOND })
      await advance(3 * SECOND)
      expect(events[0].error).toMatchObject({ code: 'subject_token_unavailable' })
      release('late-token')
      await advance(0)
      expect(posthog.exchanges).toEqual([])

      await advance(5 * SECOND)
      await refresh()
      expect(await readFlag()).toBe(true)
    })

    it('times out and aborts a hung request', async () => {
      posthog.exchangeDefault = { ...issue('late'), delayMs: MINUTE }
      await start()
      await advance(10 * SECOND)
      expect(events[0].error).toMatchObject({ code: 'network_error' })
      expect(posthog.exchanges[0].options.signal.aborted).toBe(true)
    })
  })

  describe('a load that a flag read starts', () => {
    const pollingOff: PostHogOptions = { featureFlagsPollingInterval: 0 }

    it('waits for the first exchange', async () => {
      posthog.exchangeDefault = { ...issue('workload-token-1'), delayMs: 2 * SECOND }
      await start({}, pollingOff)
      const read = readFlag()
      await advance(2 * SECOND)
      expect(await read).toBe(true)
    })

    it('does not wait for an exchange retry', async () => {
      posthog.exchangeQueue = [
        { status: 429, headers: { 'Retry-After': '1' } },
        { ...issue('workload-token-1'), delayMs: 2 * SECOND },
      ]
      await start({}, pollingOff)
      await advance(5 * SECOND)

      expect(await readFlag()).toBeUndefined()
      expect(posthog.exchanges).toHaveLength(2)
      await advance(2 * SECOND)
      expect(posthog.definitions).toHaveLength(0)

      await advance(MINUTE)
      expect(await readFlag()).toBe(true)
      expect(posthog.sentTokens).toEqual(['workload-token-1'])
    })

    it('is not sent again after a 401', async () => {
      posthog.definitionsQueue = [{ status: 500 }, { status: 401 }]
      await start({}, pollingOff)
      posthog.exchangeQueue = [{ ...issue('workload-token-2'), delayMs: 2 * SECOND }]
      await advance(5 * SECOND)

      expect(await readFlag()).toBeUndefined()
      expect(posthog.sentTokens).toEqual(['workload-token-1', 'workload-token-1'])
      await advance(2 * SECOND)
      expect(posthog.definitions).toHaveLength(2)

      await advance(MINUTE)
      expect(await readFlag()).toBe(true)
      expect(posthog.sentTokens.at(-1)).toBe('workload-token-2')
      expect(posthog.exchanges).toHaveLength(2)
    })

    it('uses a token that arrived while its request was in flight, without another exchange', async () => {
      posthog.definitionsQueue = [{ status: 500 }, { status: 401, delayMs: 2 * SECOND }]
      await start({}, pollingOff)
      posthog.exchangeQueue = [{ ...issue('workload-token-2'), delayMs: SECOND }]
      await advance(50 * MINUTE)

      const read = readFlag()
      await advance(2 * SECOND)
      expect(await read).toBe(true)
      expect(posthog.sentTokens).toEqual(['workload-token-1', 'workload-token-1', 'workload-token-2'])
      expect(posthog.exchanges).toHaveLength(2)
    })

    it('does not wait for the exchange of a poll', async () => {
      posthog.exchangeQueue = [{ status: 503 }, { ...issue('workload-token-1'), delayMs: 5 * SECOND }]
      await start({}, { featureFlagsPollingInterval: 30 * SECOND })
      await advance(30 * SECOND)
      expect(posthog.exchanges).toHaveLength(2)

      expect(await readFlag()).toBeUndefined()
      await advance(5 * SECOND)
      expect(await readFlag()).toBe(true)
    })

    it('stops waiting for a poll it joined when that poll starts to wait for an exchange', async () => {
      posthog.exchangeQueue = [issue('workload-token-1'), { ...issue('workload-token-2'), delayMs: 5 * SECOND }]
      posthog.definitionsQueue = [{ status: 500 }, { status: 401, delayMs: SECOND }]
      await start({}, { featureFlagsPollingInterval: 30 * SECOND })
      await advance(30 * SECOND)
      expect(posthog.definitions).toHaveLength(2)

      let settled = false
      const read = client!.getFeatureFlag('beta-ui', 'user').then(() => (settled = true))
      await advance(500)
      expect(settled).toBe(false)
      await advance(SECOND)
      expect(settled).toBe(true)
      await read
      await advance(5 * SECOND)
      expect(await readFlag()).toBe(true)
    })

    const missingCache = (): FlagDefinitionCacheProvider => ({
      shouldFetchFlagDefinitions: vi.fn(() => true),
      getFlagDefinitions: vi.fn(() => undefined),
      onFlagDefinitionsReceived: vi.fn(),
      shutdown: vi.fn(),
    })

    it('does nothing while an exchange retry is pending, and leaves the poll timer running', async () => {
      posthog.exchangeDefault = { status: 400 }
      const cache = missingCache()
      await start({}, { featureFlagsPollingInterval: 30 * SECOND, flagDefinitionCacheProvider: cache })
      for (let second = 0; second < 60; second++) {
        await readFlag()
        await advance(SECOND)
      }
      // The initial load and two polls.
      expect(cache.shouldFetchFlagDefinitions).toHaveBeenCalledTimes(3)
      expect(posthog.exchanges).toHaveLength(1)
    })

    it('still looks in the cache with polling off', async () => {
      posthog.exchangeDefault = { status: 400 }
      const cache = missingCache()
      vi.mocked(cache.shouldFetchFlagDefinitions).mockReturnValue(false)
      await start({}, { ...pollingOff, flagDefinitionCacheProvider: cache })
      vi.mocked(cache.getFlagDefinitions).mockReturnValue(flags('cached').body as any)
      await advance(5 * SECOND)
      expect(await readFlag('cached')).toBe(true)
    })

    it('does not make a manual refresh skip its exchange', async () => {
      posthog.definitionsQueue = [{ status: 500 }, { status: 401, delayMs: SECOND }]
      await start({}, pollingOff)
      posthog.exchangeQueue = [{ ...issue('workload-token-2'), delayMs: 2 * SECOND }]
      await advance(5 * SECOND)

      const read = readFlag()
      const manual = refresh()
      await advance(SECOND)
      expect(await read).toBeUndefined()
      await advance(2 * SECOND)
      await manual
      expect(posthog.exchanges).toHaveLength(2)
      expect(await readFlag()).toBe(true)
    })
  })

  it.each([
    [
      'throws',
      () => {
        throw new Error('callback secret')
      },
    ],
    ['rejects', () => Promise.reject(new Error('callback secret'))],
  ])('contains a callback that %s', async (_, onExchange) => {
    await start({ onExchange: onExchange as any })
    expect(await readFlag()).toBe(true)
    expect(logs.error).toHaveLength(1)
    expect(logs.error[0]).toContain('onExchange')
    expect(logs.error[0]).not.toContain('callback secret')
  })

  it('never logs or reports a token', async () => {
    posthog.exchangeDefault = issue('workload-token-secret')
    posthog.definitionsDefault = { status: 401 }
    subjectToken.mockResolvedValue('subject-token-secret')
    await start()
    client!.debug()
    await refresh()
    expect(JSON.stringify([logs, events, errors.map(String)])).not.toMatch(/(subject|workload)-token-secret/)
  })

  it.each([
    [
      'the subject token',
      400,
      {
        subject_token: 'subject-token-1',
        form: ['assertion=subject-token-1'],
        nested: { reason: 'subject-token-1 expired' },
      },
    ],
    [
      'workload tokens',
      203,
      {
        access_token: 'secret-a',
        refresh_token: 'secret-b',
        data: [{ id_token: 'secret-c' }],
        expires_in: 3600,
      },
    ],
  ])('removes %s that a refusal echoes, and keeps the other fields', async (_, status, fields) => {
    posthog.exchangeDefault = {
      status,
      body: { error_description: 'refused subject-token-1', approval_url: 'https://a.example', count: 2, ...fields },
    }
    await start()
    const [{ error }] = events as { error: WorkloadIdentityError }[]
    expect(error.details).toMatchObject({ approval_url: 'https://a.example', count: 2 })
    expect(error.message).toBe('refused [redacted]')
    expect(JSON.stringify([logs, error.details, errors.map(String)])).not.toMatch(/subject-token-1|secret-/)
  })

  it.each([
    ['error', {}],
    ['token', {}],
    ['subject-token-1', { subject_token: 'invalid' }],
  ])('keeps the error code and field names when the source returns %j', async (token, fields) => {
    subjectToken.mockResolvedValue(token)
    posthog.exchangeDefault = {
      status: 400,
      body: {
        error: 'invalid_grant',
        error_code: 'workload_token_invalid',
        error_description: 'The JWT is invalid.',
        error_uri: 'https://posthog.com/docs',
        ...fields,
      },
    }
    await start()
    expect(events[0].error).toMatchObject({
      code: 'workload_token_invalid',
      message: 'The JWT is invalid.',
      details: { error_uri: 'https://posthog.com/docs' },
    })
  })

  it('names what to check when PostHog refuses the workload token', async () => {
    posthog.definitionsDefault = { status: 403 }
    await start()
    expect(errors[0].message).toContain('feature_flag:read')
    expect(errors[0].message).toContain('same project')
    expect(errors[0].message).toContain('IP address')
  })

  it('releases a 401 response before it exchanges again', async () => {
    const cancel = vi.fn(async () => {
      expect(posthog.exchanges).toHaveLength(1)
    })
    const fetch = async (url: string, init: any): Promise<any> => {
      const response = await posthog.fetch(url, init)
      return response.status === 401 ? { ...response, body: { cancel } } : response
    }
    posthog.definitionsQueue = [{ status: 401 }]
    await start({}, { fetch })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(posthog.exchanges).toHaveLength(2)
    expect(client!.isLocalEvaluationReady()).toBe(true)
  })

  it('cancels an exchange at shutdown without reporting it', async () => {
    posthog.exchangeDefault = { ...issue('late'), delayMs: 8 * SECOND }
    await start()
    await client!.shutdown()
    await advance(MINUTE)
    expect(posthog.exchanges[0].options.signal.aborted).toBe(true)
    expect(events).toEqual([])
    expect(errors).toEqual([])
    expect(logs).toEqual({ error: [], warn: [] })
    expect(posthog.definitions).toEqual([])
  })

  describe('with a cache provider', () => {
    const provider = (shouldFetch: boolean): FlagDefinitionCacheProvider => ({
      shouldFetchFlagDefinitions: vi.fn(() => shouldFetch),
      getFlagDefinitions: vi.fn(() => flags('cached').body as any),
      onFlagDefinitionsReceived: vi.fn(),
      shutdown: vi.fn(),
    })

    it('fetches and stores when this instance fetches', async () => {
      const cache = provider(true)
      await start({}, { flagDefinitionCacheProvider: cache })
      expect(posthog.sentTokens).toEqual(['workload-token-1'])
      expect(cache.onFlagDefinitionsReceived).toHaveBeenCalledTimes(1)
    })

    it('makes no exchange when it reads the shared cache', async () => {
      await start({}, { flagDefinitionCacheProvider: provider(false) })
      expect(await readFlag('cached')).toBe(true)
      expect(posthog.requests).toEqual([])
    })
  })
})

describe('fileSubjectToken', () => {
  let directory: string
  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'posthog-subject-token-'))
  })
  afterEach(() => rm(directory, { recursive: true }))

  it('reads the file on every call and trims it', async () => {
    const file = path.join(directory, 'token')
    const source = fileSubjectToken(file)
    await writeFile(file, 'subject-token-1\n')
    expect(await source('https://us.posthog.com')).toBe('subject-token-1')
    await writeFile(file, 'subject-token-2')
    expect(await source('https://us.posthog.com')).toBe('subject-token-2')
  })

  it('names the path and the cause of a failure', async () => {
    const missing = path.join(directory, 'missing')
    await expect(fileSubjectToken(missing)('')).rejects.toThrow(
      `${missing} does not exist; the token volume may not be mounted`
    )
    await expect(fileSubjectToken(directory)('')).rejects.toThrow(/could not read .*EISDIR/)
    const empty = path.join(directory, 'empty')
    await writeFile(empty, ' \n')
    await expect(fileSubjectToken(empty)('')).rejects.toThrow(`${empty} is empty`)
  })

  it('fails without node:fs, as on an edge runtime', async () => {
    vi.spyOn(process, 'getBuiltinModule').mockReturnValue(undefined as any)
    await expect(fileSubjectToken('/token')('')).rejects.toThrow('needs node:fs/promises')
    vi.restoreAllMocks()
  })
})

describe('gcpSubjectToken', () => {
  let server: http.Server
  let received: http.IncomingMessage[]
  let answer: (response: http.ServerResponse) => void
  const requestedUrls: string[] = []

  beforeEach(async () => {
    received = []
    requestedUrls.length = 0
    server = http.createServer((request, response) => {
      received.push(request)
      answer(response)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    const get = http.get
    vi.spyOn(http, 'get').mockImplementation(((url: string, ...rest: [any, any]) => {
      requestedUrls.push(url)
      return get(url.replace('metadata.google.internal', `127.0.0.1:${port}`), ...rest)
    }) as any)
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await new Promise((resolve) => server.close(resolve))
  })

  it('asks the metadata server directly for a token for the audience', async () => {
    // The global agent is the one that follows the environment's proxies.
    const globalAgent = vi.spyOn(http.globalAgent, 'createConnection' as any)
    answer = (response) => response.end('gcp-token\n')
    expect(await gcpSubjectToken()('https://us.posthog.com')).toBe('gcp-token')
    expect(requestedUrls).toEqual([
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=https%3A%2F%2Fus.posthog.com',
    ])
    expect(received[0].headers['metadata-flavor']).toBe('Google')
    expect(globalAgent).not.toHaveBeenCalled()
  })

  it.each<[string, (response: http.ServerResponse) => void]>([
    ['a redirect', (response) => response.writeHead(302, { Location: '/elsewhere' }).end()],
    ['an error status', (response) => response.writeHead(404).end('no service account')],
    ['an empty body', (response) => response.end()],
    ['a dropped connection', (response) => response.destroy()],
  ])('fails on %s', async (_, respond) => {
    answer = respond
    await expect(gcpSubjectToken()('https://us.posthog.com')).rejects.toThrow(
      'metadata server could not issue an identity token'
    )
    expect(received).toHaveLength(1)
  })

  it.each([
    ['the client shuts down', undefined],
    ['the exchange times out', 100],
  ])('closes a stalled request when %s', async (_, requestTimeout) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let closed!: Promise<unknown>
    const stalled = new Promise<void>((resolve) => {
      answer = (response) => {
        closed = new Promise((onClose) => response.on('close', onClose))
        resolve()
      }
    })
    const client = new PostHog('test-token', {
      host: 'https://us.i.posthog.com',
      fetch: async () => {
        throw new Error('no request expected')
      },
      requestTimeout,
      workloadIdentity: { projectId: 12345, subjectToken: gcpSubjectToken() },
    })
    client.on('error', () => {})
    await stalled
    if (requestTimeout === undefined) {
      await client.shutdown()
    }
    // Well before the request's own 10 second timeout.
    const outcome = await Promise.race([
      closed.then(() => 'closed'),
      new Promise((resolve) => setTimeout(resolve, 2000, 'still open')),
    ])
    await client.shutdown()
    expect(outcome).toBe('closed')
  })
})
