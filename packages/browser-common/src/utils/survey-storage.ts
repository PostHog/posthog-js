// Survey state is kept out of `posthog.persistence`, whose props are sent with every event.
export type SurveyStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

// Held on `globalThis` because the core SDK and the lazy-loaded surveys bundle each have their own copy of this module.
type MemoryHost = typeof globalThis & { phSurveyMemory?: Record<string, string> }

const getMemory = (): Record<string, string> =>
    (globalThis as MemoryHost).phSurveyMemory || ((globalThis as MemoryHost).phSurveyMemory = {})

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
