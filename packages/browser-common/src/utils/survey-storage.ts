// Survey state is kept out of `posthog.persistence`, whose props are sent with every event.
export type SurveyStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

// Held on the global object because the core SDK and the lazy-loaded surveys bundle each have their own copy of this
// module. The fallback covers IE11, which runs the ES5 bundle and has no `globalThis`.
type MemoryHost = typeof globalThis & { phSurveyMemory?: Record<string, string> }
const memoryHost = (typeof globalThis !== 'undefined' ? globalThis : window) as MemoryHost

const getMemory = (): Record<string, string> => memoryHost.phSurveyMemory || (memoryHost.phSurveyMemory = {})

const memoryStorage: SurveyStorage = {
    getItem: (key) => getMemory()[key] ?? null,
    setItem: (key, value) => {
        getMemory()[key] = value
    },
    removeItem: (key) => {
        delete getMemory()[key]
    },
    key: (index) => Object.keys(getMemory())[index] ?? null,
    get length() {
        return Object.keys(getMemory()).length
    },
}

/** `memory` and `cookie` persistence keep survey state in memory; everything else uses localStorage. */
export const getSurveyStorage = (persistence?: string): SurveyStorage => {
    const mode = persistence?.toLowerCase()
    return mode === 'memory' || mode === 'cookie' ? memoryStorage : localStorage
}
