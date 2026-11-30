package com.posthogreactnativeplugin

import com.posthog.PostHogBeforeSend

/** App-facing native API of the PostHog React Native plugin. */
object PosthogReactNativePlugin {
  private val appBeforeSend = mutableListOf<PostHogBeforeSend>()

  /**
   * Adds a native `beforeSend` hook that runs on every event the PostHog Android SDK sends,
   * including the ones the JS `before_send` never sees.
   *
   * The JS `before_send` runs only on events captured from JS. Events the native SDK captures
   * itself, such as crashes, push notification opens and session replay, reach only native hooks.
   * JS events captured through the native SDK, such as a fatal JS error, pass through both. Hooks
   * run in the order they're added, after the plugin's own hooks. Return the event, changed or
   * not, to send it, or `null` to drop it.
   *
   * Add hooks in `Application.onCreate`, before the JS bundle loads, so they also see the crash
   * reported from the previous launch. Hooks added after the SDK is set up take effect from the
   * next app launch.
   *
   * ```kotlin
   * // MainApplication.onCreate
   * PosthogReactNativePlugin.addBeforeSend { event ->
   *     if (event.event == "\$exception") null else event
   * }
   * ```
   */
  @JvmStatic
  fun addBeforeSend(beforeSend: PostHogBeforeSend) {
    synchronized(appBeforeSend) { appBeforeSend.add(beforeSend) }
  }

  internal fun appBeforeSendSnapshot(): List<PostHogBeforeSend> = synchronized(appBeforeSend) { appBeforeSend.toList() }

  internal fun resetAppBeforeSendForTesting() {
    synchronized(appBeforeSend) { appBeforeSend.clear() }
  }
}
