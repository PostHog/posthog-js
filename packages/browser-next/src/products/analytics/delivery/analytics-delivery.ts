import type { Disposable } from '@posthog/browser-common'

import type {
    AnalyticsDelivery,
    AnalyticsDeliveryContext,
    AnalyticsDeliveryFactory,
    AnalyticsMessage,
} from '../analytics-internal'
import { Lane } from './lane'
import { addGlobalListener } from '../../../platform/events'
import { captureFailure } from '../admission/capture-summary'
import type { CaptureOutcome, CaptureSummary } from '../../../core/types'
import {
    attemptCaptureV1,
    CAPTURE_V1_MAX_ATTEMPTS,
    CAPTURE_V1_MAX_BATCH_EVENTS,
    CAPTURE_V1_TEARDOWN_BUDGET_BYTES,
    sendCaptureV1Batches,
    sendCaptureV1TeardownBatches,
    type CaptureV1BatchState,
} from './capture-v1'

const isOnline = (context: AnalyticsDeliveryContext): boolean => context.runtime[3]?.onLine !== false

const summarizeCapture = (
    messages: readonly AnalyticsMessage[],
    outcomes: Readonly<Record<string, CaptureOutcome>>
): CaptureSummary => {
    const results: Record<string, CaptureOutcome> = {}
    for (const [uuid, outcome] of Object.entries(outcomes)) {
        Object.defineProperty(results, uuid, {
            enumerable: true,
            value: Object.freeze({ ...outcome }),
        })
    }
    const persisted = messages.reduce((count, message) => {
        const result = Object.hasOwn(outcomes, message.uuid) ? outcomes[message.uuid]?.result : undefined
        return count + (result === 'ok' || result === 'warning' ? 1 : 0)
    }, 0)
    const submitted = messages.length
    const notPersisted = Math.max(0, submitted - persisted)
    return Object.freeze({
        submitted,
        notPersisted,
        allPersisted: notPersisted === 0,
        results: Object.freeze(results),
    })
}

const observeLifecycle = (
    context: AnalyticsDeliveryContext,
    setOnline: (online: boolean) => void,
    beforeTeardown?: () => void
): Disposable => {
    const teardownEvent = 'onpagehide' in globalThis ? 'pagehide' : 'unload'
    const unlisteners: Array<() => void> = []
    const invoke = (callback: () => void): void => {
        try {
            callback()
        } catch (error) {
            context.reportFailure(error)
        }
    }
    const register = (event: string, listener: EventListener): void => {
        const unlisten = addGlobalListener(event, listener)
        if (unlisten) unlisteners.push(unlisten)
    }
    register('online', () =>
        invoke(() => {
            setOnline(true)
            context.retryNow()
        })
    )
    register('offline', () =>
        invoke(() => {
            setOnline(false)
            context.pause()
        })
    )
    register(teardownEvent, () =>
        invoke(() => {
            if (context.canRetry()) {
                beforeTeardown?.()
                context.teardown(CAPTURE_V1_TEARDOWN_BUDGET_BYTES)
            }
        })
    )
    return {
        dispose: () => {
            for (const unlisten of unlisteners.splice(0)) unlisten()
        },
    }
}

