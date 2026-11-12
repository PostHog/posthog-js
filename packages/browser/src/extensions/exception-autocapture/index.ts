import { window } from '@posthog/browser-common/utils/globals'
import { createErrorWrappingFunctions, type ErrorWrappingFunctions } from '@posthog/browser-common/exception-autocapture'
import { PostHog } from '../../posthog-core'
import { RemoteConfigResult } from '../../types'

import { createLogger } from '@posthog/browser-common/utils/logger'
import { EXCEPTION_CAPTURE_ENABLED_SERVER_SIDE } from '../../constants'
import { BucketedRateLimiter, ErrorTracking, isUndefined } from '@posthog/core'
import {
    buildErrorPropertiesBuilder,
    createExceptionRateLimiter,
    exceptionRateLimitKey,
    resolveExceptionAutocaptureConfig,
} from '@posthog/browser-common/error-tracking'
import { ExceptionAutoCaptureConfig } from '../../types'

const logger = /* @__PURE__ */ createLogger('[ExceptionAutocapture]')
const MAX_BUFFERED_EXCEPTIONS = 100

type ExceptionCaptureType = keyof ExceptionAutoCaptureConfig

let errorWrappingFunctions: ErrorWrappingFunctions | undefined

const getErrorWrappingFunctions = (): ErrorWrappingFunctions =>
    (errorWrappingFunctions ??= createErrorWrappingFunctions({
        builder: buildErrorPropertiesBuilder(),
        window,
        diagnosticPrefix: /^\[PostHog\.js\](?: |$)/,
        logger,
    }))

export class ExceptionObserver {
    private _instance: PostHog
    private _rateLimiter: BucketedRateLimiter<string>
    private _remoteEnabled: boolean | undefined
    private _config: Required<ExceptionAutoCaptureConfig>
    private _buffer: {
        properties: ErrorTracking.ErrorProperties
        timestamp: Date
        captureType: ExceptionCaptureType
    }[] = []
    private _disposed = false
    private _unwrapOnError: (() => void) | undefined
    private _unwrapUnhandledRejection: (() => void) | undefined
    private _unwrapConsoleError: (() => void) | undefined

    constructor(instance: PostHog) {
        this._instance = instance

        // Burst protection is scoped per exception type. The bucket size and refill rate can be tuned
        // via the `exceptionRateLimiterBucketSize` and `exceptionRateLimiterRefillRate` config options.
        this._rateLimiter = createExceptionRateLimiter(this._instance.config.error_tracking, logger)

        this._config = this._requiredConfig()
        this.startIfEnabledOrStop()
    }

    private _requiredConfig(): Required<ExceptionAutoCaptureConfig> {
        return resolveExceptionAutocaptureConfig(
            this._instance.config.capture_exceptions,
            this._remoteEnabled !== false
        )
    }

    public get isEnabled(): boolean {
        return (
            !this._disposed &&
            (this._config.capture_console_errors ||
                this._config.capture_unhandled_errors ||
                this._config.capture_unhandled_rejections)
        )
    }

    startIfEnabledOrStop(): void {
        if (this.isEnabled) {
            logger.info('enabled')
            this._startCapturing()
            while (this._buffer.length && this.isEnabled && !this._isWaitingForRemoteConfig()) {
                const pending = this._buffer.shift()!
                this.captureException(pending.properties, pending.captureType, pending.timestamp)
            }
        } else {
            this._stopCapturing()
            this.reset()
        }
    }

    private _isWaitingForRemoteConfig(): boolean {
        return isUndefined(this._instance.config.capture_exceptions) && isUndefined(this._remoteEnabled)
    }

    reset(): void {
        this._buffer = []
    }

    dispose(): void {
        this._disposed = true
        this._stopCapturing()
        this.reset()
    }

    private _startCapturing = () => {
        if (!window || !this.isEnabled) {
            return
        }

        const { wrapOnError, wrapUnhandledRejection, wrapConsoleError } = getErrorWrappingFunctions()

        try {
            if (!this._config.capture_unhandled_errors) {
                this._unwrapOnError?.()
                this._unwrapOnError = undefined
            } else if (!this._unwrapOnError) {
                this._unwrapOnError = wrapOnError((properties) =>
                    this.captureException(properties, 'capture_unhandled_errors')
                )
            }
            if (!this._config.capture_unhandled_rejections) {
                this._unwrapUnhandledRejection?.()
                this._unwrapUnhandledRejection = undefined
            } else if (!this._unwrapUnhandledRejection) {
                this._unwrapUnhandledRejection = wrapUnhandledRejection((properties) =>
                    this.captureException(properties, 'capture_unhandled_rejections')
                )
            }
            if (!this._config.capture_console_errors) {
                this._unwrapConsoleError?.()
                this._unwrapConsoleError = undefined
            } else if (!this._unwrapConsoleError) {
                this._unwrapConsoleError = wrapConsoleError((properties) =>
                    this.captureException(properties, 'capture_console_errors')
                )
            }
        } catch (e) {
            logger.error('failed to start', e)
            this._stopCapturing()
        }
    }

    private _stopCapturing() {
        this._unwrapOnError?.()
        this._unwrapOnError = undefined

        this._unwrapUnhandledRejection?.()
        this._unwrapUnhandledRejection = undefined

        this._unwrapConsoleError?.()
        this._unwrapConsoleError = undefined
    }

    onRemoteConfig(result: RemoteConfigResult) {
        if (!result.ok) {
            // Failure behaves like a response without an autocaptureExceptions key.
            return
        }

        const response = result.config
        if (!('autocaptureExceptions' in response)) {
            return
        }

        const autocaptureExceptionsResponse = response.autocaptureExceptions

        // store this in-memory in case persistence is disabled
        this._remoteEnabled = !!autocaptureExceptionsResponse || false

        if (this._instance.persistence) {
            this._instance.persistence.register({
                [EXCEPTION_CAPTURE_ENABLED_SERVER_SIDE]: this._remoteEnabled,
            })
        }

        this._config = this._requiredConfig()
        this.startIfEnabledOrStop()
    }

    onConfigChange() {
        this._config = this._requiredConfig()
    }

    captureException(
        errorProperties: ErrorTracking.ErrorProperties,
        captureType: ExceptionCaptureType = 'capture_unhandled_errors',
        timestamp?: Date
    ) {
        try {
            if (!this._instance.is_capturing()) {
                this.reset()
                return
            }
            if (!this.isEnabled || !this._config[captureType]) {
                return
            }
            if (this._isWaitingForRemoteConfig()) {
                if (this._buffer.length < MAX_BUFFERED_EXCEPTIONS) {
                    this._buffer.push({ properties: errorProperties, timestamp: timestamp ?? new Date(), captureType })
                }
                return
            }

            const exceptionType = exceptionRateLimitKey(errorProperties)
            const isRateLimited = this._rateLimiter.consumeRateLimit(exceptionType)

            if (isRateLimited) {
                logger.info('Skipping exception capture because of client rate limiting.', {
                    exception: exceptionType,
                })
                return
            }

            this._instance.exceptions?.sendExceptionEvent(errorProperties, timestamp)
        } catch {
            // Exception autocapture must never throw into customer code. Do not log here because
            // console.error may be instrumented and would re-enter this method.
        }
    }
}
