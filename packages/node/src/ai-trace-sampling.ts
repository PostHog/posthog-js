import { getFeatureFlagHash, type PostHogEventProperties } from '@posthog/core'

export const AI_TRACE_SAMPLE_RATE_ENV_VAR = 'POSTHOG_AI_TRACE_SAMPLE_RATE'

// Cross-SDK contract shared with posthog-python: the flag bucketing hash (`sha1_60_v1`) of
// `ai_trace.<trace id>`, keeping a trace when it is below the rate.
export async function keepsAiTrace(traceId: string, rate: number): Promise<boolean> {
  return (await getFeatureFlagHash('ai_trace', traceId)) < rate
}

const DECIMAL_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i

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
    // Decimal only, as posthog-python's float() parses it; Number() would also accept 0x, 0b and 0o.
    const trimmed = envValue.trim()
    rate = DECIMAL_NUMBER.test(trimmed) ? Number(trimmed) : Number.NaN
  }
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 1) {
    warn(`${source} must be a number from 0 to 1; AI trace sampling is off.`)
    return undefined
  }
  return rate === 1 ? undefined : rate
}

function traceIdOf(properties: PostHogEventProperties): string | undefined {
  const value = properties.$ai_trace_id
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

export async function sampleAiTraceEvent(
  event: unknown,
  properties: PostHogEventProperties,
  rate: number | undefined
): Promise<boolean> {
  if (rate === undefined || typeof event !== 'string' || !event.startsWith('$ai_')) {
    return true
  }
  const traceId = traceIdOf(properties)
  if (traceId === undefined) {
    return true
  }
  if (!(await keepsAiTrace(traceId, rate))) {
    return false
  }
  properties.$ai_trace_sample_rate = rate
  return true
}
