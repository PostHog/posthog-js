import type { CaptureLogOptions, Logger } from '@posthog/types'
import type { RemoteConfigResult } from './types/remote-config'
import type { LogSdkContext } from '@posthog/core'
import { isNullish } from '@posthog/core'
import type { Client, DeepReadonly } from './client'
import type { Disposable } from './disposable'
import type { Extension } from './extension'
import type { ConsoleLogsLoader } from './logs-types'
import { continueWith } from './utils/promise-utils'
import { addEventListener } from './utils/general-utils'
import { createLogger } from './utils/logger'
import { DEFAULT_MAX_BUFFER_SIZE, type LogsConfigSource } from './logs-config'
import { BUFFERED_CONSOLE_LEVELS } from './logs-types'
import type { BufferedConsoleEntry, BufferedConsoleLevel } from './logs-types'
import { patch } from './utils/patch'
import { originalConsoleMethod } from './utils/console-original'

// Backstop for a page where remote config or the logs script never settles the
// question: the buffer holds live references to console arguments, so it is
// released after this long regardless.
export const RECORDER_MAX_AGE_MS = 30000

/**
 * The part of the logs extension that has to run from page start: the public capture API, the console
 * recorder and loading console capture. What queues and sends the records is up to the subclass, so a
 * host can load that later.
 */
export abstract class LogsCapture implements Extension {
    readonly name: string = 'logs'
    private _isLogsEnabled: boolean = false
    private _isLoaded: boolean = false
    private _isLoading: boolean = false
    protected _logger: Client['logger'] = createLogger('[logs]')
    private _capture_logger: Logger | undefined
    private _consoleLogsDispose: (() => void) | undefined
    protected _client: Client | undefined
    private _setupStarted = false
    private _remoteConfigSubscription: Disposable | undefined
    protected _disposed = false

    // Console recorder: `console` is patched and the buffer fills until either the logs
    // script takes it over (`_takeConsoleBuffer`) or something drops it
    // (`_stopConsoleRecorder`).
    private _consoleBuffer: BufferedConsoleEntry[] = []
    private _consoleRecorderUnpatchers: (() => void)[] = []
    private _isRecordingConsole = false
    private _consoleRecorderTimeout: ReturnType<typeof setTimeout> | undefined
    // Mirrors the entrypoint's own guard. Snapshotting the SDK context reaches into
    // session, persistence and feature flags; anything on that path that writes
    // through the global `console` would re-enter the recorder while the outer entry
    // is still being built. `logger._log` escapes via `__rrweb_original__`;
    // `logger.critical` writes straight to the global `console`.
    private _isRecordingConsoleEntry = false

    private _window: (Window & typeof globalThis) | undefined
    private _listeningForReconnect = false

    constructor(
        protected readonly _configSource: LogsConfigSource,
        /** Reads host SDK metadata at capture time, including while console calls are buffered. */
        protected readonly _getSdkContext: () => LogSdkContext
    ) {
        this._isLogsEnabled = !!_configSource.get()?.captureConsoleLogs
    }

    abstract captureLog(options: CaptureLogOptions): void

    protected abstract _onReconnect(): void

    protected _getConsoleLoader(): ConsoleLogsLoader | undefined {
        return undefined
    }

    protected _listenForReconnect(): void {
        if (this._listeningForReconnect) return
        try {
            this._window = typeof window === 'undefined' ? undefined : window
        } catch {
            this._window = undefined
        }
        if (this._window) {
            addEventListener(this._window, 'online', this._onOnline)
            this._listeningForReconnect = true
        }
    }

    private _onOnline = (): void => {
        if (!this._disposed) {
            this._onReconnect()
        }
    }

    setup(client: Client): void | Promise<void> {
        if (this._disposed || this._setupStarted) {
            return
        }
        this._setupStarted = true
        this._client = client
        this._logger = client.logger.createLogger('[logs]')
        return continueWith(client.kv.initialize(), () => {
            if (!this._disposed) this._finishSetup(client)
        })
    }

