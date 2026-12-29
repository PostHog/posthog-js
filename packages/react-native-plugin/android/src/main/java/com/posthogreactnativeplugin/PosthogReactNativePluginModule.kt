package com.posthogreactnativeplugin

import android.app.Activity
import android.content.Intent
import android.util.Base64
import android.util.Log
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.common.JavascriptException
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.posthog.PostHog
import com.posthog.PostHogConfig
import com.posthog.PostHogEvent
import com.posthog.android.PostHogAndroid
import com.posthog.android.PostHogAndroidConfig
import com.posthog.android.replay.PostHogInternalReplayApi
import com.posthog.android.replay.PostHogReplayIntegration
import com.posthog.android.replay.PostHogScreenshotColorMode
import com.posthog.android.replay.PostHogSessionReplayConfig
import com.posthog.internal.PostHogPreferences
import com.posthog.internal.PostHogPreferences.Companion.ANONYMOUS_ID
import com.posthog.internal.PostHogPreferences.Companion.DISTINCT_ID
import com.posthog.internal.PostHogSessionManager
import com.posthog.internal.gzip
import com.posthog.internal.replay.PostHogReplayNetworkMirrorState
import com.posthog.internal.replay.PostHogWrapperNetworkStartState
import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.Executors

class PosthogReactNativePluginModule(
  reactContext: ReactApplicationContext,
) : PosthogReactNativePluginSpec(reactContext),
  ActivityEventListener {
  override fun getName(): String = NAME

  override fun initialize() {
    super.initialize()
    // ReactActivity forwards onNewIntent to its listeners, so unlike a plain Android host the
    // app needs no code of its own for warm-start taps.
    reactApplicationContext.addActivityEventListener(this)
    PosthogReactNativePlugin.appContext = reactApplicationContext.applicationContext
    installClientBuilderHookOnce()
  }

  override fun onActivityResult(
    activity: Activity,
    requestCode: Int,
    resultCode: Int,
    data: Intent?,
  ) = Unit

  // A tap delivered while the process is alive never reaches onActivityCreated, so the native
  // integration cannot see it. Deduplicated by message id against the cold-start path.
  override fun onNewIntent(intent: Intent) {
    PostHogAndroid.capturePushNotificationOpened(intent)
  }

  @ReactMethod
  override fun setup(
    sessionId: String,
    sdkOptions: ReadableMap,
    pluginConfig: ReadableMap?,
    promise: Promise,
  ) {
    val sessionReplayConfig = getMap(pluginConfig, "sessionReplay")
    val errorTrackingConfig = getMap(pluginConfig, "errorTracking")

    setupNativeSdk(
      sessionId = sessionId,
      sdkOptions = sdkOptions,
      sessionReplayEnabled = getBoolean(sessionReplayConfig, "enabled", false),
      sdkReplayConfig = getMap(sessionReplayConfig, "sdkReplayConfig"),
      decideReplayConfig = getMap(sessionReplayConfig, "decideReplayConfig"),
      nativeErrorTrackingAutocapture = getBoolean(errorTrackingConfig, "nativeAutocapture", false),
      androidNdkCrashes = getBoolean(errorTrackingConfig, "androidNdkCrashes", false),
      fatalExceptionMarker = getBoolean(errorTrackingConfig, "fatalExceptionMarker", false),
      exceptionStepsConfig = getMap(errorTrackingConfig, "exceptionSteps"),
      pushConfig = getMap(pluginConfig, "push"),
      promise = promise,
    )
  }

  private fun setupNativeSdk(
    sessionId: String,
    sdkOptions: ReadableMap,
    sessionReplayEnabled: Boolean,
    sdkReplayConfig: ReadableMap?,
    decideReplayConfig: ReadableMap?,
    nativeErrorTrackingAutocapture: Boolean,
    androidNdkCrashes: Boolean,
    fatalExceptionMarker: Boolean,
    exceptionStepsConfig: ReadableMap?,
    pushConfig: ReadableMap?,
    promise: Promise,
  ) {
    val initRunnable =
      Runnable {
        setupNativeSdkOnUiThread(
          sessionId = sessionId,
          sdkOptions = sdkOptions,
          sessionReplayEnabled = sessionReplayEnabled,
          sdkReplayConfig = sdkReplayConfig,
          decideReplayConfig = decideReplayConfig,
          nativeErrorTrackingAutocapture = nativeErrorTrackingAutocapture,
          androidNdkCrashes = androidNdkCrashes,
          fatalExceptionMarker = fatalExceptionMarker,
          exceptionStepsConfig = exceptionStepsConfig,
          pushConfig = pushConfig,
          promise = promise,
        )
      }

    // forces the SDK to be initialized on the main thread
    if (UiThreadUtil.isOnUiThread()) {
      initRunnable.run()
    } else {
      UiThreadUtil.runOnUiThread(initRunnable)
    }
  }

  internal fun setupNativeSdkOnUiThread(
    sessionId: String,
    sdkOptions: ReadableMap,
    sessionReplayEnabled: Boolean,
    sdkReplayConfig: ReadableMap?,
    decideReplayConfig: ReadableMap?,
    nativeErrorTrackingAutocapture: Boolean,
    androidNdkCrashes: Boolean,
    fatalExceptionMarker: Boolean,
    exceptionStepsConfig: ReadableMap?,
    pushConfig: ReadableMap?,
    promise: Promise,
  ) {
    var result: WritableMap? = null
    try {
      val uuid = UUID.fromString(sessionId)

      val context = this.reactApplicationContext
      val projectToken = getString(sdkOptions, "projectToken", "")
      if (projectToken.isEmpty()) {
        Log.e(
          POSTHOG_TAG,
          "setup() needs sdkOptions.projectToken, which posthog-react-native sends from 4.88.4. Native PostHog stays off.",
        )
        return
      }
      val host = getString(sdkOptions, "host", PostHogConfig.DEFAULT_HOST)
      PosthogReactNativePlugin.jsProject = projectToken to host
      val debugValue = getBoolean(sdkOptions, "debug", false)
      val distinctId = getString(sdkOptions, "distinctId", "")
      val anonymousId = getString(sdkOptions, "anonymousId", "")
      val theSdkVersion = getString(sdkOptions, "sdkVersion", "")
      val theFlushAt = getInt(sdkOptions, "flushAt", DEFAULT_FLUSH_AT)
      val theOptOut = getBoolean(sdkOptions, "optOut", false)
      // Default true: an older JS layer that never sends this keeps native's own fetch.
      val thePreloadFeatureFlags = getBoolean(sdkOptions, "preloadFeatureFlags", true)

      // Forward custom headers (e.g. Authorization for a reverse proxy) so the native SDK
      // attaches them to the requests it sends directly (session replay, crash uploads).
      val theRequestHeaders =
        getMap(sdkOptions, "requestHeaders")
          ?.toHashMap()
          ?.filterValues { it is String }
          ?.mapValues { it.value as String }

      // posthog-android ignores a second setup(), so when the shared instance is already running,
      // such as after a JS reload, use it instead, unless it belongs to another project.
      val adopting = isSharedInstanceSetUp()
      if (adopting) {
        PosthogReactNativePlugin.bridgesIdentity = isSameProjectAsRunning(PostHog.getConfig(), PosthogReactNativePlugin.ownConfig, projectToken, host)
        if (!PosthogReactNativePlugin.bridgesIdentity) {
          Log.w(
            POSTHOG_TAG,
            "PostHog is already running natively with a different project token or host than the ones passed to posthog-react-native, " +
              "so it keeps its own identity and settings until the app restarts.",
          )
          if (theOptOut) {
            PostHog.getConfig<PostHogConfig>()?.let { writeOptOutMirror(context, it.projectToken, it.host, true) }
            PostHog.optOut()
          }
          // Like the opt-out above, turning capture off in the app reaches the shared interceptor even on mismatch.
          // Turning it on only replaces a value from an earlier launch. An older JS layer sends no
          // networkCaptureOffLocally.
          if (!PosthogReactNativePlugin.networkForwarder.isTurnedOffByJs) {
            val captureNetworkTelemetry = getBoolean(sdkReplayConfig, "captureNetworkTelemetry", true)
            PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry =
              !getBoolean(sdkReplayConfig, "networkCaptureOffLocally", !captureNetworkTelemetry)
          }
          // The JS push identity provider now belongs to another project.
          pushModule = null
          clearReplayNetworkStateListener()
          // JS can't tell on its own, and a client's mask callback has to see what the interceptor records.
          result =
            makeWritableMap(
              mapOf(
                "projectMismatch" to true,
                "recordsNetwork" to PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry,
              ),
            )
          return
        }
      }
      // Stored for early setup on the next launch. Only this project's opt-in: another
      // project's would start this one opted in. Default true: an older JS layer doesn't send it.
      PosthogReactNativePlugin.mirrorsOptIn = getBoolean(sdkOptions, "persistOptIn", true)
      writeOptOutMirror(context, projectToken, host, theOptOut || !PosthogReactNativePlugin.mirrorsOptIn)

      PostHogSessionManager.setSessionId(uuid)
      // Set before setup so the cold-start push open captured below carries it. The shared
      // instance keeps it across setup, and an empty value clears one an earlier JS client left.
      PostHog.setAppLanguage(getString(sdkOptions, "appLanguage", ""))

      if (adopting) {
        adoptRunningInstance(
          sessionId = uuid,
          distinctId = distinctId,
          anonymousId = anonymousId,
          optOut = if (hasKey(sdkOptions, "optOut")) theOptOut else null,
          sdkVersion = theSdkVersion,
          preloadFeatureFlags = thePreloadFeatureFlags,
          sessionReplayEnabled = sessionReplayEnabled,
          sdkReplayConfig = sdkReplayConfig,
          decideReplayConfig = decideReplayConfig,
          nativeErrorTrackingAutocapture = nativeErrorTrackingAutocapture,
          pushConfig = pushConfig,
        )
        installReplayNetworkStateListener(this)
        return
      }

      val config =
        PostHogAndroidConfig(projectToken, host).apply {
          applyReactNativeDefaults()
          debug = debugValue
          optOut = theOptOut
          preloadFeatureFlags = thePreloadFeatureFlags
          flushAt = theFlushAt
          theRequestHeaders?.let { requestHeaders = it }
          applyErrorTrackingConfig(nativeErrorTrackingAutocapture, androidNdkCrashes)

          // Keep the native exception-steps buffer aligned with the JS layer (one logical buffer).
          // Absent keys fall back to the native defaults the helpers receive.
          errorTrackingConfig.exceptionSteps.enabled =
            getBoolean(exceptionStepsConfig, "enabled", errorTrackingConfig.exceptionSteps.enabled)
          errorTrackingConfig.exceptionSteps.maxBytes =
            getInt(exceptionStepsConfig, "maxBytes", errorTrackingConfig.exceptionSteps.maxBytes)

          applyBeforeSend(fatalExceptionMarker)

          applySessionReplayConfig(sessionReplayEnabled, sdkReplayConfig, decideReplayConfig)

          // Only set when present: setup() from a posthog-react-native that predates push sends
          // no push config, and there the native defaults (both true) must win, matching posthog-android.
          if (hasKey(pushConfig, "capturePushNotificationSubscriptions")) {
            capturePushNotificationSubscriptions =
              getBoolean(pushConfig, "capturePushNotificationSubscriptions", true)
          }
          if (hasKey(pushConfig, "capturePushNotificationOpened")) {
            capturePushNotificationOpened = getBoolean(pushConfig, "capturePushNotificationOpened", true)
          }

          // Installed only when JS asked for it: an uninvited bridging provider would
          // change how the native SDK handles a 401 on the subscription call.
          if (getBoolean(pushConfig, "pushIdentityProviderEnabled", false)) {
            pushModule = this@PosthogReactNativePluginModule
            pushIdentityProvider = bridgingPushIdentityProvider
          }

          if (theSdkVersion.isNotEmpty()) {
            sdkName = "posthog-react-native"
            sdkVersion = theSdkVersion
          }
        }
      PostHogAndroid.setup(context, config)
      if (PostHog.getConfig<PostHogConfig>() === config) {
        PosthogReactNativePlugin.ownConfig = config
      }
      PosthogReactNativePlugin.bridgesIdentity = true

      setIdentify(config.cachePreferences, distinctId, anonymousId)

      installReplayNetworkStateListener(this)

      captureColdStartPushOpenIfNeeded(config)
    } catch (e: Throwable) {
      logError("setup", e)
    } finally {
      promise.resolve(result)
    }
  }

  /**
   * Mirrors JS state into a shared instance that was set up before this `setup()`.
   *
   * Identity, consent, the app language and the session id can change at runtime, so they follow
   * JS. Settings posthog-android reads only at setup, such as crash autocapture, push and request
   * headers, stay as the earlier setup left them. When the plugin made that setup, replay masking
   * follows JS too, since posthog-android reads it while recording.
   */
  internal fun adoptRunningInstance(
    sessionId: UUID,
    distinctId: String,
    anonymousId: String,
    optOut: Boolean?,
    sdkVersion: String,
    preloadFeatureFlags: Boolean,
    sessionReplayEnabled: Boolean,
    sdkReplayConfig: ReadableMap?,
    decideReplayConfig: ReadableMap?,
    nativeErrorTrackingAutocapture: Boolean,
    pushConfig: ReadableMap?,
  ) {
    applyNetworkCaptureOption(sdkReplayConfig)
    val config = PostHog.getConfig<PostHogConfig>() ?: return
    val pushIdentityProviderEnabled = getBoolean(pushConfig, "pushIdentityProviderEnabled", false)
    pushModule = if (pushIdentityProviderEnabled) this else null
    val ownConfig = PosthogReactNativePlugin.ownConfig
    val ownsInstance = ownConfig != null && ownConfig === config
    // Early setup skips the flag preload, but replay's linked flag needs native flags.
    val loadFlags = ownsInstance && preloadFeatureFlags && !config.preloadFeatureFlags
    if (ownConfig != null && ownsInstance) {
      if (sdkVersion.isNotEmpty()) {
        ownConfig.sdkVersion = sdkVersion
      }
      if (loadFlags) {
        ownConfig.preloadFeatureFlags = true
      }
      ownConfig.applySessionReplayConfig(sessionReplayEnabled, sdkReplayConfig, decideReplayConfig)
      if (pushIdentityProviderEnabled) {
        if (ownConfig.pushIdentityProvider == null) {
          ownConfig.pushIdentityProvider = bridgingPushIdentityProvider
        }
      } else if (ownConfig.pushIdentityProvider === bridgingPushIdentityProvider) {
        // The reloaded bundle no longer bridges push identity, so stop routing 401s to JS.
        ownConfig.pushIdentityProvider = null
      }
    } else {
      // Unlike iOS, which can't reach an app-owned instance's storage, identity still follows JS here.
      Log.w(
        POSTHOG_TAG,
        "PostHog was set up natively before React Native, not by @posthog/react-native-plugin, so its settings and " +
          "session handling are the native app's. Set it up through the plugin's AndroidManifest keys instead.",
      )
    }
    if (nativeErrorTrackingAutocapture != config.errorTrackingConfig.autoCapture) {
      Log.w(POSTHOG_TAG, "PostHog was set up natively before React Native, so the native crash autocapture setting from JS isn't applied.")
    }

    reconcileAdoptedInstance(ownsInstance, config.cachePreferences, sessionId, distinctId, anonymousId, optOut, sessionReplayEnabled, loadFlags)
    // App code may have set PostHog up after the launch Activity was created; native dedupes the tap by message id.
    (config as? PostHogAndroidConfig)?.let { captureColdStartPushOpenIfNeeded(it) }
  }

  @ReactMethod
  override fun startSession(
    sessionId: String,
    promise: Promise,
  ) {
    try {
      if (!PosthogReactNativePlugin.bridgesIdentity) return
      val uuid = UUID.fromString(sessionId)
      PostHogSessionManager.setSessionId(uuid)
      PostHog.startSession()
    } catch (e: Throwable) {
      logError("startSession", e)
    } finally {
      promise.resolve(null)
    }
  }

  @ReactMethod
  override fun isEnabled(promise: Promise) {
    try {
      val active = PosthogReactNativePlugin.bridgesIdentity && PostHog.isSessionReplayActive()
      promise.resolve(active)
    } catch (e: Throwable) {
      logError("isEnabled", e)
      promise.resolve(false)
    }
  }

  @ReactMethod
  override fun getSessionReplayDebugProperties(promise: Promise) {
    try {
      if (!PosthogReactNativePlugin.bridgesIdentity) {
        promise.resolve(Arguments.createMap())
        return
      }
      // Read the config the SDK runs, not the one this module built: the SDK ignores a second setup().
      val integration =
        PostHog.getConfig<PostHogAndroidConfig>()
          ?.integrations
          ?.filterIsInstance<PostHogReplayIntegration>()
          ?.firstOrNull()
      promise.resolve(Arguments.makeNativeMap(integration?.debugProperties() ?: emptyMap()))
    } catch (e: Throwable) {
      logError("getSessionReplayDebugProperties", e)
      promise.resolve(Arguments.createMap())
    }
  }

  @OptIn(PostHogInternalReplayApi::class)
  @ReactMethod
  override fun setSessionReplayMinimumDuration(
    options: ReadableMap,
    promise: Promise,
  ) {
    try {
      if (!PosthogReactNativePlugin.bridgesIdentity) return
      val integration =
        PostHog.getConfig<PostHogAndroidConfig>()
          ?.integrations
          ?.filterIsInstance<PostHogReplayIntegration>()
          ?.firstOrNull()
      applySessionReplayMinimumDuration(minimumDurationFromOptions(options), integration?.let { it::setSessionReplayMinimumDuration })
    } catch (e: Throwable) {
      logError("setSessionReplayMinimumDuration", e)
    } finally {
      promise.resolve(null)
    }
  }

  private fun ownsReplayNetworkState(): Boolean =
    replayNetworkStateModule === this && isSharedInstanceSetUp() && PosthogReactNativePlugin.runsJsProject()

  @ReactMethod
  override fun getSessionReplayNetworkState(promise: Promise) {
    try {
      // Read before the check, so an instance app code swaps in between can't answer.
      val state = PostHog.getReplayNetworkMirrorState()
      if (!ownsReplayNetworkState()) {
        promise.resolve(null)
        return
      }
      promise.resolve(makeWritableMap(replayNetworkMirrorStateToMap(state)))
    } catch (e: Throwable) {
      logError("getSessionReplayNetworkState", e)
      promise.resolve(null)
    }
  }

  /**
   * Turns native network recording off for a JS client whose mask callback has to see every request. Changes only that
   * setting, never the recorder. Runs on the UI thread like `setup()`, so a `setup()` that JS sent before can't turn
   * it on again afterwards.
   */
  @ReactMethod
  override fun turnOffNetworkRecording(promise: Promise) {
    UiThreadUtil.runOnUiThread { turnOffNetworkRecordingOnUiThread(promise) }
  }

  // Whichever project runs, like setup() on a project mismatch. Unlike on iOS, an app-owned instance counts too: the
  // interceptor is the plugin's own.
  internal fun turnOffNetworkRecordingOnUiThread(promise: Promise) {
    try {
      val isRunning = isSharedInstanceSetUp()
      if (isRunning) {
        PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry = false
      }
      promise.resolve(isRunning)
    } catch (e: Throwable) {
      logError("turnOffNetworkRecording", e)
      promise.resolve(false)
    }
  }

  @ReactMethod
  override fun captureNetworkEvent(
    request: ReadableMap,
    timestampMs: Double,
    stateMeta: ReadableMap?,
    promise: Promise,
  ) {
    try {
      if (!ownsReplayNetworkState()) {
        promise.resolve(false)
        return
      }
      val config = PostHog.getConfig<PostHogConfig>()
      val clockOffsetMs =
        if (config != null) {
          config.dateProvider.currentTimeMillis() - System.currentTimeMillis()
        } else {
          0L
        }
      val captured =
        captureWrapperNetworkEvent(
          request = request,
          timestampMs = timestampMs,
          stateMeta = stateMeta,
          clockOffsetMs = clockOffsetMs,
        )
      promise.resolve(captured)
    } catch (e: Throwable) {
      logError("captureNetworkEvent", e)
      promise.resolve(false)
    }
  }

  @ReactMethod
  override fun endSession(promise: Promise) {
    try {
      if (!PosthogReactNativePlugin.bridgesIdentity) return
      PostHog.endSession()
    } catch (e: Throwable) {
      logError("endSession", e)
    } finally {
      promise.resolve(null)
    }
  }

  @ReactMethod
  override fun identify(
    distinctId: String,
    anonymousId: String,
    promise: Promise,
  ) {
    try {
      if (PosthogReactNativePlugin.bridgesIdentity) {
        setIdentify(PostHog.getConfig<PostHogConfig>()?.cachePreferences, distinctId, anonymousId)
      }
    } catch (e: Throwable) {
      logError("identify", e)
    } finally {
      promise.resolve(null)
    }
  }

  // Calls the native SDK rather than writing preferences like identify() does: reset() is what
  // unregisters the logged-out user's push subscription and re-registers under the new identity.
  @ReactMethod
  override fun reset(
    distinctId: String,
    anonymousId: String,
    promise: Promise,
  ) {
    try {
      if (!PosthogReactNativePlugin.bridgesIdentity) return
      PostHog.reset()
      // Native reset() mints its own anonymous id; overwrite it with the JS one so the two
      // SDKs stay on the same identity. Must run after reset(), which needs the pre-reset
      // distinctId to know which subscription to unregister. Known gap (as on iOS): native's
      // async push re-registration can read the identity before this write lands and register
      // under a throwaway id; retryPending() converges it on the next flush.
      setIdentify(PostHog.getConfig<PostHogConfig>()?.cachePreferences, distinctId, anonymousId)
    } catch (e: Throwable) {
      logError("reset", e)
    } finally {
      promise.resolve(null)
    }
  }

  // Runtime consent changes must reach native: it persists its own opt-out flag and only reads
  // the JS value at setup(), so a refreshed FCM token could otherwise auto-register after the
  // user opted out. optIn() also resumes deferred push work on the next flush.
  @ReactMethod
  override fun setOptOut(
    optOut: Boolean,
    promise: Promise,
  ) {
    try {
      // Withdrawing consent always reaches native, even an instance from another project.
      if (!PosthogReactNativePlugin.bridgesIdentity && !optOut) return
      // Also stored for early setup on the next launch, under the project it applies to: the
      // running one, or before setup the manifest's, which only an opt-out can safely reach.
      val running = if (isSharedInstanceSetUp()) PostHog.getConfig<PostHogConfig>() else null
      val project =
        running?.let { it.projectToken to it.host }
          ?: manifestProject(readManifestMetaData(reactApplicationContext))?.takeIf { optOut }
      project?.let { (projectToken, host) ->
        writeOptOutMirror(reactApplicationContext, projectToken, host, optOut || !PosthogReactNativePlugin.mirrorsOptIn)
      }
      if (optOut) {
        PostHog.optOut()
      } else {
        PostHog.optIn()
      }
    } catch (e: Throwable) {
      logError("setOptOut", e)
    } finally {
      promise.resolve(null)
    }
  }

  /**
   * Resolves whether the plugin set the shared instance up for [projectToken] and [host], or would
   * have at launch from AndroidManifest keys if JS had run before, so JS knows to set it up even when
   * no JS feature needs native. Another project's client gets false, so it leaves the instance alone.
   */
  @ReactMethod
  override fun isNativeSetUp(
    projectToken: String,
    host: String,
    promise: Promise,
  ) {
    try {
      if (!isSharedInstanceSetUp()) {
        val metaData = readManifestMetaData(reactApplicationContext)
        val manifest = manifestProject(metaData)
        promise.resolve(
          earlySetupKeysActive(metaData) &&
            manifest != null &&
            optOutMirrorKey(manifest.first, manifest.second) == optOutMirrorKey(projectToken, host),
        )
        return
      }
      // Only an instance the plugin set up: JS must not take over one the app's own code set up.
      val ownConfig = PosthogReactNativePlugin.ownConfig
      val running = PostHog.getConfig<PostHogConfig>()
      promise.resolve(ownConfig != null && ownConfig === running && isSameProjectAsRunning(running, ownConfig, projectToken, host))
    } catch (e: Throwable) {
      logError("isNativeSetUp", e)
      promise.resolve(false)
    }
  }

  /** Gzips [payload] as UTF-8 and resolves to base64, or to null when compression fails. */
  @ReactMethod
  override fun gzip(
    payload: String,
    promise: Promise,
  ) {
    // Capture request bodies can be megabytes, so keep compression off the shared native modules thread.
    gzipExecutor.execute {
      try {
        val bytes = gzip(payload.toByteArray(Charsets.UTF_8))
        promise.resolve(Base64.encodeToString(bytes, Base64.NO_WRAP))
      } catch (e: Throwable) {
        logError("gzip", e)
        promise.resolve(null)
      }
    }
  }

  @ReactMethod
  override fun setAppLanguage(
    language: String?,
    promise: Promise,
  ) {
    try {
      if (!PosthogReactNativePlugin.bridgesIdentity) return
      PostHog.setAppLanguage(language)
    } catch (e: Throwable) {
      logError("setAppLanguage", e)
    } finally {
      promise.resolve(null)
    }
  }

  @ReactMethod
  override fun startRecording(
    resumeCurrent: Boolean,
    promise: Promise,
  ) {
    try {
      if (!PosthogReactNativePlugin.bridgesIdentity) return
      PostHog.startSessionReplay(resumeCurrent)
    } catch (e: Throwable) {
      logError("startRecording", e)
    } finally {
      promise.resolve(null)
    }
  }

  @ReactMethod
  override fun stopRecording(promise: Promise) {
    try {
      if (!PosthogReactNativePlugin.bridgesIdentity) return
      PostHog.stopSessionReplay()
    } catch (e: Throwable) {
      logError("stopRecording", e)
    } finally {
      promise.resolve(null)
    }
  }

  @ReactMethod
  override fun addExceptionStep(
    message: String,
    properties: ReadableMap?,
    promise: Promise,
  ) {
    try {
      if (!PosthogReactNativePlugin.bridgesIdentity) return
      // ReadableMap.toHashMap() is HashMap<String, Any?>; the native API takes Map<String, Any>?.
      @Suppress("UNCHECKED_CAST")
      val nativeProperties = properties?.toHashMap() as Map<String, Any>?
      PostHog.addExceptionStep(message, nativeProperties)
    } catch (e: Throwable) {
      logError("addExceptionStep", e)
    } finally {
      promise.resolve(null)
    }
  }

  /**
   * Capture a fatal JavaScript exception through the native SDK.
   *
   * The JS layer has already run `before_send` and built the final payload; this only hands
   * it to posthog-android. A `$exception` carrying `$exception_level: "fatal"` takes the
   * SDK's fatal path, which writes the record to its own disk queue synchronously before
   * returning — the durability the JS event queue cannot promise while AsyncStorage is still
   * draining. Delivery, retry and the relaunch flush are then the native SDK's job.
   *
   * The JS side drops its own copy of the event when this path is taken, so this must not
   * silently no-op: a rejection tells JS the capture did not happen.
   */
  @ReactMethod
  override fun captureFatalException(
    distinctId: String,
    timestamp: String,
    properties: ReadableMap,
    promise: Promise,
  ) {
    try {
      if (!PosthogReactNativePlugin.bridgesIdentity) {
        promise.reject(FATAL_CAPTURE_ERROR_CODE, MISMATCH_MESSAGE)
        return
      }
      val parsedTimestamp = parseIso8601(timestamp)
      if (parsedTimestamp == null) {
        promise.reject(FATAL_CAPTURE_ERROR_CODE, "captureFatalException: invalid timestamp '$timestamp'")
        return
      }
      // capture() returns silently when the SDK was never set up. JS gives up its own copy of
      // the event before calling this, so a false success would lose the crash without a
      // trace; report it instead.
      val config = PostHog.getConfig<PostHogConfig>()
      if (config == null) {
        promise.reject(FATAL_CAPTURE_ERROR_CODE, "captureFatalException: the native SDK is not set up")
        return
      }
      // ReadableMap.toHashMap() is HashMap<String, Any?>; the native API takes Map<String, Any>?.
      @Suppress("UNCHECKED_CAST")
      val nativeProperties = properties.toHashMap() as Map<String, Any>
      withJsFatalCaptureProperties(nativeProperties) {
        PostHog.capture(
          event = "\$exception",
          distinctId = distinctId.takeIf { it.isNotEmpty() },
          properties = nativeProperties,
          timestamp =
            toSdkClock(
              timestamp = parsedTimestamp,
              deviceNowMs = System.currentTimeMillis(),
              sdkNowMs = config.dateProvider.currentTimeMillis(),
            ),
        )
      }
      promise.resolve(null)
    } catch (e: Throwable) {
      logError("captureFatalException", e)
      promise.reject(FATAL_CAPTURE_ERROR_CODE, e)
    }
  }

  /**
   * Records that the JS fatal handler saw a crash, so the JavascriptException React Native
   * throws for it next is dropped as a duplicate when its message is [message].
   */
  @ReactMethod
  override fun markFatalExceptionHandled(
    message: String?,
    promise: Promise,
  ) {
    if (PosthogReactNativePlugin.bridgesIdentity) markJsFatalHandled(message ?: "")
    promise.resolve(null)
  }

  private fun getMap(
    map: ReadableMap?,
    key: String,
  ): ReadableMap? =
    runCatching {
      if (map != null && map.hasKey(key) && !map.isNull(key)) {
        map.getMap(key)
      } else {
        null
      }
    }.getOrNull()

  private fun logError(
    method: String,
    error: Throwable,
  ) {
    Log.println(Log.ERROR, POSTHOG_TAG, "Method $method, error: $error")
  }

  // These reject instead of this module's usual swallow-and-resolve convention: a failed
  // registration is a distinct signal, not a silent success. The JS layer's public methods
  // never throw, so the rejection is what gives it something to log.
  @ReactMethod
  override fun registerPushNotificationToken(
    deviceToken: String?,
    appId: String?,
    promise: Promise,
  ) {
    try {
      if (!PosthogReactNativePlugin.bridgesIdentity) {
        promise.reject(PUSH_ERROR_CODE, MISMATCH_MESSAGE)
        return
      }
      if (deviceToken.isNullOrBlank()) {
        // A blank token is dropped silently by the native SDK, so surface it here
        // instead of reporting false success.
        promise.reject(
          PUSH_ERROR_CODE,
          "registerPushNotificationToken: deviceToken is blank; token not registered.",
        )
        return
      }
      val resolvedAppId = appId?.trim()?.takeIf { it.isNotEmpty() } ?: firebaseProjectId
      if (resolvedAppId.isNullOrEmpty()) {
        val message =
          "registerPushNotificationToken: no appId provided and no Firebase project id " +
            "could be resolved, skipping. Pass appId explicitly if this app does not use Firebase."
        Log.w(POSTHOG_TAG, message)
        promise.reject(PUSH_ERROR_CODE, message)
        return
      }
      PostHog.registerPushNotificationToken(deviceToken, resolvedAppId)
      promise.resolve(null)
    } catch (e: Throwable) {
      logError("registerPushNotificationToken", e)
      promise.reject(PUSH_ERROR_CODE, e)
    }
  }

  @ReactMethod
  override fun unregisterPushNotificationToken(promise: Promise) {
    try {
      if (!PosthogReactNativePlugin.bridgesIdentity) {
        promise.reject(PUSH_ERROR_CODE, MISMATCH_MESSAGE)
        return
      }
      PostHog.unregisterPushNotificationToken()
      promise.resolve(null)
    } catch (e: Throwable) {
      logError("unregisterPushNotificationToken", e)
      promise.reject(PUSH_ERROR_CODE, e)
    }
  }

  @ReactMethod
  override fun capturePushNotificationOpened(
    properties: ReadableMap,
    promise: Promise,
  ) {
    try {
      if (!PosthogReactNativePlugin.bridgesIdentity) {
        promise.reject(PUSH_ERROR_CODE, MISMATCH_MESSAGE)
        return
      }
      // subtitle is iOS-only; posthog-android's capturePushNotificationOpened has no
      // subtitle parameter, so JS's value is dropped here.
      val title = if (hasKey(properties, "title")) properties.getString("title") else null
      val body = if (hasKey(properties, "body")) properties.getString("body") else null
      val payload = if (hasKey(properties, "payload")) properties.getMap("payload")?.toHashMap() else null
      val action = if (hasKey(properties, "action")) properties.getString("action") else null
      PostHog.capturePushNotificationOpened(title, body, payload, action)
      promise.resolve(null)
    } catch (e: Throwable) {
      logError("capturePushNotificationOpened", e)
      promise.reject(PUSH_ERROR_CODE, e)
    }
  }

  // posthog-android's open-capture integration registers ActivityLifecycleCallbacks during
  // setup(). When the bridge sets it up, the launch Activity was already created, so the
  // cold-start tray tap it exists for is the one creation it never observed: capture it from
  // the launch intent. Early setup ran before the Activity was created, so the integration did
  // capture it: posthog-android dedupes by message id, so this doesn't count it again.
  private fun captureColdStartPushOpenIfNeeded(config: PostHogAndroidConfig) {
    if (!config.capturePushNotificationOpened) {
      return
    }
    val intent = reactApplicationContext.currentActivity?.intent ?: return
    // A relaunch from recents redelivers the original tray intent to a fresh activity;
    // capturing it would count a days-old tap as a new open.
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) {
      return
    }
    PostHogAndroid.capturePushNotificationOpened(intent)
  }

  @ReactMethod
  override fun providePushIdentityToken(
    requestId: String?,
    token: String?,
    promise: Promise,
  ) {
    try {
      if (requestId != null) {
        // A token minted by another project's JS never reaches this one.
        pushIdentityCompletions.remove(requestId)?.invoke(token.takeIf { PosthogReactNativePlugin.bridgesIdentity })
      }
    } catch (e: Throwable) {
      logError("providePushIdentityToken", e)
    } finally {
      promise.resolve(null)
    }
  }

  // Required by NativeEventEmitter; events are broadcast via RCTDeviceEventEmitter.
  // Only re-emit once setup() has verified this module owns the running native instance
  // (replayNetworkStateModule === this), so a mismatched JS client attaching a listener
  // before setupNativeSdkOnUiThread runs cannot leak another project's replay state.
  @ReactMethod
  override fun addListener(eventName: String?) {
    if (eventName == REPLAY_NETWORK_STATE_EVENT && PosthogReactNativePlugin.bridgesIdentity && replayNetworkStateModule === this) {
      reinstallReplayNetworkStateListenerIfOwner(this)
    }
  }

  @ReactMethod
  override fun removeListeners(count: Double) = Unit

  override fun invalidate() {
    reactApplicationContext.removeActivityEventListener(this)
    if (pushModule === this) {
      // Decline mints fast after teardown instead of stalling the native 10s watchdog.
      pushModule = null
    }
    clearReplayNetworkStateListener(this)
    super.invalidate()
  }

  companion object {
    const val NAME = "PosthogReactNativePlugin"
    const val POSTHOG_TAG = "PostHog"

    // Default session replay configuration values
    const val DEFAULT_MASK_ALL_TEXT_INPUTS = true
    const val DEFAULT_MASK_ALL_IMAGES = true
    const val DEFAULT_CAPTURE_LOG = true
    const val DEFAULT_FLUSH_AT = 20
    const val DEFAULT_THROTTLE_DELAY_MS = 1000

    private const val PUSH_ERROR_CODE = "PosthogReactNativePluginError"
    private const val FATAL_CAPTURE_ERROR_CODE = "PosthogReactNativePluginFatalCaptureError"
    private const val MISMATCH_MESSAGE =
      "PostHog is running natively for a different project token or host, so this call doesn't reach it."
    private const val PUSH_IDENTITY_EVENT = "PostHogPushIdentityRequest"
    private const val REPLAY_NETWORK_STATE_EVENT = "PostHogSessionReplayNetworkStateChanged"
    private const val PUSH_IDENTITY_REPLY_TTL_MS = 15_000L

    // Modules die on every bridge reload, so the provider closure resolves the live
    // module through this static reference at call time, not a captured setup-time one.
    @Volatile
    internal var pushModule: PosthogReactNativePluginModule? = null

    private val replayNetworkStateLock = Any()

    // The generations stay native's: JS compares them, and the SDK counts them across instances.
    private val INACTIVE_REPLAY_NETWORK_STATE =
      mapOf<String, Any>(
        "replayActive" to false,
        "explicitlyStopped" to false,
        "optedOut" to true,
        "remoteNetworkTimingEnabled" to false,
        "remoteRecordHeaders" to false,
        "remoteRecordBody" to false,
      )

    @Volatile
    internal var replayNetworkStateModule: PosthogReactNativePluginModule? = null

    @Volatile
    internal var makeWritableMap: (Map<String, Any>) -> WritableMap = Arguments::makeNativeMap

    private val replayNetworkMirrorListener: (PostHogReplayNetworkMirrorState) -> Unit = { state ->
      emitReplayNetworkState(state)
    }

    internal fun installReplayNetworkStateListener(
      module: PosthogReactNativePluginModule,
      setListener: (((PostHogReplayNetworkMirrorState) -> Unit)?) -> Unit = PostHog::setReplayNetworkMirrorStateListener,
    ) {
      synchronized(replayNetworkStateLock) {
        replayNetworkStateModule = module
        setListener(replayNetworkMirrorListener)
      }
    }

    internal fun reinstallReplayNetworkStateListenerIfOwner(
      module: PosthogReactNativePluginModule,
      setListener: (((PostHogReplayNetworkMirrorState) -> Unit)?) -> Unit = PostHog::setReplayNetworkMirrorStateListener,
    ) {
      synchronized(replayNetworkStateLock) {
        if (PosthogReactNativePlugin.bridgesIdentity && replayNetworkStateModule === module) {
          setListener(replayNetworkMirrorListener)
        }
      }
    }

    internal fun clearReplayNetworkStateListener(
      module: PosthogReactNativePluginModule? = null,
      setListener: (((PostHogReplayNetworkMirrorState) -> Unit)?) -> Unit = PostHog::setReplayNetworkMirrorStateListener,
    ) {
      synchronized(replayNetworkStateLock) {
        if (module == null || replayNetworkStateModule === module) {
          replayNetworkStateModule = null
          setListener(null)
        }
      }
    }

    private fun emitReplayNetworkState(state: PostHogReplayNetworkMirrorState) {
      if (!PosthogReactNativePlugin.bridgesIdentity) {
        return
      }
      val context = replayNetworkStateModule?.reactApplicationContext ?: return
      if (!context.hasActiveReactInstance()) {
        return
      }
      try {
        val ownState = replayNetworkMirrorStateToMap(state)
        // Another project's instance stops JS capture instead of sharing its own state.
        val params = makeWritableMap(if (PosthogReactNativePlugin.runsJsProject()) ownState else ownState + INACTIVE_REPLAY_NETWORK_STATE)
        context
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit(REPLAY_NETWORK_STATE_EVENT, params)
      } catch (_: Throwable) {
        // Ignore transient JS bridge teardown errors.
      }
    }

    internal val pushIdentityCompletions = java.util.concurrent.ConcurrentHashMap<String, (String?) -> Unit>()

    internal val bridgingPushIdentityProvider: (String, String, (String?) -> Unit) -> Unit = { distinctId, appId, completion ->
      requestPushIdentityToken(distinctId, appId, completion)
    }

    private fun requestPushIdentityToken(
      distinctId: String,
      appId: String,
      completion: (String?) -> Unit,
    ) {
      if (!PosthogReactNativePlugin.bridgesIdentity) {
        declinePushIdentity(completion, "JS runs another project's PostHog client")
        return
      }
      val module = pushModule
      val context = module?.reactApplicationContext
      if (module == null || context == null || !context.hasActiveReactInstance()) {
        declinePushIdentity(completion, "no React instance attached")
        return
      }
      val requestId = UUID.randomUUID().toString()
      pushIdentityCompletions[requestId] = completion
      try {
        val params =
          Arguments.createMap().apply {
            putString("requestId", requestId)
            putString("distinctId", distinctId)
            putString("appId", appId)
          }
        context
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit(PUSH_IDENTITY_EVENT, params)
      } catch (e: Throwable) {
        pushIdentityCompletions.remove(requestId)
        declinePushIdentity(completion, "failed to reach JS: ${e.message}")
        return
      }
      // The native SDK's own 10s mint watchdog handles the fallback; this only drops the
      // entry so a late JS reply is ignored and the completion doesn't leak.
      UiThreadUtil.runOnUiThread({ pushIdentityCompletions.remove(requestId) }, PUSH_IDENTITY_REPLY_TTL_MS)
    }

    // A null identity token sends the request unauthenticated, which a project requiring
    // identity verification rejects server-side. Log the reason so that failure is
    // greppable and distinct from a host that deliberately returned null.
    private fun declinePushIdentity(
      completion: (String?) -> Unit,
      reason: String,
    ) {
      Log.w(POSTHOG_TAG, "Push subscription will be sent unauthenticated: $reason")
      completion(null)
    }

    @Volatile private var cachedFirebaseProjectId: String? = null

    // No Firebase dependency here, so the project id is looked up reflectively and any
    // failure (class missing, Firebase not initialized) is swallowed. Only a successful lookup
    // is cached: getInstance() throws until Firebase initializes, so memoizing the null would
    // strand every later token-refresh call with no resolvable appId for the process lifetime.
    private val firebaseProjectId: String?
      get() =
        cachedFirebaseProjectId
          ?: try {
            val firebaseAppClass = Class.forName("com.google.firebase.FirebaseApp")
            val firebaseApp = firebaseAppClass.getMethod("getInstance").invoke(null)
            val options = firebaseAppClass.getMethod("getOptions").invoke(firebaseApp)
            (options?.javaClass?.getMethod("getProjectId")?.invoke(options) as? String)?.also {
              cachedFirebaseProjectId = it
            }
          } catch (e: Throwable) {
            null
          }
  }
}

