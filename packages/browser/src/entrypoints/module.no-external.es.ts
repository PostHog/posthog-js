// Bundled here because these builds cannot load metrics.js or network-metrics.js.
import './metrics'
import './network-metrics'
import posthog from '../module-entry'
export * from '../module-entry'
export default posthog
