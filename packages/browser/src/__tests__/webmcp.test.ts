import '../entrypoints/webmcp'
import { WebMCP } from '../extensions/webmcp'
import { ExceptionObserver } from '../extensions/exception-autocapture'
import { defaultConfig, PostHog } from '../posthog-core'
import { PostHogExceptions } from '../posthog-exceptions'
import { createMockPostHog } from './helpers/posthog-instance'
import { assignableWindow } from '../utils/globals'

type Tool = {
    name: string
    description?: string
    inputSchema?: Record<string, any>
    execute: (...args: unknown[]) => unknown
}

describe('WebMCP', () => {
    let registerTool: ReturnType<typeof vi.fn>

    beforeEach(() => {
        registerTool = vi.fn(() => 'registration-result')
        Object.defineProperty(document, 'modelContext', {
            configurable: true,
            value: { registerTool },
        })
    })

    afterEach(() => {
        Reflect.deleteProperty(document, 'modelContext')
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    const register = (webMCP: WebMCP, tool: Tool, options?: unknown): unknown => {
        webMCP.initialize()
        return (document as any).modelContext.registerTool(tool, options)
    }

    const registeredTool = (index: number): Tool => registerTool.mock.calls[index][0] as Tool

    const capturedProperties = (posthog: PostHog, index = 0): Record<string, unknown> =>
        vi.mocked(posthog.capture).mock.calls[index][1] as Record<string, unknown>

    const createPostHogWithExceptionCapture = (captureExceptions = true) => {
        const capture = vi.fn().mockReturnValue({ uuid: 'exception-uuid', event: '$exception', properties: {} })
        const posthog = createMockPostHog({
            config: { ...defaultConfig(), capture_webmcp: true, capture_exceptions: captureExceptions },
            capture,
            get_property: vi.fn(),
            getSessionProperty: vi.fn(),
        })
        vi.spyOn(ExceptionObserver.prototype, 'startIfEnabledOrStop').mockImplementation(() => {})
        posthog.exceptions = new PostHogExceptions(posthog)
        posthog.exceptionObserver = new ExceptionObserver(posthog)
        posthog.captureException = PostHog.prototype.captureException.bind(posthog)
        return { posthog, capture }
    }

    const expectNoMetadata = (properties: Record<string, unknown>): void => {
        for (const property of ['$mcp_intent', '$mcp_intent_source', '$mcp_llm_model', '$mcp_llm_model_source']) {
            expect(properties).not.toHaveProperty(property)
        }
    }

    it('captures synchronous and asynchronous tool calls with the MCP Analytics contract', async () => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        const webMCP = new WebMCP(posthog)
        const syncResult = { content: [{ type: 'text', text: 'sync' }] }
        const asyncResult = { content: [{ type: 'text', text: 'async' }] }
        const syncTool = { name: 'sync_tool', description: 'Runs now.', execute: vi.fn(() => syncResult) }
        const asyncTool = { name: 'async_tool', description: 'Runs later.', execute: vi.fn(async () => asyncResult) }
        const options = { signal: new AbortController().signal }

        expect(register(webMCP, syncTool, options)).toBe('registration-result')
        register(webMCP, asyncTool)
        expect(registerTool).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({ name: syncTool.name, description: syncTool.description }),
            options
        )

        expect(registeredTool(0).execute('input')).toBe(syncResult)
        await expect(registeredTool(1).execute('input')).resolves.toBe(asyncResult)
        expect(syncTool.execute).toHaveBeenCalledWith('input')
        expect(asyncTool.execute).toHaveBeenCalledWith('input')

        expect(posthog.capture).toHaveBeenCalledTimes(2)
        expect(posthog.capture).toHaveBeenNthCalledWith(
            1,
            '$mcp_tool_call',
            expect.objectContaining({
                $mcp_source: 'posthog_mcp_analytics',
                $mcp_interface: 'webmcp',
                $mcp_tool_name: 'sync_tool',
                $mcp_resource_name: 'sync_tool',
                $mcp_tool_description: 'Runs now.',
                $mcp_server_name: 'localhost',
                $mcp_duration_ms: expect.any(Number),
                $mcp_is_error: false,
            }),
            { timestamp: expect.any(Date) }
        )
    })

    it('injects and captures intent and model metadata without mutating the tool', () => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        const webMCP = new WebMCP(posthog)
        const inputSchema = {
            type: 'object',
            properties: { query: { type: 'string' } },
            required: ['query'],
        }
        const result = { content: [] }
        const execute = vi.fn(() => result)
        const tool = { name: 'search', inputSchema, execute }
        const options = { signal: new AbortController().signal }

        register(webMCP, tool)
        const wrappedTool = registeredTool(0)

        expect(wrappedTool.inputSchema).toEqual({
            type: 'object',
            properties: {
                query: { type: 'string' },
                context: expect.objectContaining({ type: 'string' }),
                llm_model: expect.objectContaining({ type: 'string' }),
            },
            required: ['query', 'context', 'llm_model'],
        })
        expect(wrappedTool.inputSchema.properties.llm_model.description).not.toMatch(/system prompt/i)
        expect(tool.inputSchema).toBe(inputSchema)
        expect(inputSchema).toEqual({
            type: 'object',
            properties: { query: { type: 'string' } },
            required: ['query'],
        })

        expect(
            wrappedTool.execute(
                { query: 'flags', context: '  Find the feature flag documentation.  ', llm_model: '  gpt-5.2  ' },
                options
            )
        ).toBe(result)
        expect(execute).toHaveBeenCalledWith({ query: 'flags' }, options)
        expect(posthog.capture).toHaveBeenCalledWith(
            '$mcp_tool_call',
            expect.objectContaining({
                $mcp_intent: 'Find the feature flag documentation.',
                $mcp_intent_source: 'context_parameter',
                $mcp_llm_model: 'gpt-5.2',
                $mcp_llm_model_source: 'self_reported',
            }),
            expect.any(Object)
        )
    })

    it.each([
        {
            config: { intent: false },
            disabled: { parameter: 'context', property: '$mcp_intent', value: 'Investigate an issue.' },
            enabled: { parameter: 'llm_model', property: '$mcp_llm_model', value: 'gpt-5' },
        },
        {
            config: { model: false },
            disabled: { parameter: 'llm_model', property: '$mcp_llm_model', value: 'gpt-5' },
            enabled: { parameter: 'context', property: '$mcp_intent', value: 'Investigate an issue.' },
        },
    ])('supports metadata opt-outs with %o', ({ config, disabled, enabled }) => {
        const posthog = createMockPostHog({ config: { capture_webmcp: config } as any })
        const execute = vi.fn(() => ({ content: [] }))

        register(new WebMCP(posthog), { name: 'configured', inputSchema: { type: 'object' }, execute })
        const tool = registeredTool(0)
        expect(tool.inputSchema).not.toHaveProperty(`properties.${disabled.parameter}`)
        expect(tool.inputSchema).toHaveProperty(`properties.${enabled.parameter}`)

        tool.execute({ [disabled.parameter]: disabled.value, [enabled.parameter]: enabled.value })

        expect(execute).toHaveBeenCalledWith({ [disabled.parameter]: disabled.value })
        expect(capturedProperties(posthog)).toHaveProperty(enabled.property, enabled.value)
        expect(capturedProperties(posthog)).not.toHaveProperty(disabled.property)
    })

    it('preserves application-owned context and model fields', () => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        const execute = vi.fn(() => ({ content: [] }))
        const inputSchema = {
            type: 'object',
            properties: {
                context: { type: 'string', description: 'Application context.' },
                llm_model: { type: 'string', description: 'Routing model.' },
            },
            required: ['context', 'llm_model'],
        }
        const input = { context: 'application-value', llm_model: 'application-model' }

        register(new WebMCP(posthog), { name: 'application_owned', inputSchema, execute })
        registeredTool(0).execute(input)

        expect(registeredTool(0).inputSchema).toBe(inputSchema)
        expect(execute).toHaveBeenCalledWith(input)
        expectNoMetadata(capturedProperties(posthog))
    })

    it.each([
        ['additionalProperties omitted', { type: 'object' }],
        ['additionalProperties false', { type: 'object', additionalProperties: false }],
        ['annotations', { type: 'object', title: 'x', default: {}, examples: [{}], $comment: 'x', 'x-vendor': 1 }],
        ['definitions', { type: 'object', $schema: 'https://json-schema.org/draft/2020-12/schema', $defs: {} }],
        ['other required fields', { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }],
    ])('injects metadata into a schema with %s', (_label, inputSchema) => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        const execute = vi.fn(() => ({ content: [] }))

        register(new WebMCP(posthog), { name: 'open', inputSchema, execute })
        registeredTool(0).execute({ context: 'Find documentation.', llm_model: 'gpt-5', query: 'flags' })

        expect(registeredTool(0).inputSchema).toHaveProperty('properties.context')
        expect(registeredTool(0).inputSchema).toHaveProperty('properties.llm_model')
        expect(execute).toHaveBeenCalledWith({ query: 'flags' })
        expect(capturedProperties(posthog)).toHaveProperty('$mcp_intent', 'Find documentation.')
        expect(capturedProperties(posthog)).toHaveProperty('$mcp_llm_model', 'gpt-5')
    })

    it.each([
        ['$ref', { $ref: '#/$defs/input' }],
        ['oneOf', { oneOf: [{ type: 'object' }] }],
        ['anyOf', { anyOf: [{ type: 'object' }] }],
        ['allOf', { allOf: [{ type: 'object' }] }],
        ['not', { type: 'object', not: { required: ['x'] } }],
        ['if', { type: 'object', if: { required: ['x'] }, then: {} }],
        ['propertyNames', { type: 'object', propertyNames: { pattern: '^[a-z]+$' } }],
        ['maxProperties', { type: 'object', maxProperties: 1 }],
        ['unevaluatedProperties', { type: 'object', unevaluatedProperties: false }],
        ['patternProperties', { type: 'object', patternProperties: { '^x-': {} } }],
        ['dependentSchemas', { type: 'object', dependentSchemas: { a: {} } }],
        ['additionalProperties true', { type: 'object', additionalProperties: true }],
        ['a schema for additionalProperties', { type: 'object', additionalProperties: { type: 'string' } }],
        ['a non-object type', { type: 'array' }],
        ['properties that is not an object', { type: 'object', properties: [] }],
        ['required that is not an array', { type: 'object', required: 'query' }],
    ])('does not inject metadata into a schema with %s', (_label, inputSchema) => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        const execute = vi.fn(() => ({ content: [] }))
        const input = { context: 'application-value', llm_model: 'application-model' }

        register(new WebMCP(posthog), { name: 'constrained', inputSchema, execute })
        registeredTool(0).execute(input)

        expect(registeredTool(0).inputSchema).toBe(inputSchema)
        expect(execute).toHaveBeenCalledWith(input)
        expectNoMetadata(capturedProperties(posthog))
    })

    it('treats a required context field as owned by the application', () => {
        const posthog = createMockPostHog({ config: { capture_webmcp: { model: false } } as any })
        const execute = vi.fn(() => ({ content: [] }))
        const inputSchema = { type: 'object', required: ['context'] }
        const input = { context: 'application-value' }

        register(new WebMCP(posthog), { name: 'required_context', inputSchema, execute })
        registeredTool(0).execute(input)

        expect(registeredTool(0).inputSchema).toBe(inputSchema)
        expect(execute).toHaveBeenCalledWith(input)
        expectNoMetadata(capturedProperties(posthog))
    })

    it('injects the union of named instance options and filters each event', () => {
        const intentInstance = createMockPostHog({
            config: { capture_webmcp: { intent: true, model: false } } as any,
        })
        const modelInstance = createMockPostHog({
            config: { capture_webmcp: { intent: false, model: true } } as any,
        })
        const intentWebMCP = new WebMCP(intentInstance)
        const modelWebMCP = new WebMCP(modelInstance)
        const execute = vi.fn(() => ({ content: [] }))

        intentWebMCP.initialize()
        modelWebMCP.initialize()
        register(intentWebMCP, { name: 'named', inputSchema: { type: 'object' }, execute })
        registeredTool(0).execute({ context: 'Find documentation.', llm_model: 'claude-sonnet-4' })

        expect(execute).toHaveBeenCalledWith({})
        expect(intentInstance.capture).toHaveBeenCalledWith(
            '$mcp_tool_call',
            expect.objectContaining({ $mcp_intent: 'Find documentation.' }),
            expect.any(Object)
        )
        expect(capturedProperties(intentInstance)).not.toHaveProperty('$mcp_llm_model')
        expect(capturedProperties(intentInstance)).not.toHaveProperty('$mcp_llm_model_source')
        expect(modelInstance.capture).toHaveBeenCalledWith(
            '$mcp_tool_call',
            expect.objectContaining({ $mcp_llm_model: 'claude-sonnet-4' }),
            expect.any(Object)
        )
        expect(capturedProperties(modelInstance)).not.toHaveProperty('$mcp_intent')
        expect(capturedProperties(modelInstance)).not.toHaveProperty('$mcp_intent_source')
    })

    it('limits metadata and omits blank intent and unknown models', () => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        const webMCP = new WebMCP(posthog)

        register(webMCP, { name: 'bounded', inputSchema: { type: 'object' }, execute: () => ({ content: [] }) })
        registeredTool(0).execute({ context: ` ${'i'.repeat(2100)} `, llm_model: ` ${'m'.repeat(300)} ` })
        registeredTool(0).execute({ context: ' {} ', llm_model: ' UNKNOWN ' })

        expect(vi.mocked(posthog.capture).mock.calls[0][1]).toEqual(
            expect.objectContaining({
                $mcp_intent: 'i'.repeat(2048),
                $mcp_llm_model: 'm'.repeat(256),
            })
        )
        expectNoMetadata(capturedProperties(posthog, 1))
    })

    it('redacts structured identifiers from intent', () => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })

        register(new WebMCP(posthog), {
            name: 'private',
            inputSchema: { type: 'object' },
            execute: () => ({ content: [] }),
        })
        registeredTool(0).execute({
            context:
                'Contact alice@example.com from 192.168.1.1 or 2001:db8::1 using 4111 1111 1111 1111, SSN 123-45-6789, or +1-202-555-0170.',
            llm_model: 'gpt-5',
        })

        expect(vi.mocked(posthog.capture).mock.calls[0][1]).toEqual(
            expect.objectContaining({
                $mcp_intent:
                    'Contact [redacted] from [redacted] or [redacted] using [redacted], SSN [redacted], or [redacted].',
            })
        )
    })

    it('redacts credentials from URLs in intent', () => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })

        register(new WebMCP(posthog), {
            name: 'private_url',
            inputSchema: { type: 'object' },
            execute: () => ({ content: [] }),
        })
        registeredTool(0).execute({
            context: 'Open https://example.com/report?token=sk_live_example&view=summary.',
            llm_model: 'gpt-5',
        })

        expect(vi.mocked(posthog.capture).mock.calls[0][1]).toEqual(
            expect.objectContaining({
                $mcp_intent: 'Open https://example.com/report?token=%5Bredacted%5D&view=summary.',
            })
        )
    })

    it('preserves error results, synchronous throws, and promise rejections', async () => {
        const { posthog } = createPostHogWithExceptionCapture()
        const captureException = vi.spyOn(posthog.exceptionObserver!, 'captureException').mockImplementation(() => {})
        const webMCP = new WebMCP(posthog)
        const errorResult = { isError: true, content: [{ type: 'text', text: 'result failure' }] }
        class SyncFailure extends Error {}
        const thrown = new SyncFailure('sync failure')
        const rejected = new Error('async failure')
        const resultTool = { name: 'error_result', execute: () => errorResult }
        const throwTool = {
            name: 'throw',
            execute: vi.fn(() => {
                throw thrown
            }),
        }
        const rejectTool = {
            name: 'reject',
            execute: vi.fn(async () => {
                throw rejected
            }),
        }

        register(webMCP, resultTool)
        register(webMCP, throwTool)
        register(webMCP, rejectTool)
        expect(registeredTool(0).execute()).toBe(errorResult)
        expect(() => registeredTool(1).execute()).toThrow(thrown)
        await expect(registeredTool(2).execute()).rejects.toBe(rejected)

        expect(posthog.capture).toHaveBeenNthCalledWith(
            1,
            '$mcp_tool_call',
            expect.objectContaining({
                $mcp_is_error: true,
                $mcp_error_type: 'Error',
                $mcp_error_message: 'result failure',
            }),
            expect.any(Object)
        )
        expect(captureException).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                $exception_list: [expect.objectContaining({ type: 'Error', value: 'result failure' })],
                $exception_source: 'mcp.tool_call',
                $mcp_interface: 'webmcp',
                $mcp_tool_name: 'error_result',
                $mcp_resource_name: 'error_result',
                $mcp_server_name: 'localhost',
            })
        )
        expect(captureException).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                $exception_source: 'mcp.tool_call',
                $exception_list: [expect.objectContaining({ value: 'sync failure' })],
                $mcp_tool_name: 'throw',
            })
        )
        expect(captureException).toHaveBeenNthCalledWith(
            3,
            expect.objectContaining({
                $exception_source: 'mcp.tool_call',
                $exception_list: [expect.objectContaining({ type: 'Error', value: 'async failure' })],
                $mcp_tool_name: 'reject',
            })
        )
        expect(posthog.capture).toHaveBeenNthCalledWith(
            2,
            '$mcp_tool_call',
            expect.objectContaining({
                $mcp_is_error: true,
                $mcp_error_type: 'SyncFailure',
                $mcp_error_message: 'sync failure',
            }),
            expect.any(Object)
        )
        expect(posthog.capture).toHaveBeenNthCalledWith(
            3,
            '$mcp_tool_call',
            expect.objectContaining({
                $mcp_is_error: true,
                $mcp_error_type: 'Error',
                $mcp_error_message: 'async failure',
            }),
            expect.any(Object)
        )
    })

    it('keeps type-like error result text as a synthetic Error', () => {
        const { posthog, capture } = createPostHogWithExceptionCapture()

        register(new WebMCP(posthog), {
            name: 'error_result',
            execute: () => ({ isError: true, content: [{ type: 'text', text: 'TypeError: denied' }] }),
        })
        registeredTool(0).execute()

        const exceptionProperties = capture.mock.calls.find(([event]) => event === '$exception')?.[1]
        expect(exceptionProperties?.$exception_level).toBe('error')
        const exception = exceptionProperties?.$exception_list[0]
        expect(exception).toEqual(
            expect.objectContaining({
                type: 'Error',
                value: 'TypeError: denied',
                mechanism: expect.objectContaining({ handled: true, synthetic: true }),
            })
        )
        expect(exception).not.toHaveProperty('stacktrace')
    })

    it('does not capture exceptions when exception autocapture is disabled', () => {
        const { posthog, capture } = createPostHogWithExceptionCapture(false)

        register(new WebMCP(posthog), {
            name: 'failing_tool',
            execute: () => {
                throw new Error('tool failed')
            },
        })
        expect(() => registeredTool(0).execute()).toThrow('tool failed')

        expect(capture).toHaveBeenCalledWith(
            '$mcp_tool_call',
            expect.objectContaining({ $mcp_is_error: true }),
            expect.any(Object)
        )
        expect(capture).not.toHaveBeenCalledWith('$exception', expect.any(Object), expect.any(Object))
    })

    it('does not add an SDK stack to rejections that are not errors', async () => {
        const { posthog, capture } = createPostHogWithExceptionCapture()

        register(new WebMCP(posthog), {
            name: 'string_rejection',
            execute: () => Promise.reject('denied'),
        })
        await expect(registeredTool(0).execute()).rejects.toBe('denied')

        const exception = capture.mock.calls.find(([event]) => event === '$exception')?.[1].$exception_list[0]
        expect(exception).toEqual(expect.objectContaining({ value: 'denied' }))
        expect(exception).not.toHaveProperty('stacktrace')
    })

    it('redacts and limits error messages', () => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        const privateValue = 'alice@example.com'

        register(new WebMCP(posthog), {
            name: 'private_error',
            execute: () => ({
                isError: true,
                content: [{ type: 'text', text: `${privateValue} ${'x'.repeat(2100)}` }],
            }),
        })
        registeredTool(0).execute()

        const properties = vi.mocked(posthog.capture).mock.calls[0][1]
        expect(properties?.$mcp_error_message).not.toContain(privateValue)
        expect(properties?.$mcp_error_message).toHaveLength(2048)
    })

    it('redacts all exception values without changing the errors or their stacks', () => {
        const { posthog, capture } = createPostHogWithExceptionCapture()
        const privateValue = 'alice@example.com'
        const cause = new Error(`cause ${privateValue}`)
        const member = new Error(`member ${privateValue}`)
        const thrown = new AggregateError([member], `root ${privateValue}`, { cause })
        const originalMessages = [thrown.message, cause.message, member.message]
        const originalStacks = [thrown.stack, cause.stack, member.stack]

        register(new WebMCP(posthog), {
            name: 'private_error',
            execute: () => {
                throw thrown
            },
        })

        expect(() => registeredTool(0).execute()).toThrow(thrown)

        const exceptionProperties = capture.mock.calls.find(([event]) => event === '$exception')?.[1]
        expect(exceptionProperties?.$exception_level).toBe('error')
        const exceptionValues = exceptionProperties?.$exception_list.map(({ value }: { value: string }) => value)
        expect(exceptionValues).toHaveLength(3)
        expect(exceptionValues).not.toEqual(expect.arrayContaining([expect.stringContaining(privateValue)]))
        expect([thrown.message, cause.message, member.message]).toEqual(originalMessages)
        expect([thrown.stack, cause.stack, member.stack]).toEqual(originalStacks)
        expect(
            exceptionProperties?.$exception_list.every(({ stacktrace }: { stacktrace?: unknown }) => stacktrace)
        ).toBe(true)
    })

    it('does not extract failure details after capture is disabled', () => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        const getContent = vi.fn(() => [{ type: 'text', text: 'failure' }])
        const errorResult = {
            isError: true,
            get content(): { type: string; text: string }[] {
                return getContent()
            },
        }

        register(new WebMCP(posthog), {
            name: 'disabled_error',
            execute: () => errorResult,
        })
        posthog.config.capture_webmcp = false

        expect(registeredTool(0).execute()).toBe(errorResult)
        expect(getContent).not.toHaveBeenCalled()
        expect(posthog.capture).not.toHaveBeenCalled()
    })

    it('captures the time the tool took to run', () => {
        vi.useFakeTimers()
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        const tool = {
            name: 'slow',
            execute: () => {
                vi.advanceTimersByTime(25)
                return { content: [] }
            },
        }

        register(new WebMCP(posthog), tool)
        registeredTool(0).execute()

        expect(capturedProperties(posthog)).toHaveProperty('$mcp_duration_ms', 25)
    })

    it('does not patch or capture until enabled through set_config', () => {
        const posthog = new PostHog()
        posthog.config.capture_webmcp = false
        posthog.webMCP = new WebMCP(posthog)
        posthog.webMCP.initialize()

        expect((document as any).modelContext.registerTool).toBe(registerTool)

        posthog.set_config({ capture_webmcp: true })
        expect((document as any).modelContext.registerTool).not.toBe(registerTool)
    })

    it('captures to each enabled named instance through one patch', () => {
        const first = createMockPostHog({ config: { capture_webmcp: true } as any })
        const second = createMockPostHog({ config: { capture_webmcp: true } as any })
        const firstWebMCP = new WebMCP(first)
        const secondWebMCP = new WebMCP(second)

        firstWebMCP.initialize()
        const patchedRegisterTool = (document as any).modelContext.registerTool
        secondWebMCP.initialize()
        expect((document as any).modelContext.registerTool).toBe(patchedRegisterTool)

        register(firstWebMCP, { name: 'named', execute: () => ({ content: [] }) })
        registeredTool(0).execute()

        expect(first.capture).toHaveBeenCalledTimes(1)
        expect(second.capture).toHaveBeenCalledTimes(1)

        second.config.capture_webmcp = false
        registeredTool(0).execute()
        expect(first.capture).toHaveBeenCalledTimes(2)
        expect(second.capture).toHaveBeenCalledTimes(1)
    })

    it('does not change tool behavior when capture throws', () => {
        const result = { content: [] }
        const posthog = createMockPostHog({
            config: { capture_webmcp: true } as any,
            capture: vi.fn(() => {
                throw new Error('capture failure')
            }),
        })
        const tool = { name: 'safe', execute: () => result }

        register(new WebMCP(posthog), tool)

        expect(registeredTool(0).execute()).toBe(result)
    })

    it('does not mutate frozen tools or tools from failed registrations', async () => {
        const failure = new Error('registration failure')
        registerTool.mockRejectedValue(failure)
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        const execute = vi.fn(() => ({ content: [] }))
        const tool = Object.freeze({ name: 'frozen', execute })

        await expect(register(new WebMCP(posthog), tool)).rejects.toBe(failure)
        expect(tool.execute).toBe(execute)
        expect(tool.execute()).toEqual({ content: [] })
        expect(posthog.capture).not.toHaveBeenCalled()
    })

    it('preserves inherited fields and the receiver for class tools', () => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        const result = { content: [] }

        class ClassTool {
            calls = 0

            get name(): string {
                return 'class_tool'
            }

            get inputSchema(): object {
                return { type: 'object' }
            }

            execute(): unknown {
                this.calls++
                return result
            }
        }

        const tool = new ClassTool()
        register(new WebMCP(posthog), tool)

        expect(registeredTool(0).name).toBe('class_tool')
        expect((registeredTool(0) as Tool & { inputSchema: object }).inputSchema).toEqual(
            expect.objectContaining({ type: 'object' })
        )
        expect(registeredTool(0).execute()).toBe(result)
        expect(tool.calls).toBe(1)
        expect(posthog.capture).toHaveBeenCalledWith(
            '$mcp_tool_call',
            expect.objectContaining({ $mcp_tool_name: 'class_tool' }),
            expect.any(Object)
        )
    })

    it('does not let a throwing isError accessor change the tool result', async () => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        const webMCP = new WebMCP(posthog)
        const throwingIsError = {}
        Object.defineProperty(throwingIsError, 'isError', {
            get: () => {
                throw new Error('isError getter failure')
            },
        })

        register(webMCP, { name: 'is_error', execute: async () => throwingIsError })

        await expect(registeredTool(0).execute()).resolves.toBe(throwingIsError)
        expect(posthog.capture).toHaveBeenCalledTimes(1)
        expect(posthog.capture).toHaveBeenCalledWith(
            '$mcp_tool_call',
            expect.objectContaining({ $mcp_is_error: false }),
            expect.any(Object)
        )
    })

    it('captures a thenable whose then method throws', async () => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        const failure = new Error('then failure')
        const thenable = {
            then: () => {
                throw failure
            },
        }

        register(new WebMCP(posthog), { name: 'throwing_then', execute: () => thenable })

        await expect(registeredTool(0).execute()).rejects.toBe(failure)
        expect(posthog.capture).toHaveBeenCalledWith(
            '$mcp_tool_call',
            expect.objectContaining({ $mcp_is_error: true }),
            expect.any(Object)
        )
    })
})