// Shared by every module instance, so a JS reload doesn't start another thread.
private val gzipExecutor = Executors.newSingleThreadExecutor { runnable ->
  Thread(runnable, "PostHogGzip").apply { isDaemon = true }
}

// posthog-android computes these from its own state, which JS never syncs (the app's
// `personProfiles` mode, identify, person processing started by `group()` and friends). 4.0 lets
// caller properties override them, so this re-applies what JS sent. JS decided them for its
// fatal crash, so its values stand.
private val JS_OWNED_FATAL_CAPTURE_KEYS = listOf("\$process_person_profile", "\$is_identified")

// Set only while the JS layer's own fatal capture runs; posthog-android runs `beforeSend`
// on the calling thread, so nothing else it emits sees these properties.
private val jsFatalCaptureProperties = ThreadLocal<Map<String, Any>?>()

internal fun <T> withJsFatalCaptureProperties(
  properties: Map<String, Any>,
  block: () -> T,
): T {
  jsFatalCaptureProperties.set(properties)
  try {
    return block()
  } finally {
    jsFatalCaptureProperties.remove()
  }
}

internal fun restoreJsFatalCaptureProperties(event: PostHogEvent): PostHogEvent {
  val jsProperties = jsFatalCaptureProperties.get()
  if (event.event != "\$exception" || jsProperties == null) {
    return event
  }
  for (key in JS_OWNED_FATAL_CAPTURE_KEYS) {
    if (!jsProperties.containsKey(key)) {
      continue
    }
    // The JS map can hold nulls despite its type (`toHashMap()`); a null is omitted on the
    // wire, so drop native's value rather than send it.
    val value: Any? = jsProperties[key]
    if (value == null) {
      event.properties?.remove(key)
    } else {
      event.properties?.put(key, value)
    }
  }
  return event
}

