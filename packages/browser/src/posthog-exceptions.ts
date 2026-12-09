import { ERROR_TRACKING_CAPTURE_EXTENSION_EXCEPTIONS, ERROR_TRACKING_SUPPRESSION_RULES } from './constants'
import { Extension } from './extensions/types'
import { PostHog } from './posthog-core'
import { CaptureResult, ErrorTrackingSuppressionRule, Properties, RemoteConfigResult } from './types'
import { createLogger } from '@posthog/browser-common/utils/logger'
import {
    addExceptionStep,
    buildErrorPropertiesBuilder,
    getExceptionDrop,
    isStackOverflowError,
    withExceptionContext,
} from '@posthog/browser-common/error-tracking'
import { ErrorTracking, isArray, isNullish, isObject, isString, isUndefined } from '@posthog/core'

const logger = /* @__PURE__ */ createLogger('[Error tracking]')

export { buildErrorPropertiesBuilder }

export class PostHogExceptions implements Extension {
    private readonly _instance: PostHog
    private _suppressionRules: ErrorTrackingSuppressionRule[] = []
    private _errorPropertiesBuilder: ErrorTracking.ErrorPropertiesBuilder = buildErrorPropertiesBuilder()
    private _exceptionStepsBuffer: ErrorTracking.ExceptionStepsBuffer
    private _exceptionStepsConfig: ErrorTracking.ResolvedExceptionStepsConfig

    constructor(instance: PostHog) {
        this._instance = instance
        this._exceptionStepsConfig = ErrorTracking.resolveExceptionStepsConfig(this._getExceptionStepsConfig())
        this._exceptionStepsBuffer = new ErrorTracking.ExceptionStepsBuffer(this._exceptionStepsConfig)
    }

    // PostHog calls this in _init, once persistence exists and before remote config is requested. It can't be in the
    // constructor: the default bundles create this extension before persistence exists. The rules stay in memory
    // because reset() clears persistence.
    _loadSavedSuppressionRules(): void {
        const saved = this._instance.get_property(ERROR_TRACKING_SUPPRESSION_RULES)
        this._suppressionRules = isArray(saved) ? saved : []
    }

    onConfigChange() {
        this._exceptionStepsConfig = ErrorTracking.resolveExceptionStepsConfig(this._getExceptionStepsConfig())
        this._exceptionStepsBuffer.setConfig(this._exceptionStepsConfig)
    }

    onRemoteConfig(result: RemoteConfigResult) {
        if (!result.ok) {
            // Failure behaves like a response without an errorTracking key.
            return
        }

        const response = result.config
        if (!('errorTracking' in response)) {
            return
        }

        const suppressionRules = response.errorTracking?.suppressionRules ?? []
        const captureExtensionExceptions = response.errorTracking?.captureExtensionExceptions

        // store this in-memory in case persistence is disabled
        this._suppressionRules = suppressionRules

        if (this._instance.persistence) {
            this._instance.persistence.register({
                [ERROR_TRACKING_SUPPRESSION_RULES]: this._suppressionRules,
                [ERROR_TRACKING_CAPTURE_EXTENSION_EXCEPTIONS]: captureExtensionExceptions,
            })
        }
    }

    private get _captureExtensionExceptions() {
        const enabled_server_side = !!this._instance.get_property(ERROR_TRACKING_CAPTURE_EXTENSION_EXCEPTIONS)
        const enabled_client_side = this._instance.config.error_tracking.captureExtensionExceptions
        return enabled_client_side ?? enabled_server_side ?? false
    }

    buildProperties(
        input: unknown,
        metadata?: { handled?: boolean; syntheticException?: Error }
    ): ErrorTracking.ErrorProperties {
        return this._errorPropertiesBuilder.buildFromUnknown(input, {
            syntheticException: metadata?.syntheticException,
            mechanism: {
                handled: metadata?.handled,
            },
        })
    }

    addExceptionStep(message: string, properties?: Properties): void {
        if (this._exceptionStepsConfig.enabled) {
            addExceptionStep(this._exceptionStepsBuffer, message, properties, logger)
        }
    }

