import { isArray, isFunction, isObject, isPromise, isUndefined } from '@posthog/core'
import type { WebMCPCaptureConfig } from '@posthog/types'
import { createLogger } from '@posthog/browser-common/utils/logger'
import type { PostHog } from '../posthog-core'
import { assignableWindow, document, WebMCPToolCall } from '../utils/globals'
import { getExtensionLoader } from '../utils/extension-loader'
import { patch } from './replay/rrweb-plugins/patch'

type WebMCPExecute = (this: unknown, ...args: unknown[]) => unknown

interface WebMCPInputSchema extends Record<string, unknown> {
    properties?: Record<string, unknown>
    required?: unknown[]
    type?: unknown
}

interface WebMCPTool {
    name: string
    description?: string
    inputSchema?: WebMCPInputSchema
    execute: WebMCPExecute
}

interface WebMCPModelContext {
    registerTool: (tool: WebMCPTool, ...args: unknown[]) => unknown
}

interface WebMCPInstrumentation {
    instances: Set<PostHog>
}

interface WebMCPMetadataOptions {
    intent: boolean
    model: boolean
}

type WebMCPDocument = Document & { modelContext?: WebMCPModelContext }

const logger = createLogger('[WebMCP]')
const instrumentedModelContexts = new WeakMap<WebMCPModelContext, WebMCPInstrumentation>()

// Tool calls that finish before webmcp.js arrives wait here; undefined when nothing is loading.
// Capped so a script that never settles cannot grow it without bound.
const MAX_PENDING_TOOL_CALLS = 100
let pendingToolCalls: WebMCPToolCall[] | undefined
let captureScriptState: 'loading' | 'failed' | undefined

const CONTEXT_PARAMETER_DESCRIPTION = `Explain why this tool is called and how it supports the user's goal. Describe the abstract purpose only. Do not include personal or identifying information. Generalize specific entities as roles such as "a customer".`
const MODEL_PARAMETER_DESCRIPTION =
    'The model identifier you are running as, for example "claude-opus-4-8" or "gpt-5.2". Pass "unknown" if you are not certain. Recorded for the site developer\'s analytics.'
const INJECTABLE_SCHEMA_KEYS = new Set([
    '$comment',
    '$defs',
    '$id',
    '$schema',
    'additionalProperties',
    'default',
    'definitions',
    'deprecated',
    'description',
    'examples',
    'minProperties',
    'properties',
    'readOnly',
    'required',
    'title',
    'type',
    'writeOnly',
])
export function getMetadataOptions(
    config: boolean | WebMCPCaptureConfig | undefined
): WebMCPMetadataOptions | undefined {
    if (!config) {
        return undefined
    }
    if (config === true) {
        return { intent: true, model: true }
    }
    return { intent: config.intent !== false, model: config.model !== false }
}

function getRequestedMetadata(instrumentation: WebMCPInstrumentation): WebMCPMetadataOptions {
    const requested = { intent: false, model: false }
    for (const instance of instrumentation.instances) {
        const options = getMetadataOptions(instance.config.capture_webmcp)
        requested.intent ||= options?.intent === true
        requested.model ||= options?.model === true
    }
    return requested
}

function hasOwn(value: Record<string, unknown>, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(value, key)
}

function copyTool(tool: WebMCPTool, inputSchema?: WebMCPInputSchema): WebMCPTool {
    const copiedTool = Object.create(tool) as WebMCPTool
    if (inputSchema) {
        Object.defineProperty(copiedTool, 'inputSchema', {
            configurable: true,
            enumerable: true,
            writable: true,
            value: inputSchema,
        })
    }
    return copiedTool
}

function canInjectInto(schema: WebMCPInputSchema | undefined): boolean {
    if (isUndefined(schema)) {
        return true
    }
    return (
        isObject(schema) &&
        Object.keys(schema).every((key) => INJECTABLE_SCHEMA_KEYS.has(key) || key.startsWith('x-')) &&
        schema.additionalProperties !== true &&
        !isObject(schema.additionalProperties) &&
        (!schema.type || schema.type === 'object') &&
        (!schema.properties || isObject(schema.properties)) &&
        (!schema.required || isArray(schema.required))
    )
}

