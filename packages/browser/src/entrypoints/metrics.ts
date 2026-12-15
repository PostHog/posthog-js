import { MetricsClient } from '../extensions/metrics-client'
import type { PostHog } from '../posthog-core'
import { assignableWindow } from '../utils/globals'

const createClient = (instance: PostHog): MetricsClient => new MetricsClient(instance)

assignableWindow.__PosthogExtensions__ = assignableWindow.__PosthogExtensions__ || {}
assignableWindow.__PosthogExtensions__.metrics = { createClient }

export default createClient
