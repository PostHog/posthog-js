import { LogsCapture } from '@posthog/browser-common/logs-capture'
import { DEFAULT_FLUSH_INTERVAL_MS } from '@posthog/browser-common/logs-config'
import type { ConsoleLogsLoader } from '@posthog/browser-common/logs-types'
import { createLogger } from '@posthog/browser-common/utils/logger'
import { isNullish, runLogBeforeSend, stripUrlHash } from '@posthog/core'
import type { CaptureLogOptions, LogSdkContext } from './types'
import type { PostHog } from './posthog-core'
import { LOAD_EXT_NOT_FOUND, LOGS_CAPTURE_ENABLED_SERVER_SIDE } from './constants'
import { LogsExtension } from './extension-tokens'
import { assignableWindow, LazyLoadedLogsInterface, navigator } from './utils/globals'
import { getExtensionLoader } from './utils/extension-loader'
import { buildBasicLogsPayload, snapshotLogOptions, type PendingLog } from './utils/basic-logs-payload'

export { RECORDER_MAX_AGE_MS } from '@posthog/browser-common/logs-capture'

// Per stream: explicit logs and console records are capped separately, so a noisy console can't displace the former.
const MAX_PENDING_LOGS = 1000

/**
 * The `posthog.logs` extension. Consent and `beforeSend` are applied here when a log is captured; the queue
 * behind it (rate cap, OTLP building, batching, retries) loads from `logs-client.js` on first use. Logs captured
 * before it arrives wait in a capped list. If the page closes first, or the script can't load, they are sent
 * from here in one request, without retries.
 */
export class PostHogLogs extends LogsCapture {
    override readonly name = LogsExtension