    private _finishSetup(client: Client): void {
        this._listenForReconnect()
        // Non-slim bundles build this extension in the `PostHog` constructor, while
        // `config` is still the defaults, so the opt-in is re-read here.
        if (this._configSource.get()?.captureConsoleLogs) {
            this._isLogsEnabled = true
        }
        // Both routes to console capture have a window before the logs script can run,
        // so both get a recorder. Local config is the caller's own opt-in for this page
        // load; a persisted `true` is only a hint remote config may since have withdrawn.
        // Neither emits anything here. Started before subscribing, because a replayed
        // config calls back synchronously.
        if (
            this._isLogsEnabled ||
            (this._configSource.remoteConfigWillArrive && client.kv.get(this._configSource.captureHintKey))
        ) {
            this._startConsoleRecorder()
        }
        let replayedEnabledConfig = false
        const subscription = client.onRemoteConfig((result) => {
            replayedEnabledConfig = result.ok && result.config.logs?.captureConsoleLogs === true
            this.onRemoteConfig(result)
        })
        if (this._disposed) {
            subscription.dispose()
            return
        }
        this._remoteConfigSubscription = subscription
        if (!replayedEnabledConfig) {
            this.loadIfEnabled()
        }
    }

    dispose(): void {
        if (this._disposed) {
            return
        }
        this._disposed = true
        this._stopConsoleRecorder()
        this._remoteConfigSubscription?.dispose()
        this._remoteConfigSubscription = undefined
        this._client = undefined
        this._isLoading = false
        this._window?.removeEventListener('online', this._onOnline)
        // TODO: Multiplex console capture across instances and settle pending log sends so
        // wrappers and request timers cannot outlive their final owner.
        this._consoleLogsDispose?.()
        this._consoleLogsDispose = undefined
    }

    onRemoteConfig(result: DeepReadonly<RemoteConfigResult>): void {
        if (this._disposed) {
            return
        }

        // A failed fetch and a response without a `logs` key behave the same: no fresh
        // verdict arrived.
        const logCapture = result.ok ? result.config.logs?.captureConsoleLogs : undefined
        if (isNullish(logCapture)) {
            // Nothing to persist, and a recorder the hint alone started stands down
            // rather than holding console arguments for a handover that may never come.
            this._stopRecorderStartedByPersistedHint()
            return
        }
        this._client?.kv.set(this._configSource.captureHintKey, !!logCapture)
        if (!logCapture) {
            // The server reports `false` for every project that has not turned console
            // capture on, so it cannot distinguish "not enabled" from "turned off" and
            // does not override a local `captureConsoleLogs` opt-in. It does withdraw the
            // persisted hint, which is the only thing it granted.
            this._stopRecorderStartedByPersistedHint()
            return
        }
        this._isLogsEnabled = true
        if (!this._isLoaded) {
            // On a first visit there is no local option and no persisted hint, so `setup`
            // started no recorder and this is the first thing to enable capture. The
            // script it kicks off below does not land in the same tick, and console calls
            // made in between would otherwise fall through the gap. The recorder runs
            // until `loadIfEnabled` hands its buffer to the script.
            this._startConsoleRecorder()
        }
        this.loadIfEnabled()
    }

    reset(): void {
        // Buffered entries carry the pre-reset identity, so they are dropped rather
        // than replayed under whoever the SDK is told to be next.
        this._stopConsoleRecorder()
    }

    /** @internal */
    _onOptOut(): void {
        this._stopConsoleRecorder()
    }

    // Withdraws a recorder that nothing but the persisted hint ever granted. A running
    // recorder with `_isLogsEnabled` unset can only have come from the hint, and once it
    // is set capture has been granted for real and the handover is coming — so the hint
    // is no longer the only thing holding the recorder up.
    private _stopRecorderStartedByPersistedHint(): void {
        if (this._isLogsEnabled) {
            return
        }
        this._stopConsoleRecorder()
    }

    private _startConsoleRecorder(): void {
        if (this._isRecordingConsole || !this._window?.console) {
            return
        }
        // Deliberately tighter than the console queue's own depth: entries here pin
        // live argument graphs rather than serialized records, so the ceiling is core's
        // flush threshold rather than its eviction cap.
        const maxBufferSize = this._configSource.get()?.maxBufferSize ?? DEFAULT_MAX_BUFFER_SIZE
        // Foreign wrappers can retain this installation after stop. Restarting the
        // instance must not reactivate those older recorder closures.
        let active = true
        this._consoleRecorderUnpatchers.push(() => {
            active = false
        })
        for (const level of BUFFERED_CONSOLE_LEVELS) {
            let trueOriginal: any
            try {
                trueOriginal = originalConsoleMethod(this._window!.console[level])
            } catch {
                // A hostile `console` accessor must not take the whole logs extension
                // down with it: the runtime disposes an extension whose setup throws.
                continue
            }
            if (!trueOriginal) {
                continue
            }
            this._consoleRecorderUnpatchers.push(
                patch(this._window!.console, level, (next: any) => {
                    const wrapped = (...args: any[]) => {
                        try {
                            if (active) {
                                this._recordConsoleEntry(level, args, maxBufferSize)
                            }
                        } catch {
                            // Recording must never break the page's own console output.
                        }
                        return next.apply(this._window!.console, args)
                    }
                    // Later patchers walk this marker to reach the real console method
                    // instead of re-entering the recorder.
                    ;(wrapped as any).__rrweb_original__ = trueOriginal
                    return wrapped
                })
            )
        }
        this._isRecordingConsole = true
        this._consoleRecorderTimeout = setTimeout(() => {
            this._stopConsoleRecorder()
        }, RECORDER_MAX_AGE_MS)
    }

