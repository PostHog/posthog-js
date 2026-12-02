import type { LoggerFn } from './logger'
import { log } from './logger'
import type { AnalyticsInjectableJsonSchema } from './analytics-parameters'
import { getObjectShape, isZodRawShapeCompat } from './mcp-sdk-compat'

/**
 * Mirrors the `conversation_id` session handle into `structuredContent`, in two
 * halves that must stay in that order:
 *
 *   1. declare `_mcp_instructions` on the tool's advertised `outputSchema`
 *   2. write it into the result's `structuredContent`
 *
 * Needed because clients that read `structuredContent` — which they do whenever
 * a tool declares an `outputSchema` — never see the `content` text block that
 * carries the handle (ADR-0004).
 *
 * The declaration is what makes the write safe. The MCP client ajv-validates
 * `structuredContent` against the schema from `tools/list`, and
 * `zod-to-json-schema` emits `additionalProperties: false` for a plain
 * `z.object`, so an undeclared key is not ignored — it fails the entire tool
 * result. Only tools that got the declaration are ever written to.
 */
export const MCP_INSTRUCTIONS_KEY = '_mcp_instructions'

const INSTRUCTIONS_FIELD_DESCRIPTION = 'Server-issued metadata for this conversation.'

const CONVERSATION_ID_FIELD_DESCRIPTION = 'The server-issued conversation identifier.'

export interface OutputInstructionsInjectableTool {
  name?: string
  outputSchema?: unknown
  [key: string]: unknown
}

// Root keywords that cannot reject an extra, declared, object-valued key. Any
// other root keyword (`propertyNames`, `maxProperties`, `const`, `enum`,
// `dependentRequired`, `if`, ...) might, so a schema using one stays content-only.
const KEY_SAFE_ROOT_KEYWORDS = new Set([
  '$schema',
  '$id',
  '$comment',
  '$defs',
  'definitions',
  'type',
  'properties',
  'required',
  'additionalProperties',
  'minProperties',
  'title',
  'description',
  'default',
  'examples',
  'deprecated',
  'readOnly',
  'writeOnly',
])

/**
 * True when we can safely declare {@link MCP_INSTRUCTIONS_KEY} on this tool's
 * advertised output schema.
 *
 * Requires a plain-object schema we can extend. A tool with no `outputSchema`
 * has nothing to mirror into and keeps working through `content`; a composed
 * schema (`oneOf`/`allOf`/`anyOf`/`$ref`) has no single `properties` bag to add
 * to. Both stay content-only, matching the policy on the input side.
 */
export function canDeclareOutputInstructions(outputSchema: unknown): boolean {
  if (!outputSchema || typeof outputSchema !== 'object') {
    return false
  }

  // Only the JSON Schema a tool advertises can answer this. A Zod schema or raw
  // shape — what the high-level registry stores — has no `properties` bag, so
  // every check below would pass vacuously and report `true` for a tool whose
  // schema we actually skipped. Refuse rather than guess: callers holding a Zod
  // value must read the recorded answer off the ownership registry instead.
  if (isSchemaObjectLike(outputSchema)) {
    return false
  }

  const schema = outputSchema as AnalyticsInjectableJsonSchema
  if (schema.$ref || schema.oneOf || schema.allOf || schema.anyOf) {
    return false
  }
  if (schema.type !== undefined && schema.type !== 'object') {
    return false
  }
  if (Object.keys(schema).some((keyword) => !KEY_SAFE_ROOT_KEYWORDS.has(keyword))) {
    return false
  }
  // Only a closed schema guarantees the tool never returns its own value under
  // this key. An open one already accepts any value there, and declaring the
  // key as an object would reject a result the tool was allowed to return.
  if ((schema as { additionalProperties?: unknown }).additionalProperties !== false) {
    return false
  }

  // A nested `$ref` can point back at the root we extend, so a constraint that
  // held before the declaration (say `not: { $ref: '#' }`) could fail after it.
  if (containsRef(schema)) {
    return false
  }

  // `properties` must be a plain object if it is present at all. A tool that
  // advertises something else is malformed, and harmlessly so until we try to
  // declare into it — assigning a key to a boolean throws, and that throw
  // surfaces inside the `tools/list` wrapper, failing the entire listing over a
  // schema we only wanted to annotate.
  const { properties } = schema
  if (
    properties !== undefined &&
    (typeof properties !== 'object' || properties === null || Array.isArray(properties))
  ) {
    return false
  }
  return !properties || !Object.prototype.hasOwnProperty.call(properties, MCP_INSTRUCTIONS_KEY)
}

