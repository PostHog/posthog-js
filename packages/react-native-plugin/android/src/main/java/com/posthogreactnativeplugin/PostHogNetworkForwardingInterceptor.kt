package com.posthogreactnativeplugin

import com.posthog.PostHogOkHttpInterceptor
import okhttp3.HttpUrl
import okhttp3.Interceptor
import okhttp3.Response

/**
 * The one interceptor the plugin puts on React Native's `NetworkingModule` OkHttp client and
 * returns from `PosthogReactNativePlugin.networkInterceptor()` for manually wired clients. It hands
 * each request to a posthog-android interceptor built with network capture on or off, so the JS
 * option applies without rebuilding the clients.
 */
internal class PostHogNetworkForwardingInterceptor(
  internal val captureOn: Interceptor = PostHogOkHttpInterceptor(true),
  internal val captureOff: Interceptor = PostHogOkHttpInterceptor(false),
) : Interceptor {
  @Volatile
  internal var captureNetworkTelemetry: Boolean = true

  override fun intercept(chain: Interceptor.Chain): Response {
    val request = chain.request()
    if (isExpoLocalFileUrl(request.url)) {
      return chain.proceed(request)
    }
    val delegate = if (captureNetworkTelemetry) captureOn else captureOff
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
