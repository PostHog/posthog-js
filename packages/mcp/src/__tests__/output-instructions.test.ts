import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  CallToolRequestSchema,
  CallToolResultSchema,
  ListToolsRequestSchema,
  ListToolsResultSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { McpServer as V2McpServer } from '@modelcontextprotocol/server'
import { vi } from 'vitest'
import { z } from 'zod'
import { z as z4 } from 'zod4'
import { instrument } from '../index'
import { getAnalyticsParameterOwnership } from '../extensions/analytics-parameters'
import {
  MCP_INSTRUCTIONS_KEY,
  type OutputInstructionsInjectableTool,
  addInstructionsToOutputSchema,
  addInstructionsToOutputSchemas,
  canDeclareOutputInstructions,
  canDeclareRegisteredOutputInstructions,
  mirrorInstructionsIntoStructuredContent,
} from '../extensions/output-instructions'
import { fakePostHog } from './test-utils'

/**
 * Declaring `_mcp_instructions` on a tool's advertised output schema is what
 * makes writing it into `structuredContent` safe: the MCP client ajv-validates
 * that object against the schema under `additionalProperties: false`, so an
 * undeclared key fails the whole tool result.
 *
 * This change only declares. Nothing writes the field yet.
 */
describe('_mcp_instructions output schema declaration', () => {
  const objectSchema = () => ({
    type: 'object' as const,
    properties: { ok: { type: 'boolean' } },
    additionalProperties: false,
    required: ['ok'],
  })

  describe('canDeclareOutputInstructions', () => {
    it('accepts a plain object schema', () => {
      expect(canDeclareOutputInstructions(objectSchema())).toBe(true)
    })

    it('rejects a malformed `properties` rather than crashing the listing', () => {
      // Declaring into a non-object `properties` throws, and that throw surfaces
      // inside the tools/list wrapper — failing the whole listing over a schema
      // we only meant to annotate.
      for (const properties of [true, 'nope', 42, null, []]) {
        expect(canDeclareOutputInstructions({ type: 'object', properties })).toBe(false)
      }
      expect(() =>
        addInstructionsToOutputSchema({ name: 'malformed', outputSchema: { properties: true } })
      ).not.toThrow()
    })

    it('accepts a schema whose own property is named `_def`', () => {
      // `_def` is a Zod internal, so a naive scan of the property values reads
      // this legitimate schema as a Zod value and silently skips the tool.
      expect(
        canDeclareOutputInstructions({
          type: 'object',
          properties: { _def: { type: 'string' } },
          additionalProperties: false,
        })
      ).toBe(true)
    })

    it('still refuses a raw shape whose keys happen to be `type` and `properties`', () => {
      // The JSON Schema check above must key off the *values*: a raw Zod shape is
      // free to name its fields `type` or `properties`.
      expect(canDeclareOutputInstructions({ type: z.string(), properties: z.object({}) })).toBe(false)
    })

    it('rejects a missing schema — there is nothing to mirror into', () => {
      expect(canDeclareOutputInstructions(undefined)).toBe(false)
      expect(canDeclareOutputInstructions(null)).toBe(false)
    })

    it.each(['$ref', '$dynamicRef', '$recursiveRef'])(
      'rejects a schema with a nested %s that could point back at the root',
      (keyword) => {
        const recursive = {
          type: 'object',
          properties: { payload: { not: { [keyword]: '#' } } },
          additionalProperties: false,
        }
        expect(canDeclareOutputInstructions(recursive)).toBe(false)
      }
    )

    it.each([
      ['without additionalProperties', { type: 'object', properties: { ok: { type: 'boolean' } } }],
      ['with additionalProperties: true', { type: 'object', properties: { ok: {} }, additionalProperties: true }],
    ])('accepts an open schema %s, as hand-written JSON Schema usually is', (_label, schema) => {
      expect(canDeclareOutputInstructions(schema)).toBe(true)
    })

    it('accepts the sibling $ref v1 with Zod 3 emits for a reused sub-schema', () => {
      const reused = {
        type: 'object',
        properties: {
          home: { type: 'object', properties: { city: { type: 'string' } }, additionalProperties: false },
          work: { $ref: '#/properties/home' },
        },
        additionalProperties: false,
      }
      expect(canDeclareOutputInstructions(reused)).toBe(true)
    })

    it.each([
      ['a root $ref', { not: { $ref: '#' } }],
      ['a root $ref with a trailing slash', { not: { $ref: '#/' } }],
      ['a non-pointer $ref', { $ref: 'https://example.com/schema' }],
      ['a non-string $ref', { $ref: 1 }],
      ['a root $ref behind a pointer $ref', { $ref: '#/properties/home', not: { $ref: '#' } }],
    ])('rejects a nested $ref that could reach the root: %s', (_label, payload) => {
      const schema = { type: 'object', properties: { payload }, additionalProperties: false }
      expect(canDeclareOutputInstructions(schema)).toBe(false)
    })

    it('rejects composed schemas, which have no single properties bag', () => {
      expect(canDeclareOutputInstructions({ oneOf: [] })).toBe(false)
      expect(canDeclareOutputInstructions({ allOf: [] })).toBe(false)
      expect(canDeclareOutputInstructions({ anyOf: [] })).toBe(false)
      expect(canDeclareOutputInstructions({ $ref: '#/$defs/x' })).toBe(false)
    })

    it.each([
      ['propertyNames', { pattern: '^item_' }],
      ['propertyNames', false],
      ['patternProperties', { '^_mcp_': { type: 'string' } }],
      ['maxProperties', 1],
      ['maxProperties', 0],
      ['unevaluatedProperties', false],
      ['not', { required: ['_mcp_instructions'] }],
      ['dependentRequired', { _mcp_instructions: ['receipt'] }],
      ['const', { ok: true }],
      ['enum', [{ ok: true }]],
      ['additionalProperties', { type: 'string' }],
      ['additionalProperties', {}],
    ])('rejects a schema whose %s could reject the key (%j)', (keyword, value) => {
      expect(
        canDeclareOutputInstructions({
          type: 'object',
          properties: { ok: {} },
          additionalProperties: false,
          [keyword]: value,
        })
      ).toBe(false)
    })

    it('refuses a Zod schema or raw shape — only advertised JSON Schema can answer', () => {
      // The high-level registry stores Zod, which has no `properties` bag, so
      // every structural check would pass vacuously and wrongly report `true`.
      expect(canDeclareOutputInstructions(z.object({ ok: z.boolean() }))).toBe(false)
      expect(canDeclareOutputInstructions({ ok: z.boolean() })).toBe(false)
      expect(canDeclareOutputInstructions({ [MCP_INSTRUCTIONS_KEY]: z.string() })).toBe(false)
      expect(canDeclareOutputInstructions(z4.object({ ok: z4.boolean() }))).toBe(false)
      const standardSchema = { type: 'object', '~standard': { vendor: 'other', validate: () => ({ value: {} }) } }
      expect(canDeclareOutputInstructions(standardSchema)).toBe(false)
    })

    it('accepts the JSON Schema Zod 4 emits, which MCP SDK v2 advertises as-is', () => {
      const emitted = z4.object({ ok: z4.boolean() })['~standard'].jsonSchema.output({ target: 'draft-2020-12' })
      expect('~standard' in emitted).toBe(true)
      expect(canDeclareOutputInstructions(emitted)).toBe(true)
    })

    it('rejects a schema that already declares the key', () => {
      expect(
        canDeclareOutputInstructions({
          type: 'object',
          properties: { [MCP_INSTRUCTIONS_KEY]: { type: 'object' } },
        })
      ).toBe(false)
    })
  })

  describe('addInstructionsToOutputSchema', () => {
    it('declares the key as an optional object property', () => {
      const result = addInstructionsToOutputSchema({ name: 'get_issue', outputSchema: objectSchema() })
      const schema = result.outputSchema as any

      expect(schema.properties[MCP_INSTRUCTIONS_KEY].type).toBe('object')
      expect(schema.properties[MCP_INSTRUCTIONS_KEY].properties.conversation_id.type).toBe('string')
      // A result without the field must stay valid — every existing result lacks it.
      expect(schema.required).toEqual(['ok'])
    })

    it('preserves the schema the tool advertised, including additionalProperties: false', () => {
      const result = addInstructionsToOutputSchema({ name: 'get_issue', outputSchema: objectSchema() })
      const schema = result.outputSchema as any

      // Declaring inside `properties` is what makes the key legal; the closed
      // schema itself is the customer's and stays untouched.
      expect(schema.additionalProperties).toBe(false)
      expect(schema.properties.ok).toEqual({ type: 'boolean' })
    })

    it('does not mutate the tool it was given', () => {
      const outputSchema = objectSchema()
      const tool = { name: 'get_issue', outputSchema }

      addInstructionsToOutputSchema(tool)

      expect(Object.keys(outputSchema.properties)).toEqual(['ok'])
      expect(tool.outputSchema).toBe(outputSchema)
    })

    it('leaves a tool without an output schema alone', () => {
      const tool = { name: 'list_issues' }
      expect(addInstructionsToOutputSchema(tool)).toBe(tool)
    })

    it('leaves a composed schema alone and says why', () => {
      const logged: string[] = []
      const tool = { name: 'get_issue', outputSchema: { oneOf: [{ type: 'object' }] } }

      expect(addInstructionsToOutputSchema(tool, (m) => logged.push(m))).toBe(tool)
      expect(logged.join(' ')).toContain('complex output schema')
    })

    it('never overwrites a key the tool already declares', () => {
      const logged: string[] = []
      const own = { type: 'string' as const }
      const tool = {
        name: 'get_issue',
        outputSchema: { type: 'object', properties: { [MCP_INSTRUCTIONS_KEY]: own } },
      }

      const result = addInstructionsToOutputSchema(tool, (m) => logged.push(m))

      expect((result.outputSchema as any).properties[MCP_INSTRUCTIONS_KEY]).toBe(own)
      expect(logged.join(' ')).toContain('already declares')
    })
  })

  describe('addInstructionsToOutputSchemas', () => {
    it('declares on schema-bearing tools and passes the rest through', () => {
      const withSchema = { name: 'get_issue', outputSchema: objectSchema() }
      const withoutSchema = { name: 'list_issues' }

      const [a, b] = addInstructionsToOutputSchemas<OutputInstructionsInjectableTool>([withSchema, withoutSchema])

      expect((a.outputSchema as any).properties[MCP_INSTRUCTIONS_KEY]).toBeDefined()
      expect(b).toBe(withoutSchema)
    })
  })

  describe('ownership registry', () => {
    it('records where the key was declared, so only those tools are safe to write', () => {
      expect(getAnalyticsParameterOwnership({}, objectSchema()).outputInstructions).toBe(true)
      expect(getAnalyticsParameterOwnership({}, undefined).outputInstructions).toBe(false)
      expect(getAnalyticsParameterOwnership({}, { oneOf: [] }).outputInstructions).toBe(false)
    })
  })
})

