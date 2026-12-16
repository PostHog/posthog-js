import type { SessionIdManager } from '../sessionid'

export type { TraceparentTargets, TracingHeadersHostnames } from '@posthog/browser-common/utils/tracing-headers'

/**
 * Allow a provider so headers use the current distinct ID after bootstrap,
 * identify(), reset(), or other identity changes without re-patching fetch/XHR.
 */
export type TracingHeadersDistinctId = string | (() => string | undefined)

/**
 * A consent change can replace or remove the session manager, so headers read it per request.
 * Passed after the manager snapshot rather than in its place: a tracing-headers bundle that
 * predates this provider calls methods on whatever it is given in the snapshot position.
 */
export type TracingHeadersSessionManagerProvider = () => SessionIdManager | undefined