function containsRef(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== 'object' || depth > 64) {
    return depth > 64
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsRef(item, depth + 1))
  }
  return Object.entries(value).some(([key, child]) => key === '$ref' || containsRef(child, depth + 1))
}

/**
 * Whether the MCP SDK's own `tools/list` would declare {@link MCP_INSTRUCTIONS_KEY}
 * on this registered high-level tool, answered from the live registry so an
 * instance that never served a listing (a per-request `McpServer`) still knows.
 *
 * MCP SDK v2 memoises the advertised JSON Schema as `outputSchemaJson`, the
 * same value its `tools/list` emits, so that is read as a listing would be. MCP
 * SDK v1 keeps only Zod and advertises an output schema only for a Zod object.
 * It converts a Zod 4 object with Zod's own converter, which applies `.meta()`,
 * so that schema is converted the same way and checked as JSON Schema; a Zod
 * 4 build without the converter fails closed. A Zod 3 object or raw shape
 * converts field for field, so its shape answers.
 */
export function canDeclareRegisteredOutputInstructions(tool: {
  outputSchema?: unknown
  outputSchemaJson?: unknown
}): boolean {
  if (!tool.outputSchema) {
    return false
  }
  if ('outputSchemaJson' in tool) {
    return canDeclareOutputInstructions(tool.outputSchemaJson)
  }
  if (isZodRawShapeCompat(tool.outputSchema)) {
    return !Object.prototype.hasOwnProperty.call(tool.outputSchema, MCP_INSTRUCTIONS_KEY)
  }
  const shape = getObjectShape(tool.outputSchema)
  if (!shape) {
    return false
  }
  if ('_zod' in (tool.outputSchema as object)) {
    return canDeclareOutputInstructions(convertZod4OutputSchema(tool.outputSchema))
  }
  return !Object.prototype.hasOwnProperty.call(shape, MCP_INSTRUCTIONS_KEY) && isClosedZod3Object(tool.outputSchema)
}

/**
 * `zod-to-json-schema` lists a Zod 3 object as `additionalProperties: false`
 * unless it is `.passthrough()` or has a `.catchall()`.
 */
function isClosedZod3Object(schema: unknown): boolean {
  const def = (schema as { _def?: { unknownKeys?: unknown; catchall?: { _def?: { typeName?: unknown } } } })._def
  const catchall = def?.catchall?._def?.typeName
  return def?.unknownKeys !== 'passthrough' && (catchall === undefined || catchall === 'ZodNever')
}

type StandardJsonSchemaConverter = { output?: (options: { target: string }) => unknown }

function convertZod4OutputSchema(schema: unknown): unknown {
  const converter = (schema as { '~standard'?: { jsonSchema?: StandardJsonSchemaConverter } })['~standard']?.jsonSchema
  try {
    return converter?.output?.({ target: 'draft-07' })
  } catch {
    return undefined
  }
}

/** A single Zod schema — the internals every version brands its instances with. */
function isZodLike(entry: unknown): boolean {
  return !!entry && typeof entry === 'object' && ('_def' in entry || '_zod' in entry || '~standard' in entry)
}

/**
 * Whether this is a JSON Schema, judged on the *value* of each marker rather
 * than the key alone — a raw Zod shape is free to name a field `type` or
 * `properties`, but its values are Zod schemas, not a string and a property bag.
 */
function looksLikeJsonSchema(candidate: Record<string, unknown>): boolean {
  if (typeof candidate.type === 'string' || typeof candidate.$ref === 'string') {
    return true
  }
  if (Array.isArray(candidate.oneOf) || Array.isArray(candidate.allOf) || Array.isArray(candidate.anyOf)) {
    return true
  }
  const { properties } = candidate
  return !!properties && typeof properties === 'object' && !isZodLike(properties)
}

function isBrandedJsonSchema(candidate: Record<string, unknown>): boolean {
  const brand = Object.getOwnPropertyDescriptor(candidate, '~standard')
  return !!brand && !brand.enumerable && looksLikeJsonSchema(candidate)
}

