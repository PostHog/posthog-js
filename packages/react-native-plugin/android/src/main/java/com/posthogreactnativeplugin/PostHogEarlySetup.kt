package com.posthogreactnativeplugin

import android.annotation.SuppressLint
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
private const val NETWORK_CAPTURE_KEY = "captureNetworkTelemetry"
private const val OTHER_PROJECT_NETWORK_CAPTURE_KEY = "captureNetworkTelemetryOtherProject"

/**
 * Sets PostHog up from AndroidManifest `<meta-data>` keys before `Application.onCreate`, so events
 * native code captures before JS runs, such as App Functions, aren't dropped. Does nothing unless
 * the manifest has `com.posthog.posthog.PROJECT_TOKEN`.
 */
internal class PostHogEarlySetupInitializer : Initializer<Unit> {
  override fun create(context: Context) {
    try {
      PosthogReactNativePlugin.appContext = context.applicationContext
      setupEarlyFromManifest(context.applicationContext)
    } catch (e: Throwable) {
      Log.e(PosthogReactNativePluginModule.POSTHOG_TAG, "Early setup failed: $e")
    }
  }

  override fun dependencies(): List<Class<out Initializer<*>>> = emptyList()
}

/** The mirror key for a project, so one project's consent never starts another one. */
internal fun optOutMirrorKey(
  projectToken: String,
  host: String,
): String {
  val normalizedHost = host.trim().ifEmpty { PostHogConfig.DEFAULT_HOST }.trimEnd('/').lowercase()
  return "$OPT_OUT_KEY:${projectToken.trim()}:$normalizedHost"
}

/**
 * Stores the JS opt-out for a project, so early setup on a later launch captures nothing for a user
 * JS opted out. Written synchronously, so a process killed right after an opt-out can't start opted
 * in next time.
 */
@SuppressLint("ApplySharedPref")
internal fun writeOptOutMirror(
  context: Context,
  projectToken: String,
  host: String,
  optOut: Boolean,
) {
  try {
    context.getSharedPreferences(OPT_OUT_PREFERENCES, Context.MODE_PRIVATE).edit().putBoolean(optOutMirrorKey(projectToken, host), optOut).commit()
  } catch (ignored: Throwable) {
    // Never let the mirror keep an opt-out from reaching the running instance.
  }
}

internal fun readOptOutMirror(
  context: Context,
  projectToken: String,
  host: String,
): Boolean? {
  val preferences = context.getSharedPreferences(OPT_OUT_PREFERENCES, Context.MODE_PRIVATE)
  val key = optOutMirrorKey(projectToken, host)
  return if (preferences.contains(key)) preferences.getBoolean(key, false) else null
}

/**
 * Stores whether JS lets the plugin's interceptor record, so on the next launch requests that finish
 * before JS `setup()` follow it too. The running project's value also replaces the one of other
 * projects, which is stored apart so that they can't undo an off of the running project.
 */
internal fun writeNetworkCaptureMirror(
  captureNetworkTelemetry: Boolean,
  isOtherProject: Boolean = false,
) {
  try {
    val context = PosthogReactNativePlugin.appContext ?: return
    val editor = context.getSharedPreferences(OPT_OUT_PREFERENCES, Context.MODE_PRIVATE).edit()
    if (isOtherProject) {
      editor.putBoolean(OTHER_PROJECT_NETWORK_CAPTURE_KEY, captureNetworkTelemetry)
    } else {
      editor.putBoolean(NETWORK_CAPTURE_KEY, captureNetworkTelemetry).remove(OTHER_PROJECT_NETWORK_CAPTURE_KEY)
    }
    editor.apply()
  } catch (ignored: Throwable) {
    // Never let the mirror keep the setting from reaching the interceptor.
  }
}

/**
 * `false` when the running or another project stored an off. The first use of the preferences waits for the disk, so
 * don't make it on the main thread.
 */
internal fun readNetworkCaptureMirror(): Boolean =
  try {
    val preferences = PosthogReactNativePlugin.appContext?.getSharedPreferences(OPT_OUT_PREFERENCES, Context.MODE_PRIVATE)
    preferences == null || (preferences.getBoolean(NETWORK_CAPTURE_KEY, true) && preferences.getBoolean(OTHER_PROJECT_NETWORK_CAPTURE_KEY, true))
  } catch (ignored: Throwable) {
    true
  }

/** The project token and host early setup uses, or null when the manifest has no token. */
internal fun manifestProject(metaData: Map<String, Any?>): Pair<String, String>? {
  val projectToken = metaData.string("PROJECT_TOKEN") ?: return null
  return projectToken to (metaData.string("POSTHOG_HOST") ?: PostHogConfig.DEFAULT_HOST)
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
 * and it leaves crash autocapture off. Early setup runs only for a project JS opted in.
 */
internal fun buildEarlyConfig(metaData: Map<String, Any?>): PostHogAndroidConfig? {
  val (projectToken, host) = manifestProject(metaData) ?: return null
  return PostHogAndroidConfig(projectToken, host).apply {
    applyReactNativeDefaults()
    // Before setup: posthog-android reads it to leave session ids to JS.
    sdkName = "posthog-react-native"
    debug = metaData.boolean("DEBUG", false)
    preloadFeatureFlags = false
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
  val (projectToken, host) = manifestProject(metaData) ?: return
  // Only once JS has opted this project in: until JS has run there's no consent to follow, and an
  // opted-out setup would capture nothing yet still fetch remote config and withdraw an existing
  // push subscription. JS sets native up instead.
  if (readOptOutMirror(context, projectToken, host) != false) {
    Log.i(PosthogReactNativePluginModule.POSTHOG_TAG, "JS hasn't opted this project in yet, so PostHog is set up when JS starts.")
    return
  }
  val config = buildEarlyConfig(metaData) ?: return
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