// The starts of the messages of the fatals the JS fatal handler saw. The JavascriptException
// React Native throws for one of them is captured in this process, so memory is enough. The next
// JavascriptException consumes them all and is dropped only when it carries one of them, so a
// marked fatal the host app recovers from cannot hide a later, different crash.
private val jsHandledFatalMessages = mutableListOf<String>()

// More fatals than this before the crash keep only the most recent ones.
private const val MAX_JS_HANDLED_FATAL_MESSAGES = 10

// Must match FATAL_MESSAGE_KEY_LENGTH in posthog-react-native's error tracking.
private const val JS_FATAL_MESSAGE_KEY_LENGTH = 80

internal fun markJsFatalHandled(message: String) {
  synchronized(jsHandledFatalMessages) {
    jsHandledFatalMessages.add(message)
    if (jsHandledFatalMessages.size > MAX_JS_HANDLED_FATAL_MESSAGES) {
      jsHandledFatalMessages.removeAt(0)
    }
  }
}

internal fun dropJsHandledFatalCrash(event: PostHogEvent): PostHogEvent? {
  if (event.event != "\$exception") {
    return event
  }
  val exception = javascriptException(event.properties) ?: return event
  val messages =
    synchronized(jsHandledFatalMessages) {
      jsHandledFatalMessages.toList().also { jsHandledFatalMessages.clear() }
    }
  val value = exception["value"] as? String ?: return event
  return if (messages.any { isJsFatalReportOf(value, it) }) null else event
}

