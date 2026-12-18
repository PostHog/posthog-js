import { defineNuxtPlugin, onNuxtReady, useRuntimeConfig } from '#app'
import { shallowRef } from 'vue'

import type { PostHog } from 'posthog-js'
import type { PostHogClientConfig, PostHogCommon } from '../module'
import { autocaptureEnabled } from './client/autocapture'

export default defineNuxtPlugin({
  name: 'posthog-client',
  setup(nuxtApp) {
    const runtimeConfig = useRuntimeConfig()
    const posthogCommon = runtimeConfig.public.posthog as PostHogCommon
    const posthogClientConfig = runtimeConfig.public.posthogClientConfig as PostHogClientConfig
    const client = shallowRef<PostHog>()

    if (autocaptureEnabled(posthogClientConfig)) {
      nuxtApp.hook('vue:error', (error, _target, info) => {
        client.value?.captureException(error, { info })
      })
    }

    onNuxtReady(async () => {
      try {
        const posthog = (await import('posthog-js')).default
        // Like the eager plugin, leave a client that something else initialized alone.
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
        client.value = posthog
      } catch (error) {
        console.error('[PostHog] Failed to load posthog-js', error)
      }
    })

    return {
      provide: {
        posthog: () => client.value,
      },
    }
  },
})
