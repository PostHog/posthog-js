import { PostHog } from 'posthog-node'
import type { PostHogOptions } from 'posthog-node'
import { getOrCreatePostHogClient } from './clientCache.js'

const EDGE_INITIALIZER_HINT =
    'Pass consistent serverOptions to createOnRequestError and withPostHogProxy in the Edge runtime (createRegister is a no-op in Edge).'

const cache = new Map<string, Promise<PostHog> | PostHog>()

export async function getOrCreateEdgeClient(projectToken: string, options?: Partial<PostHogOptions>): Promise<PostHog> {
    return getOrCreatePostHogClient(cache, PostHog, projectToken, options, {
        initializerHint: EDGE_INITIALIZER_HINT,
    })
}