    // Keeps the earliest calls on overflow rather than evicting oldest-first like the
    // logs queue: the early ones are exactly what the live path would otherwise miss.
    private _recordConsoleEntry(level: BufferedConsoleLevel, args: any[], maxBufferSize: number): void {
        if (!this._isRecordingConsole || this._isRecordingConsoleEntry || args.length === 0) {
            return
        }
        if (!this._client?.canCapture) {
            // Opting out mid-window releases the arguments already held, not just
            // future ones.
            this._stopConsoleRecorder()
            return
        }
        if (this._consoleBuffer.length >= maxBufferSize) {
            return
        }
        this._isRecordingConsoleEntry = true
        try {
            this._consoleBuffer.push({ level, args, occurredAtMs: Date.now(), context: this._getSdkContext() })
        } finally {
            this._isRecordingConsoleEntry = false
        }
    }

    // Stops recording and drops anything buffered, releasing the live argument
    // references. `_takeConsoleBuffer` takes the buffer before calling this.
    private _stopConsoleRecorder(): void {
        this._consoleBuffer = []
        if (!this._isRecordingConsole) {
            return
        }
        this._isRecordingConsole = false
        if (this._consoleRecorderTimeout) {
            clearTimeout(this._consoleRecorderTimeout)
            this._consoleRecorderTimeout = undefined
        }
        for (const unpatch of this._consoleRecorderUnpatchers) {
            unpatch()
        }
        this._consoleRecorderUnpatchers = []
    }

    private _takeConsoleBuffer(): BufferedConsoleEntry[] {
        const buffered = this._consoleBuffer
        this._stopConsoleRecorder()
        return buffered
    }

    get logger(): Logger {
        if (!this._capture_logger) {
            // Preserve explicit undefined attributes passed to beforeSend callbacks.
            /* oxlint-disable typescript/consistent-type-assertions */
            this._capture_logger = {
                trace: (body, attributes) => this.captureLog({ body, level: 'trace', attributes } as CaptureLogOptions),
                debug: (body, attributes) => this.captureLog({ body, level: 'debug', attributes } as CaptureLogOptions),
                info: (body, attributes) => this.captureLog({ body, level: 'info', attributes } as CaptureLogOptions),
                warn: (body, attributes) => this.captureLog({ body, level: 'warn', attributes } as CaptureLogOptions),
                error: (body, attributes) => this.captureLog({ body, level: 'error', attributes } as CaptureLogOptions),
                fatal: (body, attributes) => this.captureLog({ body, level: 'fatal', attributes } as CaptureLogOptions),
            }
            /* oxlint-enable typescript/consistent-type-assertions */
        }
        return this._capture_logger
    }

    loadIfEnabled(): void {
        if (this._disposed || !this._isLogsEnabled || this._isLoaded || this._isLoading) {
            return
        }

        const loadConsole = this._getConsoleLoader()
        if (!loadConsole) {
            this._stopConsoleRecorder()
            return
        }

        this._isLoading = true
        try {
            loadConsole((err, logsExtension) => {
                this._isLoading = false
                if (this._disposed || !this._isLogsEnabled) {
                    // Remote config turned capture off while the script was in flight.
                    return
                }
                if (err || !logsExtension) {
                    this._logger.error('Could not load logs script', err)
                    this._stopConsoleRecorder()
                } else {
                    // Unpatch the recorder before the entrypoint patches `console`, so a
                    // call made in this tick is either buffered or captured live, never
                    // both. Both steps run synchronously here, so stopping first opens no
                    // capture gap.
                    const buffered = this._takeConsoleBuffer()
                    this._consoleLogsDispose = logsExtension.initialize(this._client!)
                    this._isLoaded = true
                    if (buffered.length > 0) {
                        logsExtension.replay(this._client!, buffered)
                    }
                }
            })
        } catch (error) {
            this._isLoading = false
            throw error
        }
    }
}