// React Native's report starts with the JS message and continues with ", js engine: …, stack:"
// (or ", stack:") for handler fatals, or a newline. A shorter message must end where the report's
// message ends, so a marked "Error: " does not match "Error: something else".
private fun isJsFatalReportOf(
  value: String,
  message: String,
): Boolean {
  if (!value.startsWith(message)) {
    return false
  }
  if (message.codePointCount(0, message.length) >= JS_FATAL_MESSAGE_KEY_LENGTH || value.length == message.length) {
    return true
  }
  return value[message.length] == ',' || value[message.length] == '\n'
}

private fun javascriptException(properties: Map<String, Any>?): Map<*, *>? {
  val exceptionList = properties?.get("\$exception_list") as? List<*> ?: return null
  return exceptionList.firstNotNullOfOrNull { entry ->
    val exception = entry as? Map<*, *> ?: return@firstNotNullOfOrNull null
    val type = exception["type"] as? String ?: return@firstNotNullOfOrNull null
    val module = exception["module"] as? String
    // posthog-android splits the class name into module and type.
    val className = if (module.isNullOrEmpty()) type else "$module.$type"
    if (className == JavascriptException::class.java.name) exception else null
  }
}

/**
 * Moves [timestamp], which JS read from the device clock, onto the native SDK's clock. On Android 13
 * and later the SDK stamps each request's send time with network time, and PostHog corrects event
 * timestamps by the gap between that send time and when it receives the request, so a device-clock
 * timestamp would be shifted by however far the device clock is from network time.
 */