    private _logsClient: LazyLoadedLogsInterface | undefined
    private _clientLoad: Promise<void> | undefined
    private _clientUnavailable = false
    private _pending: PendingLog[] = []
    private _pendingConsole: PendingLog[] = []
    private _warnedPendingFull = false
    private _sendPendingTimer: ReturnType<typeof setTimeout> | undefined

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
            // Console capture nearly always records something, so don't wait for the first record.
            if (this._client?.canCapture) {
                this._loadLogsClient()
            }
        }
    }

    captureLog(options: CaptureLogOptions): void {
        this._capture(options, false)
    }

    // Console auto-capture (the lazy `logs` chunk) calls this and `captureBufferedConsoleLog` by name, so both
    // stay unmangled. The latter replays calls the recorder buffered, with the state of the console call.
    /** @internal */
    captureConsoleLog(options: CaptureLogOptions): void {
        this._capture(options, true)
    }

    /** @internal */
    captureBufferedConsoleLog(options: CaptureLogOptions, context: LogSdkContext, occurredAtMs: number): void {
        this._capture(options, true, context, occurredAtMs)
    }

    // An explicit transport must send synchronously (it is used while the page unloads), so logs still
    // waiting for logs-client.js are sent from here instead.
    flushLogs(transport?: 'XHR' | 'fetch' | 'sendBeacon'): void {
        if (this._logsClient) {
            this._logsClient.flushLogs(transport)
        } else if (transport) {
            void this._sendPending(transport)
        } else {
            void this.flush()
        }
    }

    /** Sends the queued logs. Before `logs-client.js` loads, this waits for it. */
    async flush(): Promise<void> {
        if (!this._logsClient) {
            await this._clientLoad
        }
        if (this._logsClient) {
            await this._logsClient.flush()
        } else if (this._clientUnavailable) {
            await this._sendPending()
        }
    }

    override reset(): void {
        super.reset()
        this._clearPending()
        this._logsClient?.reset()
    }

    override dispose(): void {
        super.dispose()
        this._clearPending()
        this._logsClient?.dispose()
    }

    /**
     * Drops everything not handed to `logs-client.js` yet, which would otherwise be loaded and sent to after the
     * opt-out, and queued console records. Explicit logs it already queued were captured while consent stood and
     * are still sent, the same as events queued before an opt-out.
     *
     * @internal
     */
    override _onOptOut(): void {
        super._onOptOut()
        this._clearPending()
        this._logsClient?.clearConsole()
    }

    protected override _onReconnect(): void {
        if (this._logsClient) {
            this._logsClient.onReconnect()
        } else if (this._clientUnavailable) {
            void this._sendPending()
        }
    }

    private _capture(
        options: CaptureLogOptions,
        isConsole: boolean,
        context?: LogSdkContext,
        occurredAtMs?: number
    ): void {
        if (!this._client?.canCapture || !options?.body) {
            return
        }
        const logsClient = this._getLogsClient()
        const pending = isConsole ? this._pendingConsole : this._pending
        if (!logsClient && pending.length >= MAX_PENDING_LOGS) {
            if (!this._warnedPendingFull) {
                this._warnedPendingFull = true
                this._logger.warn(`Dropping logs: ${MAX_PENDING_LOGS} are already waiting to be sent`)
            }
            return
        }
        const filtered = runLogBeforeSend(options, this._configSource.get()?.beforeSend, this._logger)
        if (!filtered) {
            return
        }
        if (logsClient) {
            this._handOver(logsClient, filtered, isConsole, { context, occurredAtMs })
            return
        }
        pending.push({
            options: snapshotLogOptions(filtered),
            context: context ?? this._getSdkContext(),
            occurredAtMs: occurredAtMs ?? Date.now(),
        })
        if (!this._clientUnavailable) {
            this._loadLogsClient()
        } else if (!this._sendPendingTimer) {
            this._sendPendingTimer = setTimeout(() => {
                this._sendPendingTimer = undefined
                void this._sendPending()
            }, this._configSource.get()?.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS)
        }
    }

    private _getLogsClient(): LazyLoadedLogsInterface | undefined {
        const createClient = assignableWindow.__PosthogExtensions__?.logsClient?.createClient
        if (!this._logsClient && !this._clientUnavailable && this._client && createClient) {
            try {
                this._logsClient = createClient({
                    client: this._client,
                    logger: this._logger,
                    getConfig: () => this._configSource.get(),
                    getSdkContext: this._getSdkContext,
                    isRequestReady: () => this._instance.__loaded,
                })
            } catch (e) {
                this._useFallback(e)
                return undefined
            }
            // Whoever registers logs-client.js first, waiting logs are queued before any newer one.
            const logsClient = this._logsClient
            const pending = this._pending
            const pendingConsole = this._pendingConsole
            this._clearPending()
            pending.forEach((log) => this._handOver(logsClient, log.options, false, log))
            pendingConsole.forEach((log) => this._handOver(logsClient, log.options, true, log))
        }
        return this._logsClient
    }

    // logs-client.js can be another version than this bundle. A log it fails on must not reach the caller or cost
    // the logs after it.
    private _handOver(
        logsClient: LazyLoadedLogsInterface,
        options: CaptureLogOptions,
        isConsole: boolean,
        capturedAt: { context?: LogSdkContext; occurredAtMs?: number }
    ): void {
        try {
            logsClient.capture(options, isConsole, capturedAt)
        } catch (e) {
            this._logger.error('Failed to capture log', e)
        }
    }

    private _loadLogsClient(): void {
        if (this._clientLoad || this._getLogsClient()) {
            return
        }
        // oxlint-disable-next-line compat/compat
        this._clientLoad = new Promise((resolve) => {
            const onLoaded = (error?: unknown) => {
                try {
                    if (!this._getLogsClient() && this._client && !this._clientUnavailable) {
                        this._useFallback(error)
                    }
                } finally {
                    resolve()
                }
            }
            const loadExternalDependency = this._instance.config.disable_external_dependency_loading
                ? undefined
                : getExtensionLoader(this._instance)
            if (!loadExternalDependency) {
                onLoaded('this build cannot load it')
                return
            }
            try {
                loadExternalDependency(this._instance, 'logs-client', onLoaded)
            } catch (e) {
                onLoaded(e)
            }
        })
    }

    private _useFallback(error: unknown): void {
        this._clientUnavailable = true
        this._logger.warn('logs-client.js is not available, so logs that fail to send are not retried:', error)
        void this._sendPending()
    }

    private _clearPending(): void {
        this._pending = []
        this._pendingConsole = []
        clearTimeout(this._sendPendingTimer)
        this._sendPendingTimer = undefined
    }

    private async _sendPending(transport?: 'XHR' | 'fetch' | 'sendBeacon'): Promise<void> {
        const client = this._client
        // Nothing here retries, so logs wait for the reconnect while the browser is offline.
        if (!client || (!transport && navigator?.onLine === false)) {
            return
        }
        const streams = [this._pending, this._pendingConsole]
        this._clearPending()
        // Both are sent before the first await, because the page may be unloading.
        const requests = streams.map((logs, index) =>
            logs.length
                ? client.sendRequest('/i/v1/logs', {
                      method: 'POST',
                      query: { token: client.projectToken },
                      body: buildBasicLogsPayload(logs, index > 0, this._configSource.get(), client.library),
                      compression: 'best-available',
                      ...(transport && { transport }),
                      timeoutMs: 60_000,
                  })
                : undefined
        )
        for (const request of requests) {
            try {
                await request
            } catch (e) {
                this._logger.error('PostHog logs flush failed:', e)
            }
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
    if (assignableWindow?.location?.href) {
        context.currentUrl = instance.config.disable_capture_url_hashes
            ? stripUrlHash(assignableWindow.location.href)
            : assignableWindow.location.href
    }
    if (instance.featureFlags) {
        const flags = instance.featureFlags.getFlags()
        if (flags && flags.length > 0) context.activeFeatureFlags = flags
    }
    return context
}