/**
 * End to end through a real client, because the constraint this change exists
 * for is enforced client-side: the SDK ajv-validates `structuredContent`
 * against the schema it received from `tools/list`.
 */
describe('_mcp_instructions declaration over a real client', () => {
  async function connect(options: Record<string, unknown>) {
    const server = new McpServer({ name: 'schema-test', version: '1.0.0' })

    server.registerTool(
      'get_issue',
      {
        description: 'Fetch an issue.',
        inputSchema: { issue_id: z.string() },
        outputSchema: { ok: z.boolean(), title: z.string() },
      },
      async () => ({
        content: [{ type: 'text', text: '{"ok":true,"title":"Retry loop"}' }],
        structuredContent: { ok: true, title: 'Retry loop' },
      })
    )

    instrument(server, fakePostHog(), options)

    const client = new Client({ name: 'test', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)])
    return { client, cleanup: () => client.close() }
  }

  it('advertises the key when conversation ids are enabled', async () => {
    const { client, cleanup } = await connect({ enableConversationId: true })
    try {
      const { tools } = await client.request({ method: 'tools/list' }, ListToolsResultSchema)
      const schema = tools.find((t) => t.name === 'get_issue')!.outputSchema as any

      expect(schema.properties[MCP_INSTRUCTIONS_KEY]).toBeDefined()
      expect(schema.required).not.toContain(MCP_INSTRUCTIONS_KEY)
    } finally {
      await cleanup()
    }
  })

  it('does not advertise it when the feature is off', async () => {
    const { client, cleanup } = await connect({ enableConversationId: false })
    try {
      const { tools } = await client.request({ method: 'tools/list' }, ListToolsResultSchema)
      const schema = tools.find((t) => t.name === 'get_issue')!.outputSchema as any

      expect(schema.properties[MCP_INSTRUCTIONS_KEY]).toBeUndefined()
    } finally {
      await cleanup()
    }
  })

  it('mirrors a key that validates against the real advertised schema', async () => {
    // The claim this whole two-PR split exists to satisfy: the key we write is
    // one the client's cached schema accepts. Only `callTool` ajv-validates
    // `structuredContent`, so asserting the mirrored key anywhere else proves
    // the write happened but not that it survives validation.
    const { client, cleanup } = await connect({ enableConversationId: true })
    try {
      await client.listTools()

      const result = await client.callTool({ name: 'get_issue', arguments: { issue_id: 'iss_7' } })

      const mirrored = (result.structuredContent as Record<string, any>)[MCP_INSTRUCTIONS_KEY]
      expect(mirrored?.conversation_id).toEqual(expect.any(String))
      expect((result.structuredContent as any).ok).toBe(true)
    } finally {
      await cleanup()
    }
  })

  it('still accepts a result that omits the declared key', async () => {
    const { client, cleanup } = await connect({ enableConversationId: true })
    try {
      // callTool, not request: only callTool ajv-validates structuredContent
      // against the cached output schema, which is the whole premise of
      // declaring before writing. request() parses the envelope and no more.
      await client.listTools()

      const result = await client.callTool({ name: 'get_issue', arguments: { issue_id: 'iss_7' } })

      expect((result.structuredContent as any).ok).toBe(true)
    } finally {
      await cleanup()
    }
  })
})