internal fun toSdkClock(
  timestamp: Date,
  deviceNowMs: Long,
  sdkNowMs: Long,
): Date = Date(timestamp.time + (sdkNowMs - deviceNowMs))

// The JS layer sends an ISO-8601 UTC timestamp (`Date#toISOString`). Parse it explicitly
// rather than trusting a locale-dependent default, and treat anything unparseable as a
// caller error: silently substituting "now" would attribute the crash to the wrong instant.
internal fun parseIso8601(value: String): Date? {
  if (value.isEmpty()) {
    return null
  }
  val format = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
  format.timeZone = TimeZone.getTimeZone("UTC")
  format.isLenient = false
  return try {
    format.parse(value)
  } catch (_: ParseException) {
    null
  }
}

private fun hasKey(
  map: ReadableMap?,
  key: String,
): Boolean = runCatching { map != null && map.hasKey(key) && !map.isNull(key) }.getOrDefault(false)

/**
 * Applies JS consent, identity and session replay to a shared instance that was already running,
 * in the order posthog-android needs. Replay is touched only on the plugin's own instance.
 */
internal fun reconcileAdoptedInstance(
  ownsInstance: Boolean,
  cachePreferences: PostHogPreferences?,
  sessionId: UUID,
  distinctId: String,
  anonymousId: String,
  optOut: Boolean?,
  sessionReplayEnabled: Boolean,
  loadFlags: Boolean = false,
) {
  // Consent comes first: posthog-android ignores replay start and stop while opted out and
  // applies the last replay intent on optIn(), and reset() re-registers push unless opted out.
  if (optOut == true) {
    // Clear the replay intent while still opted in (ignored when already opted out), so a later
    // optIn() doesn't restart a recording JS has turned off.
    if (ownsInstance && !sessionReplayEnabled) PostHog.stopSessionReplay()
    PostHog.optOut()
  }
  val switchedUser = isAnotherUser(PostHog.distinctId(), PostHog.getAnonymousId(), distinctId, anonymousId)
  if (switchedUser) {
    // A logout or account switch while JS reloaded: reset() unregisters the previous user's
    // push subscription, so it must run before the new ids are written.
    PostHog.reset()
  }
  setIdentify(cachePreferences, distinctId, anonymousId)
  if (switchedUser || loadFlags) {
    // reset() loaded flags for its own anonymous id, and early setup loads none: load them for
    // the user JS just set.
    PostHog.reloadFeatureFlags()
  }
  if (optOut == false) {
    PostHog.optIn()
  }
  // reset() and optIn() start a native session on an app-owned instance; JS owns the session id.
  PostHogSessionManager.setSessionId(sessionId)
  // Only the plugin's own recorder, whose masking settings were just applied, and only once
  // opted in: JS arms replay even while opted out, so a later opt-in can start it.
  if (ownsInstance && !PostHog.isOptOut()) {
    if (sessionReplayEnabled) {
      PostHog.startSessionReplay(resumeCurrent = true)
    } else {
      PostHog.stopSessionReplay()
    }
  }
}