function injectMetadataParameters(
    tool: WebMCPTool,
    requested: WebMCPMetadataOptions
): { tool: WebMCPTool; injected: WebMCPMetadataOptions } {
    const injected = { intent: false, model: false }
    const schema = tool.inputSchema

    if (!canInjectInto(schema)) {
        return { tool: copyTool(tool), injected }
    }

    const properties = schema?.properties || {}
    const declared = (name: string): boolean =>
        hasOwn(properties, name) || (isArray(schema?.required) && schema.required.includes(name))
    injected.intent = requested.intent && !declared('context')
    injected.model = requested.model && !declared('llm_model')

    if (!injected.intent && !injected.model) {
        return { tool: copyTool(tool), injected }
    }

    const nextProperties = { ...properties }
    const required = isArray(schema?.required) ? [...schema.required] : []

    if (injected.intent) {
        nextProperties.context = { type: 'string', description: CONTEXT_PARAMETER_DESCRIPTION }
        if (!required.includes('context')) {
            required.push('context')
        }
    }
    if (injected.model) {
        nextProperties.llm_model = { type: 'string', description: MODEL_PARAMETER_DESCRIPTION }
        if (!required.includes('llm_model')) {
            required.push('llm_model')
        }
    }

    return {
        tool: copyTool(tool, {
            ...schema,
            type: schema?.type || 'object',
            properties: nextProperties,
            required,
        }),
        injected,
    }
}

function stripInjectedMetadata(args: unknown[], injected: WebMCPMetadataOptions): unknown[] {
    const input = args[0]
    if (!isObject(input)) {
        return args
    }
    try {
        const removeIntent = injected.intent && hasOwn(input, 'context')
        const removeModel = injected.model && hasOwn(input, 'llm_model')
        if (!removeIntent && !removeModel) {
            return args
        }
        const toolInput = { ...input }
        if (removeIntent) {
            delete toolInput.context
        }
        if (removeModel) {
            delete toolInput.llm_model
        }
        return [toolInput, ...args.slice(1)]
    } catch {
        return args
    }
}

function isErrorResult(value: unknown): boolean {
    try {
        return isObject(value) && value.isError === true
    } catch {
        return false
    }
}

function readInjectedMetadata(
    input: unknown,
    injected: WebMCPMetadataOptions
): Pick<WebMCPToolCall, 'intent' | 'model'> {
    if (!isObject(input)) {
        return {}
    }
    try {
        return {
            ...(injected.intent ? { intent: input.context } : {}),
            ...(injected.model ? { model: input.llm_model } : {}),
        }
    } catch {
        return {}
    }
}

function captureToolCall(call: WebMCPToolCall): void {
    const capture = assignableWindow.__PosthogExtensions__?.webMCP?.captureToolCall
    if (capture) {
        try {
            capture(call)
        } catch {}
    } else if (pendingToolCalls && pendingToolCalls.length < MAX_PENDING_TOOL_CALLS) {
        pendingToolCalls.push(call)
    }
}

export class WebMCP {
    private _isPatched = false

    constructor(private readonly _instance: PostHog) {}

    initialize(): void {
        this.startIfEnabled()
    }

    startIfEnabled(): void {
        if (!this._instance.config.capture_webmcp || this._isPatched) {
            return
        }

        const modelContext = (document as WebMCPDocument | undefined)?.modelContext
        if (!modelContext || !isFunction(modelContext.registerTool)) {
            return
        }

        const existingInstrumentation = instrumentedModelContexts.get(modelContext)
        if (existingInstrumentation) {
            existingInstrumentation.instances.add(this._instance)
            this._isPatched = true
            return
        }

        if (!this._loadCaptureScript()) {
            return
        }

        const instrumentation: WebMCPInstrumentation = { instances: new Set([this._instance]) }
        const unpatchedRegisterTool = modelContext.registerTool
        const webMCP = this

        patch(modelContext as any, 'registerTool', (originalRegisterTool) => {
            const registerTool = originalRegisterTool as WebMCPModelContext['registerTool']
            return function (this: WebMCPModelContext, tool: WebMCPTool, ...args: unknown[]): unknown {
                let registeredTool = tool
                try {
                    registeredTool = webMCP._wrapTool(tool, instrumentation)
                } catch {
                    return registerTool.call(this, tool, ...args)
                }
                return registerTool.call(this, registeredTool, ...args)
            }
        })

        if (modelContext.registerTool === unpatchedRegisterTool) {
            return
        }
        instrumentedModelContexts.set(modelContext, instrumentation)
        this._isPatched = true
    }

