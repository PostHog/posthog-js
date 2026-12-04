import { window } from '@posthog/browser-common/utils/globals'
import {
    createErrorWrappingFunctions,
    type ErrorWrappingFunctions,
} from '@posthog/browser-common/exception-autocapture'
import { assignableWindow } from '../../utils/globals'
import { ConsentStatus } from '../../consent'
import { PostHog } from '../../posthog-core'
import { PostHogConfig, Properties, RemoteConfigResult } from '../../types'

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
        captureType?: ExceptionCaptureType
        capturedProperties: Properties
        lastAttachedStep?: ErrorTracking.ExceptionStep
        consent: ConsentStatus
        cookielessMode: PostHogConfig['cookieless_mode']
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
        const providedConfig = this._instance.config.capture_exceptions
        if (
            isUndefined(providedConfig) &&
            isUndefined(this._remoteEnabled) &&
            this._instance._shouldDisableFlags() &&
            !assignableWindow._POSTHOG_REMOTE_CONFIG?.[this._instance.config.token]?.config
        ) {
            this._remoteEnabled = !!this._instance.get_property(EXCEPTION_CAPTURE_ENABLED_SERVER_SIDE)
        }
        return resolveExceptionAutocaptureConfig(providedConfig, this._remoteEnabled !== false)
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
                if (
                    pending.consent === this._instance.consent.consent &&
                    pending.cookielessMode === this._instance.config.cookieless_mode
                ) {
                    this.captureException(
                        pending.properties,
                        pending.captureType,
                        pending.timestamp,
                        pending.capturedProperties,
                        pending.lastAttachedStep
                    )
                }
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
            // Reconcile each handler individually so unchanged handlers stay in place
            // and do not strand dormant wrappers beneath handlers chained after ours.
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
        if (result.ok && 'autocaptureExceptions' in result.config) {
            // Store this in memory too, in case persistence is disabled.
            this._remoteEnabled = !!result.config.autocaptureExceptions
            this._instance.persistence?.register({
                [EXCEPTION_CAPTURE_ENABLED_SERVER_SIDE]: this._remoteEnabled,
            })
        } else if (isUndefined(this._remoteEnabled)) {
            // A completed request without enablement must not leave startup events waiting forever.
            this._remoteEnabled = !!this._instance.get_property(EXCEPTION_CAPTURE_ENABLED_SERVER_SIDE)
        }

        this._config = this._requiredConfig()
        this.startIfEnabledOrStop()
    }

    onConfigChange(config: Partial<PostHogConfig> = {}, oldConfig?: Partial<PostHogConfig>) {
        if (
            [
                'property_denylist',
                'sanitize_properties',
                'mask_personal_data_properties',
                'custom_personal_data_properties',
                'disable_capture_url_hashes',
                'error_tracking',
            ].some((key) => key in config) ||
            ('person_profiles' in config && config.person_profiles !== oldConfig?.person_profiles)
        ) {
            this.reset()
        }
        this._config = this._requiredConfig()
    }

    captureException(
        errorProperties: ErrorTracking.ErrorProperties,
        captureType?: ExceptionCaptureType,
        timestamp?: Date,
        capturedProperties?: Properties,
        lastAttachedStep?: ErrorTracking.ExceptionStep
    ) {
        try {
            if (!this._instance.is_capturing()) {
                this.reset()
                return
            }
            if (!this.isEnabled || (captureType && !this._config[captureType])) {
                return
            }
            if (this._isWaitingForRemoteConfig()) {
                if (this._buffer.length < MAX_BUFFERED_EXCEPTIONS) {
                    const occurredAt = timestamp ?? new Date()
                    const prepared = this._instance.exceptions?.prepareExceptionProperties(errorProperties, occurredAt)
                    if (prepared) {
                        this._buffer.push({
                            properties: errorProperties,
                            capturedProperties: prepared.properties,
                            lastAttachedStep: prepared.lastAttachedStep,
                            timestamp: occurredAt,
                            captureType,
                            consent: this._instance.consent.consent,
                            cookielessMode: this._instance.config.cookieless_mode,
                        })
                    }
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

            // For a console value without an Error, the console wrapper builds the stack itself, so its
            // innermost frames are the SDK's own and do not show that the SDK threw it. Other stacks keep
            // the SDK filter.
            const isSyntheticConsoleError =
                captureType === 'capture_console_errors' &&
                errorProperties.$exception_list?.[0]?.mechanism?.synthetic === true

            this._instance.exceptions?.sendExceptionEvent(
                errorProperties,
                timestamp,
                capturedProperties,
                lastAttachedStep,
                isSyntheticConsoleError
            )
        } catch {
            // Exception autocapture must never throw into customer code. Do not log here because
            // console.error may be instrumented and would re-enter this method.
        }
    }
}
