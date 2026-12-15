/**
 * @vitest-environment node
 *
 * Smoke tests for the per-runtime barrels resolved when running outside
 * a browser bundle: the `default` (Node server) and `edge`/`edge-light`/
 * `worker` (Edge runtime) exports conditions, plus `react-server`. The
 * default barrels are the superset; the edge barrels deliberately omit
 * Node-server-only symbols so that bundles targeting the Edge runtime
 * don't transitively pull in `posthog-node`.
 */

vi.mock('server-only', () => ({}))
vi.mock('next/router.js', () => ({ useRouter: vi.fn() }))
vi.mock('next/navigation.js', () => ({
    usePathname: vi.fn(),
    useSearchParams: vi.fn(),
}))
vi.mock('next/headers.js', () => ({
    cookies: vi.fn(),
    headers: vi.fn(),
}))
vi.mock('next/server.js', () => ({
    NextResponse: { next: vi.fn(), rewrite: vi.fn() },
}))
vi.mock('@posthog/react', () => ({
    PostHogContext: { Provider: ({ children }: { children: unknown }) => children },
    usePostHog: vi.fn(),
    useFeatureFlagResult: vi.fn(),
    useActiveFeatureFlags: vi.fn(),
    PostHogFeature: vi.fn(() => null),
}))
vi.mock('posthog-js', () => {
    const posthog = { __loaded: false, init: vi.fn() }
    return { __esModule: true, default: posthog, posthog }
})
vi.mock('posthog-node', () => ({ PostHog: vi.fn() }))

import * as pagesNode from '../src/pages'
import * as pagesEdge from '../src/pages.edge'
import * as indexNode from '../src/index'
import * as indexEdge from '../src/index.edge'
import * as indexReactServer from '../src/index.react-server'
import { ClientPostHogProvider as ServerClientPostHogProvider } from '../src/app/ClientPostHogProvider.server'

const asRecord = (mod: unknown) => mod as Record<string, unknown>

describe('server barrels (default / edge / react-server exports conditions)', () => {
    describe("@posthog/next/pages → 'default' / 'react-server' → pages", () => {
        it.each([
            ['PostHogProvider', 'function'],
            ['PostHogPageView', 'function'],
            ['createPostHog', 'function'],
            ['postHogMiddleware', 'function'],
            ['DEFAULT_INGEST_PATH', 'string'],
        ])('exposes %s as %s', (name, expectedType) => {
            expect(typeof asRecord(pagesNode)[name]).toBe(expectedType)
        })

        it.each(['getServerSidePostHog', 'getPostHog', 'PostHogClientBoundary'])('omits %s', (name) => {
            expect(asRecord(pagesNode)[name]).toBeUndefined()
        })
    })

    describe("@posthog/next/pages → 'edge' → pages.edge", () => {
        it.each([
            ['PostHogProvider', 'function'],
            ['postHogMiddleware', 'function'],
            ['PostHogPageView', 'function'],
            ['DEFAULT_INGEST_PATH', 'string'],
        ])('exposes %s as %s', (name, expectedType) => {
            expect(typeof asRecord(pagesEdge)[name]).toBe(expectedType)
        })

        it.each(['getServerSidePostHog', 'getPostHog', 'createPostHog', 'PostHogClientBoundary'])(
            'omits %s',
            (name) => {
                expect(asRecord(pagesEdge)[name]).toBeUndefined()
            }
        )
    })

    describe("@posthog/next → 'default' → index", () => {
        it.each([
            ['PostHogProvider', 'function'],
            ['ClientPostHogProvider', 'function'],
            ['PostHogPageView', 'function'],
            ['createPostHog', 'function'],
            ['postHogMiddleware', 'function'],
            ['captureRequestError', 'function'],
            ['onRequestError', 'function'],
            ['createOnRequestError', 'function'],
            ['withPostHogProxy', 'function'],
            ['DEFAULT_INGEST_PATH', 'string'],
        ])('exposes %s as %s', (name, expectedType) => {
            expect(typeof asRecord(indexNode)[name]).toBe(expectedType)
        })

        it.each(['getPostHog', 'PostHogClientBoundary'])('omits %s', (name) => {
            expect(asRecord(indexNode)[name]).toBeUndefined()
        })

        it('re-exports the server-side guard wrapper for ClientPostHogProvider', () => {
            expect(indexNode.ClientPostHogProvider).toBe(ServerClientPostHogProvider)
        })
    })

    describe("@posthog/next → 'edge' → index.edge", () => {
        it.each([
            ['postHogMiddleware', 'function'],
            ['captureRequestError', 'function'],
            ['onRequestError', 'function'],
            ['createOnRequestError', 'function'],
            ['withPostHogProxy', 'function'],
            ['ClientPostHogProvider', 'function'],
            ['PostHogPageView', 'function'],
            ['DEFAULT_INGEST_PATH', 'string'],
        ])('exposes %s as %s', (name, expectedType) => {
            expect(typeof asRecord(indexEdge)[name]).toBe(expectedType)
        })

        it.each(['PostHogProvider', 'getPostHog', 'createPostHog', 'PostHogClientBoundary'])('omits %s', (name) => {
            expect(asRecord(indexEdge)[name]).toBeUndefined()
        })

        it('re-exports the server-side guard wrapper for ClientPostHogProvider', () => {
            expect(indexEdge.ClientPostHogProvider).toBe(ServerClientPostHogProvider)
        })
    })

    describe("@posthog/next → 'react-server' → index.react-server", () => {
        it.each([
            ['PostHogProvider', 'function'],
            ['ClientPostHogProvider', 'function'],
            ['PostHogPageView', 'function'],
            ['usePostHog', 'function'],
            ['useFeatureFlag', 'function'],
            ['useActiveFeatureFlags', 'function'],
            ['PostHogFeature', 'function'],
        ])('exposes %s as %s', (name, expectedType) => {
            expect(typeof asRecord(indexReactServer)[name]).toBe(expectedType)
        })

        it('omits PostHogClientBoundary', () => {
            expect(asRecord(indexReactServer)['PostHogClientBoundary']).toBeUndefined()
        })

        it('re-exports the server-side guard wrapper for ClientPostHogProvider', () => {
            expect(indexReactServer.ClientPostHogProvider).toBe(ServerClientPostHogProvider)
        })
    })
})
