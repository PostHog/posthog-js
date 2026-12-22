package com.posthogreactnativeplugin

import com.posthog.PostHogOkHttpInterceptor
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.lang.reflect.Proxy

class PostHogNetworkForwardingInterceptorTest {
  private class CountingInterceptor(
    private val response: Response = response(),
    private val error: Throwable? = null,
  ) : Interceptor {
    var calls = 0

    override fun intercept(chain: Interceptor.Chain): Response {
      calls++
      error?.let { throw it }
      return response
    }
  }

  private val on = CountingInterceptor()
  private val off = CountingInterceptor()
  private val forwarder = PostHogNetworkForwardingInterceptor(on, off)

  @Test
  fun `each flag value sends the call to its delegate only`() {
    forwarder.captureNetworkTelemetry = true
    forwarder.intercept(chain())
    assertEquals(1, on.calls)
    assertEquals(0, off.calls)

    forwarder.captureNetworkTelemetry = false
    forwarder.intercept(chain())
    assertEquals(1, on.calls)
    assertEquals(1, off.calls)
  }

  @Test
  fun `a flag change applies from the next call`() {
    forwarder.intercept(chain())
    forwarder.captureNetworkTelemetry = false
    forwarder.intercept(chain())
    forwarder.captureNetworkTelemetry = true
    forwarder.intercept(chain())

    assertEquals(2, on.calls)
    assertEquals(1, off.calls)
  }

  @Test
  fun `capture is on before any setup`() {
    assertTrue(PostHogNetworkForwardingInterceptor(on, off).captureNetworkTelemetry)
    assertTrue(PostHogNetworkForwardingInterceptor().captureNetworkTelemetry)
  }

  @Test
  fun `returns the delegate's response and rethrows its exception unchanged`() {
    val response = response()
    assertSame(response, PostHogNetworkForwardingInterceptor(CountingInterceptor(response), off).intercept(chain()))

    val error = java.io.IOException("offline")
    try {
      PostHogNetworkForwardingInterceptor(CountingInterceptor(error = error), off).intercept(chain())
      fail("expected the delegate's exception")
    } catch (e: java.io.IOException) {
      assertSame(error, e)
    }
  }

  @Test
  fun `skips Expo local file requests without invoking either delegate`() {
    var onCalls = 0
    var offCalls = 0
    val clientForwarder =
      PostHogNetworkForwardingInterceptor(
        captureOn = Interceptor { chain ->
          onCalls++
          chain.proceed(chain.request())
        },
        captureOff = Interceptor { chain ->
          offCalls++
          chain.proceed(chain.request())
        },
      )
    val fileInterceptor =
      Interceptor { chain ->
        Response
          .Builder()
          .request(chain.request())
          .protocol(Protocol.HTTP_1_1)
          .code(200)
          .message("OK")
          .body("local-bytes".toResponseBody("text/plain".toMediaType()))
          .build()
      }
    val factory = wrapClientFactory(earlier = null, defaultBuilder = { OkHttpClient.Builder() }, interceptor = clientForwarder)
    val client =
      factory
        .createNewNetworkModuleClient()
        .newBuilder()
        .addInterceptor(fileInterceptor)
        .build()

    clientForwarder.captureNetworkTelemetry = true
    client.newCall(Request.Builder().url("http://filesystem.local/data/user/0/app/photo.jpg").build()).execute().use { res ->
      assertEquals(200, res.code)
      assertEquals("local-bytes", res.body?.string())
    }
    clientForwarder.captureNetworkTelemetry = false
    client.newCall(Request.Builder().url("http://filesystem.local/android_asset/index.html").build()).execute().use { res ->
      assertEquals(200, res.code)
      assertEquals("local-bytes", res.body?.string())
    }

    assertEquals(0, onCalls)
    assertEquals(0, offCalls)

    clientForwarder.captureNetworkTelemetry = true
    client.newCall(Request.Builder().url("https://filesystem.local/path").build()).execute().use { assertEquals(200, it.code) }
    client.newCall(Request.Builder().url("http://filesystem.local:8080/path").build()).execute().use { assertEquals(200, it.code) }
    client.newCall(Request.Builder().url("http://user@filesystem.local/path").build()).execute().use { assertEquals(200, it.code) }
    client.newCall(Request.Builder().url("http://example.com/filesystem.local").build()).execute().use { assertEquals(200, it.code) }
    assertEquals(4, onCalls)
    assertEquals(0, offCalls)
  }

  @Test
  fun `the production forwarder holds posthog-android interceptors with capture on and off`() {
    val production = PostHogNetworkForwardingInterceptor()

    assertTrue(captureFlagOf(production.captureOn))
    assertFalse(captureFlagOf(production.captureOff))
  }

  private fun captureFlagOf(interceptor: Interceptor): Boolean {
    assertTrue(interceptor is PostHogOkHttpInterceptor)
    val field = PostHogOkHttpInterceptor::class.java.getDeclaredField("captureNetworkTelemetry")
    field.isAccessible = true
    return field.getBoolean(interceptor)
  }

  private companion object {
    fun response(): Response =
      Response
        .Builder()
        .request(Request.Builder().url("http://localhost/").build())
        .protocol(Protocol.HTTP_1_1)
        .code(200)
        .message("OK")
        .build()

    fun chain(url: String = "http://localhost/"): Interceptor.Chain {
      val request = Request.Builder().url(url).build()
      return Proxy.newProxyInstance(Interceptor.Chain::class.java.classLoader, arrayOf(Interceptor.Chain::class.java)) { _, method, _ ->
        when (method.name) {
          "request" -> request
          else -> throw UnsupportedOperationException(method.name)
        }
      } as Interceptor.Chain
    }
  }
}
