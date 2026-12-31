# PostHog React Native plugin

Native iOS and Android features for [`posthog-react-native`](https://github.com/PostHog/posthog-js/tree/main/packages/react-native). Install it in every iOS and Android app that uses `posthog-react-native`:

- Gzip for analytics, AI and log requests on iOS (posthog-react-native 5.0 and later). Without the plugin, these requests are sent uncompressed. Android always sends them uncompressed, because React Native drops their `Content-Encoding` header.
- Session replay
- Network recording in session replay on Android, automatic for React Native's `NetworkingModule` (`fetch` and `XMLHttpRequest` on bare React Native and Expo SDK 55 or earlier; `XMLHttpRequest` on Expo SDK 56+), with `PosthogReactNativePlugin.networkInterceptor()` for `expo/fetch` and other OkHttp clients
- Native crash reporting
- Push notification capture

```bash
npm install posthog-react-native @posthog/react-native-plugin
cd ios && pod install
```

In Expo, run `npx expo prebuild` or use a development build. Expo Go and react-native-web don't load native modules, so `posthog-react-native` works there without the plugin.

## Early native setup

Native code can capture events before JS starts, or without JS running at all, such as iOS App Intents run in the background and Android App Functions. To capture these, the plugin can set PostHog up at app launch, before JS runs. It does so only when the app has a project token key:

```xml
<!-- ios/<App>/Info.plist -->
<key>com.posthog.posthog.PROJECT_TOKEN</key>
<string>phc_...</string>
<key>com.posthog.posthog.POSTHOG_HOST</key>
<string>https://us.i.posthog.com</string>
```

```xml
<!-- android/app/src/main/AndroidManifest.xml, inside <application> -->
<meta-data android:name="com.posthog.posthog.PROJECT_TOKEN" android:value="phc_..." />
<meta-data android:name="com.posthog.posthog.POSTHOG_HOST" android:value="https://us.i.posthog.com" />
```

In Expo, set them with the `posthog-react-native/expo` config plugin:

```json
["posthog-react-native/expo", { "earlyNativeSetup": { "projectToken": "phc_...", "host": "https://us.i.posthog.com" } }]
```

Use the same project token and host you pass to `posthog-react-native`. Other keys:

- `com.posthog.posthog.AUTO_INIT`: `false` turns early setup off while keeping the keys.
- `com.posthog.posthog.DEBUG`: `true` turns on native debug logs.
- `com.posthog.posthog.CAPTURE_PUSH_NOTIFICATION_OPENED` and `com.posthog.posthog.CAPTURE_PUSH_NOTIFICATION_SUBSCRIPTIONS`: `false` turns off native push capture. Both default to `true`, as in the native SDKs. Under early setup they are the only push opt-out: setting `capturePushNotificationOpened` or `capturePushNotificationSubscriptions` to `false` in JS doesn't turn them off.

Early setup waits until JS has run once, so it follows the consent JS reports, including on later launches. Until then, JS sets native up when it starts. Once JS starts, native follows JS identity, consent and session.

Native reads some settings only when it's set up. `debug` and the push flags come from the keys above, not from JS. The others, `requestHeaders`, native crash autocapture, rage clicks and `flushAt`, have no keys, so they keep the native SDK's defaults and JS can't change them. Early setup doesn't suit apps that set them from JS, such as `requestHeaders` for an authenticated proxy, or native crash autocapture. It runs on iOS and Android, not macOS.

If you pass `pushIdentityProvider` and your project requires identity verification, early setup subscribes to push before JS can provide a token, so that request is rejected. Set `com.posthog.posthog.CAPTURE_PUSH_NOTIFICATION_SUBSCRIPTIONS` to `false`, or don't use early setup.

On Android, early setup runs from `androidx.startup`. To turn it off, remove the plugin's initializer in your app's manifest:

Add `xmlns:tools="http://schemas.android.com/tools"` to the `<manifest>` tag, and inside `<application>`:

```xml
<provider android:name="androidx.startup.InitializationProvider" android:authorities="${applicationId}.androidx-startup" tools:node="merge">
  <meta-data android:name="com.posthogreactnativeplugin.PostHogEarlySetupInitializer" tools:node="remove" />
</provider>
```

iOS App Intents extensions and widget extensions run in their own process, without the plugin, so early setup doesn't cover them.

Please see the main [PostHog docs](https://posthog.com/docs).

SDK usage examples and code snippets live in the official documentation so they stay up to date.

## Android network recording

The plugin records network requests in session replay on Android. It adds one OkHttp interceptor to React Native's `NetworkingModule` client automatically, covering `fetch` and `XMLHttpRequest` on bare React Native and Expo SDK 55 or earlier, and `XMLHttpRequest` on Expo SDK 56+. You don't need to set anything up for those requests.

Each request recorded by the native OkHttp interceptor includes the URL (with its query string), HTTP method, status code, duration, and transfer size. The URL fragment and any `user:password@` credentials are removed. The native interceptor does not record headers, or request and response bodies. To record headers or bodies, enable `sessionReplayConfig.captureNetworkHeaders` or `sessionReplayConfig.captureNetworkBodies` in `posthog-react-native`, which hands network capture to JavaScript instead of the native interceptor. Headers and bodies are recorded only when the matching header or body recording setting is also on in your project's session replay settings. On Android, requests that start before those settings have loaded in this app launch are recorded without headers and bodies. Request headers that the platform adds after JavaScript, such as cookies from the cookie jar, the default `User-Agent` and `Accept-Encoding`, are not recorded. A header's value is redacted only if its name is on a fixed list or contains a listed word, such as `auth`, `token`, `secret`, `cookie` or `api-key`. Other headers that carry credentials, such as `Ocp-Apim-Subscription-Key` or `X-Functions-Key`, are recorded as they are, so redact them with `sessionReplayConfig.maskCapturedNetworkRequest`. That callback replaces the default redaction of bodies, so with `captureNetworkBodies` on it must redact those too. These options and `sessionReplayConfig.maskCapturedNetworkRequest` need `@posthog/react-native-plugin` 3.3.0 or later, on both iOS and Android. Because query strings are kept as-is, presigned URLs and URLs carrying tokens in query strings are recorded. To drop or redact them, use `PosthogReactNativePlugin.addBeforeSend`, or set `sessionReplayConfig.captureNetworkTelemetry: false`.

It does not automatically record `expo/fetch` (Expo SDK 56+'s default `fetch`), image loaders, `HttpURLConnection`, Cronet, or private OkHttp clients inside other native libraries.

The native Android interceptor is turned off when any of these apply:

- `sessionReplayConfig.captureNetworkTelemetry: false` in `posthog-react-native`.
- `sessionReplayConfig.captureNetworkHeaders: true`, `sessionReplayConfig.captureNetworkBodies: true`, or `sessionReplayConfig.maskCapturedNetworkRequest` is set in `posthog-react-native`, which turns native network recording off at setup and hands network capture to JavaScript.
- Network capture is off in your project's session replay settings. When it is off, nothing is recorded.

These settings don't turn off a `PostHogOkHttpInterceptor` that your app adds itself. See [Adding the interceptor by hand](#adding-the-interceptor-by-hand).

While `captureNetworkHeaders`, `captureNetworkBodies` or `maskCapturedNetworkRequest` is set, the plugin records only requests made through the global JavaScript `fetch` or `XMLHttpRequest`, on both Android and iOS. Requests from native code, such as native image loads, native modules and your app's own OkHttp clients, are not recorded, even on a client that has `networkInterceptor()`. Neither are requests of a `fetch` that returns a promise with methods of its own, such as `cancel()`. On iOS this doesn't apply when app code sets up `PostHogSDK.shared` itself: native recording then keeps the app's setting. On Android, when app code sets PostHog up itself, the native interceptor follows the last launch's setting until `posthog-react-native` starts. On the first launch with these options, it still records requests that finish before then, and `maskCapturedNetworkRequest` doesn't see them. If your app removed `PostHogEarlySetupInitializer`, that happens on every launch, until JavaScript loads the plugin. To avoid this, let the plugin set PostHog up instead of your app code.

`maskCapturedNetworkRequest` covers only the session replay of its own project. While the native SDK runs for another project, native network recording stays on there and the callback doesn't see its requests. `posthog-react-native` then logs a warning. To turn native recording off, set `sessionReplayConfig.captureNetworkTelemetry: false` on the client of that project.

On Android, the plugin stores the setting of each `posthog-react-native` setup for the project that runs natively, including `captureNetworkTelemetry: false`. Only the next such setup replaces it. A setup for another project with `captureNetworkTelemetry: false` turns native network recording off without storing that, so only until the next such setup or the end of the app process. After a launch that turned native network recording off, it stays off for the whole of any launch in which JavaScript never sets the plugin up, for example because the user stays on native screens or the client is `disabled`. The plugin then logs that once.

Where `duration` ends depends on what records the request:

- Native Android interceptor: when the response body is fully read. A response with no body is recorded when the headers arrive. A body that the app never reads or closes is not recorded.
- JavaScript, for `XMLHttpRequest` and React Native's own `fetch`: when the response is complete.
- JavaScript, for `expo/fetch` and other fetches that don't use `XMLHttpRequest`: when the headers arrive. With body capture on, it ends when your app has read or cancelled the body, and a request whose body your app never reads or cancels is not recorded. Responses whose body isn't captured, such as images, still end at the headers.

### Adding the interceptor by hand

`PosthogReactNativePlugin.networkInterceptor()` returns the shared `okhttp3.Interceptor` the plugin installs. Add it yourself in these cases:

- `expo/fetch` on Expo SDK 56+ (which is `globalThis.fetch` by default and uses `OkHttpClientProvider` directly instead of `NetworkingModule.CustomClientBuilder`) or image loaders using `OkHttpClientProvider`.
- Your app sets its own `NetworkingModule.CustomClientBuilder` after the plugin.
- Your app has its own OkHttp clients.

```kotlin
import com.posthogreactnativeplugin.PosthogReactNativePlugin
import okhttp3.OkHttpClient

val client = OkHttpClient.Builder()
    .addInterceptor(PosthogReactNativePlugin.networkInterceptor())
    .build()
```

Add it once per client. Every call returns the same instance, and the plugin's automatic hook skips a client that already has it or a `PostHogOkHttpInterceptor`. A client that already has an app-owned `PostHogOkHttpInterceptor` keeps the `captureNetworkTelemetry` flag passed to its constructor. It keeps recording when you set `sessionReplayConfig.captureNetworkTelemetry: false`, `captureNetworkHeaders`, `captureNetworkBodies` or `maskCapturedNetworkRequest` in JS. Its records skip `maskCapturedNetworkRequest`, and requests that JavaScript also records appear twice. Replace it with `PosthogReactNativePlugin.networkInterceptor()` to make it follow the JS settings. Native recording for that client then stops while `captureNetworkHeaders`, `captureNetworkBodies` or `maskCapturedNetworkRequest` is set.

#### Expo SDK 56+ (`expo/fetch`)

To record `expo/fetch` requests, register an `OkHttpClientFactory` in `MainApplication.onCreate` before React Native creates its first client:

```kotlin
import com.facebook.react.modules.network.OkHttpClientProvider
import com.posthogreactnativeplugin.PosthogReactNativePlugin
import okhttp3.Cache
import java.io.File

// Inside MainApplication.onCreate(), before React Native creates its first client:
val sharedCache = Cache(File(cacheDir, "http-cache"), 10L * 1024L * 1024L)
OkHttpClientProvider.setOkHttpClientFactory {
    OkHttpClientProvider.createClientBuilder()
        .cache(sharedCache)
        .addInterceptor(PosthogReactNativePlugin.networkInterceptor())
        .build()
}
```

Never call `OkHttpClientProvider.createClientBuilder(this)` inside the factory lambda: each `createClient()` call would open a colliding `DiskLruCache` on `cacheDir/http-cache`. Either hoist one shared `Cache` outside the lambda as shown above (`OkHttpClientFactory` is zero-arg, so that shared cache applies to every `OkHttpClientProvider` client, including Fresco and other image loaders), or omit `.cache(sharedCache)` if you do not want disk caching on image loaders.

If your Expo SDK 56+ app does not need `expo/fetch` streaming, you can instead set `EXPO_PUBLIC_USE_RN_FETCH=1` to keep React Native's `NetworkingModule` `fetch`, which is recorded automatically without a custom factory.

## iOS network recording with an app-owned setup

If your app code sets up `PostHogSDK.shared` itself, the plugin can't change its settings. Native network recording keeps your app's own setting, even with `sessionReplayConfig.captureNetworkHeaders`, `captureNetworkBodies` or `maskCapturedNetworkRequest` set in `posthog-react-native`, so `maskCapturedNetworkRequest` doesn't see those requests. JavaScript headers and bodies aren't captured either. To turn native network recording off, set `sessionReplayConfig.captureNetworkTelemetry = false` in your app's `PostHogConfig`. The replay then has no network requests. To capture headers and bodies from JavaScript, let the plugin set PostHog up instead of your app code.

## Documentation

- [React Native library docs](https://posthog.com/docs/libraries/react-native)

## Upgrading

- [Migrating from 2.x to 3.0](https://github.com/PostHog/posthog-js/blob/main/packages/react-native-plugin/MIGRATION.md)