/** Attaches delivery machinery to the analytics extension's existing event buffer. */
export const createAnalyticsDelivery: AnalyticsDeliveryFactory = (buffer, client, host, options, beforeTeardown) => {
    const lane = new Lane<AnalyticsMessage, CaptureV1BatchState>(
        buffer,
        (error) => host.reportFailure(error),
        () => host.onAvailable()
    )
    const context: AnalyticsDeliveryContext = {
        ...host,
        libraryVersion: client.library.version,
        retryNow: () => lane.retryNow(),
        pause: () => lane.pause(),
        teardown: (maxBytes) => lane.teardown(maxBytes),
    }
    let remoteConfigSubscription: Disposable | undefined
    let lifecycleSubscription: Disposable | undefined
    let compressionEnabled = false
    let online = true
    const immediateControllers = new Set<AbortController>()
    const dispose = (): Promise<void> => {
        const disposal = lane.dispose()
        compressionEnabled = false
        online = true
        for (const controller of immediateControllers) {
            controller.abort()
        }
        immediateControllers.clear()
        lifecycleSubscription?.dispose()
        lifecycleSubscription = undefined
        remoteConfigSubscription?.dispose()
        remoteConfigSubscription = undefined
        return disposal
    }
    remoteConfigSubscription = client.onRemoteConfig((result) => {
        compressionEnabled =
            result.ok &&
            Array.isArray(result.config.supportedCompression) &&
            result.config.supportedCompression.includes('gzip-js')
    })
    online = isOnline(context)
    lifecycleSubscription = observeLifecycle(
        context,
        (value) => {
            online = value
        },
        beforeTeardown
    )
    const delivery: AnalyticsDelivery<CaptureV1BatchState> = {
        batchSize: CAPTURE_V1_MAX_BATCH_EVENTS,
        flushAt: options.flushAt,
        flushInterval: options.flushInterval,
        maxAttempts: CAPTURE_V1_MAX_ATTEMPTS,
        canDeliver: () => !!context.runtime[2] && online && context.canRetry(),
        async deliver(events, delivery) {
            const canRetry = (): boolean => delivery.canContinue() && context.canRetry() && online
            if (!canRetry()) {
                return { retry: events, exhausted: true }
            }
            const result = await attemptCaptureV1(context.runtime, [...events], context.libraryVersion, {
                attempt: delivery.attempt,
                state: delivery.state,
                canRetry,
                compressionEnabled,
                ...(delivery.signal ? { signal: delivery.signal } : {}),
            })
            const retry = result.retryMessages
            const pausedOffline = !online && delivery.canContinue() && context.canRetry()
            const exhausted = pausedOffline ? undefined : result.exhausted
            const willRetry = retry.length > 0 && delivery.attempt < CAPTURE_V1_MAX_ATTEMPTS && !exhausted
            if (result.drops.length > 0) {
                context.reportFailure(result.error ?? new Error('Capture V1 dropped one or more events'))
            } else if (!pausedOffline && !willRetry && (result.error || result.statusCode >= 400 || retry.length > 0)) {
                context.reportFailure(
                    result.error ??
                        (result.statusCode >= 400
                            ? result.statusCode
                            : new Error('Capture V1 exhausted its retry budget'))
                )
            }
            return retry.length || result.deferred
                ? {
                      retry,
                      deferred: result.deferred,
                      delayMs: result.delayMs,
                      state: result.state,
                      exhausted,
                  }
                : undefined
        },
        async deliverImmediate(messages, immediateCanContinue) {
            const controller = typeof globalThis.AbortController === 'function' ? new AbortController() : undefined
            if (controller) immediateControllers.add(controller)
            try {
                const canRetry = (): boolean =>
                    !controller?.signal.aborted && (immediateCanContinue?.() ?? true) && context.canRetry() && online
                const result = await sendCaptureV1Batches(context.runtime, [...messages], context.libraryVersion, {
                    canRetry,
                    compressionEnabled,
                    ...(controller ? { signal: controller.signal } : {}),
                })
                const summary = summarizeCapture(messages, result.outcomes)
                if (result.terminalError !== undefined) {
                    return captureFailure(result.terminalError, summary)
                }
                return summary
            } finally {
                if (controller) {
                    immediateControllers.delete(controller)
                }
            }
        },
        teardown(events, maxBytes) {
            const result = sendCaptureV1TeardownBatches(context.runtime, [...events], context.libraryVersion, {
                maxBytes,
                budget: context.runtime[4],
                canContinue: context.canRetry,
                onError: context.reportFailure,
            })
            if (result.overflow.length) {
                context.reportWarning(
                    `Analytics teardown skipped ${result.overflow.length} event${result.overflow.length === 1 ? '' : 's'} outside the keepalive budget`
                )
            }
        },
    }
    lane.attach(delivery)
    return {
        flush: (immediate) => lane.flush(immediate),
        deliverImmediate: delivery.deliverImmediate,
        deliverUnload: (messages) => delivery.teardown?.(messages, CAPTURE_V1_TEARDOWN_BUDGET_BYTES),
        dispose,
    }
}
