export * from '../exports'

import { createModulerModifier } from '../extensions/error-tracking/modifiers/module.node'
import { addSourceContext } from '../extensions/error-tracking/modifiers/context-lines.node'
import { createBunDebugIdModifier } from '../extensions/error-tracking/modifiers/bun-debug-ids.node'
import { createRelativePathModifier } from '../extensions/error-tracking/modifiers/relative-path.node'
import { instrumentBunServe, noteAppCapture } from '../extensions/bun-serve'

import type { PostHogFetchBodyBytes } from '@posthog/core'
import { PostHogBackendClient, type RuntimeExceptionCapture } from '../client'
import { ErrorTracking as CoreErrorTracking } from '@posthog/core'
import type { SpanContextManager } from '@posthog/core'
import { PostHogContext } from '../extensions/context/context'
import { AsyncLocalStorageSpanContextManager } from '../extensions/context/span-context.node'
import type { CaptureCompressor } from '@posthog/core/capture-v1'
import { zlibCompressor } from '../compression.node'
import { gzipCompress } from '../gzip.node'
import { hostOsResourceAttributes } from '../host-os.node'

export class PostHog extends PostHogBackendClient {
  getLibraryId(): string {
    return 'posthog-node'
  }

  protected override compressPayload(payload: string): Promise<PostHogFetchBodyBytes | null> {
    return gzipCompress(payload, this.isDebug)
  }

  protected override captureCompressor(): CaptureCompressor {
    return zlibCompressor
  }

  protected initializeContext(): PostHogContext {
    return new PostHogContext()
  }

  protected override initializeSpanContextManager(): SpanContextManager {
    return new AsyncLocalStorageSpanContextManager()
  }

  protected override hostResourceAttributes(): Record<string, string> {
    return hostOsResourceAttributes()
  }

  override _startRuntimeExceptionCapture(): RuntimeExceptionCapture {
    return instrumentBunServe(this)
  }

  override _noteExplicitCapture(error: unknown): void {
    noteAppCapture(this, error)
  }

  protected override createErrorPropertiesBuilder(): CoreErrorTracking.ErrorPropertiesBuilder {
    return new CoreErrorTracking.ErrorPropertiesBuilder(
      [
        new CoreErrorTracking.EventCoercer(),
        new CoreErrorTracking.ErrorCoercer(),
        new CoreErrorTracking.ObjectCoercer(),
        new CoreErrorTracking.StringCoercer(),
        new CoreErrorTracking.PrimitiveCoercer(),
      ],
      CoreErrorTracking.createStackParser('node:javascript', CoreErrorTracking.nodeStackLineParser),
      [
        createModulerModifier(),
        (frames) => addSourceContext(frames, undefined, this._logger),
        // Reads bundle files by their absolute paths, so it runs before the relative path modifier.
        ...(process.versions?.bun ? [createBunDebugIdModifier()] : []),
        createRelativePathModifier(),
      ]
    )
  }
}