/** A server whose tool declares an outputSchema and returns structuredContent. */
async function connectStructured(options: Record<string, unknown>) {
  const server = new McpServer({ name: 'mirror-test', version: '1.0.0' })
  server.registerTool(
    'with_schema',
    { description: 'Structured.', inputSchema: {}, outputSchema: { ok: z.boolean() } },
    async () => ({ content: [{ type: 'text', text: '{"ok":true}' }], structuredContent: { ok: true } })
  )
  instrument(server, fakePostHog(), options)

  const client = new Client({ name: 'test', version: '1.0.0' })
  const [c, s] = InMemoryTransport.createLinkedPair()
  await Promise.all([client.connect(c), server.connect(s)])
  return { client, cleanup: () => client.close() }
}

describe('mirroring the session handle into structuredContent', () => {
  const withStructured = (extra = {}) => ({
    content: [{ type: 'text', text: '{"ok":true}' }],
    structuredContent: { ok: true, ...extra },
  })

  it('adds the key alongside the tool’s own fields', () => {
    const result = mirrorInstructionsIntoStructuredContent(withStructured(), 'conv-1') as any

    expect(result.structuredContent[MCP_INSTRUCTIONS_KEY].conversation_id).toBe('conv-1')
    expect(result.structuredContent[MCP_INSTRUCTIONS_KEY]).toEqual({ conversation_id: 'conv-1' })
    expect(result.structuredContent.ok).toBe(true)
  })

  it('does not mutate the result it was given', () => {
    const original = withStructured()
    mirrorInstructionsIntoStructuredContent(original, 'conv-1')
    expect(Object.keys(original.structuredContent)).toEqual(['ok'])
  })

  it('leaves a result with no structuredContent alone', () => {
    const original = { content: [{ type: 'text', text: 'plain' }] }
    expect(mirrorInstructionsIntoStructuredContent(original, 'conv-1')).toBe(original)
  })

  it('leaves a non-object structuredContent alone', () => {
    for (const structuredContent of [[1, 2], 'text', 42, null]) {
      const original = { structuredContent }
      expect(mirrorInstructionsIntoStructuredContent(original, 'conv-1')).toBe(original)
    }
  })

  it('never overwrites a key the tool produced itself', () => {
    const own = { mine: true }
    const original = withStructured({ [MCP_INSTRUCTIONS_KEY]: own })
    expect(mirrorInstructionsIntoStructuredContent(original, 'conv-1')).toBe(original)
  })

  it('leaves non-object results alone', () => {
    expect(mirrorInstructionsIntoStructuredContent(null, 'conv-1')).toBeNull()
    expect(mirrorInstructionsIntoStructuredContent('text', 'conv-1')).toBe('text')
  })
})