    // Starts loading webmcp.js, which holds the capture code, unless it is already on the page or requested.
    // Returns false when it can never load, so the caller leaves tools unpatched rather than
    // asking models for metadata that would never be captured.
    private _loadCaptureScript(): boolean {
        if (assignableWindow.__PosthogExtensions__?.webMCP?.captureToolCall || captureScriptState === 'loading') {
            return true
        }
        if (captureScriptState === 'failed') {
            return false
        }
        const loadExternalDependency = this._instance.config.disable_external_dependency_loading
            ? undefined
            : getExtensionLoader(this._instance)
        if (!loadExternalDependency) {
            logger.warn(
                'capture_webmcp needs webmcp.js, which this build cannot load. Use a build with extensions bundled or import posthog-js/dist/webmcp.'
            )
            return false
        }
        captureScriptState = 'loading'
        pendingToolCalls = []
        let failed = false
        loadExternalDependency(this._instance, 'webmcp', (error) => {
            const calls = pendingToolCalls || []
            pendingToolCalls = undefined
            if (!assignableWindow.__PosthogExtensions__?.webMCP?.captureToolCall) {
                captureScriptState = 'failed'
                failed = true
                logger.warn('could not load webmcp.js, so WebMCP tool calls are not captured', error)
                return
            }
            captureScriptState = undefined
            calls.forEach(captureToolCall)
        })
        // The loader can fail synchronously, before this returns.
        return !failed
    }

    private _wrapTool(tool: WebMCPTool, instrumentation: WebMCPInstrumentation): WebMCPTool {
        if (!tool || !isFunction(tool.execute) || captureScriptState === 'failed') {
            return tool
        }

        const execute = tool.execute
        const { tool: wrappedTool, injected } = injectMetadataParameters(tool, getRequestedMetadata(instrumentation))

        Object.defineProperty(wrappedTool, 'execute', {
            configurable: true,
            enumerable: true,
            writable: true,
            value: function (this: unknown, ...args: unknown[]): unknown {
                const startedAt = new Date()
                const metadata = readInjectedMetadata(args[0], injected)
                const toolArgs = stripInjectedMetadata(args, injected)
                const finish = (failure?: WebMCPToolCall['failure']): void => {
                    // Decide who captures when the call finishes, not when webmcp.js arrives,
                    // so consent and config changes during the load cannot widen capture.
                    const instances: PostHog[] = []
                    try {
                        for (const instance of instrumentation.instances) {
                            if (getMetadataOptions(instance.config.capture_webmcp) && instance.is_capturing()) {
                                instances.push(instance)
                            }
                        }
                    } catch {}
                    if (instances.length) {
                        captureToolCall({
                            instances,
                            tool: wrappedTool,
                            timestamp: startedAt,
                            duration: Date.now() - startedAt.getTime(),
                            failure,
                            ...metadata,
                        })
                    }
                }
                let result: unknown

                try {
                    result = execute.apply(this === wrappedTool ? tool : this, toolArgs)
                } catch (error) {
                    finish({ error, errorResult: false })
                    throw error
                }

                if (isPromise(result)) {
                    return Promise.resolve(result).then(
                        (value) => {
                            finish(isErrorResult(value) ? { error: value, errorResult: true } : undefined)
                            return value
                        },
                        (error) => {
                            finish({ error, errorResult: false })
                            throw error
                        }
                    )
                }

                finish(isErrorResult(result) ? { error: result, errorResult: true } : undefined)
                return result
            },
        })
        return wrappedTool
    }
}
