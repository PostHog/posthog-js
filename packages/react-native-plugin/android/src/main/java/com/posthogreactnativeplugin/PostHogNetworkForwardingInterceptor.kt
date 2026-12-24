package com.posthogreactnativeplugin

import com.posthog.PostHogInterface
import com.posthog.PostHogOkHttpInterceptor
import okhttp3.HttpUrl
import okhttp3.Interceptor
import okhttp3.Response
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
) : Interceptor {
  private val stateLock = Any()

  @Volatile
  private var captureNetworkTelemetryEnabled: Boolean = true

  private val captureOffGeneration = AtomicLong(0L)

  internal val delegate: Interceptor =
    customDelegate ?: PostHogOkHttpInterceptor(
      captureNetworkTelemetryProvider = { captureNetworkTelemetryEnabled },
      captureNetworkTelemetryOffGenerationProvider = { captureOffGeneration.get() },
      postHog = postHog,
    )

  internal constructor(postHog: PostHogInterface? = null) : this(customDelegate = null, postHog = postHog)

  internal constructor(delegate: Interceptor) : this(customDelegate = delegate, postHog = null)

  internal var captureNetworkTelemetry: Boolean
    get() = captureNetworkTelemetryEnabled
    set(value) {
      synchronized(stateLock) {
        captureNetworkTelemetryEnabled = value
        if (!value) {
          captureOffGeneration.incrementAndGet()
        }
      }
    }

  override fun intercept(chain: Interceptor.Chain): Response {
    val request = chain.request()
    if (isExpoLocalFileUrl(request.url)) {
      return chain.proceed(request)
    }
    return delegate.intercept(chain)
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
