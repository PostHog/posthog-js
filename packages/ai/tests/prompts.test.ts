import { PromptFetchError, Prompts } from '../src/prompts'
import type { PromptApiResponse, PromptVariables } from '../src/types'

// Mock fetch globally
const mockFetch = vi.fn()
global.fetch = mockFetch

// Mock console.warn to capture warnings
const originalWarn = console.warn
let consoleWarnSpy: vi.SpyInstance

describe('Prompts', () => {
  const mockPromptResponse: PromptApiResponse = {
    id: 1,
    name: 'test-prompt',
    prompt: 'Hello, {{name}}! You are a helpful assistant for {{company}}.',
    version: 1,
    created_by: 'user@example.com',
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    deleted: false,
  }

  const createMockPostHog = (options: { personalApiKey?: string; projectApiKey?: string; host?: string } = {}) => {
    return {
      options: {
        personalApiKey: 'personalApiKey' in options ? options.personalApiKey : 'phx_test_key',
      },
      apiKey: 'projectApiKey' in options ? options.projectApiKey : 'phc_test_key',
      host: options.host ?? 'https://us.posthog.com',
    } as any
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    consoleWarnSpy.mockRestore()
    console.warn = originalWarn
  })

  describe('get()', () => {
    it('should successfully fetch a prompt', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = await prompts.get('test-prompt')

      expect(result.prompt).toBe(mockPromptResponse.prompt)
      expect(mockFetch).toHaveBeenCalledWith(
        'https://us.posthog.com/api/environments/@current/llm_prompts/name/test-prompt/?token=phc_test_key',
        {
          method: 'GET',
          headers: {
            Authorization: 'Bearer phx_test_key',
          },
          signal: expect.any(AbortSignal),
        }
      )
    })

    it('should trim whitespace-sensitive credentials and host before fetching', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      const prompts = new Prompts({
        personalApiKey: '  phx_test_key\n',
        projectApiKey: '  phc_test_key\t ',
        host: '  https://us.posthog.com/\t ',
      })

      const result = await prompts.get('test-prompt')

      expect(result.prompt).toBe(mockPromptResponse.prompt)
      expect(mockFetch).toHaveBeenCalledWith(
        'https://us.posthog.com/api/environments/@current/llm_prompts/name/test-prompt/?token=phc_test_key',
        {
          method: 'GET',
          headers: {
            Authorization: 'Bearer phx_test_key',
          },
          signal: expect.any(AbortSignal),
        }
      )
    })

    it('should fetch a specific prompt version when requested', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ ...mockPromptResponse, version: 2, prompt: 'Version 2 prompt' }),
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = await prompts.get('test-prompt', { version: 2 })

      expect(result.prompt).toBe('Version 2 prompt')
      expect(mockFetch).toHaveBeenCalledWith(
        'https://us.posthog.com/api/environments/@current/llm_prompts/name/test-prompt/?token=phc_test_key&version=2',
        {
          method: 'GET',
          headers: {
            Authorization: 'Bearer phx_test_key',
          },
          signal: expect.any(AbortSignal),
        }
      )
    })

    it('should fetch by label and surface label metadata', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({ ...mockPromptResponse, version: 3, prompt: 'Production prompt', label: 'production' }),
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = await prompts.get('test-prompt', { label: 'production' })

      expect(result.prompt).toBe('Production prompt')
      expect(result.version).toBe(3)
      expect(result.label).toBe('production')
      expect(mockFetch).toHaveBeenCalledWith(
        'https://us.posthog.com/api/environments/@current/llm_prompts/name/test-prompt/?token=phc_test_key&label=production',
        {
          method: 'GET',
          headers: {
            Authorization: 'Bearer phx_test_key',
          },
          signal: expect.any(AbortSignal),
        }
      )
    })

    it('should warn when the server does not resolve the requested label', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse), // no label field — old-server behavior
      })

      const prompts = new Prompts({ posthog: createMockPostHog() })
      const result = await prompts.get('test-prompt', { label: 'production' })

      expect(result.prompt).toBe(mockPromptResponse.prompt)
      expect(result.label).toBeUndefined()
      expect(consoleWarnSpy).toHaveBeenCalledWith(expect.stringContaining('may not support prompt labels'))
    })

    it('should reject version and label together', async () => {
      const prompts = new Prompts({ posthog: createMockPostHog() })

      await expect(prompts.get('test-prompt', { version: 1, label: 'production' })).rejects.toThrow(
        'either version or label'
      )
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('should keep labeled and latest prompt caches separate', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, version: 4, prompt: 'Latest prompt' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({ ...mockPromptResponse, version: 2, prompt: 'Production prompt', label: 'production' }),
        })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      // A labeled fetch after a latest fetch must not be served from the
      // latest cache entry — that would silently return the wrong version.
      await expect(prompts.get('test-prompt')).resolves.toHaveProperty('prompt', 'Latest prompt')
      await expect(prompts.get('test-prompt', { label: 'production' })).resolves.toHaveProperty(
        'prompt',
        'Production prompt'
      )
      await expect(prompts.get('test-prompt')).resolves.toHaveProperty('prompt', 'Latest prompt')
      await expect(prompts.get('test-prompt', { label: 'production' })).resolves.toHaveProperty(
        'prompt',
        'Production prompt'
      )
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('should return cached prompt when fresh', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      // First call - fetches from API
      const result1 = await prompts.get('test-prompt', { cacheTtlSeconds: 300 })
      expect(result1.prompt).toBe(mockPromptResponse.prompt)
      expect(mockFetch).toHaveBeenCalledTimes(1)

      // Advance time by 60 seconds (still within TTL)
      vi.advanceTimersByTime(60 * 1000)

      // Second call - should use cache
      const result2 = await prompts.get('test-prompt', { cacheTtlSeconds: 300 })
      expect(result2.prompt).toBe(mockPromptResponse.prompt)
      expect(mockFetch).toHaveBeenCalledTimes(1) // No additional fetch
    })

    it('should keep latest and versioned prompt caches separate', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, version: 2, prompt: 'Latest prompt' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, version: 1, prompt: 'Version 1 prompt' }),
        })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const latestResult = await prompts.get('test-prompt', { cacheTtlSeconds: 300 })
      const versionedResult = await prompts.get('test-prompt', { cacheTtlSeconds: 300, version: 1 })

      expect(latestResult.prompt).toBe('Latest prompt')
      expect(versionedResult.prompt).toBe('Version 1 prompt')
      expect(mockFetch).toHaveBeenCalledTimes(2)

      await expect(prompts.get('test-prompt', { cacheTtlSeconds: 300 })).resolves.toHaveProperty(
        'prompt',
        'Latest prompt'
      )
      await expect(prompts.get('test-prompt', { cacheTtlSeconds: 300, version: 1 })).resolves.toHaveProperty(
        'prompt',
        'Version 1 prompt'
      )
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('should refetch when cache is stale', async () => {
      const updatedPromptResponse = {
        ...mockPromptResponse,
        prompt: 'Updated prompt: Hello, {{name}}!',
      }

      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockPromptResponse),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(updatedPromptResponse),
        })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      // First call - fetches from API
      const result1 = await prompts.get('test-prompt', { cacheTtlSeconds: 60 })
      expect(result1.prompt).toBe(mockPromptResponse.prompt)
      expect(mockFetch).toHaveBeenCalledTimes(1)

      // Advance time past TTL
      vi.advanceTimersByTime(61 * 1000)

      // Second call - should refetch
      const result2 = await prompts.get('test-prompt', { cacheTtlSeconds: 60 })
      expect(result2.prompt).toBe(updatedPromptResponse.prompt)
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('should use stale cache on fetch failure with warning', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockPromptResponse),
        })
        .mockRejectedValueOnce(new Error('Network error'))

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      // First call - populates cache
      const result1 = await prompts.get('test-prompt', { cacheTtlSeconds: 60 })
      expect(result1.prompt).toBe(mockPromptResponse.prompt)

      // Advance time past TTL
      vi.advanceTimersByTime(61 * 1000)

      // Second call - should use stale cache
      const result2 = await prompts.get('test-prompt', { cacheTtlSeconds: 60 })
      expect(result2.prompt).toBe(mockPromptResponse.prompt)
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to fetch prompt "test-prompt", using stale cache:'),
        expect.any(Error)
      )
    })

    it('should not refetch during the cooldown after a failed refetch', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockPromptResponse),
        })
        .mockRejectedValue(new Error('Network error'))

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await prompts.get('test-prompt', { cacheTtlSeconds: 60 })
      vi.advanceTimersByTime(61 * 1000)

      // Fails, opens the cooldown.
      expect((await prompts.get('test-prompt', { cacheTtlSeconds: 60 })).source).toBe('stale_cache')
      expect(mockFetch).toHaveBeenCalledTimes(2)

      // Every later call inside the cooldown is served from cache, not from the network.
      for (let call = 0; call < 5; call++) {
        vi.advanceTimersByTime(1000)
        expect((await prompts.get('test-prompt', { cacheTtlSeconds: 60 })).source).toBe('stale_cache')
      }
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('should refetch on every call with a zero TTL, even after a failed refetch', async () => {
      const response = { ok: true, status: 200, json: () => Promise.resolve(mockPromptResponse) }
      const updated = { ...mockPromptResponse, prompt: 'Updated prompt' }
      mockFetch
        .mockResolvedValueOnce(response)
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce({ ...response, json: () => Promise.resolve(updated) })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      expect((await prompts.get('test-prompt', { cacheTtlSeconds: 0 })).source).toBe('api')
      // The fetch fails, so the cached copy is the best answer.
      expect((await prompts.get('test-prompt', { cacheTtlSeconds: 0 })).source).toBe('stale_cache')

      vi.advanceTimersByTime(1000)
      const result = await prompts.get('test-prompt', { cacheTtlSeconds: 0 })
      expect(result).toMatchObject({ source: 'api', prompt: 'Updated prompt' })
      expect(mockFetch).toHaveBeenCalledTimes(3)
    })

    it('should refetch once the cooldown expires', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockPromptResponse),
        })
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockPromptResponse),
        })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await prompts.get('test-prompt', { cacheTtlSeconds: 60 })
      vi.advanceTimersByTime(61 * 1000)
      await prompts.get('test-prompt', { cacheTtlSeconds: 60 })
      expect(mockFetch).toHaveBeenCalledTimes(2)

      vi.advanceTimersByTime(61 * 1000)
      expect((await prompts.get('test-prompt', { cacheTtlSeconds: 60 })).source).toBe('api')
      expect(mockFetch).toHaveBeenCalledTimes(3)
    })

    it('should hold the cooldown for the Retry-After the server sends on a 429', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockPromptResponse),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          headers: { get: (header: string) => (header === 'Retry-After' ? '600' : null) },
        })
        .mockResolvedValue({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockPromptResponse),
        })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await prompts.get('test-prompt', { cacheTtlSeconds: 60 })
      vi.advanceTimersByTime(61 * 1000)
      await prompts.get('test-prompt', { cacheTtlSeconds: 60 })
      expect(mockFetch).toHaveBeenCalledTimes(2)

      // Past the default cooldown, but still inside the one the server asked for.
      vi.advanceTimersByTime(120 * 1000)
      expect((await prompts.get('test-prompt', { cacheTtlSeconds: 60 })).source).toBe('stale_cache')
      expect(mockFetch).toHaveBeenCalledTimes(2)

      vi.advanceTimersByTime(500 * 1000)
      expect((await prompts.get('test-prompt', { cacheTtlSeconds: 60 })).source).toBe('api')
      expect(mockFetch).toHaveBeenCalledTimes(3)
    })

    it('should share one request between overlapping refetches and honor its Retry-After', async () => {
      let resolveRateLimited!: (response: Response) => void
      mockFetch.mockResolvedValueOnce(new Response(JSON.stringify(mockPromptResponse))).mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRateLimited = resolve
          })
      )

      const prompts = new Prompts({
        personalApiKey: 'phx_test_key',
        projectApiKey: 'phc_test_key',
        defaultCacheTtlSeconds: 1,
      })
      await prompts.get('test-prompt')
      vi.advanceTimersByTime(1001)

      const first = prompts.get('test-prompt')
      const second = prompts.get('test-prompt')
      expect(mockFetch).toHaveBeenCalledTimes(2)

      resolveRateLimited(new Response(null, { status: 429, headers: new Headers({ 'Retry-After': '600' }) }))
      expect((await first).source).toBe('stale_cache')
      expect((await second).source).toBe('stale_cache')

      vi.advanceTimersByTime(600 * 1000 - 1)
      expect((await prompts.get('test-prompt')).source).toBe('stale_cache')
      expect(mockFetch).toHaveBeenCalledTimes(2)

      mockFetch.mockResolvedValueOnce(new Response(JSON.stringify(mockPromptResponse)))
      vi.advanceTimersByTime(1)
      expect((await prompts.get('test-prompt')).source).toBe('api')
      expect(mockFetch).toHaveBeenCalledTimes(3)
    })

    it('should coalesce concurrent cold-cache fetches of one key and keep other keys separate', async () => {
      let resolveLatest!: (response: Response) => void
      mockFetch
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              resolveLatest = resolve
            })
        )
        .mockResolvedValueOnce(new Response(JSON.stringify({ ...mockPromptResponse, version: 2 })))

      const prompts = new Prompts({ posthog: createMockPostHog() })

      const latest = Promise.all([prompts.get('test-prompt'), prompts.get('test-prompt'), prompts.get('test-prompt')])
      const versioned = prompts.get('test-prompt', { version: 2 })
      expect(mockFetch).toHaveBeenCalledTimes(2)

      resolveLatest(new Response(JSON.stringify(mockPromptResponse)))
      for (const result of await latest) {
        expect(result.source).toBe('api')
        expect(result.version).toBe(1)
      }
      expect((await versioned).version).toBe(2)

      expect((await prompts.get('test-prompt')).source).toBe('cache')
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('should time out a hung fetch and fall back', async () => {
      mockFetch.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_, reject) => {
            init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
          })
      )

      const prompts = new Prompts({ posthog: createMockPostHog() })

      const withoutFallback = prompts.get('test-prompt')
      vi.advanceTimersByTime(10_000)
      await expect(withoutFallback).rejects.toThrow(PromptFetchError)
      await expect(withoutFallback).rejects.toThrow('Timed out fetching prompt "test-prompt"')

      const withFallback = prompts.get('test-prompt', { fallback: 'fallback prompt' })
      vi.advanceTimersByTime(10_000)
      expect(await withFallback).toMatchObject({ source: 'code_fallback', prompt: 'fallback prompt' })
    })

    it('should use fallback when no cache and fetch fails with warning', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network error'))

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const fallback = 'Default system prompt.'
      const result = await prompts.get('test-prompt', { fallback })

      expect(result.prompt).toBe(fallback)
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to fetch prompt "test-prompt", using fallback:'),
        expect.any(Error)
      )
    })

    it('should throw when no cache, no fallback, and fetch fails', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network error'))

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await expect(prompts.get('test-prompt')).rejects.toThrow('Network error')
    })

    it('should include the requested version in versioned fetch errors', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await expect(prompts.get('nonexistent-prompt', { version: 7 })).rejects.toThrow(
        '[PostHog Prompts] Prompt "nonexistent-prompt" version 7 not found'
      )
    })

    it('should handle 404 response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await expect(prompts.get('nonexistent-prompt')).rejects.toThrow(
        '[PostHog Prompts] Prompt "nonexistent-prompt" not found'
      )
    })

    it('should handle 403 response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 403,
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await expect(prompts.get('restricted-prompt')).rejects.toThrow(
        '[PostHog Prompts] Access denied for prompt "restricted-prompt"'
      )
    })

    it('should throw when no personalApiKey is configured', async () => {
      const posthog = createMockPostHog({ personalApiKey: undefined })
      const prompts = new Prompts({ posthog })

      await expect(prompts.get('test-prompt')).rejects.toThrow(
        '[PostHog Prompts] personalApiKey is required to fetch prompts'
      )
    })

    it('should throw when no projectApiKey is configured', async () => {
      const posthog = createMockPostHog({ projectApiKey: undefined })
      const prompts = new Prompts({ posthog })

      await expect(prompts.get('test-prompt')).rejects.toThrow(
        '[PostHog Prompts] projectApiKey is required to fetch prompts'
      )
    })

    it('should throw when API returns invalid response format', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ invalid: 'response' }),
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await expect(prompts.get('test-prompt')).rejects.toThrow(
        '[PostHog Prompts] Invalid response format for prompt "test-prompt"'
      )
    })

    it('should use custom host from PostHog options', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      const posthog = createMockPostHog({ host: 'https://eu.posthog.com' })
      const prompts = new Prompts({ posthog })

      await prompts.get('test-prompt')

      expect(mockFetch).toHaveBeenCalledWith(
        'https://eu.posthog.com/api/environments/@current/llm_prompts/name/test-prompt/?token=phc_test_key',
        expect.any(Object)
      )
    })

    it('should use default cache TTL when not specified', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      // First call
      await prompts.get('test-prompt')
      expect(mockFetch).toHaveBeenCalledTimes(1)

      // Advance time by 4 minutes (within default 5-minute TTL)
      vi.advanceTimersByTime(4 * 60 * 1000)

      // Second call - should use cache
      await prompts.get('test-prompt')
      expect(mockFetch).toHaveBeenCalledTimes(1)

      // Advance time past 5-minute TTL
      vi.advanceTimersByTime(2 * 60 * 1000)

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      // Third call - should refetch
      await prompts.get('test-prompt')
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('should use custom default cache TTL from constructor', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog, defaultCacheTtlSeconds: 60 })

      // First call
      await prompts.get('test-prompt')
      expect(mockFetch).toHaveBeenCalledTimes(1)

      // Advance time past custom TTL
      vi.advanceTimersByTime(61 * 1000)

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      // Second call - should refetch
      await prompts.get('test-prompt')
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('should URL-encode prompt names with special characters', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await prompts.get('prompt with spaces/and/slashes')

      expect(mockFetch).toHaveBeenCalledWith(
        'https://us.posthog.com/api/environments/@current/llm_prompts/name/prompt%20with%20spaces%2Fand%2Fslashes/?token=phc_test_key',
        expect.any(Object)
      )
    })

    it('should work with direct options (no PostHog client)', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      const prompts = new Prompts({
        personalApiKey: 'phx_direct_key',
        projectApiKey: 'phc_direct_key',
      })

      const result = await prompts.get('test-prompt')

      expect(result.prompt).toBe(mockPromptResponse.prompt)
      expect(mockFetch).toHaveBeenCalledWith(
        'https://us.posthog.com/api/environments/@current/llm_prompts/name/test-prompt/?token=phc_direct_key',
        {
          method: 'GET',
          headers: {
            Authorization: 'Bearer phx_direct_key',
          },
          signal: expect.any(AbortSignal),
        }
      )
    })

    it('should use custom host from direct options', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      const prompts = new Prompts({
        personalApiKey: 'phx_direct_key',
        projectApiKey: 'phc_direct_key',
        host: 'https://eu.posthog.com',
      })

      await prompts.get('test-prompt')

      expect(mockFetch).toHaveBeenCalledWith(
        'https://eu.posthog.com/api/environments/@current/llm_prompts/name/test-prompt/?token=phc_direct_key',
        expect.any(Object)
      )
    })

    it('should use custom default cache TTL from direct options', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      const prompts = new Prompts({
        personalApiKey: 'phx_direct_key',
        projectApiKey: 'phc_direct_key',
        defaultCacheTtlSeconds: 60,
      })

      // First call
      await prompts.get('test-prompt')
      expect(mockFetch).toHaveBeenCalledTimes(1)

      // Advance time past custom TTL
      vi.advanceTimersByTime(61 * 1000)

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      // Second call - should refetch
      await prompts.get('test-prompt')
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })
  })

  describe('get() metadata', () => {
    it('should return a PromptRemoteResult with source "api" on fresh fetch', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = await prompts.get('test-prompt')

      expect(result).toEqual({
        source: 'api',
        prompt: mockPromptResponse.prompt,
        name: 'test-prompt',
        version: 1,
        config: null,
      })
    })

    it('should return source "cache" on fresh cache hit', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockPromptResponse),
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      // First call populates cache
      await prompts.get('test-prompt')

      // Second call should hit cache
      const result = await prompts.get('test-prompt', { cacheTtlSeconds: 300 })

      expect(result).toEqual({
        source: 'cache',
        prompt: mockPromptResponse.prompt,
        name: 'test-prompt',
        version: 1,
        config: null,
      })
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('should return source "stale_cache" on fetch failure with stale cache', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockPromptResponse),
        })
        .mockRejectedValueOnce(new Error('Network error'))

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      // First call populates cache
      await prompts.get('test-prompt', { cacheTtlSeconds: 60 })

      // Advance past TTL
      vi.advanceTimersByTime(61 * 1000)

      // Second call should use stale cache
      const result = await prompts.get('test-prompt', { cacheTtlSeconds: 60 })

      expect(result).toEqual({
        source: 'stale_cache',
        prompt: mockPromptResponse.prompt,
        name: 'test-prompt',
        version: 1,
        config: null,
      })
      expect(consoleWarnSpy).toHaveBeenCalledWith(expect.stringContaining('using stale cache'), expect.any(Error))
    })

    it('should return source "code_fallback" with undefined name/version when fallback is used', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network error'))

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = await prompts.get('test-prompt', {
        fallback: 'Default system prompt.',
      })

      expect(result).toEqual({
        source: 'code_fallback',
        prompt: 'Default system prompt.',
        name: undefined,
        version: undefined,
      })
    })

    it('should throw when no cache and no fallback', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network error'))

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await expect(prompts.get('test-prompt')).rejects.toThrow('Network error')
    })

    it('should return correct version metadata for versioned fetches', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ ...mockPromptResponse, version: 3, prompt: 'Version 3 prompt' }),
      })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = await prompts.get('test-prompt', { version: 3 })

      expect(result).toEqual({
        source: 'api',
        prompt: 'Version 3 prompt',
        name: 'test-prompt',
        version: 3,
        config: null,
      })
    })
  })

  describe('get() config', () => {
    const mockConfig = { model: 'gpt-4o', temperature: 0.2 }

    it('should carry config through api and cache-hit results', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ ...mockPromptResponse, config: mockConfig }),
      })

      const prompts = new Prompts({ posthog: createMockPostHog() })

      const apiResult = await prompts.get('test-prompt')
      const cachedResult = await prompts.get('test-prompt')

      expect(apiResult.source).toBe('api')
      expect(apiResult.config).toEqual(mockConfig)
      expect(cachedResult.source).toBe('cache')
      expect(cachedResult.config).toEqual(mockConfig)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('should keep config on stale-cache results', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, config: mockConfig }),
        })
        .mockRejectedValueOnce(new Error('Network error'))

      const prompts = new Prompts({ posthog: createMockPostHog() })

      await prompts.get('test-prompt', { cacheTtlSeconds: 60 })
      vi.advanceTimersByTime(61 * 1000)
      const result = await prompts.get('test-prompt', { cacheTtlSeconds: 60 })

      expect(result.source).toBe('stale_cache')
      expect(result.config).toEqual(mockConfig)
    })

    it('should not let a caller mutating result.config pollute later cache hits', async () => {
      // Nested values included: a shallow copy would pass the top-level mutations
      // below but leak the nested one into the cache.
      const nestedConfig = { model: 'gpt-4o', tools: [{ name: 'search', parameters: { depth: 1 } }] }
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ ...mockPromptResponse, config: nestedConfig }),
      })

      const prompts = new Prompts({ posthog: createMockPostHog() })

      const first = await prompts.get('test-prompt')
      first.config!.temperature = 0.9
      delete first.config!.model
      ;(first.config!.tools as { parameters: { depth: number } }[])[0].parameters.depth = 99

      const second = await prompts.get('test-prompt')

      expect(second.source).toBe('cache')
      expect(second.config).toEqual({ model: 'gpt-4o', tools: [{ name: 'search', parameters: { depth: 1 } }] })
    })

    it.each([
      ['absent', {}],
      ['null', { config: null }],
      ['non-object', { config: 'gpt-4o' }],
    ])('should read %s config as null', async (_scenario, extra) => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ ...mockPromptResponse, ...extra }),
      })

      const prompts = new Prompts({ posthog: createMockPostHog() })
      const result = await prompts.get('test-prompt')

      expect(result.config).toBeNull()
    })
  })

  describe('compile()', () => {
    it.each<[string, PromptVariables, string]>([
      ['你好，{{公司}}！{{unknown}}', { 公司: 'PostHog' }, '你好，PostHog！{{unknown}}'],
      ['{{顧客.名前}}: {{注文-番号２}}', { '顧客.名前': '田中', '注文-番号２': 42 }, '田中: 42'],
      ['{{prénom}} ordered {{café}}', { prénom: 'Éloïse', café: 'espresso' }, 'Éloïse ordered espresso'],
    ])('should compile Unicode variable names in %s', (template, variables, expected) => {
      const prompts = new Prompts({ personalApiKey: 'phx_test_key', projectApiKey: 'phc_test_key' })

      expect(prompts.compile(template, variables)).toBe(expected)
    })

    it('should replace a single variable', () => {
      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = prompts.compile('Hello, {{name}}!', { name: 'World' })

      expect(result).toBe('Hello, World!')
    })

    it('should replace multiple variables', () => {
      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = prompts.compile('Hello, {{name}}! Welcome to {{company}}. Your tier is {{tier}}.', {
        name: 'John',
        company: 'Acme Corp',
        tier: 'premium',
      })

      expect(result).toBe('Hello, John! Welcome to Acme Corp. Your tier is premium.')
    })

    it('should leave variables named like inherited object properties unchanged', () => {
      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const template = '{{constructor}} {{toString}} {{valueOf}} {{__proto__}} {{hasOwnProperty}}'

      expect(prompts.compile(template, {})).toBe(template)
      expect(prompts.compile(template, { name: 'World' })).toBe(template)
    })

    it('should replace a provided variable named like an inherited object property', () => {
      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = prompts.compile('{{constructor}} and {{toString}}', { constructor: 'mine' })

      expect(result).toBe('mine and {{toString}}')
    })

    it('should handle numbers', () => {
      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = prompts.compile('You have {{count}} items.', { count: 42 })

      expect(result).toBe('You have 42 items.')
    })

    it('should handle booleans', () => {
      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = prompts.compile('Feature enabled: {{enabled}}', { enabled: true })

      expect(result).toBe('Feature enabled: true')
    })

    it('should leave unmatched variables unchanged', () => {
      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = prompts.compile('Hello, {{name}}! Your {{unknown}} is ready.', { name: 'World' })

      expect(result).toBe('Hello, World! Your {{unknown}} is ready.')
    })

    it('should handle prompts with no variables', () => {
      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = prompts.compile('You are a helpful assistant.', {})

      expect(result).toBe('You are a helpful assistant.')
    })

    it('should handle empty variables object', () => {
      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = prompts.compile('Hello, {{name}}!', {})

      expect(result).toBe('Hello, {{name}}!')
    })

    it('should handle multiple occurrences of the same variable', () => {
      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      const result = prompts.compile('Hello, {{name}}! Goodbye, {{name}}!', { name: 'World' })

      expect(result).toBe('Hello, World! Goodbye, World!')
    })

    it('should work with direct options initialization', () => {
      const prompts = new Prompts({ personalApiKey: 'phx_test_key', projectApiKey: 'phc_test_key' })

      const result = prompts.compile('Hello, {{name}}!', { name: 'World' })

      expect(result).toBe('Hello, World!')
    })

    it('should handle variables with hyphens', () => {
      const prompts = new Prompts({ personalApiKey: 'phx_test_key', projectApiKey: 'phc_test_key' })

      const result = prompts.compile('User ID: {{user-id}}', { 'user-id': '12345' })

      expect(result).toBe('User ID: 12345')
    })

    it('should handle variables with dots', () => {
      const prompts = new Prompts({ personalApiKey: 'phx_test_key', projectApiKey: 'phc_test_key' })

      const result = prompts.compile('Company: {{company.name}}', { 'company.name': 'Acme' })

      expect(result).toBe('Company: Acme')
    })
  })

  describe('clearCache()', () => {
    it('should throw when clearing a specific version without a prompt name', () => {
      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      expect(() => prompts.clearCache(undefined, 1)).toThrow("'version' requires 'name' to be provided")
    })

    it('should clear a specific prompt from cache', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockPromptResponse),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, name: 'other-prompt' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockPromptResponse),
        })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      // Populate cache with two prompts
      await prompts.get('test-prompt')
      await prompts.get('other-prompt')
      expect(mockFetch).toHaveBeenCalledTimes(2)

      // Clear only test-prompt
      prompts.clearCache('test-prompt')

      // test-prompt should be refetched
      await prompts.get('test-prompt')
      expect(mockFetch).toHaveBeenCalledTimes(3)

      // other-prompt should still be cached
      await prompts.get('other-prompt')
      expect(mockFetch).toHaveBeenCalledTimes(3)
    })

    it('should clear all prompts from cache when no name is provided', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockPromptResponse),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, name: 'other-prompt' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockPromptResponse),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, name: 'other-prompt' }),
        })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      // Populate cache with two prompts
      await prompts.get('test-prompt')
      await prompts.get('other-prompt')
      expect(mockFetch).toHaveBeenCalledTimes(2)

      // Clear all cache
      prompts.clearCache()

      // Both prompts should be refetched
      await prompts.get('test-prompt')
      await prompts.get('other-prompt')
      expect(mockFetch).toHaveBeenCalledTimes(4)
    })

    it('should clear all cached versions for a prompt when a name is provided', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, version: 2, prompt: 'Latest prompt' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, version: 1, prompt: 'Version 1 prompt' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, version: 2, prompt: 'Latest prompt refreshed' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, version: 1, prompt: 'Version 1 prompt refreshed' }),
        })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await prompts.get('test-prompt')
      await prompts.get('test-prompt', { version: 1 })
      expect(mockFetch).toHaveBeenCalledTimes(2)

      prompts.clearCache('test-prompt')

      await expect(prompts.get('test-prompt')).resolves.toHaveProperty('prompt', 'Latest prompt refreshed')
      await expect(prompts.get('test-prompt', { version: 1 })).resolves.toHaveProperty(
        'prompt',
        'Version 1 prompt refreshed'
      )
      expect(mockFetch).toHaveBeenCalledTimes(4)
    })

    it('should clear only the requested cached version when name and version are provided', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, version: 2, prompt: 'Latest prompt' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, version: 1, prompt: 'Version 1 prompt' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, version: 1, prompt: 'Version 1 prompt refreshed' }),
        })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await prompts.get('test-prompt')
      await prompts.get('test-prompt', { version: 1 })
      expect(mockFetch).toHaveBeenCalledTimes(2)

      prompts.clearCache('test-prompt', 1)

      await expect(prompts.get('test-prompt')).resolves.toHaveProperty('prompt', 'Latest prompt')
      await expect(prompts.get('test-prompt', { version: 1 })).resolves.toHaveProperty(
        'prompt',
        'Version 1 prompt refreshed'
      )
      expect(mockFetch).toHaveBeenCalledTimes(3)
    })

    it('should remove the outer cache entry when the last version is cleared', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, version: 1, prompt: 'Version 1 prompt' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, version: 1, prompt: 'Version 1 prompt refreshed' }),
        })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await prompts.get('test-prompt', { version: 1 })
      expect(mockFetch).toHaveBeenCalledTimes(1)

      prompts.clearCache('test-prompt', 1)

      await expect(prompts.get('test-prompt', { version: 1 })).resolves.toHaveProperty(
        'prompt',
        'Version 1 prompt refreshed'
      )
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('should not clear cache entries for other prompt names that share the same prefix', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, name: 'foo', prompt: 'Foo latest' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, name: 'foo::bar', prompt: 'Foo bar latest' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ...mockPromptResponse, name: 'foo', prompt: 'Foo latest refreshed' }),
        })

      const posthog = createMockPostHog()
      const prompts = new Prompts({ posthog })

      await prompts.get('foo')
      await prompts.get('foo::bar')
      expect(mockFetch).toHaveBeenCalledTimes(2)

      prompts.clearCache('foo')

      await expect(prompts.get('foo')).resolves.toHaveProperty('prompt', 'Foo latest refreshed')
      await expect(prompts.get('foo::bar')).resolves.toHaveProperty('prompt', 'Foo bar latest')
      expect(mockFetch).toHaveBeenCalledTimes(3)
    })
  })

  describe('getAll()', () => {
    const labeledRow = (name: string, version = 1, label = 'production', config: unknown = null) => ({
      id: `id-${name}`,
      name,
      prompt: `Prompt for ${name}`,
      version,
      all_labels: [{ name: label, version }],
      config,
    })

    const listResponse = (rows: unknown[], nextUrl: string | null = null) => ({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ count: rows.length, next: nextUrl, previous: null, results: rows }),
    })

    it('fetches all pages and seeds the cache', async () => {
      const nextUrl =
        'https://us.posthog.com/api/environments/@current/llm_prompts/?token=phc_test_key&label=production&content=full&limit=100&offset=100'
      mockFetch
        .mockResolvedValueOnce(listResponse([labeledRow('prompt-a', 1, 'production', { temperature: 0 })], nextUrl))
        .mockResolvedValueOnce(listResponse([labeledRow('prompt-b', 3)]))

      const prompts = new Prompts({ posthog: createMockPostHog() })
      const results = await prompts.getAll({ label: 'production' })

      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(mockFetch.mock.calls[1][0]).toBe(nextUrl)
      expect(results).toEqual({
        'prompt-a': {
          source: 'api',
          prompt: 'Prompt for prompt-a',
          name: 'prompt-a',
          version: 1,
          label: 'production',
          config: { temperature: 0 },
        },
        'prompt-b': {
          source: 'api',
          prompt: 'Prompt for prompt-b',
          name: 'prompt-b',
          version: 3,
          label: 'production',
          config: null,
        },
      })

      // Later labeled get() calls are cache hits, not new requests.
      const cached = await prompts.get('prompt-b', { label: 'production' })
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(cached.source).toBe('cache')
      expect(cached.version).toBe(3)
    })

    it('omits the label param on an unlabeled fetch and seeds the cache', async () => {
      // Without a label the param must be left off the URL entirely, since
      // the server treats any value as a label name to filter by. Rows
      // without any labels must be accepted, since no label was requested.
      const unlabeled = { ...labeledRow('prompt-a', 2), all_labels: [] }
      mockFetch.mockResolvedValueOnce(listResponse([unlabeled]))

      const prompts = new Prompts({ posthog: createMockPostHog() })
      const results = await prompts.getAll()

      expect(mockFetch.mock.calls[0][0]).not.toContain('label')
      expect(results).toEqual({
        'prompt-a': {
          source: 'api',
          prompt: 'Prompt for prompt-a',
          name: 'prompt-a',
          version: 2,
          label: undefined,
          config: null,
        },
      })

      // Later unlabeled get() calls are cache hits, not new requests.
      const cached = await prompts.get('prompt-a')
      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(cached.source).toBe('cache')
      expect(cached.version).toBe(2)
    })

    it('throws when the server ignores the label', async () => {
      // An old server ignores ?label= and returns latest versions of every
      // prompt, including prompts without the label. Even when some labels
      // happen to point at latest, a partial result would hide the rest.
      const looksResolved = labeledRow('prompt-a')
      const unlabeled = { ...labeledRow('prompt-b'), all_labels: [] }
      mockFetch.mockResolvedValueOnce(listResponse([looksResolved, unlabeled]))

      const prompts = new Prompts({ posthog: createMockPostHog() })

      await expect(prompts.getAll({ label: 'production' })).rejects.toThrow(/does not carry label/)

      // Nothing was cached: a labeled get() goes to the network.
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ ...mockPromptResponse, name: 'prompt-a', label: 'production' }),
      })
      await prompts.get('prompt-a', { label: 'production' })
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('skips a row whose label moved and keeps the rest', async () => {
      const moved = { ...labeledRow('prompt-a'), all_labels: [{ name: 'production', version: 2 }] }
      mockFetch.mockResolvedValueOnce(listResponse([moved, labeledRow('prompt-b')]))

      const prompts = new Prompts({ posthog: createMockPostHog() })
      const results = await prompts.getAll({ label: 'production' })

      expect(Object.keys(results)).toEqual(['prompt-b'])
      expect(consoleWarnSpy).toHaveBeenCalledTimes(1)
    })

    it('throws when every row was skipped as moved', async () => {
      // An old server can serve latest versions while every prompt's label
      // points at an earlier version. Each row then looks like a moved label;
      // returning {} would report no labeled prompts despite them existing.
      const rowA = { ...labeledRow('prompt-a', 2), all_labels: [{ name: 'production', version: 1 }] }
      const rowB = { ...labeledRow('prompt-b', 3), all_labels: [{ name: 'production', version: 2 }] }
      mockFetch.mockResolvedValueOnce(listResponse([rowA, rowB]))

      const prompts = new Prompts({ posthog: createMockPostHog() })

      await expect(prompts.getAll({ label: 'production' })).rejects.toThrow(/none resolve label/)
    })

    it('preserves a prompt named __proto__ as an own entry', async () => {
      mockFetch.mockResolvedValueOnce(listResponse([labeledRow('__proto__')]))

      const prompts = new Prompts({ posthog: createMockPostHog() })
      const results = await prompts.getAll({ label: 'production' })

      expect(Object.keys(results)).toEqual(['__proto__'])
      expect(results['__proto__'].prompt).toBe('Prompt for __proto__')
      expect(JSON.parse(JSON.stringify(results))['__proto__']).toBeDefined()
    })

    it('throws on a malformed row instead of skipping it', async () => {
      const malformed = { ...labeledRow('prompt-a'), prompt: 42 }
      mockFetch.mockResolvedValueOnce(listResponse([malformed, labeledRow('prompt-b')]))

      const prompts = new Prompts({ posthog: createMockPostHog() })

      await expect(prompts.getAll({ label: 'production' })).rejects.toThrow(/Invalid response format/)
    })

    it('refuses a pagination link off the configured host', async () => {
      mockFetch.mockResolvedValueOnce(listResponse([labeledRow('prompt-a')], 'https://attacker.example.com/collect'))

      const prompts = new Prompts({ posthog: createMockPostHog() })

      await expect(prompts.getAll({ label: 'production' })).rejects.toThrow(/off the configured host/)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('throws on an HTTP error', async () => {
      mockFetch.mockResolvedValueOnce({ ok: false, status: 500, headers: { get: () => null } })

      const prompts = new Prompts({ posthog: createMockPostHog() })

      await expect(prompts.getAll({ label: 'production' })).rejects.toThrow(/HTTP 500/)
    })
  })
})
