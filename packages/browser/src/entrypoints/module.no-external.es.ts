// Bundled here because these builds cannot load logs-client.js, metrics.js or network-metrics.js.
import './logs-client'
import './metrics'
import './network-metrics'
import posthog from '../module-entry'
export * from '../module-entry'
export default posthog