internal fun setIdentify(
  cachePreferences: PostHogPreferences?,
  distinctId: String,
  anonymousId: String,
) {
  cachePreferences?.let { preferences ->
    if (anonymousId.isNotEmpty()) {
      preferences.setValue(ANONYMOUS_ID, anonymousId)
    }
    if (distinctId.isNotEmpty()) {
      preferences.setValue(DISTINCT_ID, distinctId)
    }
  }
}

/**
 * Whether native holds an identified user other than the JS one, rather than an anonymous user or the
 * same person moving from anonymous to identified.
 */
internal fun isAnotherUser(
  nativeDistinctId: String,
  nativeAnonymousId: String,
  distinctId: String,
  anonymousId: String,
): Boolean =
  nativeDistinctId.isNotEmpty() &&
    nativeDistinctId != nativeAnonymousId &&
    distinctId.isNotEmpty() &&
    nativeDistinctId != distinctId &&
    nativeDistinctId != anonymousId

/**
 * Whether the running shared instance is the project JS asks for. The host counts only on the
 * plugin's own instance, where a different one means JS switched hosts: an app's own instance can
 * reach the same project through a proxy or another regional host.
 */
internal fun isSameProjectAsRunning(
  running: PostHogConfig?,
  ownConfig: PostHogConfig?,
  projectToken: String,
  host: String,
): Boolean {
  if (running == null) return false
  // PostHogConfig trims both and replaces a blank host with the default, so compare them that way.
  if (running.projectToken != projectToken.trim()) return false
  return ownConfig !== running || isSameHost(running.host, host.trim().ifEmpty { PostHogConfig.DEFAULT_HOST })
}

