export * from '../exports'

import { createModulerModifier } from '../extensions/error-tracking/modifiers/module.node'
import { addSourceContext } from '../extensions/error-tracking/modifiers/context-lines.node'
import { createRelativePathModifier } from '../extensions/error-tracking/modifiers/relative-path.node'

import type { PostHogFetchBodyBytes } from '@posthog/core'
import { PostHogBackendClient } from '../client'
import { ErrorTracking as CoreErrorTracking } from '@posthog/core'
import type { SpanContextManager } from '@posthog/core'
import { PostHogContext } from '../extensions/context/context'
import { AsyncLocalStorageSpanContextManager } from '../extensions/context/span-context.node'
import type { CaptureCompressor } from '@posthog/core/capture-v1'
import { zlibCompressor } from '../compression.node'
import { gzipCompress } from '../gzip.node'
import { hostOsResourceAttributes } from '../host-os.node'
import { registerExitFlush, unregisterExitFlush } from '../flush-on-exit.node'

// Bounds how long an unreachable or retrying endpoint can hold up a natural exit. Matches posthog-dotnet.
const EXIT_SHUTDOWN_TIMEOUT_MS = 5000

export class PostHog extends PostHogBackendClient {
  protected override registerExitFlush(): void {
    try {
      registerExitFlush(this, () => {
        this.shutdown(EXIT_SHUTDOWN_TIMEOUT_MS).catch((error) => {
          this._logger.error('Failed to send queued events before exit:', error)
        })
      })
    } catch (error) {
      this._logger.error('Failed to register the flush on exit:', error)
    }
  }

  override async _shutdown(shutdownTimeoutMs?: number): Promise<void> {
    try {
      unregisterExitFlush(this)
    } catch {
      // The hook only sends what shutdown sends anyway.
    }
    return super._shutdown(shutdownTimeoutMs)
  }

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
        createRelativePathModifier(),
      ]
    )
  }
}
