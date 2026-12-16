import { isArray, isFunction, isObject, isString, sanitizeFreeText } from '@posthog/core'
import type { PostHogExceptions } from '../posthog-exceptions'
import { getMetadataOptions } from '../extensions/webmcp'
import { assignableWindow, location, WebMCPToolCall } from '../utils/globals'

interface WebMCPFailure {
    message: string
    type: string
}

const MAX_INTENT_LENGTH = 2048
const MAX_MODEL_LENGTH = 256
const MAX_ERROR_MESSAGE_LENGTH = 2048
const MAX_ERROR_TYPE_LENGTH = 256
const INTENT_SANITIZATION_OPTIONS = { maxStringLength: MAX_INTENT_LENGTH, truncationSuffix: '...' }
const ERROR_SANITIZATION_OPTIONS = { maxStringLength: MAX_ERROR_MESSAGE_LENGTH, truncationSuffix: '...' }

function normalizeMetadata(value: unknown, maxLength: number, redact = false): string | undefined {
    if (!isString(value)) {
        return undefined
    }
    const normalized = value.trim()
    if (!normalized) {
        return undefined
    }
    const valueToCapture = redact ? sanitizeFreeText(normalized, INTENT_SANITIZATION_OPTIONS) : normalized
    return valueToCapture.slice(0, maxLength)
}

function getErrorResultMessage(value: unknown): string | undefined {
    try {
        if (!isObject(value) || !isArray(value.content)) {
            return undefined
        }
        const parts = value.content
            .filter((part) => isObject(part) && part.type === 'text' && isString(part.text))
            .map((part) => (part as { text: string }).text)
        return parts.join(' ').trim() || undefined
    } catch {
        return undefined
    }
}

function sanitizeErrorMessage(message: string | undefined): string {
    return sanitizeFreeText(message || 'Unknown error', ERROR_SANITIZATION_OPTIONS).slice(0, MAX_ERROR_MESSAGE_LENGTH)
}

function getErrorMessage(error: unknown, errorResult: boolean): string {
    try {
        const message = errorResult
            ? getErrorResultMessage(error)
            : isObject(error) && isString(error.message)
              ? error.message
              : isString(error)
                ? error
                : String(error)
        return sanitizeErrorMessage(message)
    } catch {
        return 'Unknown error'
    }
}

function getExceptionList(
    exceptions: PostHogExceptions,
    failureInput: NonNullable<WebMCPToolCall['failure']>,
    message: string
) {
    if (failureInput.errorResult) {
        return [
            {
                type: 'Error',
                value: message,
                mechanism: { type: 'generic', handled: true, synthetic: true, exception_id: 0 },
            },
        ]
    }
    return exceptions.buildProperties(failureInput.error, { handled: true }).$exception_list.map((exception) => ({
        ...exception,
        value: sanitizeErrorMessage(exception.value),
    }))
}

function getErrorType(error: unknown, errorResult: boolean): string {
    if (errorResult) {
        return 'Error'
    }
    try {
        if (!isObject(error)) {
            return 'Error'
        }
        let type = isString(error.name) ? error.name.trim() : ''
        const constructor = error.constructor
        if ((!type || type === 'Error') && isFunction(constructor) && constructor.name !== 'Error') {
            type = constructor.name
        }
        return (type || 'Error').slice(0, MAX_ERROR_TYPE_LENGTH)
    } catch {
        return 'Error'
    }
}

function getFailure(error: unknown, errorResult: boolean): WebMCPFailure {
    const message = getErrorMessage(error, errorResult)
    return {
        message,
        type: getErrorType(error, errorResult),
    }
}

// Cores call this lazily loaded function with this signature, so keep it stable.
export const captureToolCall = ({
    instances,
    tool,
    timestamp,
    duration,
    failure: failureInput,
    intent: rawIntent,
    model: rawModel,
}: WebMCPToolCall): void => {
    let metadata: { intent?: string; model?: string } = {}
    try {
        const intent = normalizeMetadata(rawIntent, MAX_INTENT_LENGTH, true)
        const model = normalizeMetadata(rawModel, MAX_MODEL_LENGTH)
        metadata = {
            ...(intent && intent !== '{}' ? { intent } : {}),
            ...(model && model.toLowerCase() !== 'unknown' ? { model } : {}),
        }
    } catch {}
    let failure: WebMCPFailure | undefined

    for (const instance of instances) {
        const options = getMetadataOptions(instance.config.capture_webmcp)
        if (!options) {
            continue
        }

        if (failureInput && !failure) {
            failure = getFailure(failureInput.error, failureInput.errorResult)
        }

        try {
            instance.capture(
                '$mcp_tool_call',
                {
                    $mcp_source: 'posthog_mcp_analytics',
                    $mcp_interface: 'webmcp',
                    $mcp_tool_name: tool.name,
                    $mcp_resource_name: tool.name,
                    $mcp_tool_description: tool.description,
                    $mcp_server_name: location?.hostname,
                    $mcp_duration_ms: duration,
                    $mcp_is_error: !!failureInput,
                    ...(failure ? { $mcp_error_type: failure.type, $mcp_error_message: failure.message } : {}),
                    ...(options.intent && metadata.intent
                        ? { $mcp_intent: metadata.intent, $mcp_intent_source: 'context_parameter' }
                        : {}),
                    ...(options.model && metadata.model
                        ? { $mcp_llm_model: metadata.model, $mcp_llm_model_source: 'self_reported' }
                        : {}),
                },
                { timestamp }
            )
        } catch {
            continue
        }

        if (failureInput && failure && instance.exceptions && instance.exceptionObserver?.isEnabled) {
            try {
                const properties = {
                    $exception_list: getExceptionList(instance.exceptions, failureInput, failure.message),
                    $exception_level: 'error' as const,
                    $exception_source: 'mcp.tool_call',
                    $mcp_interface: 'webmcp',
                    $mcp_tool_name: tool.name,
                    $mcp_resource_name: tool.name,
                    $mcp_tool_description: tool.description,
                    $mcp_server_name: location?.hostname,
                }
                instance.exceptionObserver.captureException(properties)
            } catch {}
        }
    }
}

assignableWindow.__PosthogExtensions__ = assignableWindow.__PosthogExtensions__ || {}
assignableWindow.__PosthogExtensions__.webMCP = { captureToolCall }

export default captureToolCall
