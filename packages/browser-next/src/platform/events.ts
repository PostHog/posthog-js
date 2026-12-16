/** Registers a `globalThis` event listener safely and returns a no-throw removal function, or `undefined` on failure. */
export const addGlobalListener = (event: string, listener: EventListener): (() => void) | undefined => {
    try {
        // oxlint-disable-next-line posthog-js/no-add-event-listener
        globalThis.addEventListener(event, listener)
        return () => {
            try {
                globalThis.removeEventListener(event, listener)
            } catch {
                // Best-effort cleanup.
            }
        }
    } catch {
        return undefined
    }
}