/** Whether two host URLs are the same, ignoring case and trailing slashes. */
internal fun isSameHost(
  running: String,
  host: String,
): Boolean = running.trimEnd('/').equals(host.trimEnd('/'), ignoreCase = true)

internal fun getBoolean(
  map: ReadableMap?,
  key: String,
  default: Boolean,
): Boolean = runCatching { if (hasKey(map, key)) map?.getBoolean(key) ?: default else default }.getOrDefault(default)

private fun getString(
  map: ReadableMap?,
  key: String,
  default: String,
): String = runCatching { if (hasKey(map, key)) map?.getString(key) ?: default else default }.getOrDefault(default)

private fun getInt(
  map: ReadableMap?,
  key: String,
  default: Int,
): Int = runCatching { if (hasKey(map, key)) map?.getInt(key) ?: default else default }.getOrDefault(default)

private fun getDoubleOrNull(
  map: ReadableMap?,
  key: String,
): Double? = runCatching { if (hasKey(map, key)) map?.getDouble(key) else null }.getOrNull()

private fun getLongOrNull(
  map: ReadableMap?,
  key: String,
): Long? = getDoubleOrNull(map, key)?.takeIf { it.isFinite() }?.toLong()

internal fun replayNetworkMirrorStateToMap(state: PostHogReplayNetworkMirrorState): Map<String, Any> =
  mapOf(
    "replayActive" to state.replayActive,
    "explicitlyStopped" to state.explicitlyStopped,
    "replayActivationGeneration" to state.replayActivationGeneration,
    "stopGeneration" to state.stopGeneration,
    "lifecycleGeneration" to state.networkLifecycleGeneration,
    "remoteNetworkTimingEnabled" to state.captureNetworkTimingRemotely,
    "remoteRecordHeaders" to state.captureNetworkHeadersRemotely,
    "remoteRecordBody" to state.captureNetworkBodyRemotely,
    "optedOut" to state.optedOut,
  )

internal fun parseWrapperNetworkStartState(wireValue: String?): PostHogWrapperNetworkStartState =
  when (wireValue) {
    "active" -> PostHogWrapperNetworkStartState.ACTIVE
    "known-inactive" -> PostHogWrapperNetworkStartState.KNOWN_INACTIVE
    else -> PostHogWrapperNetworkStartState.UNKNOWN
  }

internal fun captureWrapperNetworkEvent(
  request: ReadableMap,
  timestampMs: Double,
  stateMeta: ReadableMap?,
  clockOffsetMs: Long,
  jsOwnsSessionId: Boolean = PostHogSessionManager.isReactNative,
  getActiveSessionId: () -> String? = { PostHogSessionManager.getActiveSessionId()?.toString() },
  captureRecord: (
    requestItem: Map<String, Any>,
    eventTimestamp: Long,
    startState: PostHogWrapperNetworkStartState,
    replayActivationGenerationAtStart: Long?,
    stopGenerationAtStart: Long?,
    networkLifecycleGenerationAtStart: Long?,
  ) -> Boolean = PostHog::captureWrapperNetworkReplayRecord,
): Boolean {
  if (!timestampMs.isFinite()) {
    return false
  }
  val currentSessionId = getActiveSessionId()?.takeIf { it.isNotEmpty() } ?: return false
  val requestedSessionId = getString(stateMeta, "sessionId", "").takeIf { it.isNotEmpty() }
  // On an app-owned instance native changes the session id itself and JS isn't told, so there the ids can
  // differ for good. posthog-android records into its own session and drops records from before a reset.
  if (jsOwnsSessionId && requestedSessionId != null && !requestedSessionId.equals(currentSessionId, ignoreCase = true)) {
    return false
  }
  val item = buildCleanNetworkItem(request, clockOffsetMs)
  val adjustedEventTimestampMs = timestampMs.toLong() + clockOffsetMs
  val startState = parseWrapperNetworkStartState(getString(stateMeta, "startMirrorState", "unknown"))
  val startReplayActivationGeneration = getLongOrNull(stateMeta, "startReplayActivationGeneration")
  val startStopGeneration = getLongOrNull(stateMeta, "startStopGeneration")
  val startLifecycleGeneration = getLongOrNull(stateMeta, "startLifecycleGeneration")
  return captureRecord(
    item,
    adjustedEventTimestampMs,
    startState,
    startReplayActivationGeneration,
    startStopGeneration,
    startLifecycleGeneration,
  )
}

