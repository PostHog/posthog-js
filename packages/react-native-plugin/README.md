# PostHog React Native plugin

Native iOS and Android features for [`posthog-react-native`](https://github.com/PostHog/posthog-js/tree/main/packages/react-native). Install it in every iOS and Android app that uses `posthog-react-native`:

- Gzip for analytics, AI and log requests on iOS (posthog-react-native 5.0 and later). Without the plugin, these requests are sent uncompressed. Android always sends them uncompressed, because React Native drops their `Content-Encoding` header.
- Session replay
- Network recording in session replay on Android, for OkHttp clients: React Native `fetch` and `XMLHttpRequest`, `expo/fetch`, and image loads that use React Native's OkHttp client factory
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

The plugin records network requests in session replay on Android. It adds one OkHttp interceptor to React Native's networking client. You don't need to set anything up.

Each recorded request includes the URL (with its query string), HTTP method, status code, duration, and transfer size. `user:password@` credentials in the URL, headers, and request or response bodies are not recorded. Because query strings are kept as-is, presigned `<Image>` URLs and URLs carrying query-string tokens are recorded. To drop or redact them, use `PosthogReactNativePlugin.addBeforeSend`, or set `sessionReplayConfig.captureNetworkTelemetry: false`.

It does not record requests made with `HttpURLConnection`, Cronet, or private OkHttp clients inside other native libraries.

Two settings turn it off:

- `sessionReplayConfig.captureNetworkTelemetry: false` in `posthog-react-native`.
- Network capture in your project's session replay settings. When it is off, nothing is recorded.

The plugin installs its `OkHttpClientProvider` hook from `androidx.startup` before `Application.onCreate`. To remove that startup hook (this does not remove the `NetworkingModule` hook installed when the plugin package registers), add `xmlns:tools="http://schemas.android.com/tools"` to the `<manifest>` tag, and inside `<application>`:

```xml
<provider android:name="androidx.startup.InitializationProvider" android:authorities="${applicationId}.androidx-startup" tools:node="merge">
  <meta-data android:name="com.posthogreactnativeplugin.PostHogNetworkInstallInitializer" tools:node="remove" />
</provider>
```

`duration` ends when the response body is fully read. A response with no body is recorded when the headers arrive. A body that the app never reads or closes is not recorded.

### Adding the interceptor by hand

`PosthogReactNativePlugin.networkInterceptor()` returns the shared `okhttp3.Interceptor` the plugin installs. Add it yourself in these cases:

- Your app sets its own `NetworkingModule.CustomClientBuilder` after the plugin.
- Your app sets its own `OkHttpClientProvider` `OkHttpClientFactory` after the plugin.
- Your app has its own OkHttp clients.

```kotlin
import com.posthogreactnativeplugin.PosthogReactNativePlugin
import okhttp3.OkHttpClient

val client = OkHttpClient.Builder()
    .addInterceptor(PosthogReactNativePlugin.networkInterceptor())
    .build()
```

Add it once per client. Every call returns the same instance, and the plugin's automatic hooks skip a client that already has it or a `PostHogOkHttpInterceptor`. A client that already has an app-owned `PostHogOkHttpInterceptor` keeps the `captureNetworkTelemetry` flag passed to its constructor and ignores `sessionReplayConfig.captureNetworkTelemetry: false` from JS. Replace that `PostHogOkHttpInterceptor` with `PosthogReactNativePlugin.networkInterceptor()` so the JS setting applies and requests aren't recorded twice if you also add `networkInterceptor()` by hand.

## Documentation

- [React Native library docs](https://posthog.com/docs/libraries/react-native)

## Upgrading

- [Migrating from 2.x to 3.0](https://github.com/PostHog/posthog-js/blob/main/packages/react-native-plugin/MIGRATION.md)
