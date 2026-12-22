import { PostHogLogs as SharedLogs } from '@posthog/browser-common/logs'
import { LOGS_CAPTURE_ENABLED_SERVER_SIDE } from '../constants'
import type { CaptureLogOptions, LogSdkContext } from '../types'
import type { LazyLoadedLogsInterface, LogsClientHost } from '../utils/globals'

/**
 * The queue and transport behind `posthog.logs`, loaded from `logs-client.js`. `setup()` is never called:
 * the core keeps the console recorder, remote config and the `online` listener, which must run before this loads.
 */
export class LogsClient extends SharedLogs implements LazyLoadedLogsInterface {
    constructor(private readonly _host: LogsClientHost) {
        // Only the console recorder, which the core keeps, reads the hint fields.
        super(
            {
                get: _host.getConfig,
                captureHintKey: LOGS_CAPTURE_ENABLED_SERVER_SIDE,
                remoteConfigWillArrive: false,
            },
            _host.getSdkContext
        )
        this._client = _host.client
        this._logger = _host.logger
    }

    protected override get _isRequestReady(): boolean {
        return this._host.isRequestReady()
    }

    protected override _listenForReconnect(): void {}

    capture(
        options: CaptureLogOptions,
        isConsole: boolean,
        capturedAt?: { context?: LogSdkContext; occurredAtMs?: number }
    ): void {
        if (!this._disposed) {
            const core = isConsole ? this._getConsoleCore() : this._getCore()
            core.captureLog(options, { ...capturedAt, filtered: true })
        }
    }

    clearConsole(): void {
        this._onOptOut()
    }

    onReconnect(): void {
        this._onReconnect()
    }
}
