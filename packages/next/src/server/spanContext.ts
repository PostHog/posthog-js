import type { IPostHog, PostHogOptions } from 'posthog-node'
import { PostHogContextSpanProcessor, enrichCurrentSpan } from 'posthog-node/otel'
import {
    createOptedOutPostHogProxy,
    getConfiguredPostHogClient,
    guardSingletonMutators,
    type ResolvedPostHogRequest,
} from './getPostHog.js'

export function createSpanProcessorFactory(
    projectToken?: string,
    options?: Partial<PostHogOptions>,
    callerLabel = 'createPostHogSpanContext'
): () => Promise<PostHogContextSpanProcessor> {
    let pendingProcessor: Promise<PostHogContextSpanProcessor> | undefined

    return async () => {
        if (!pendingProcessor) {
            const pending = getConfiguredPostHogClient(projectToken, options, callerLabel).then(
                ({ client }) => new PostHogContextSpanProcessor(client)
            )
            pendingProcessor = pending
            try {
                return await pending
            } catch (error) {
                if (pendingProcessor === pending) {
                    pendingProcessor = undefined
                }
                throw error
            }
        }
        return pendingProcessor
    }
}

export function runWithResolvedSpanContext<T>(
    resolved: ResolvedPostHogRequest,
    work: (posthog: IPostHog) => T | Promise<T>
): Promise<T> {
    const { client, contextData, optedOut } = resolved
    return client.withContext(
        contextData ?? {},
        async () => {
            if (contextData) {
                enrichCurrentSpan(client)
            }
            return await work(optedOut ? createOptedOutPostHogProxy(client) : guardSingletonMutators(client))
        },
        { fresh: true }
    )
}
