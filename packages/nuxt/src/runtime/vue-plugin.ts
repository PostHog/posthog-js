import { defineNuxtPlugin, useRuntimeConfig } from '#app'

import posthog from 'posthog-js'
import type { PostHogClientConfig, PostHogCommon } from '../module'
import { autocaptureEnabled } from './client/autocapture'

export default defineNuxtPlugin({
  name: 'posthog-client',
  setup(nuxtApp) {
    const runtimeConfig = useRuntimeConfig()
    const posthogCommon = runtimeConfig.public.posthog as PostHogCommon
    const posthogClientConfig = runtimeConfig.public.posthogClientConfig as PostHogClientConfig

    if (posthog.__loaded) {
      return
    }

    posthog.init(posthogCommon.publicKey, {
      api_host: posthogCommon.host,
      ...posthogClientConfig,
    })

    if (posthogCommon.debug) {
      posthog.debug(true)
    }

    if (autocaptureEnabled(posthogClientConfig)) {
      nuxtApp.hook('vue:error', (error, _target, info) => {
        posthog.captureException(error, { info })
      })
    }

    return {
      provide: {
        posthog: () => posthog,
      },
    }
  },
})
