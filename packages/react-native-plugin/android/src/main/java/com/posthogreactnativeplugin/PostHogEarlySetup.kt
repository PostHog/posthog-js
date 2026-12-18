package com.posthogreactnativeplugin

import android.app.ActivityManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Process
import android.util.Log
import androidx.startup.Initializer
import com.posthog.PostHog
import com.posthog.PostHogConfig
import com.posthog.android.PostHogAndroid
import com.posthog.android.PostHogAndroidConfig

private const val META_DATA_PREFIX = "com.posthog.posthog."
private const val OPT_OUT_PREFERENCES = "posthog-react-native-plugin"
private const val OPT_OUT_KEY = "optOut"

/**
 * Sets PostHog up from AndroidManifest `<meta-data>` keys before `Application.onCreate`, so events
 * native code captures before JS runs, such as App Functions, aren't dropped. Does nothing unless
 * the manifest has `com.posthog.posthog.PROJECT_TOKEN`.
 */
internal class PostHogEarlySetupInitializer : Initializer<Unit> {
  override fun create(context: Context) {
    try {
      setupEarlyFromManifest(context.applicationContext)
    } catch (e: Throwable) {
      Log.e(PosthogReactNativePluginModule.POSTHOG_TAG, "Early setup failed: $e")
    }
  }

  override fun dependencies(): List<Class<out Initializer<*>>> = emptyList()
}

/**
 * Stores the JS opt-out, so early setup on a later launch captures nothing for a user JS opted out.
 * Written synchronously, so a process killed right after an opt-out can't start opted in next time.
 */
internal fun writeOptOutMirror(
  context: Context,
  optOut: Boolean,
) {
  try {
    context.getSharedPreferences(OPT_OUT_PREFERENCES, Context.MODE_PRIVATE).edit().putBoolean(OPT_OUT_KEY, optOut).commit()
  } catch (ignored: Throwable) {
    // Never let the mirror keep an opt-out from reaching the running instance.
  }
}

private fun readOptOutMirror(context: Context): Boolean? {
  val preferences = context.getSharedPreferences(OPT_OUT_PREFERENCES, Context.MODE_PRIVATE)
  return if (preferences.contains(OPT_OUT_KEY)) preferences.getBoolean(OPT_OUT_KEY, false) else null
}

/** The app's AndroidManifest `<application>` `<meta-data>`, or an empty map when it has none. */
internal fun readManifestMetaData(context: Context): Map<String, Any?> {
  @Suppress("DEPRECATION")
  val bundle = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA).metaData ?: return emptyMap()
  @Suppress("DEPRECATION")
  return bundle.keySet().associateWith { bundle.get(it) }
}

private fun Map<String, Any?>.string(key: String): String? = (this["$META_DATA_PREFIX$key"] as? String)?.trim()?.takeIf { it.isNotEmpty() }

private fun Map<String, Any?>.boolean(
  key: String,
  default: Boolean,
): Boolean = this["$META_DATA_PREFIX$key"] as? Boolean ?: default

/** Whether the manifest asks for early setup: a project token, and `AUTO_INIT` not `false`. */
internal fun earlySetupKeysActive(metaData: Map<String, Any?>): Boolean =
  metaData.string("PROJECT_TOKEN") != null && metaData.boolean("AUTO_INIT", true)

/**
 * The config early setup uses: the one the plugin builds from JS, minus what only JS knows. It
 * doesn't preload feature flags, since a process can start for a push message or a background job,
 * and it leaves crash autocapture off. It takes the opt-out JS last reported.
 */
internal fun buildEarlyConfig(
  metaData: Map<String, Any?>,
  mirroredOptOut: Boolean,
): PostHogAndroidConfig? {
  val projectToken = metaData.string("PROJECT_TOKEN") ?: return null
  val host = metaData.string("POSTHOG_HOST") ?: PostHogConfig.DEFAULT_HOST
  return PostHogAndroidConfig(projectToken, host).apply {
    applyReactNativeDefaults()
    // Before setup: posthog-android reads it to leave session ids to JS.
    sdkName = "posthog-react-native"
    debug = metaData.boolean("DEBUG", false)
    preloadFeatureFlags = false
    optOut = mirroredOptOut
    capturePushNotificationOpened = metaData.boolean("CAPTURE_PUSH_NOTIFICATION_OPENED", true)
    capturePushNotificationSubscriptions = metaData.boolean("CAPTURE_PUSH_NOTIFICATION_SUBSCRIPTIONS", true)
    applyBeforeSend(fatalExceptionMarker = true)
  }
}

private fun setupEarlyFromManifest(context: Context) {
  val metaData = readManifestMetaData(context)
  if (!metaData.containsKey("${META_DATA_PREFIX}PROJECT_TOKEN")) {
    return
  }
  if (!metaData.boolean("AUTO_INIT", true)) {
    Log.i(PosthogReactNativePluginModule.POSTHOG_TAG, "com.posthog.posthog.AUTO_INIT is false, so PostHog is set up when JS starts.")
    return
  }
  if (!isMainProcess(context)) {
    return
  }
  if (isSharedInstanceSetUp()) {
    Log.i(PosthogReactNativePluginModule.POSTHOG_TAG, "PostHog is already set up, so the AndroidManifest keys are ignored.")
    return
  }
  // Until JS has run once, there's no consent to follow, so JS sets native up instead. Setting up
  // opted out would capture nothing either, and would withdraw an existing push subscription.
  val mirroredOptOut =
    readOptOutMirror(context) ?: run {
      Log.i(PosthogReactNativePluginModule.POSTHOG_TAG, "JS hasn't run yet, so PostHog is set up when JS starts.")
      return
    }
  val config = buildEarlyConfig(metaData, mirroredOptOut) ?: return
  PostHogAndroid.setup(context, config)
  if (PostHog.getConfig<PostHogConfig>() === config) {
    PosthogReactNativePlugin.ownConfig = config
  }
}

private fun isMainProcess(context: Context): Boolean {
  val processName =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      android.app.Application.getProcessName()
    } else {
      val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
      manager?.runningAppProcesses?.firstOrNull { it.pid == Process.myPid() }?.processName
    }
  return processName == null || processName == context.applicationInfo.processName
}
