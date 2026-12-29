package com.posthogreactnativeplugin

import android.util.Log
import com.posthog.PostHogInterface
import com.posthog.PostHogOkHttpInterceptor
import okhttp3.HttpUrl
import okhttp3.Interceptor
import okhttp3.Response
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * The one interceptor the plugin puts on React Native's `NetworkingModule` OkHttp client and
 * returns from `PosthogReactNativePlugin.networkInterceptor()` for manually wired clients. It
 * delegates to a single `PostHogOkHttpInterceptor` wired to live telemetry and off-generation
 * providers, so turning capture off or toggling it mid-flight takes effect without rebuilding the
 * clients.
 */
internal class PostHogNetworkForwardingInterceptor private constructor(
  customDelegate: Interceptor?,
  postHog: PostHogInterface?,
  private val logInfo: (String) -> Unit = { Log.i(PosthogReactNativePluginModule.POSTHOG_TAG, it) },
) : Interceptor {
  private val stateLock = Any()

  // Null until JS decides in this process. Another project's setup() that asks for capture decides nothing.
  @Volatile
  private var jsCaptureNetworkTelemetry: Boolean? = null

  private val captureOffGeneration = AtomicLong(0L)
  private val hasLoggedStoredOff = AtomicBoolean(false)

  internal val delegate: Interceptor =
    customDelegate ?: PostHogOkHttpInterceptor(
      captureNetworkTelemetryProvider = { captureNetworkTelemetry },
      captureNetworkTelemetryOffGenerationProvider = { captureOffGeneration.get() },
      postHog = postHog,
    )

  internal constructor(postHog: PostHogInterface? = null) : this(customDelegate = null, postHog = postHog)

  internal constructor(postHog: PostHogInterface?, logInfo: (String) -> Unit) :
    this(customDelegate = null, postHog = postHog, logInfo = logInfo)

  internal constructor(delegate: Interceptor) : this(customDelegate = delegate, postHog = null)

  /** What the running project's JS last asked for. Until JS decides, the values stored by earlier launches apply. */
  internal var captureNetworkTelemetry: Boolean
    get() = jsCaptureNetworkTelemetry ?: readNetworkCaptureMirror()
    set(value) {
      decide(value)
      writeNetworkCaptureMirror(value)
    }

  /** Turning capture on only undoes an off that another project stored in an earlier launch. */
  internal fun setFromOtherProject(captureNetworkTelemetry: Boolean) {
    if (!captureNetworkTelemetry) {
      decide(false)
    } else if (jsCaptureNetworkTelemetry == false) {
      return
    }
    writeNetworkCaptureMirror(captureNetworkTelemetry, isOtherProject = true)
  }

  private fun decide(value: Boolean) {
    synchronized(stateLock) {
      jsCaptureNetworkTelemetry = value
      if (!value) {
        captureOffGeneration.incrementAndGet()
      }
    }
  }

  internal fun resetForTesting() {
    jsCaptureNetworkTelemetry = null
  }

  override fun intercept(chain: Interceptor.Chain): Response {
    val request = chain.request()
    if (isExpoLocalFileUrl(request.url)) {
      return chain.proceed(request)
    }
    logStoredOffOnce()
    return delegate.intercept(chain)
  }

  private fun logStoredOffOnce() {
    if (jsCaptureNetworkTelemetry != null || hasLoggedStoredOff.get() || readNetworkCaptureMirror()) {
      return
    }
    if (hasLoggedStoredOff.compareAndSet(false, true)) {
      logInfo(
        "Native network recording is off, because posthog-react-native turned it off in an earlier launch. " +
          "It stays off until posthog-react-native sets the plugin up for the project that runs natively.",
      )
    }
  }

  private companion object {
    // ExpoFetchModule rewrites file:// URLs to http://filesystem.local/... before
    // OkHttpFileUrlInterceptor serves them from disk.
    private const val EXPO_LOCAL_FILE_HOST = "filesystem.local"

    private fun isExpoLocalFileUrl(url: HttpUrl): Boolean =
      url.scheme == "http" &&
        url.host == EXPO_LOCAL_FILE_HOST &&
        url.port == 80 &&
        url.username.isEmpty() &&
        url.password.isEmpty()
  }
}
