package com.posthogreactnativeplugin

import android.annotation.SuppressLint
import android.content.Context
import com.posthog.PostHog
import com.posthog.PostHogBeforeSend
import com.posthog.PostHogEvent
import com.posthog.android.PostHogAndroidConfig
import okhttp3.Interceptor
import java.util.concurrent.CopyOnWriteArrayList

/** App-facing native API of the PostHog React Native plugin. */
object PosthogReactNativePlugin {
  private val appBeforeSend = CopyOnWriteArrayList<PostHogBeforeSend>()

  /** The application context, from app launch, or from the module when the app removed the plugin's initializer. */
  @SuppressLint("StaticFieldLeak")
  @Volatile
  internal var appContext: Context? = null

  /** The config the plugin set the shared instance up with, or null when app code set it up. */
  @Volatile
  internal var ownConfig: PostHogAndroidConfig? = null

  /**
   * Whether JS identity, consent, the session id and the app language are written to the shared
   * instance. `false` once a JS reload brings another project, so its state never reaches the old one.
   */
  @Volatile
  internal var bridgesIdentity: Boolean = true

  /** The project token and host of the last JS `setup()`. */
  @Volatile
  internal var jsProject: Pair<String, String>? = null

  /**
   * Whether the shared instance is the JS client's project right now. Checked per use, as app code
   * can close the instance JS set up and start another project's.
   */
  internal fun runsJsProject(): Boolean {
    val (projectToken, host) = jsProject ?: return false
    return bridgesIdentity && isSameProjectAsRunning(PostHog.getConfig(), ownConfig, projectToken, host)
  }

  /**
   * Whether an opt-in is stored for early setup on the next launch. `false` when JS keeps consent
   * in memory and starts opted out, so a session-only opt-in doesn't outlive the session.
   */
  @Volatile
  internal var mirrorsOptIn: Boolean = true

  /**
   * Adds a native `beforeSend` hook that runs on every event the PostHog Android SDK sends,
   * including the ones the JS `before_send` never sees.
   *
   * The JS `before_send` runs only on events captured from JS. Events the native SDK captures
   * itself, such as crashes, push notification opens and session replay, reach only native hooks.
   * JS events captured through the native SDK, such as a fatal JS error, pass through both. Hooks
   * run in the order they're added, after the plugin's own hooks. Return the event, changed or
   * not, to send it, or `null` to drop it. A hook that throws drops the event.
   *
   * A hook applies from the moment it's added. Add hooks in `Application.onCreate`, before the JS
   * bundle loads, so they also see the crash reported from the previous launch.
   *
   * ```kotlin
   * import com.posthogreactnativeplugin.PosthogReactNativePlugin
   *
   * // MainApplication.onCreate
   * PosthogReactNativePlugin.addBeforeSend { event ->
   *     if (event.event == "\$exception") null else event
   * }
   * ```
   */
  @JvmStatic
  fun addBeforeSend(beforeSend: PostHogBeforeSend) {
    appBeforeSend.add(beforeSend)
  }

  // Built on first use: it may be installed or requested before PostHog is set up.
  internal val networkForwarder by lazy { PostHogNetworkForwardingInterceptor() }

  /**
   * Returns the shared OkHttp interceptor that records network requests for session replay.
   *
   * The plugin installs it on React Native's `NetworkingModule` client. Add it yourself for
   * `expo/fetch`, image loaders, custom OkHttp clients, or a `NetworkingModule.setCustomClientBuilder`
   * set after the plugin. Every call returns the same instance, so add it once per client.
   */
  @JvmStatic
  fun networkInterceptor(): Interceptor = networkForwarder

  internal fun runAppBeforeSend(event: PostHogEvent): PostHogEvent? {
    var current = event
    for (hook in appBeforeSend) {
      val next = hook.run(current) ?: return null
      // A hook that returns a copy keeps the options of the event it was given,
      // as posthog-android does between its own hooks.
      if (next !== current && next.options == null) {
        next.options = current.options
      }
      current = next
    }
    // posthog-android gives a returned copy without options the ones it passed in, so clear
    // them there too, or a hook's `event.options = null` after a copy gets undone.
    if (current !== event && current.options == null) {
      event.options = null
    }
    return current
  }

  internal fun resetAppBeforeSendForTesting() {
    appBeforeSend.clear()
  }
}
