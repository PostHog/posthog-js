import type { IPostHog } from 'posthog-node'
import type { PostHogContextSpanProcessor } from 'posthog-node/otel'
import type { CreatePostHogConfig } from './server/createPostHog.js'
import { resolvePostHogRequest } from './server/requestScope.js'
import { createSpanProcessorFactory, runWithResolvedSpanContext } from './server/spanContext.js'
import { getProjectTokenOption } from './shared/config.js'

export interface PostHogSpanContext {
    /** Add this processor to the application's existing Node.js tracer provider before it handles requests. */
    createContextSpanProcessor(): Promise<PostHogContextSpanProcessor>
    /**
     * Scope Node.js App Router work. Context stays active for work the callback starts, including after it settles or throws.
     * Earlier server spans are enriched only through parent links observed by the processor;
     * a sampler-dropped intermediate span breaks that chain. New recording child spans still receive context.
     */
    withPostHogContext<T>(work: (posthog: IPostHog) => T | Promise<T>): Promise<T>
}

/** Reuse the same configuration as createPostHog; this entry point requires the Node.js runtime and OpenTelemetry. */
export function createPostHogSpanContext(config: CreatePostHogConfig = {}): PostHogSpanContext {
    const projectToken = getProjectTokenOption(config)
    const createContextSpanProcessor = createSpanProcessorFactory(projectToken, config.options)

    return {
        createContextSpanProcessor,
        async withPostHogContext(work) {
            const resolved = await resolvePostHogRequest(
                projectToken,
                config.options,
                config.getDistinctId,
                config.consent,
                'createPostHogSpanContext'
            )
            return runWithResolvedSpanContext(resolved, work)
        },
    }
}
