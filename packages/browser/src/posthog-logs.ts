import { PostHogLogs as SharedLogs } from '@posthog/browser-common/logs'
import type { ConsoleLogsLoader } from '@posthog/browser-common/logs-types'
import { createLogger } from '@posthog/browser-common/utils/logger'
import { MASKED, maskQueryParams, PERSONAL_DATA_URL_PARAMS } from '@posthog/browser-common/utils/url-masking'
import { isFunction, isNullish, stripUrlHash } from '@posthog/core'
import type { LogSdkContext } from './types'
import type { PostHog } from './posthog-core'
import { LOAD_EXT_NOT_FOUND, LOGS_CAPTURE_ENABLED_SERVER_SIDE } from './constants'
import { LogsExtension } from './extension-tokens'
import { assignableWindow } from './utils/globals'
import { getExtensionLoader } from './utils/extension-loader'

export { RECORDER_MAX_AGE_MS } from '@posthog/browser-common/logs'

/** Legacy configuration, log context, and console script loading. */
export class PostHogLogs extends SharedLogs {
    override readonly name = LogsExtension

    constructor(private readonly _instance: PostHog) {
        super(
            {
                get: () => _instance?.config?.logs,
                captureHintKey: LOGS_CAPTURE_ENABLED_SERVER_SIDE,
                get remoteConfigWillArrive() {
                    return (
                        !_instance._shouldDisableFlags?.() ||
                        !!assignableWindow._POSTHOG_REMOTE_CONFIG?.[_instance.config.token]?.config
                    )
                },
            },
            () => getSdkContext(_instance)
        )
        // Reset the breaker before application reconnect handlers can capture new logs.
        this._listenForReconnect()
    }

    protected override get _isRequestReady(): boolean {
        return this._instance.__loaded
    }

    protected override _isConsentBlocked(): boolean {
        if (isFunction(this._instance?._canFlushQueue)) {
            return !this._instance._canFlushQueue()
        }
        return super._isConsentBlocked()
    }

    protected override _reconcileConsentBeforeCapture(): void {
        this._instance?._reconcileConsentBeforeCapture?.()
    }

    protected override _getConsoleLoader(): ConsoleLogsLoader | undefined {
        const logger = createLogger('[logs]')
        const phExtensions = assignableWindow?.__PosthogExtensions__
        if (!phExtensions) {
            logger.error('PostHog Extensions not found.')
            return undefined
        }
        const loadExternalDependency = getExtensionLoader(this._instance)
        if (!loadExternalDependency) {
            logger.error(LOAD_EXT_NOT_FOUND)
            return undefined
        }
        return (callback) => {
            loadExternalDependency(this._instance, 'logs', (error) => {
                const logsExtension = phExtensions.logs
                callback(
                    error,
                    logsExtension?.initializeLogs
                        ? {
                              initialize: (client) => logsExtension.initializeLogs!(client),
                              replay: (client, entries) => logsExtension.replayConsoleBuffer?.(client, entries),
                          }
                        : undefined
                )
            })
        }
    }
}

function getSdkContext(instance: PostHog): LogSdkContext {
    const context: LogSdkContext = {}
    context.distinctId = instance.get_distinct_id()
    if (instance.sessionManager) {
        const { sessionId, windowId, sessionStartTimestamp, lastActivityTimestamp } =
            instance.sessionManager.checkAndGetSessionAndWindowId(true)
        context.sessionId = sessionId
        context.windowId = windowId
        if (!isNullish(sessionStartTimestamp)) context.sessionStartTimestamp = sessionStartTimestamp
        if (!isNullish(lastActivityTimestamp)) context.lastActivityTimestamp = lastActivityTimestamp
    }
    const href = assignableWindow?.location?.href
    if (href) {
        const {
            disable_capture_url_hashes: disableCaptureUrlHashes,
            mask_personal_data_properties: maskPersonalDataProperties,
            custom_personal_data_properties: customPersonalDataProperties,
        } = instance.config
        const paramsToMask = maskPersonalDataProperties
            ? [...PERSONAL_DATA_URL_PARAMS, ...(customPersonalDataProperties || [])]
            : []
        context.currentUrl = maskQueryParams(disableCaptureUrlHashes ? stripUrlHash(href) : href, paramsToMask, MASKED)
    }
    if (instance.featureFlags) {
        const flags = instance.featureFlags.getFlags()
        if (flags && flags.length > 0) context.activeFeatureFlags = flags
    }
    return context
}
