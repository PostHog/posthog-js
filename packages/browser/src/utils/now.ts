import { document, window } from '@posthog/browser-common/utils/globals'

// oxlint-disable-next-line compat/compat
export const now = (): number => (window?.performance?.now ? window.performance.now() : Date.now())

// Some browsers pause `now()` while the device sleeps, but the wall clock keeps going.
const SLEEP_THRESHOLD_MS = 1000

/**
 * Whether the page was hidden at some point between `start` and `end`, two `now()` readings, with `startWall`
 * the `Date.now()` at `start`: its visibility changed in between, it is hidden now, or the device slept. A
 * duration that spans a hidden, frozen or sleeping page measures the page, not the work.
 */
export const pageWasHidden = (visibilityChangedAt: number, start: number, startWall: number, end: number): boolean =>
    visibilityChangedAt >= start ||
    document?.visibilityState === 'hidden' ||
    Date.now() - startWall - (end - start) > SLEEP_THRESHOLD_MS
