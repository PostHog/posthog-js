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
import { getClientPostHog as BrowserGetClientPostHog } from '../src/client/getClientPostHog'
import { getClientPostHog as ServerGetClientPostHog } from '../src/server/getClientPostHog.server'

const asRecord = (mod: unknown) => mod as Record<string, unknown>

describe('server barrels (default / edge / react-server exports conditions)', () => {
    describe("@posthog/next/pages → 'default' / 'react-server' → pages", () => {
        it.each([
            ['PostHogProvider', 'function'],
            ['PostHogPageView', 'function'],
            ['getClientPostHog', 'function'],
            ['createPostHog', 'function'],
            ['postHogMiddleware', 'function'],
            ['DEFAULT_INGEST_PATH', 'string'],
        ])('exposes %s as %s', (name, expectedType) => {
            expect(typeof asRecord(pagesNode)[name]).toBe(expectedType)
        })

        it.each(['getServerSidePostHog', 'getPostHog'])('omits the removed bare getter %s', (name) => {
            expect(asRecord(pagesNode)[name]).toBeUndefined()
        })

        it('re-exports the SSR-safe client getter for getClientPostHog', () => {
            expect(pagesNode.getClientPostHog).toBe(BrowserGetClientPostHog)
            expect(pagesNode.getClientPostHog()).toBeUndefined()
        })
    })

    describe("@posthog/next/pages → 'edge' → pages.edge", () => {
        it.each([
            ['PostHogProvider', 'function'],
            ['postHogMiddleware', 'function'],
            ['PostHogPageView', 'function'],
            ['getClientPostHog', 'function'],
            ['DEFAULT_INGEST_PATH', 'string'],
        ])('exposes %s as %s', (name, expectedType) => {
            expect(typeof asRecord(pagesEdge)[name]).toBe(expectedType)
        })

        it.each(['getServerSidePostHog', 'getPostHog', 'createPostHog'])('omits %s', (name) => {
            expect(asRecord(pagesEdge)[name]).toBeUndefined()
        })

        it('re-exports the server stub for getClientPostHog', () => {
            expect(pagesEdge.getClientPostHog).toBe(ServerGetClientPostHog)
            expect(pagesEdge.getClientPostHog()).toBeUndefined()
        })
    })

    describe("@posthog/next → 'default' → index", () => {
        it.each([
            ['PostHogProvider', 'function'],
            ['PostHogPageView', 'function'],
            ['getClientPostHog', 'function'],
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

        it('omits the removed bare getter getPostHog', () => {
            expect(asRecord(indexNode)['getPostHog']).toBeUndefined()
        })

        it('re-exports the server stub for getClientPostHog', () => {
            expect(indexNode.getClientPostHog).toBe(ServerGetClientPostHog)
            expect(indexNode.getClientPostHog()).toBeUndefined()
        })
    })

    describe("@posthog/next → 'edge' → index.edge", () => {
        it.each([
            ['postHogMiddleware', 'function'],
            ['captureRequestError', 'function'],
            ['onRequestError', 'function'],
            ['createOnRequestError', 'function'],
            ['withPostHogProxy', 'function'],
            ['PostHogPageView', 'function'],
            ['getClientPostHog', 'function'],
            ['DEFAULT_INGEST_PATH', 'string'],
        ])('exposes %s as %s', (name, expectedType) => {
            expect(typeof asRecord(indexEdge)[name]).toBe(expectedType)
        })

        it.each(['PostHogProvider', 'getPostHog', 'createPostHog'])('omits %s', (name) => {
            expect(asRecord(indexEdge)[name]).toBeUndefined()
        })

        it('re-exports the server stub for getClientPostHog', () => {
            expect(indexEdge.getClientPostHog).toBe(ServerGetClientPostHog)
            expect(indexEdge.getClientPostHog()).toBeUndefined()
        })
    })

    describe("@posthog/next → 'react-server' → index.react-server", () => {
        it.each([
            ['PostHogProvider', 'function'],
            ['PostHogPageView', 'function'],
            ['getClientPostHog', 'function'],
            ['usePostHog', 'function'],
            ['useFeatureFlag', 'function'],
            ['useActiveFeatureFlags', 'function'],
            ['PostHogFeature', 'function'],
        ])('exposes %s as %s', (name, expectedType) => {
            expect(typeof asRecord(indexReactServer)[name]).toBe(expectedType)
        })

        it('re-exports the server stub for getClientPostHog', () => {
            expect(indexReactServer.getClientPostHog).toBe(ServerGetClientPostHog)
            expect(indexReactServer.getClientPostHog()).toBeUndefined()
        })
    })
})
