import * as nextCache from 'next/cache.js'

type NextCacheExports = typeof nextCache & { io?: () => Promise<void> }

/**
 * Marks the work that follows as request-time I/O for Next.js Cache Components.
 *
 * Flag evaluation and capture read `Date.now()`. When Next.js prerenders a route
 * with runtime data (Partial Prefetching), it reports every such read made before
 * a dynamic boundary. `io()` (Next.js 16.3+) creates that boundary. It resolves
 * immediately during a real request and inside `"use cache"` scopes. On versions
 * without `io()` this resolves immediately.
 */
export async function awaitRequestIO(): Promise<void> {
    await (nextCache as NextCacheExports).io?.()
}
