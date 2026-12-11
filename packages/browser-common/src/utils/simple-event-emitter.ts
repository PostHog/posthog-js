import { logger } from './logger'

// A listener that throws must not stop the caller (e.g. `capture()`) or the other listeners.
const callListener = (event: string, listener: (...args: any[]) => void, args: any[]): void => {
    try {
        listener(...args)
    } catch (error) {
        logger.critical(`Error in "${event}" event listener`, error)
    }
}

export class SimpleEventEmitter {
    private _events: { [key: string]: ((...args: any[]) => void)[] } = {}

    on(event: string, listener: (...args: any[]) => void): () => void {
        if (!this._events[event]) {
            this._events[event] = []
        }
        this._events[event].push(listener)

        return () => {
            this._events[event] = this._events[event]!.filter((x) => x !== listener)
        }
    }

    emit(event: string, payload: any): void {
        for (const listener of this._events[event] || []) {
            callListener(event, listener, [payload])
        }
        for (const listener of this._events['*'] || []) {
            callListener(event, listener, [event, payload])
        }
    }
}
