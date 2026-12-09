/** The AI event cap an SDK applies until capture names one, in bytes of serialized `properties`. */
export const AI_STARTING_MAX_EVENT_BYTES = 12_000_000

/** The largest AI event cap an SDK accepts, from capture or from `captureAiMaxEventBytes`. */
export const AI_MAX_EVENT_BYTES_CEILING = 48_000_000

/**
 * The smallest AI event cap an SDK learns from capture. A lower value would leave every AI event without its content,
 * and no request would then carry a correction, so it is ignored like a malformed one.
 */
const AI_MIN_LEARNED_MAX_EVENT_BYTES = 1_000_000

/** The response header in which capture names the project's AI event cap. */
export const MAX_EVENT_BYTES_HEADER = 'PostHog-Max-Event-Bytes'

/** The drop details capture gives an AI event over the project's cap. */
export const AI_EVENT_TOO_BIG = 'ai_event_too_big'

/**
 * One AI lane's event size limit: `captureAiMaxEventBytes` when set, capped by the last valid cap
 * capture named, and `AI_STARTING_MAX_EVENT_BYTES` until either is known.
 */
export class AiEventCap {
  private readonly configured: number | undefined
  private readonly warn: (message: string) => void
  private learnedCap: number | undefined
  private warned = false

  /** `configured` must already be within 1 to `AI_MAX_EVENT_BYTES_CEILING`. */
  constructor(configured: number | undefined, warn: (message: string) => void) {
    this.configured = configured
    this.warn = warn
  }

  /** The last valid cap capture named, for an SDK that keeps it across launches. */
  get learned(): number | undefined {
    return this.learnedCap
  }

  /**
   * Takes a cap from capture: a `PostHog-Max-Event-Bytes` header or the `limit` of an
   * `ai_event_too_big` drop, or one an SDK stored from an earlier launch. Anything but a decimal integer from
   * `AI_MIN_LEARNED_MAX_EVENT_BYTES` to `AI_MAX_EVENT_BYTES_CEILING` is ignored.
   */
  observe(value: unknown): void {
    const cap = parseCap(value)
    if (cap === undefined) {
      return
    }
    this.learnedCap = cap
    if (!this.warned && this.configured !== undefined && cap < this.configured) {
      this.warned = true
      this.warn(
        `captureAiMaxEventBytes is ${this.configured} bytes but this project's cap is ${cap}; larger AI events lose their content`
      )
    }
  }

  limit(): number {
    if (this.learnedCap === undefined) {
      return this.configured ?? AI_STARTING_MAX_EVENT_BYTES
    }
    return Math.min(this.configured ?? this.learnedCap, this.learnedCap)
  }
}

/**
 * Resolves `captureAiMaxEventBytes` to the value `AiEventCap` takes. Unset is undefined. A value that is not a number,
 * or is below 1, is logged and treated as unset; a value above `AI_MAX_EVENT_BYTES_CEILING` is logged and clamped to it;
 * a fraction is rounded down.
 */
export function resolveAiMaxEventBytes(value: unknown, log: (message: string) => void): number | undefined {
  if (value == null) {
    return undefined
  }
  const range = `captureAiMaxEventBytes must be an integer from 1 to ${AI_MAX_EVENT_BYTES_CEILING}`
  if (typeof value !== 'number' || !(value >= 1)) {
    log(`${range}; using the default.`)
    return undefined
  }
  if (value > AI_MAX_EVENT_BYTES_CEILING) {
    log(`${range}; using ${AI_MAX_EVENT_BYTES_CEILING}.`)
    return AI_MAX_EVENT_BYTES_CEILING
  }
  return Math.floor(value)
}

function parseCap(value: unknown): number | undefined {
  const cap = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN
  return Number.isSafeInteger(cap) && cap >= AI_MIN_LEARNED_MAX_EVENT_BYTES && cap <= AI_MAX_EVENT_BYTES_CEILING
    ? cap
    : undefined
}