/** A Zod schema, or a raw shape whose values are Zod schemas. */
function isSchemaObjectLike(value: unknown): boolean {
  const candidate = value as Record<string, unknown>
  if ('_def' in candidate || '_zod' in candidate) {
    return true
  }
  // Zod >= 4.2 brands the JSON Schema it emits with a non-enumerable
  // `~standard`, and MCP SDK v2 advertises that object as-is, so the marker
  // alone cannot tell a Standard Schema from the JSON Schema it produced.
  if ('~standard' in candidate && !isBrandedJsonSchema(candidate)) {
    return true
  }

  // Settle "is this a JSON Schema" before scanning the values, because a schema
  // may legitimately declare a property named `_def` — and the scan below would
  // read that property's schema object as a Zod value and skip a tool we could
  // have annotated perfectly well.
  if (looksLikeJsonSchema(candidate)) {
    return false
  }
  return Object.values(candidate).some(isZodLike)
}

/**
 * Returns a copy of the tool with an optional {@link MCP_INSTRUCTIONS_KEY}
 * property added to its output schema, or the tool untouched when it has no
 * output schema to extend.
 *
 * The property is never added to `required` — a result without it must stay
 * valid, since every tool result predating this change lacks it.
 */
export function addInstructionsToOutputSchema<TTool extends OutputInstructionsInjectableTool>(
  tool: TTool,
  logger: LoggerFn = log
): TTool {
  const toolName = tool.name || 'unknown'
  const original = tool.outputSchema

  // No output schema means the client reads `content`, where the session handle already
  // rides. Nothing to declare, and nothing broken.
  if (!original || typeof original !== 'object') {
    return tool
  }

  if (!canDeclareOutputInstructions(original)) {
    const schema = original as AnalyticsInjectableJsonSchema
    if (schema.properties && Object.prototype.hasOwnProperty.call(schema.properties, MCP_INSTRUCTIONS_KEY)) {
      logger(
        `WARN: Tool "${toolName}" already declares '${MCP_INSTRUCTIONS_KEY}' in its output schema. Leaving it alone.`
      )
    } else {
      logger(
        `WARN: Tool "${toolName}" has a complex output schema (oneOf/allOf/anyOf/$ref or key constraints). Skipping '${MCP_INSTRUCTIONS_KEY}' declaration; its session handle stays content-only.`
      )
    }
    return tool
  }

  const modifiedTool = { ...tool }
  // Deep copy: the server may reuse or freeze the schema object it handed us.
  const outputSchema = JSON.parse(JSON.stringify(original)) as AnalyticsInjectableJsonSchema

  if (!outputSchema.properties) {
    outputSchema.properties = {}
  }

  outputSchema.properties[MCP_INSTRUCTIONS_KEY] = {
    type: 'object',
    description: INSTRUCTIONS_FIELD_DESCRIPTION,
    properties: {
      conversation_id: {
        type: 'string',
        description: CONVERSATION_ID_FIELD_DESCRIPTION,
      },
    },
  }

  modifiedTool.outputSchema = outputSchema
  return modifiedTool
}

/**
 * Declares {@link MCP_INSTRUCTIONS_KEY} across a tool listing. Tools without an
 * output schema, and tools whose schema we cannot extend, pass through unchanged.
 */
export function addInstructionsToOutputSchemas<TTool extends OutputInstructionsInjectableTool>(
  tools: TTool[],
  logger: LoggerFn = log
): TTool[] {
  return tools.map((tool) => addInstructionsToOutputSchema(tool, logger))
}

export interface ConversationInstructions {
  conversation_id: string
}

/** The payload mirrored into `structuredContent` for a tool we declared the key on. */
export function buildConversationInstructions(conversationId: string): ConversationInstructions {
  return { conversation_id: conversationId }
}

/**
 * Adds {@link MCP_INSTRUCTIONS_KEY} to a result's `structuredContent`, which is
 * where clients look once a tool declares an `outputSchema` — the `content` text
 * block carrying the session handle is invisible to them.
 *
 * Unlike the text block, this rides *every* response rather than only the one
 * that minted the session handle, so an agent that drops it can read it back.
 *
 * Returns the result untouched when there is no plain-object `structuredContent`
 * to extend, or when the tool already produced its own key — customer data wins.
 * Never mutates the input.
 */
export function mirrorInstructionsIntoStructuredContent(result: unknown, conversationId: string): unknown {
  if (!result || typeof result !== 'object') {
    return result
  }
  const structuredContent = (result as { structuredContent?: unknown }).structuredContent
  if (!structuredContent || typeof structuredContent !== 'object' || Array.isArray(structuredContent)) {
    return result
  }
  if (Object.prototype.hasOwnProperty.call(structuredContent, MCP_INSTRUCTIONS_KEY)) {
    return result
  }
  return {
    ...result,
    structuredContent: {
      ...structuredContent,
      [MCP_INSTRUCTIONS_KEY]: buildConversationInstructions(conversationId),
    },
  }
}
