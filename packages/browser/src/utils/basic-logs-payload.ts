import { CONSOLE_SCOPE_NAME, CONSOLE_SERVICE_NAME, type BrowserLogsConfig } from '@posthog/browser-common/logs-config'
import { jsonStringify } from '@posthog/browser-common/utils/request-utils'
import { navigator } from '@posthog/browser-common/utils/globals'
import { detectOS, isArray, isBoolean, isNullish, isNumber, isObject } from '@posthog/core'
import type { CaptureLogOptions, LogSdkContext, OtlpAnyValue, OtlpKeyValue, OtlpLogsPayload } from '../types'

/** A log waiting for `logs-client.js`, with the state it was captured in. */
export interface PendingLog {
    options: CaptureLogOptions
    context: LogSdkContext
    occurredAtMs: number
}

const SEVERITY_NUMBERS: Record<string, number> = { trace: 1, debug: 5, info: 9, warn: 13, error: 17, fatal: 21 }

// Copies nested values through JSON, so later changes by the caller don't reach a waiting log. Never throws:
// this runs inside the caller's `captureLog()`.
const snapshotAttributes = (attributes: Record<string, any> | undefined): Record<string, any> => {
    const copy: Record<string, any> = {}
    let keys: string[] = []
    try {
        keys = Object.keys(attributes || {})
    } catch {
        // A revoked proxy.
    }
    for (const key of keys) {
        try {
            const value = attributes![key]
            copy[key] = isObject(value) || isArray(value) ? JSON.parse(jsonStringify(value)) : value
        } catch {
            // A function, or a getter that throws.
            copy[key] = '[Unserializable]'
        }
    }
    return copy
}

export const snapshotLogOptions = (options: CaptureLogOptions): CaptureLogOptions => ({
    ...options,
    attributes: snapshotAttributes(options.attributes),
})

const toAnyValue = (value: any): OtlpAnyValue => {
    if (isBoolean(value)) {
        return { boolValue: value }
    }
    if (isNumber(value) && isFinite(value)) {
        return Number.isSafeInteger(value) ? { intValue: String(value) } : { doubleValue: value }
    }
    if (isArray(value)) {
        return { arrayValue: { values: value.filter((item) => !isNullish(item)).map(toAnyValue) } }
    }
    return isObject(value)
        ? { kvlistValue: { values: toKeyValues(value) } }
        : { stringValue: toWellFormed(String(value)) }
}

const toKeyValues = (attributes: Record<string, any>): OtlpKeyValue[] =>
    Object.keys(attributes)
        .filter((key) => key && !isNullish(attributes[key]))
        .map((key) => ({ key: toWellFormed(key), value: toAnyValue(attributes[key]) }))

/**
 * Builds the request for logs that are sent without `logs-client.js`. It covers what JSON can hold, which is
 * what `snapshotLogOptions` leaves; core's encoder, with its limits and markers, is most of the size that
 * `logs-client.js` takes out of the main bundle. `basic-logs-payload.test.ts` checks the two against each other.
 */
export const buildBasicLogsPayload = (
    logs: PendingLog[],
    isConsole: boolean,
    config: BrowserLogsConfig | undefined,
    library: { name: string; version: string }
): OtlpLogsPayload => {
    const [osName, osVersion] = detectOS(navigator?.userAgent || '')
    return {
        resourceLogs: [
            {
                resource: {
                    attributes: toKeyValues({
                        'os.name': osName === 'Mac OS X' ? 'macOS' : osName || undefined,
                        'os.version': osVersion || undefined,
                        'service.name': config?.serviceName || (isConsole ? CONSOLE_SERVICE_NAME : 'unknown_service'),
                        'service.version': config?.serviceVersion,
                        'deployment.environment': config?.environment,
                        ...snapshotAttributes(config?.resourceAttributes),
                        'telemetry.sdk.name': library.name,
                        'telemetry.sdk.version': library.version,
                    }),
                },
                scopeLogs: [
                    {
                        scope: { name: isConsole ? CONSOLE_SCOPE_NAME : library.name, version: library.version },
                        // The rate cap itself is in logs-client.js. Without it, keep what one window allows.
                        logRecords: logs
                            .slice(0, isConsole ? undefined : config?.maxLogsPerInterval)
                            .map(({ options, context, occurredAtMs }) => {
                                const level = SEVERITY_NUMBERS[options.level!] ? options.level! : 'info'
                                const time = occurredAtMs + '000000'
                                return {
                                    timeUnixNano: time,
                                    observedTimeUnixNano: time,
                                    severityNumber: SEVERITY_NUMBERS[level],
                                    severityText: level.toUpperCase() as any,
                                    body: { stringValue: toWellFormed(String(options.body)) },
                                    attributes: toKeyValues({
                                        posthogDistinctId: context.distinctId,
                                        sessionId: context.sessionId,
                                        'window.id': context.windowId,
                                        sessionStartTimestamp: toText(context.sessionStartTimestamp),
                                        lastActivityTimestamp: toText(context.lastActivityTimestamp),
                                        'url.full': context.currentUrl,
                                        feature_flags: context.activeFeatureFlags,
                                        ...options.attributes,
                                    }),
                                    traceId: options.trace_id || undefined,
                                    spanId: options.span_id || undefined,
                                    flags: options.trace_flags,
                                }
                            }),
                    },
                ],
            },
        ],
    }
}

const toText = (value: number | undefined): string | undefined => (isNullish(value) ? undefined : String(value))

// An unpaired surrogate makes the server refuse the whole request. Browsers without this method are rare.
const toWellFormed = (value: string): string => (value as any).toWellFormed?.() ?? value