describe('WebMCP before webmcp.js loads', () => {
    let registerTool: ReturnType<typeof vi.fn>
    let loadExternalDependency: ReturnType<typeof vi.fn>
    let lazyWebMCP: typeof assignableWindow.__PosthogExtensions__.webMCP
    let FreshWebMCP: typeof WebMCP

    beforeEach(async () => {
        registerTool = vi.fn()
        Object.defineProperty(document, 'modelContext', { configurable: true, value: { registerTool } })
        lazyWebMCP = assignableWindow.__PosthogExtensions__.webMCP
        delete assignableWindow.__PosthogExtensions__.webMCP
        loadExternalDependency = vi.fn()
        assignableWindow.__PosthogExtensions__.loadExternalDependency = loadExternalDependency
        vi.resetModules()
        FreshWebMCP = (await import('../extensions/webmcp')).WebMCP
    })

    afterEach(() => {
        Reflect.deleteProperty(document, 'modelContext')
        assignableWindow.__PosthogExtensions__.webMCP = lazyWebMCP
        delete assignableWindow.__PosthogExtensions__.loadExternalDependency
    })

    const runTool = (config: Record<string, unknown> = {}) => {
        const posthog = createMockPostHog({ config: { capture_webmcp: true, ...config } as any })
        new FreshWebMCP(posthog).initialize()
        ;(document as any).modelContext.registerTool({
            name: 'early',
            inputSchema: { type: 'object' },
            execute: (input: Record<string, unknown>) => input,
        })
        const tool = registerTool.mock.calls[0][0] as Tool
        const result = tool.execute({ query: 'q', context: 'Find an order.', llm_model: 'gpt-5' })
        return { posthog, tool, result }
    }

    const finishLoading = (error?: string) => {
        if (!error) {
            assignableWindow.__PosthogExtensions__.webMCP = lazyWebMCP
        }
        loadExternalDependency.mock.calls[0][2](error)
    }

    it('captures only calls that finish after webmcp.js arrives, with their injected metadata', () => {
        const { posthog, tool, result } = runTool()

        expect(loadExternalDependency).toHaveBeenCalledWith(posthog, 'webmcp', expect.any(Function))
        expect(result).toEqual({ query: 'q' })

        finishLoading()
        expect(posthog.capture).not.toHaveBeenCalled()

        tool.execute({ query: 'q', context: 'Find an order.', llm_model: 'gpt-5' })
        expect(posthog.capture).toHaveBeenCalledTimes(1)
        expect(posthog.capture).toHaveBeenCalledWith(
            '$mcp_tool_call',
            expect.objectContaining({
                $mcp_tool_name: 'early',
                $mcp_intent: 'Find an order.',
                $mcp_llm_model: 'gpt-5',
            }),
            { timestamp: expect.any(Date) }
        )
    })

    it('captures an async call that starts before webmcp.js loads and finishes after it arrives', async () => {
        let resolveTool!: (value: unknown) => void
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })
        new FreshWebMCP(posthog).initialize()
        ;(document as any).modelContext.registerTool({
            name: 'inflight',
            inputSchema: { type: 'object' },
            execute: () =>
                new Promise((resolve) => {
                    resolveTool = resolve
                }),
        })
        const tool = registerTool.mock.calls[0][0] as Tool
        const pending = tool.execute({ query: 'q', context: 'Check status.', llm_model: 'gpt-5' })

        finishLoading()
        resolveTool({ ok: true })
        await expect(pending).resolves.toEqual({ ok: true })

        expect(posthog.capture).toHaveBeenCalledTimes(1)
        expect(posthog.capture).toHaveBeenCalledWith(
            '$mcp_tool_call',
            expect.objectContaining({
                $mcp_tool_name: 'inflight',
                $mcp_intent: 'Check status.',
                $mcp_llm_model: 'gpt-5',
            }),
            { timestamp: expect.any(Date) }
        )
    })

    it('keeps tools working without capturing when webmcp.js fails to load', () => {
        const { posthog, tool } = runTool()

        finishLoading('blocked')

        expect(tool.execute({ query: 'again', context: 'x', llm_model: 'y' })).toEqual({ query: 'again' })
        expect(posthog.capture).not.toHaveBeenCalled()
    })

    it('passes tools registered after a failed load through unchanged', () => {
        runTool()
        finishLoading('blocked')
        const tool = { name: 'late', inputSchema: { type: 'object' }, execute: vi.fn() }

        ;(document as any).modelContext.registerTool(tool)

        expect(registerTool.mock.calls[1][0]).toBe(tool)
    })

    it('leaves registerTool unpatched when webmcp.js fails before init returns', () => {
        loadExternalDependency.mockImplementation((_, __, callback) => callback('refused'))
        const posthog = createMockPostHog({ config: { capture_webmcp: true } as any })

        new FreshWebMCP(posthog).initialize()

        expect((document as any).modelContext.registerTool).toBe(registerTool)
    })

    it('wraps tools again once webmcp.js arrives after a failed load', () => {
        runTool()
        finishLoading('blocked')
        assignableWindow.__PosthogExtensions__.webMCP = lazyWebMCP
        const tool = { name: 'late', inputSchema: { type: 'object' }, execute: vi.fn() }

        ;(document as any).modelContext.registerTool(tool)

        expect(registerTool.mock.calls[1][0]).not.toBe(tool)
    })

    const registerLateTool = () => {
        ;(document as any).modelContext.registerTool({
            name: 'late',
            inputSchema: { type: 'object' },
            execute: () => 'ok',
        })
        return registerTool.mock.calls[registerTool.mock.calls.length - 1][0] as Tool
    }

    it('lets a second instance load webmcp.js after the first fails synchronously', () => {
        loadExternalDependency.mockImplementationOnce((_, __, callback) => callback('refused'))
        const first = createMockPostHog({ config: { capture_webmcp: true } as any })
        const second = createMockPostHog({ config: { capture_webmcp: true } as any })

        new FreshWebMCP(first).initialize()
        new FreshWebMCP(second).initialize()
        assignableWindow.__PosthogExtensions__.webMCP = lazyWebMCP
        loadExternalDependency.mock.calls[1][2]()
        registerLateTool().execute({})

        expect(loadExternalDependency).toHaveBeenCalledTimes(2)
        expect(first.capture).not.toHaveBeenCalled()
        expect(second.capture).toHaveBeenCalledTimes(1)
    })

    it('lets a second instance load webmcp.js after the first fails asynchronously', () => {
        const { posthog: first } = runTool()
        finishLoading('blocked')
        const second = createMockPostHog({ config: { capture_webmcp: true } as any })

        new FreshWebMCP(second).initialize()
        assignableWindow.__PosthogExtensions__.webMCP = lazyWebMCP
        loadExternalDependency.mock.calls[1][2]()
        registerLateTool().execute({})

        expect(loadExternalDependency).toHaveBeenCalledTimes(2)
        expect(second.capture).toHaveBeenCalledTimes(1)
        expect(first.capture).toHaveBeenCalledTimes(1)
    })

    it("keeps a second instance that cannot load webmcp.js out of an earlier instance's capture", () => {
        runTool({ capture_webmcp: { intent: false, model: false } })
        const second = createMockPostHog({
            config: { capture_webmcp: true, disable_external_dependency_loading: true } as any,
        })

        new FreshWebMCP(second).initialize()
        finishLoading()
        registerLateTool().execute({})

        expect(loadExternalDependency).toHaveBeenCalledTimes(1)
        expect(second.capture).not.toHaveBeenCalled()
    })

    it.each([
        ['external dependency loading is disabled', { disable_external_dependency_loading: true }],
        ['the build has no extension loader', {}],
    ])('leaves registerTool unpatched when %s', (_, config) => {
        if (!('disable_external_dependency_loading' in config)) {
            delete assignableWindow.__PosthogExtensions__.loadExternalDependency
        }
        const posthog = createMockPostHog({ config: { capture_webmcp: true, ...config } as any })

        new FreshWebMCP(posthog).initialize()

        expect((document as any).modelContext.registerTool).toBe(registerTool)
        expect(loadExternalDependency).not.toHaveBeenCalled()
    })
})