    /** @internal Snapshot properties for exceptions awaiting remote enablement. */
    prepareExceptionProperties(
        properties: Properties,
        timestamp: Date
    ): { properties: Properties; lastAttachedStep?: ErrorTracking.ExceptionStep } {
        const hadExplicitSteps = !isNullish(properties.$exception_steps)
        const hasExplicitRelease = this._hasExplicitRelease(properties)
        const preparedProperties = withExceptionContext(
            properties,
            this._exceptionStepsConfig.enabled ? this._exceptionStepsBuffer : undefined,
            logger,
            {
                hasExplicitRelease,
                configuredRelease: hasExplicitRelease ? undefined : this._configuredReleaseProperties(),
            }
        )
        const attachedSteps =
            !hadExplicitSteps && isArray(preparedProperties.$exception_steps)
                ? (preparedProperties.$exception_steps as ErrorTracking.ExceptionStep[])
                : undefined
        const lastAttachedStep = attachedSteps?.length ? attachedSteps[attachedSteps.length - 1] : undefined
        return {
            properties: this._instance.calculateEventProperties(
                '$exception',
                preparedProperties,
                timestamp,
                undefined,
                true
            ),
            lastAttachedStep,
        }
    }

    sendExceptionEvent(
        properties: Properties,
        timestamp?: Date,
        capturedProperties?: Properties,
        lastAttachedStep?: ErrorTracking.ExceptionStep,
        capturePostHogExceptions?: boolean
    ): CaptureResult | undefined {
        try {
            const drop = getExceptionDrop(
                properties.$exception_list,
                {
                    suppressionRules: this._suppressionRules,
                    captureExtensionExceptions: this._captureExtensionExceptions,
                    capturePostHogExceptions:
                        !!capturePostHogExceptions || !!this._instance.config.error_tracking.__capturePostHogExceptions,
                },
                logger
            )
            if (drop) {
                if (this._exceptionStepsConfig.enabled) {
                    addExceptionStep(this._exceptionStepsBuffer, drop.step, undefined, logger)
                }
                logger.info(drop.log)
                return
            }

            let propertiesForExceptionCapture = properties
            if (!capturedProperties) {
                const hasExplicitRelease = this._hasExplicitRelease(properties)
                propertiesForExceptionCapture = withExceptionContext(
                    properties,
                    this._exceptionStepsConfig.enabled ? this._exceptionStepsBuffer : undefined,
                    logger,
                    {
                        hasExplicitRelease,
                        configuredRelease: hasExplicitRelease ? undefined : this._configuredReleaseProperties(),
                    }
                )
            }

            try {
                const options = {
                    _noTruncate: true,
                    _batchKey: 'exceptionEvent',
                    _originatedFromCaptureException: true,
                    timestamp,
                }
                const result = capturedProperties
                    ? this._instance._captureEvent(
                          '$exception',
                          propertiesForExceptionCapture,
                          options,
                          capturedProperties
                      )
                    : this._instance.capture('$exception', propertiesForExceptionCapture, options)

                if (result) {
                    if (capturedProperties) {
                        if (lastAttachedStep) {
                            this._exceptionStepsBuffer.clearThrough(lastAttachedStep)
                        }
                    } else {
                        this._exceptionStepsBuffer.clear()
                    }
                }

                return result
            } catch (error) {
                if (!isStackOverflowError(error)) {
                    logger.error('Failed to capture exception event. Dropping this exception.', error)
                }
                if (!capturedProperties) {
                    this._exceptionStepsBuffer.clear()
                }
                return
            }
        } catch (error) {
            if (!isStackOverflowError(error)) {
                logger.error('Failed to process exception event. Ignoring this exception.', error)
            }
            return
        }
    }

    private _getExceptionStepsConfig(): ErrorTracking.ExceptionStepsConfig {
        return this._instance.config.error_tracking?.exception_steps ?? {}
    }

    private _hasExplicitRelease(properties: Properties): boolean {
        const property = (key: string) =>
            properties[key] ?? this._instance.getSessionProperty(key) ?? this._instance.get_property(key)

        return (
            !isNullish(property('$release_id')) ||
            (!isNullish(property('$app_namespace')) &&
                (!isNullish(property('$app_version')) || !isNullish(property('$app_build'))))
        )
    }

    private _configuredReleaseProperties(): Properties | undefined {
        const release = this._instance.config.error_tracking?.release
        if (!isObject(release)) {
            return
        }

        const trim = (value: unknown) => (isString(value) ? value.trim() || undefined : undefined)
        const id = trim(release.id)
        if (id && isUndefined(release.name) && isUndefined(release.version) && isUndefined(release.build)) {
            return { $release_id: id }
        }

        const name = trim(release.name)
        const version = trim(release.version)
        if (isUndefined(release.id) && name && version) {
            const build = trim(release.build)
            return {
                $app_namespace: name,
                $app_version: version,
                ...(build ? { $app_build: build } : {}),
            }
        }
        return undefined
    }
}
