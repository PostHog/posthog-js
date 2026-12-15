import { startNetworkMetrics } from '../extensions/network-metrics'
import { assignableWindow } from '../utils/globals'

assignableWindow.__PosthogExtensions__ = assignableWindow.__PosthogExtensions__ || {}
assignableWindow.__PosthogExtensions__.networkMetrics = { start: startNetworkMetrics }

export default startNetworkMetrics
