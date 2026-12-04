import { defineNuxtPlugin, onNuxtReady, useRuntimeConfig } from '#app'
import { shallowRef } from 'vue'

import type { PostHog } from 'posthog-js'
import type { PostHogClientConfig, PostHogCommon } from '../module'
import { autocaptureEnabled } from './client/autocapture'
import { createPostHogQueue } from './client/queue'

export default defineNuxtPlugin({
  name: 'posthog-client',
  setup(nuxtApp) {
    const runtimeConfig = useRuntimeConfig()
    const posthogCommon = runtimeConfig.public.posthog as PostHogCommon
    const posthogClientConfig = runtimeConfig.public.posthogClientConfig as PostHogClientConfig
    const client = shallowRef<PostHog>()
    const { queue, flush, close } = createPostHogQueue()

    if (autocaptureEnabled(posthogClientConfig)) {
      nuxtApp.hook('vue:error', (error, _target, info) => {
        queue.captureException(error, { info })
      })
    }

    onNuxtReady(async () => {
      let posthog: PostHog
      try {
        posthog = (await import('posthog-js')).default
        if (!posthog.__loaded) {
          posthog.init(posthogCommon.publicKey, {
            api_host: posthogCommon.host,
            ...posthogClientConfig,
          })
          if (posthogCommon.debug) {
            posthog.debug(true)
          }
        }
      } catch (error) {
        close()
        console.error('[PostHog] Failed to load posthog-js', error)
        return
      }
      flush(posthog)
      client.value = posthog
    })

    return {
      provide: {
        posthog: () => client.value,
        posthogQueued: () => queue,
      },
    }
  },
})
