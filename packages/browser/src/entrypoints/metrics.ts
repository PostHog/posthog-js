import { MetricsClient } from '../extensions/metrics-client'
import type { PostHog } from '../posthog-core'
import { assignableWindow, MetricsClientOptions } from '../utils/globals'

const createClient = (instance: PostHog, options?: MetricsClientOptions): MetricsClient =>
    new MetricsClient(instance, options)

assignableWindow.__PosthogExtensions__ = assignableWindow.__PosthogExtensions__ || {}
assignableWindow.__PosthogExtensions__.metrics = { createClient }

export default createClient
