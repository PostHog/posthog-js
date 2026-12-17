import { createLogger } from './utils/logger'
import { Logger } from './types'

// A listener that throws must not stop the caller (e.g. `capture()`) or the other listeners.
const callListener = (
  logger: Pick<Logger, 'critical'>,
  event: string,
  listener: (...args: any[]) => void,
  args: any[]
): void => {
  try {
    listener(...args)
  } catch (error) {
    logger.critical(`Error in "${event}" event listener`, error)
  }
}

export class SimpleEventEmitter {
  events: { [key: string]: ((...args: any[]) => void)[] } = {}
  private _logger: Pick<Logger, 'critical'>

  constructor(logger?: Pick<Logger, 'critical'>) {
    this.events = {}
    this._logger = logger ?? createLogger('[PostHog]')
  }

  on(event: string, listener: (...args: any[]) => void): () => void {
    if (!this.events[event]) {
      this.events[event] = []
    }
    this.events[event].push(listener)

    return () => {
      this.events[event] = this.events[event].filter((x) => x !== listener)
    }
  }

  emit(event: string, payload: any): void {
    for (const listener of this.events[event] || []) {
      callListener(this._logger, event, listener, [payload])
    }
    for (const listener of this.events['*'] || []) {
      callListener(this._logger, event, listener, [event, payload])
    }
  }
}
