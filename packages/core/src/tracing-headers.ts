import { isFunction } from './utils/type-utils'

const DISTINCT_ID_HEADER = 'X-POSTHOG-DISTINCT-ID'
const SESSION_ID_HEADER = 'X-POSTHOG-SESSION-ID'
const PATCH_MARKER = '__posthog_tracing_headers_patched__'
const DEACTIVATE_KEY = '__posthog_tracing_headers_deactivate__'

const parseHostname = (url: string): string | undefined => {
  try {
    return new URL(url).hostname
  } catch {
    return undefined
  }
}

const shouldAddHeaders = (url: string, hostnames: string[]): boolean => {
  const hostname = parseHostname(url)
  if (!hostname) {
    return false
  }
  return hostnames.includes(hostname)
}

/**
 * Minimal contract the tracing-headers patch needs from a PostHog client:
 * something that can report the current distinct and session ids.
 */
export interface TracingHeadersClient {
  getDistinctId(): string
  getSessionId(): string
}

type FetchFn = typeof fetch
type PatchedFetch = FetchFn & { [PATCH_MARKER]?: { original: FetchFn } }

/**
 * Patches `globalThis.fetch` to inject `X-POSTHOG-DISTINCT-ID` and
 * `X-POSTHOG-SESSION-ID` headers on requests whose hostname matches `hostnames`.
 *
 * Used by SDKs that run in environments with a WHATWG `fetch` (posthog-react-native,
 * posthog-web) to link outgoing requests to the PostHog session — e.g. to link LLM
 * traces captured by a backend to a frontend session replay.
 *
 * The wrapped fetch is tagged with a non-enumerable marker so that calling this
 * again (on HMR, tests, or a second PostHog instance) unwraps the previous patch
 * before rewrapping — preventing patches from stacking. A previous patch buried
 * under another library's wrapper can't be unwrapped, so it is switched off instead:
 * only the newest patch writes headers. Returns a function that stops this patch from
 * writing headers and restores the original fetch if the patch is still outermost.
 * It is safe to call again once an outer wrapper is gone, and never affects a newer patch.
 */
export const patchFetchForTracingHeaders = (client: TracingHeadersClient, hostnames: string[]): (() => void) => {
  // On globalThis so that two bundled copies of this module can switch each other off.
  const globalAny = globalThis as unknown as { fetch?: PatchedFetch; [DEACTIVATE_KEY]?: () => void }
  const currentFetch = globalAny.fetch
  if (!isFunction(currentFetch)) {
    return () => {}
  }

  // If we already patched fetch ourselves, unwrap so the latest client's hostname list
  // and session/distinct ids take effect without stacking patches.
  const originalFetch: FetchFn = currentFetch[PATCH_MARKER]?.original ?? currentFetch

  // Cleared to switch the patch off, which also lets go of a client that a buried patch would keep alive.
  let activeClient: TracingHeadersClient | undefined = client

  const wrappedFetch: PatchedFetch = async function (input, init) {
    const currentClient = activeClient
    if (!currentClient) {
      return originalFetch.call(globalAny, input, init)
    }
    try {
      const urlString =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input instanceof Request
              ? input.url
              : undefined
      if (urlString && shouldAddHeaders(urlString, hostnames)) {
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
        const distinctId = currentClient.getDistinctId()
        const sessionId = currentClient.getSessionId()
        if (distinctId) {
          headers.set(DISTINCT_ID_HEADER, distinctId)
        }
        if (sessionId) {
          headers.set(SESSION_ID_HEADER, sessionId)
        }
        const initWithHeaders = { ...(init ?? {}), headers }
        return originalFetch.call(globalAny, input, initWithHeaders)
      }
    } catch {
      // If anything goes wrong, fall through to the original fetch without tracing headers.
    }
    return originalFetch.call(globalAny, input, init)
  }

  Object.defineProperty(wrappedFetch, PATCH_MARKER, {
    value: { original: originalFetch },
    enumerable: false,
  })

  globalAny.fetch = wrappedFetch
  globalAny[DEACTIVATE_KEY]?.()
  const deactivate = (): void => {
    activeClient = undefined
  }
  globalAny[DEACTIVATE_KEY] = deactivate

  return () => {
    deactivate()
    if (globalAny.fetch === wrappedFetch) {
      globalAny.fetch = originalFetch
    }
  }
}