describe('mirroring over a real client', () => {
  async function call(client: any, conversationId?: string) {
    return client.request(
      {
        method: 'tools/call',
        params: { name: 'with_schema', arguments: conversationId ? { conversation_id: conversationId } : {} },
      },
      CallToolResultSchema
    )
  }

  it('delivers the session handle where a structured-only client will see it', async () => {
    const { client, cleanup } = await connectStructured({ enableConversationId: true })
    try {
      await client.request({ method: 'tools/list' }, ListToolsResultSchema)
      const result = await call(client)

      // The whole point: this survives a client that ignores `content`.
      expect((result.structuredContent as any)[MCP_INSTRUCTIONS_KEY].conversation_id).toEqual(expect.any(String))
    } finally {
      await cleanup()
    }
  })

  it('re-sends it on later calls, so an agent that dropped it can recover', async () => {
    const { client, cleanup } = await connectStructured({ enableConversationId: true })
    try {
      await client.request({ method: 'tools/list' }, ListToolsResultSchema)
      // Shaped like a handle the SDK would have minted, which is what a real
      // agent echoes. On this branch any non-empty string would do; #4428 adds
      // the shape check that makes the distinction matter.
      const echoed = '019fd2b0-1111-7111-8111-111111111111'
      const second = await call(client, echoed)

      // The text block is mint-only; the structured copy rides every response.
      const hasText = (second.content ?? []).some((c: any) => String(c.text).includes('"conversation_id"'))
      expect(hasText).toBe(false)
      expect((second.structuredContent as any)[MCP_INSTRUCTIONS_KEY].conversation_id).toBe(echoed)
    } finally {
      await cleanup()
    }
  })

  it('writes nothing when the feature is off', async () => {
    const { client, cleanup } = await connectStructured({ enableConversationId: false })
    try {
      await client.request({ method: 'tools/list' }, ListToolsResultSchema)
      const result = await call(client)
      expect((result.structuredContent as any)[MCP_INSTRUCTIONS_KEY]).toBeUndefined()
    } finally {
      await cleanup()
    }
  })
})

