export const US_APP_HOST = 'https://us.posthog.com'
export const EU_APP_HOST = 'https://eu.posthog.com'

/** PostHog Cloud origins, each mapped to its region's app host. The ingestion hosts don't serve the app API. */
export const CLOUD_APP_HOSTS: Record<string, string> = {
  'https://us.i.posthog.com': US_APP_HOST,
  'https://us.posthog.com': US_APP_HOST,
  'https://app.posthog.com': US_APP_HOST,
  'https://eu.i.posthog.com': EU_APP_HOST,
  'https://eu.posthog.com': EU_APP_HOST,
}