internal fun buildCleanNetworkItem(
  request: ReadableMap,
  clockOffsetMs: Long,
): Map<String, Any> {
  val item = LinkedHashMap<String, Any>()
  val raw = request.toHashMap()
  for ((key, value) in raw) {
    if (value == null) continue
    when (key) {
      "timestamp" -> {
        val ts = (value as? Number)?.toLong() ?: continue
        item[key] = ts + clockOffsetMs
      }
      "duration", "responseStatus", "transferSize" -> {
        val num = (value as? Number)?.toLong() ?: continue
        item[key] = num
      }
      "requestHeaders", "responseHeaders" -> {
        val rawHeaders =
          when (value) {
            is Map<*, *> -> value
            is ReadableMap -> value.toHashMap()
            else -> continue
          }
        val cleanedHeaders = LinkedHashMap<String, String>()
        for ((hk, hv) in rawHeaders) {
          if (hk is String && hv is String) {
            cleanedHeaders[hk] = hv
          }
        }
        item[key] = cleanedHeaders
      }
      else -> item[key] = value
    }
  }
  return item
}

// Wrapped in a map because a bare nullable number arg crashes the old bridge's Double unboxing on a JS null.
internal fun minimumDurationFromOptions(options: ReadableMap?): Double? = getDoubleOrNull(options, "minimumDurationMs")

// JS numbers cross the bridge as doubles; null clears the override. With no replay integration there is nothing to set.
internal fun applySessionReplayMinimumDuration(
  minimumDurationMs: Double?,
  setMinimumDuration: ((Long?) -> Unit)?,
) {
  setMinimumDuration?.invoke(minimumDurationMs?.toLong())
}

/** Whether the shared instance is set up: posthog-android answers an empty id until it is. */
internal fun isSharedInstanceSetUp(): Boolean = PostHog.getAnonymousId().isNotEmpty()

/** Settings the plugin applies to every config it builds. */
internal fun PostHogAndroidConfig.applyReactNativeDefaults() {
  // JS owns consent: posthog-js core keeps its own store, so `optOut` is the answer, not a
  // default the SDK may override from its own persisted copy.
  persistOptOut = false
  // React Native apps usually translate in JS, so the resources' locale often isn't
  // the language on screen. JS reports the language it displays through setAppLanguage.
  detectAppLanguage = false
  // Surveys render in JS. posthog-android otherwise turns native surveys on and shows
  // them through posthog-android-surveys-compose when that module is on the classpath.
  surveys = false
  captureDeepLinks = false
  captureApplicationLifecycleEvents = false
  captureScreenViews = false
}

internal fun PostHogAndroidConfig.applyBeforeSend(fatalExceptionMarker: Boolean) {
  // React Native rethrows fatal JS errors natively as JavascriptException.
  // Drop it only when the JS layer saw the crash. Fatals that bypass the JS handler,
  // such as React render errors, have no marker and are reported natively instead.
  // A JS layer that sends no flag marks nothing, so every JavascriptException is dropped.
  if (fatalExceptionMarker) {
    addBeforeSend { dropJsHandledFatalCrash(it) }
  } else {
    errorTrackingConfig.ignoredExceptionTypes.add(JavascriptException::class.java)
  }
  addBeforeSend { restoreJsFatalCaptureProperties(it) }
  // The app's hooks run after the plugin's, so they see the properties JS decided and
  // can't strip the text the fatal JS dedupe reads. They're read per event, so hooks the app
  // adds after setup apply too.
  addBeforeSend { PosthogReactNativePlugin.runAppBeforeSend(it) }
}

// Two separate native features: autoCapture covers JVM crashes, while captureNativeCrashes
// installs the tombstone scanner that reports NDK crashes on the next launch.
internal fun PostHogAndroidConfig.applyErrorTrackingConfig(
  nativeAutocapture: Boolean,
  androidNdkCrashes: Boolean,
) {
  errorTrackingConfig.autoCapture = nativeAutocapture
  errorTrackingConfig.captureNativeCrashes = androidNdkCrashes
}

// Always apply the session replay configuration so that recording started later
// (e.g. startRecording or a linked feature flag) uses the right masking;
// [enabled] only controls whether recording starts at setup.
internal fun PostHogAndroidConfig.applySessionReplayConfig(
  enabled: Boolean,
  sdkReplayConfig: ReadableMap?,
  decideReplayConfig: ReadableMap?,
) {
  sessionReplay = enabled
  sessionReplayConfig.captureTouches = getBoolean(sdkReplayConfig, "captureTouches", true)
  sessionReplayConfig.captureLogcat =
    getBoolean(sdkReplayConfig, "captureLog", PosthogReactNativePluginModule.DEFAULT_CAPTURE_LOG)
  sessionReplayConfig.throttleDelayMs =
    getInt(sdkReplayConfig, "throttleDelayMs", PosthogReactNativePluginModule.DEFAULT_THROTTLE_DELAY_MS).toLong()
  sessionReplayConfig.maskAllImages =
    getBoolean(sdkReplayConfig, "maskAllImages", PosthogReactNativePluginModule.DEFAULT_MASK_ALL_IMAGES)
  sessionReplayConfig.maskAllTextInputs =
    getBoolean(sdkReplayConfig, "maskAllTextInputs", PosthogReactNativePluginModule.DEFAULT_MASK_ALL_TEXT_INPUTS)
  sessionReplayConfig.sampleRate = getDoubleOrNull(sdkReplayConfig, "sampleRate")
  sessionReplayConfig.verifyScreenshotMaskAlignment =
    getBoolean(sdkReplayConfig, "verifyScreenshotMaskAlignment", false)
  applyScreenshotConfig(sdkReplayConfig, sessionReplayConfig)
  applyNetworkCaptureOption(sdkReplayConfig)

  val endpoint = getString(decideReplayConfig, "endpoint", "")
  if (endpoint.isNotEmpty()) {
    snapshotEndpoint = endpoint
  }
}

// The interceptor is the plugin's own, so the JS option applies whoever set the shared instance up.
internal fun applyNetworkCaptureOption(sdkReplayConfig: ReadableMap?) {
  PosthogReactNativePlugin.networkForwarder.captureNetworkTelemetry =
    getBoolean(sdkReplayConfig, "captureNetworkTelemetry", true)
}

internal fun applyScreenshotConfig(
  map: ReadableMap?,
  config: PostHogSessionReplayConfig,
) {
  getDoubleOrNull(map, "screenshotScale")?.takeIf { it.isFinite() }?.let { scale ->
    // Keep values within Float range; the native setter clamps to its supported range.
    val floatMax = Float.MAX_VALUE.toDouble()
    config.screenshotScale = scale.coerceIn(-floatMax, floatMax).toFloat()
  }
  getDoubleOrNull(map, "screenshotCompressionQuality")?.takeIf { it.isFinite() }?.let { quality ->
    config.screenshotCompressionQuality = quality.toInt()
  }
  when (getString(map, "screenshotColorMode", "")) {
    "ARGB_8888" -> config.screenshotColorMode = PostHogScreenshotColorMode.ARGB_8888
    "RGB_565" -> config.screenshotColorMode = PostHogScreenshotColorMode.RGB_565
  }
}
