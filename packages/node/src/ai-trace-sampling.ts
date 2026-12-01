import type { PostHogEventProperties } from '@posthog/core'

export const AI_TRACE_SAMPLE_RATE_ENV_VAR = 'POSTHOG_AI_TRACE_SAMPLE_RATE'

const FNV_OFFSET_BASIS_32 = 0x811c9dc5
const FNV_PRIME_32 = 0x01000193
const TWO_TO_32 = 4294967296

const utf8Encoder = new TextEncoder()

export function fnv1a32(text: string): number {
  let hash = FNV_OFFSET_BASIS_32
  for (const byte of utf8Encoder.encode(text)) {
    hash ^= byte
    hash = Math.imul(hash, FNV_PRIME_32) >>> 0
  }
  return hash >>> 0
}

export function keepsAiTrace(traceId: string, rate: number): boolean {
  return fnv1a32(traceId) / TWO_TO_32 < rate
}

function readEnvRate(): string | undefined {
  const value = typeof process !== 'undefined' ? process.env?.[AI_TRACE_SAMPLE_RATE_ENV_VAR] : undefined
  return value === undefined || value.trim() === '' ? undefined : value
}

export function resolveAiTraceSampleRate(option: unknown, warn: (message: string) => void): number | undefined {
  let source = 'aiTraceSampleRate'
  let rate: unknown = option
  if (option === undefined || option === null) {
    const envValue = readEnvRate()
    if (envValue === undefined) {
      return undefined
    }
    source = AI_TRACE_SAMPLE_RATE_ENV_VAR
    rate = Number(envValue.trim())
  }
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 1) {
    warn(`${source} must be a number from 0 to 1; AI trace sampling is off.`)
    return undefined
  }
  return rate === 1 ? undefined : rate
}

function traceIdOf(properties: PostHogEventProperties): string | undefined {
  const value = properties.$ai_trace_id
  if (
    typeof value !== 'string' &&
    typeof value !== 'number' &&
    typeof value !== 'bigint' &&
    typeof value !== 'boolean'
  ) {
    return undefined
  }
  const traceId = String(value)
  return traceId.trim() === '' ? undefined : traceId
}

export function sampleAiTraceEvent(
  event: unknown,
  properties: PostHogEventProperties,
  rate: number | undefined
): boolean {
  if (rate === undefined || typeof event !== 'string' || !event.startsWith('$ai_')) {
    return true
  }
  const traceId = traceIdOf(properties)
  if (traceId === undefined) {
    return true
  }
  if (!keepsAiTrace(traceId, rate)) {
    return false
  }
  properties.$ai_trace_sample_rate = rate
  return true
}