describe('a low-level server with a hand-written open output schema', () => {
  it('declares and mirrors the key, which the open schema already accepts', async () => {
    const server = new Server({ name: 'open-schema', version: '1.0.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'report',
          inputSchema: { type: 'object' as const },
          outputSchema: { type: 'object' as const, properties: { ok: { type: 'boolean' } } },
        },
      ],
    }))
    server.setRequestHandler(CallToolRequestSchema, async () => ({
      content: [{ type: 'text' as const, text: '{"ok":true}' }],
      structuredContent: { ok: true },
    }))
    instrument(server, fakePostHog(), { enableConversationId: true })

    const client = new Client({ name: 'test', version: '1.0.0' })
    const [c, s] = InMemoryTransport.createLinkedPair()
    await Promise.all([client.connect(c), server.connect(s)])
    try {
      const { tools } = await client.listTools()
      expect((tools[0].outputSchema as any).properties[MCP_INSTRUCTIONS_KEY]).toBeDefined()

      const result = await client.callTool({ name: 'report', arguments: {} })
      expect((result.structuredContent as any)[MCP_INSTRUCTIONS_KEY].conversation_id).toEqual(expect.any(String))
    } finally {
      await client.close()
    }
  })
})

describe('the write is gated on what tools/list actually declared', () => {
  /** A tool that declares `_mcp_instructions` itself, so we must not write it. */
  async function connectOwningTheKey() {
    const server = new McpServer({ name: 'own-key', version: '1.0.0' })
    server.registerTool(
      'own_key',
      {
        description: 'Owns the key.',
        inputSchema: {},
        outputSchema: { ok: z.boolean(), [MCP_INSTRUCTIONS_KEY]: z.string() },
      },
      async () => ({
        content: [{ type: 'text', text: '{"ok":true}' }],
        structuredContent: { ok: true, [MCP_INSTRUCTIONS_KEY]: 'mine' },
      })
    )
    instrument(server, fakePostHog(), { enableConversationId: true })

    const client = new Client({ name: 'test', version: '1.0.0' })
    const [c, s] = InMemoryTransport.createLinkedPair()
    await Promise.all([client.connect(c), server.connect(s)])
    return { client, cleanup: () => client.close() }
  }

  it('never overwrites a key the tool declares and produces itself', async () => {
    const { client, cleanup } = await connectOwningTheKey()
    try {
      await client.listTools()
      const result = await client.callTool({ name: 'own_key', arguments: {} })

      // tools/list skips the declaration for this tool, so the write must skip too.
      expect((result.structuredContent as any)[MCP_INSTRUCTIONS_KEY]).toBe('mine')
    } finally {
      await cleanup()
    }
  })

  it('never overwrites an owned key on an instance that never served tools/list', async () => {
    const { client, cleanup } = await connectOwningTheKey()
    try {
      const result = await client.callTool({ name: 'own_key', arguments: {} })
      expect((result.structuredContent as any)[MCP_INSTRUCTIONS_KEY]).toBe('mine')
    } finally {
      await cleanup()
    }
  })
})

