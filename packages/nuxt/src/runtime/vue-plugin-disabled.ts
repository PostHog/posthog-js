import { defineNuxtPlugin } from '#app'

import type { PostHog } from 'posthog-js'

// Used when `posthogConfig.disabled` is set: posthog-js is never imported, so nothing is sent,
// and the composables read an undefined client as they do before the lazy client loads.
export default defineNuxtPlugin({
  name: 'posthog-client',
  setup() {
    return {
      provide: {
        posthog: (): PostHog | undefined => undefined,
      },
    }
  },
})