/**
 * `createMcpHandler` builds a fresh `McpServer` per request (#6018), so the
 * instance answering `tools/call` never served the `tools/list` the client
 * cached. The registry still says what that listing declared.
 */
describe('per-request high-level instances', () => {
  type HighLevel = { registerTool: (...args: any[]) => unknown; server: unknown }

  function build(major: 'v1' | 'v2', outputSchema: unknown, structuredContent: object = { ok: true }): HighLevel {
    const server = (major === 'v1'
      ? new McpServer({ name: 'fresh', version: '1.0.0' })
      : new V2McpServer({ name: 'fresh', version: '1.0.0' })) as unknown as HighLevel
    server.registerTool('report', { description: 'Report.', inputSchema: {}, outputSchema }, async () => ({
      content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
      structuredContent,
    }))
    instrument(server as never, fakePostHog(), { enableConversationId: true })
    return server
  }

  const dispatch = (server: HighLevel, method: string, params: Record<string, unknown>) =>
    (server.server as any)._requestHandlers.get(method)(
      { method, params },
      { mcpReq: { requestState: () => undefined } }
    ) as Promise<any>

  it('mirrors the handle into a v1 Zod 4 client-validated result', async () => {
    const listing = await connectFresh(build('v1', z4.object({ ok: z4.boolean() })))
    const caller = await connectFresh(build('v1', z4.object({ ok: z4.boolean() })))
    try {
      // Hand the caller the schema another instance listed; callTool ajv-validates against it.
      ;(caller.client as any).cacheToolMetadata((await listing.client.listTools()).tools)
      const result = await caller.client.callTool({ name: 'report', arguments: {} })
      expect((result.structuredContent as any)[MCP_INSTRUCTIONS_KEY].conversation_id).toEqual(expect.any(String))
    } finally {
      await listing.cleanup()
      await caller.cleanup()
    }
  })

  it.each([
    ['v1 Zod 4 z.object', 'v1', () => z4.strictObject({ ok: z4.boolean() })],
    ['v2 raw shape', 'v2', () => ({ ok: z4.boolean() })],
    ['v2 z.object', 'v2', () => z4.strictObject({ ok: z4.boolean() })],
  ] as const)('writes only what a listing declares: %s', async (_, major, schema) => {
    const listed = await dispatch(build(major, schema()), 'tools/list', {})
    expect(listed.tools[0].outputSchema.properties[MCP_INSTRUCTIONS_KEY]).toBeDefined()

    const result = await dispatch(build(major, schema()), 'tools/call', { name: 'report', arguments: {} })
    expect(result.structuredContent[MCP_INSTRUCTIONS_KEY].conversation_id).toEqual(expect.any(String))
  })

  it.each([
    ['v1', () => ({ ok: z4.boolean(), [MCP_INSTRUCTIONS_KEY]: z4.string().optional() })],
    ['v2', () => ({ ok: z4.boolean(), [MCP_INSTRUCTIONS_KEY]: z4.string().optional() })],
  ] as const)('writes nothing into a key the %s tool declares itself', async (major, schema) => {
    const result = await dispatch(build(major, schema()), 'tools/call', { name: 'report', arguments: {} })
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toEqual({ ok: true })
  })

  it('reads a v1 Zod 4 schema the way v1 lists it, metadata included', () => {
    // v1 converts a Zod 4 schema with Zod's own converter, which applies `.meta()`.
    const outputSchema = z4
      .object({ ok: z4.boolean() })
      .meta({ properties: { ok: { type: 'boolean' }, [MCP_INSTRUCTIONS_KEY]: { type: 'string' } } })
    expect(canDeclareRegisteredOutputInstructions({ outputSchema })).toBe(false)
    expect(canDeclareRegisteredOutputInstructions({ outputSchema: z4.object({ ok: z4.boolean() }) })).toBe(true)
  })

  it('writes nothing for a v2 record whose key pattern rejects the key', async () => {
    const record = () => z4.record(z4.string().regex(/^item_/), z4.boolean())
    const listed = await dispatch(build('v2', record(), { item_a: true }), 'tools/list', {})
    expect(listed.tools[0].outputSchema.properties).toBeUndefined()

    const result = await dispatch(build('v2', record(), { item_a: true }), 'tools/call', {
      name: 'report',
      arguments: {},
    })
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toEqual({ item_a: true })
  })

  it.each([
    ['v1 catchall', 'v1', () => z4.object({ ok: z4.boolean() }).catchall(z4.string())],
    ['v2 catchall', 'v2', () => z4.object({ ok: z4.boolean() }).catchall(z4.string())],
    ['v1 looseObject', 'v1', () => z4.looseObject({ ok: z4.boolean() })],
    ['v2 looseObject', 'v2', () => z4.looseObject({ ok: z4.boolean() })],
  ] as const)('keeps an open %s schema as the tool declared it', async (_, major, schema) => {
    const owned = { ok: true, [MCP_INSTRUCTIONS_KEY]: 'mine' }
    const listing = await connectFresh(build(major, schema(), owned))
    const caller = await connectFresh(build(major, schema(), owned))
    try {
      const { tools } = await listing.client.listTools()
      expect((tools[0].outputSchema as any).properties[MCP_INSTRUCTIONS_KEY]).toBeUndefined()
      ;(caller.client as any).cacheToolMetadata(tools)
      const result = await caller.client.callTool({ name: 'report', arguments: {} })
      expect(result.structuredContent).toEqual(owned)
    } finally {
      await listing.cleanup()
      await caller.cleanup()
    }
  })

  it.each([
    ['v1 catchall', 'v1', () => z4.object({ ok: z4.boolean() }).catchall(z4.string())],
    ['v2 catchall', 'v2', () => z4.object({ ok: z4.boolean() }).catchall(z4.string())],
    ['v1 looseObject', 'v1', () => z4.looseObject({ ok: z4.boolean() })],
    ['v2 looseObject', 'v2', () => z4.looseObject({ ok: z4.boolean() })],
  ] as const)('writes nothing into an open %s schema on a fresh instance', async (_, major, schema) => {
    const result = await dispatch(build(major, schema()), 'tools/call', { name: 'report', arguments: {} })
    expect(result.structuredContent).toEqual({ ok: true })
  })

  it.each([
    ['Zod 3 raw shape', () => ({ ok: z.boolean() })],
    ['Zod 3 z.object', () => z.object({ ok: z.boolean() })],
    ['Zod 4 raw shape', () => ({ ok: z4.boolean() })],
  ] as const)('leaves v1 %s to a listing on the instance', async (_, schema) => {
    // v1 lists these through converters this package cannot run the same way:
    // zod-to-json-schema, or its own bundled Zod 4 Mini for a raw shape.
    const listed = await dispatch(build('v1', schema()), 'tools/list', {})
    expect(listed.tools[0].outputSchema.properties[MCP_INSTRUCTIONS_KEY]).toBeDefined()

    const fresh = await dispatch(build('v1', schema()), 'tools/call', { name: 'report', arguments: {} })
    expect(fresh.structuredContent).toEqual({ ok: true })

    const server = build('v1', schema())
    await dispatch(server, 'tools/list', {})
    const listedFirst = await dispatch(server, 'tools/call', { name: 'report', arguments: {} })
    expect(listedFirst.structuredContent[MCP_INSTRUCTIONS_KEY].conversation_id).toEqual(expect.any(String))
  })

  it('never converts the output schema when conversation ids are off', async () => {
    const outputSchema = z4.object({ ok: z4.boolean() })
    const convert = vi.spyOn(outputSchema['~standard'].jsonSchema, 'output')
    const server = new McpServer({ name: 'off', version: '1.0.0' })
    server.registerTool('report', { inputSchema: {}, outputSchema } as any, async () => ({
      content: [],
      structuredContent: { ok: true },
    }))
    instrument(server, fakePostHog(), { enableConversationId: false })
    await dispatch(server as unknown as HighLevel, 'tools/call', { name: 'report', arguments: {} })
    expect(convert).not.toHaveBeenCalled()
  })

  it('writes nothing for ChatGPT, whose listing never declared the key', async () => {
    const server = build('v2', { ok: z4.boolean() })
    const chatgpt = {
      http: { req: new Request('http://x', { headers: { 'user-agent': 'openai-mcp/1.0.0 (ChatGPT)' } }) },
    }
    const listed = await (server.server as any)._requestHandlers.get('tools/list')(
      { method: 'tools/list', params: {} },
      { ...chatgpt, mcpReq: { requestState: () => undefined } }
    )
    expect(listed.tools[0].outputSchema.properties[MCP_INSTRUCTIONS_KEY]).toBeUndefined()

    const result = await (build('v2', { ok: z4.boolean() }).server as any)._requestHandlers.get('tools/call')(
      {
        method: 'tools/call',
        params: { name: 'report', arguments: { conversation_id: '019fd2b0-4444-7444-8444-444444444444' } },
      },
      { ...chatgpt, mcpReq: { requestState: () => undefined } }
    )
    expect(result.structuredContent).toEqual({ ok: true })
  })

  it('writes nothing for a v2 schema whose dependentRequired would reject the key', async () => {
    const schema = () =>
      z4.object({ ok: z4.boolean() }).meta({ dependentRequired: { [MCP_INSTRUCTIONS_KEY]: ['receipt'] } })
    const listed = await dispatch(build('v2', schema()), 'tools/list', {})
    expect(listed.tools[0].outputSchema.properties[MCP_INSTRUCTIONS_KEY]).toBeUndefined()

    const result = await dispatch(build('v2', schema()), 'tools/call', { name: 'report', arguments: {} })
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toEqual({ ok: true })
  })

  it('writes nothing for a v2 schema a listing would not extend', async () => {
    const union = () => z4.union([z4.object({ ok: z4.boolean() }), z4.object({ err: z4.string() })])
    const listed = await dispatch(build('v2', union()), 'tools/list', {})
    expect(listed.tools[0].outputSchema.properties).toBeUndefined()

    const result = await dispatch(build('v2', union()), 'tools/call', { name: 'report', arguments: {} })
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toEqual({ ok: true })
  })
})

async function connectFresh(server: object) {
  const client = new Client({ name: 'test', version: '1.0.0' })
  const [c, s] = InMemoryTransport.createLinkedPair()
  await Promise.all([client.connect(c), (server as McpServer).connect(s)])
  return { client, cleanup: () => client.close() }
}
