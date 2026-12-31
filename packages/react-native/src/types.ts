import type { JsonType, PostHogCaptureOptionsWithEventOptions } from '@posthog/core'

/**
 * Settings that tell PostHog how to process one event, sent with the event apart from its
 * properties. Keys and values are sent as given, including keys this type doesn't list.
 * An option wins over its legacy `$process_person_profile`, `$cookieless_mode`, `$ignore_sent_at`
 * or `$product_tour_id` property.
 */
export type EventOptions = {
  /** Whether PostHog creates or updates a person profile for this event. */
  process_person_profile?: boolean
  /** Whether PostHog processes this event in cookieless mode. */
  cookieless_mode?: boolean
  /** Whether PostHog skips correcting this event's timestamp for client clock skew. */
  disable_skew_correction?: boolean
  /** The product tour this event belongs to. */
  product_tour_id?: string
  [key: string]: JsonType | undefined
}

/** Options for a call that sends an event, such as `capture()`, `identify()` or `alias()`. */
export type PostHogCaptureOptions = PostHogCaptureOptionsWithEventOptions & {
  /** Settings that tell PostHog how to process the event. `before_send` can change them through the event's `options`. */
  options?: EventOptions
}

export type PostHogAutocaptureNavigationTrackerOptions = {
  routeToName?: (name: string, params: any) => string
  routeToProperties?: (name: string, params: any) => Record<string, any>
}

/** Per-call settings for reading a feature flag. */
export type PostHogFeatureFlagOptions = {
  /**
   * Whether this read sends a `$feature_flag_called` event.
   * Defaults to the `sendFeatureFlagEvent` client option.
   */
  sendFeatureFlagEvent?: boolean
}

/** Per-call settings for `isFeatureEnabled()`. */
export type PostHogIsFeatureEnabledOptions = PostHogFeatureFlagOptions & {
  /** Value to return when the flag has no value, e.g. flags have not loaded yet or no flag with that key exists. Defaults to `false`. */
  defaultValue?: boolean
}

/** The feature flags passed to an `onFeatureFlags` callback. Disabled flags are left out. */
export type PostHogFeatureFlagsLoaded = {
  /** The keys of the enabled feature flags. */
  flags: string[]
  /** The values of the enabled feature flags: `true` for a boolean flag, or the variant for a multivariate flag. */
  variants: Record<string, string | boolean>
  /**
   * `true` if the latest attempt to load feature flags failed. `flags` and `variants` then hold the last
   * known values, which can be empty. A quota-limited response is not a failure.
   */
  errorsLoading: boolean
}

export type PostHogRageClickConfig = {
  /**
   * Enable or disable rage click (rage tap) detection.
   *
   * When enabled the native SDK emits a `$rageclick` event whenever a user
   * taps the same area repeatedly in quick succession.
   *
   * @default true
   */
  enabled?: boolean
  /**
   * Number of consecutive taps required to trigger a rage click.
   *
   * @default 3
   */
  minimumTapCount?: number
  /**
   * Maximum pixel distance between consecutive taps for them to still
   * count toward a rage click.
   *
   * @default 30
   */
  thresholdPoints?: number
  /**
   * Maximum time in seconds allowed between consecutive taps.
   *
   * @default 1.0
   */
  timeoutInterval?: number
}

export type PostHogAutocaptureOptions = {
  /**
   * Enable autocapture of touch events.
   *
   * On React Native Web this also captures `click` events — mouse, trackpad, keyboard
   * activation and programmatic clicks — emitted with `$event_type: 'click'`, since
   * browsers fire `touchend` only for touch input.
   *
   * @default false
   */
  captureTouches?: boolean
  /**
   * Custom prop name used to label elements for autocapture
   *
   * @default 'ph-label'
   */
  customLabelProp?: string
  /**
   * Prop name used to prevent autocapture on an element and its children
   *
   * @default 'ph-no-capture'
   */
  noCaptureProp?: string
  /**
   * Maximum number of elements to capture in the component tree hierarchy
   *
   * @default 20
   */
  maxElementsCaptured?: number
  /**
   * List of element labels to ignore during autocapture
   *
   * @default []
   */
  ignoreLabels?: string[]
  /**
   * List of prop names to capture from elements
   *
   * @default ['style', 'testID', 'accessibilityLabel', 'ph-label', 'children']
   */
  propsToCapture?: string[]

  /**
   * Capture the screen name (or route name) and properties
   *
   * Only used for expo-router, @react-navigation/native and react-native-navigation
   *
   * For react-native-navigation, call `initReactNativeNavigation` before using this option.
   *
   * For @react-navigation/native v6 and below, wrap `PostHogProvider` within `NavigationContainer`.
   *
   * For @react-navigation/native v7 and above, because of a library change, you'll need to capture screens manually and disable this option.
   *  You can use the `onStateChange` callback from `NavigationContainer` to capture screens with [`PostHog.screen`](#posthogscreen).
   *  You can use the `usePostHog()` hook or your own `PostHog` instance to capture screens.
   *  Since `captureScreens` is disabled, the navigation mutation object is ignored.
   *  See: https://reactnavigation.org/docs/screen-tracking/
   *
   * For expo-router, expo-router uses @react-navigation/native, but does not expose `NavigationContainer`, so capture screens manually and disable this option.
   *  expo-router always has access to a URL, so you can pass the URL to [`PostHog.screen`](#posthogscreen).
   *  You can use the `usePostHog()` hook or your own `PostHog` instance to capture screens.
   *  Since `captureScreens` is disabled, the navigation mutation object is ignored.
   *  See: https://docs.expo.dev/router/reference/screen-tracking/
   *
   * @default true
   */
  captureScreens?: boolean
  /**
   * Used for mutating the screen name and properties
   * Only used if captureScreens is true
   *
   * @default Default to the route name and params
   */
  navigation?: PostHogAutocaptureNavigationTrackerOptions
}

export interface PostHogCustomAppProperties {
  /** Build number like "1.2.2" or "122" */
  $app_build?: string | null
  /** Name of the app as displayed below the icon like "PostHog" */
  $app_name?: string | null
  /** Namespace of the app usually like "com.posthog.app" */
  $app_namespace?: string | null
  /** Human friendly app version like what a user would see in the app store like "1.2.2" */
  $app_version?: string | null
  /** Manufacturer like "Apple", "Samsung" or "Android" */
  $device_manufacturer?: string | null
  /** Readable model name like "iPhone 12" or "Samsung Galaxy S24" */
  $device_name?: string | null
  /** Model identifier like "iPhone13,2" or "SM-S921B" */
  $device_model?: string | null
  /** Device type ("Mobile" | "Desktop") */
  $device_type?: string | null
  /** Operating system name like iOS or Android */
  $os_name?: string | null
  /** Operating system version "14.0" */
  $os_version?: string | null
  /** Locale (language) of the device like "en-US" */
  $locale?: string | null
  /** Timezone of the device like "Europe/Berlin" */
  $timezone?: string | null
  /** Whether the app is running on an emulator/simulator */
  $is_emulator?: boolean | null
  /** React Native version like "0.79.6". Not set by default: the SDK sends it only on `Application Installed` and `Application Updated` */
  $react_native_version?: string | null | undefined
}

/**
 * A network request captured for session replay and passed to
 * {@link PostHogSessionReplayConfig.maskCapturedNetworkRequest}.
 *
 * Mandatory cleaning (URL credential and fragment stripping, sensitive-header redaction,
 * binary/protobuf/SSE exclusion, host deny list, and the 1,000,000-byte body cap) has
 * already run on this object before the callback receives it.
 */
export type PostHogCapturedNetworkRequest = {
  /** Request URL with user credentials and `#fragment` removed. */
  url: string
  /** HTTP method (for example `'GET'` or `'POST'`). */
  method?: string
  /** HTTP response status code, omitted when no response arrived. */
  statusCode?: number
  /** Lower-case request header names mapped to redacted values. */
  requestHeaders?: Record<string, string>
  /** Lower-case response header names mapped to redacted values. */
  responseHeaders?: Record<string, string>
  /** Captured request body text, or a mandatory deny-list / size-limit marker. */
  requestBody?: string
  /** Captured response body text, or a mandatory deny-list / size-limit marker. */
  responseBody?: string
  /** Request start time in epoch milliseconds. */
  timestamp?: number
  /** Non-negative request duration in milliseconds, omitted when unknown. */
  duration?: number
  /** Combined request and response body size in bytes, omitted when unknown or zero. */
  transferSize?: number
}

export type PostHogSessionReplayConfig = {
  /**
   * Capture touch coordinates in session replay. Set to false to keep screenshots
   * without recording taps that could reveal sensitive input on a known keypad layout.
   * Does not change masking or `PostHogProvider` touch autocapture.
   * Android and iOS only. Requires `@posthog/react-native-plugin`.
   * Set before constructing PostHog. Changes after initialization do not update native state.
   *
   * @default true
   */
  captureTouches?: boolean
  /**
   * Enable masking of all text and text input fields.
   * The project setting can also turn this on. It never turns it off.
   * Older `@posthog/react-native-plugin` versions and `posthog-react-native-session-replay`
   * ignore the project setting.
   *
   * @default true
   */
  maskAllTextInputs?: boolean
  /**
   * Enable masking of all images to a placeholder.
   * The project setting can also turn this on. It never turns it off.
   * Older `@posthog/react-native-plugin` versions and `posthog-react-native-session-replay`
   * ignore the project setting.
   *
   * @default true
   */
  maskAllImages?: boolean
  /**
   * Enable masking of all sandboxed system views
   * These may include UIImagePickerController, PHPickerViewController and CNContactPickerViewController
   * iOS only
   *
   * @default true
   */
  maskAllSandboxedViews?: boolean
  /**
   * Enable capturing of logs as console events
   *
   * @default true
   */
  captureLog?: boolean
  /**
   * Throttling delay used to reduce the number of snapshots captured and reduce performance impact
   * This is used for capturing the view as a wireframe or screenshot
   * The lower the number more snapshots will be captured but higher the performance impact
   *
   * @default 1000
   */
  throttleDelayMs?: number
  /**
   * Enable capturing network telemetry in session replay.
   * Android and iOS only. Requires `@posthog/react-native-plugin` (`3.2.0` or later on Android;
   * older plugin versions ignore this option on Android) and project-level network recording
   * enabled in PostHog session replay settings.
   *
   * On Android, automatic capture covers React Native's `NetworkingModule`. Expo SDK 56+ apps
   * using `expo/fetch` require manual setup (see the `@posthog/react-native-plugin` README).
   * Recorded URLs include query strings. URL fragments are removed with `@posthog/react-native-plugin`
   * `3.3.0` or later; older versions can record them.
   *
   * On Android with `@posthog/react-native-plugin` `3.3.0` or later, native network recording follows the last
   * launch's setting until this SDK sets the plugin up. After a launch that turned it off, a launch in which this SDK
   * never does that, such as one that stays on native screens, records no native requests.
   *
   * On Android, if the native SDK still runs for another project when this client sets it up, `false` also turns off
   * network recording in that project's replay, until a client of that project sets the native SDK up or the app
   * restarts. A client only sets the native SDK up once the client that did so before has shut down, or after a
   * JavaScript reload.
   *
   * @default true
   */
  captureNetworkTelemetry?: boolean
  /**
   * Enable capturing network request and response headers in session replay.
   * Requires both this local option and the project's remote `networkPayloadCapture.recordHeaders`
   * setting to be `true`, as well as network timing capture and active session replay.
   * On Android, headers are left out of requests that start before the project's settings have loaded from PostHog
   * in this app launch. If they can't load, for example offline, no headers are recorded unless a later load succeeds,
   * such as one from `reloadRemoteConfigAsync()`.
   * Request headers that the platform adds after JavaScript, such as cookies from the cookie jar, the default
   * `User-Agent` and `Accept-Encoding`, are not recorded.
   * A header's value is redacted only if its name is on a fixed list or contains a listed word, such as `auth`,
   * `token`, `secret`, `cookie` or `api-key`. Other headers that carry credentials, such as
   * `Ocp-Apim-Subscription-Key` or `X-Functions-Key`, are recorded as they are. Redact them with
   * `maskCapturedNetworkRequest`. That callback replaces the default redaction of bodies, so with
   * `captureNetworkBodies` on it must redact those too.
   * When enabled, JavaScript owns network request capture and native network recording is turned off at setup.
   * Requests that don't go through the global `fetch` or `XMLHttpRequest`, such as native image loads, are then
   * not recorded.
   * After `reset()` or `resetSessionId()`, such as at logout, requests aren't recorded until the next captured event
   * starts the new session.
   * On iOS this doesn't apply when app code sets up `PostHogSDK.shared` itself: native network recording
   * keeps the app's setting, and headers and bodies aren't captured. To turn native recording off, set
   * `sessionReplayConfig.captureNetworkTelemetry` to `false` in the app's `PostHogConfig`.
   * On Android, when app code sets PostHog up itself, native network recording follows the last launch's setting
   * until this SDK starts, so it still records early requests on the first launch with this option.
   * After that, a launch in which this SDK never starts records no native requests.
   * On Android, a `PostHogOkHttpInterceptor` that your app adds itself keeps recording. Its records skip
   * `maskCapturedNetworkRequest`, and requests that JavaScript also records appear twice. Replace it with
   * `PosthogReactNativePlugin.networkInterceptor()`.
   * Android and iOS only. Requires `@posthog/react-native-plugin` `3.3.0` or later.
   *
   * @default false
   */
  captureNetworkHeaders?: boolean
  /**
   * Enable capturing network request and response bodies in session replay.
   * Requires both this local option and the project's remote `networkPayloadCapture.recordBody`
   * setting to be `true`, as well as network timing capture and active session replay.
   * On Android, bodies are left out of requests that start before the project's settings have loaded from PostHog
   * in this app launch. If they can't load, for example offline, no bodies are recorded unless a later load succeeds,
   * such as one from `reloadRemoteConfigAsync()`.
   * If your app decrypts responses in its own code, the decrypted body can be recorded, for example when a custom
   * `fetch` returns its own kind of response object or `Response` subclass, when a `Proxy` around a
   * response gives another `body`, or when the app replaces `clone()` or other response members. Use
   * `maskCapturedNetworkRequest` to redact or drop it.
   * Unless this client sets that callback, a body is redacted by default only if it seems to hold a card number, a US
   * SSN or a keyword from a fixed list, such as `password`, `secret`, `token` or `auth`. Other credential names,
   * such as `jwt` or `sessionId`, need the callback.
   * With `expo/fetch` and other fetches that don't use `XMLHttpRequest`, a request whose response body would be
   * captured is recorded only once your app reads or cancels that body. If it never does, nothing is recorded,
   * not even the URL, status or timing. With them, a body read with `json()` is recorded only if `json()` reads it
   * through the response's own `text()`, as `expo/fetch` does. If your app starts a second read of a response while
   * another one is still in progress, its body isn't recorded, and `maskCapturedNetworkRequest` gets the request
   * without it. Response bodies of an `XMLHttpRequest` with `responseType` `'json'` aren't recorded.
   * Request bodies are recorded only if they are a string, `URLSearchParams` or a buffer. `FormData`, `Blob`, file
   * and stream bodies aren't recorded.
   * When enabled, JavaScript owns network request capture and native network recording is turned off at setup.
   * Requests that don't go through the global `fetch` or `XMLHttpRequest`, such as native image loads, are then
   * not recorded.
   * After `reset()` or `resetSessionId()`, such as at logout, requests aren't recorded until the next captured event
   * starts the new session.
   * On iOS this doesn't apply when app code sets up `PostHogSDK.shared` itself: native network recording
   * keeps the app's setting, and headers and bodies aren't captured. To turn native recording off, set
   * `sessionReplayConfig.captureNetworkTelemetry` to `false` in the app's `PostHogConfig`.
   * On Android, when app code sets PostHog up itself, native network recording follows the last launch's setting
   * until this SDK starts, so it still records early requests on the first launch with this option.
   * After that, a launch in which this SDK never starts records no native requests.
   * On Android, a `PostHogOkHttpInterceptor` that your app adds itself keeps recording. Its records skip
   * `maskCapturedNetworkRequest`, and requests that JavaScript also records appear twice. Replace it with
   * `PosthogReactNativePlugin.networkInterceptor()`.
   * Android and iOS only. Requires `@posthog/react-native-plugin` `3.3.0` or later.
   *
   * @default false
   */
  captureNetworkBodies?: boolean
  /**
   * Optional callback to sanitize or drop a captured replay network request before it crosses
   * the native bridge. Replaces the default body-content scrubber when supplied. Return `null`
   * or `undefined` to drop the record.
   * Keep the types of `method`, `statusCode`, `duration` and `transferSize`. They aren't checked, so a wrong type,
   * `NaN` or `Infinity` can show up as a wrong value in the replay.
   * When too many bodies are waiting at once, a request whose body doesn't fit isn't recorded, and this callback doesn't
   * get it.
   * It also applies to requests that another client of the same project records without a callback of its own. Their
   * bodies go through the default scrubber first.
   * When supplied, JavaScript owns network request capture and native network recording is turned off at setup.
   * Requests that don't go through the global `fetch` or `XMLHttpRequest`, such as native image loads, are then
   * not recorded.
   * After `reset()` or `resetSessionId()`, such as at logout, requests aren't recorded until the next captured event
   * starts the new session.
   * This callback covers only the replay of its own project. While the native SDK runs for another project, native
   * network recording stays on there and this callback doesn't see its requests. The SDK then logs a warning. To turn
   * native recording off, set `captureNetworkTelemetry` to `false` on the client of that project.
   * On iOS this doesn't apply when app code sets up `PostHogSDK.shared` itself: native network recording
   * keeps the app's setting, so this callback doesn't see those requests, and JavaScript headers and bodies
   * aren't captured. To turn native recording off, set `sessionReplayConfig.captureNetworkTelemetry` to
   * `false` in the app's `PostHogConfig`.
   * On Android, when app code sets PostHog up itself, native network recording follows the last launch's setting
   * until this SDK starts, so it still records early requests on the first launch with this option,
   * and this callback doesn't see them.
   * After that, a launch in which this SDK never starts records no native requests.
   * On Android, a `PostHogOkHttpInterceptor` that your app adds itself keeps recording. Its records skip
   * `maskCapturedNetworkRequest`, and requests that JavaScript also records appear twice. Replace it with
   * `PosthogReactNativePlugin.networkInterceptor()`.
   * Android and iOS only. Requires `@posthog/react-native-plugin` `3.3.0` or later.
   */
  maskCapturedNetworkRequest?: (
    request: PostHogCapturedNetworkRequest
  ) => PostHogCapturedNetworkRequest | null | undefined
  /**
   * Verify that masks remain aligned while capturing session replay screenshots.
   * Android only. Requires `@posthog/react-native-plugin`.
   *
   * Enabling this can preserve screenshots during pixel-only redraws, including
   * continuously animated content, but performs additional view hierarchy walks
   * while a screenshot is captured.
   *
   * @default false
   */
  verifyScreenshotMaskAlignment?: boolean
  /**
   * Experimental. Multiplier for the physical width and height of screenshots, clamped to 0.1–1.0.
   * For example, 0.5 captures half the width and height, or one quarter of the pixels.
   * The logical replay viewport is unchanged. Non-finite values use the native default.
   * Android only. Requires `@posthog/react-native-plugin`.
   * Does not enable session replay or change compression quality or color mode.
   *
   * @experimental
   * @default undefined, which uses the native default of one pixel per dp.
   */
  screenshotScale?: number
  /**
   * Experimental. WebP compression quality, clamped to 0–100. Fractional values are truncated.
   * Higher values generally retain more detail and produce larger payloads.
   * Compression is lossy, except at quality 100 on Android 10, which uses lossless WebP.
   * Non-finite values use the native default. Does not change screenshot resolution.
   * Android only. Requires `@posthog/react-native-plugin`.
   *
   * @experimental
   * @default 30
   */
  screenshotCompressionQuality?: number
  /**
   * Experimental. Screenshot bitmap pixel format. ARGB_8888 preserves transparency and color precision.
   * RGB_565 uses half the bitmap memory but reduces color precision and removes alpha,
   * making transparent window regions appear black. Unsupported devices fall back to ARGB_8888.
   * Android only. Requires `@posthog/react-native-plugin`.
   *
   * @experimental
   * @default 'ARGB_8888'
   */
  screenshotColorMode?: 'ARGB_8888' | 'RGB_565'
  /**
   * How iOS captures each replay screenshot.
   *
   * - `'standard'`: draws the window on the main thread.
   * - `'gpu'`: experimental. Copies the window's layers and renders the copy on the GPU, in short main-thread
   *   steps. Content from another process, such as a web view's page, and Metal content are not captured.
   *   A custom `CALayer` subclass that is animating, such as a playing Lottie animation, is left out of the frame.
   *   Recording keeps roughly 25 to 30 MB more memory resident on average.
   *   Falls back to `'standard'` when a capture can't be made this way.
   *
   * iOS only. Requires `@posthog/react-native-plugin`.
   *
   * @default 'standard'
   */
  iOSCaptureMethod?: 'standard' | 'gpu'
  /**
   * Session replay sample rate between 0 and 1
   * Local config has precedence over remote config when both are set.
   * If undefined, sampling is controlled by remote config (when available).
   */
  sampleRate?: number
}

export interface PostHogCustomStorage {
  getItem: (key: string) => string | null | Promise<string | null>
  setItem: (key: string, value: string) => void | Promise<void>
  /**
   * Deletes an entry. Used to delete the storage entries 4.x shared between project tokens once 5.0 no longer
   * needs them. Without it, those entries are set to an empty value instead.
   */
  removeItem?: (key: string) => void | Promise<void>
}

/**
 * Mints a signed identity-verification token for a push subscription request.
 *
 * Called by the native SDK with the current `distinctId` and `appId`. Return
 * `null` to send the request without an identity token.
 */
export type PostHogPushIdentityProvider = (distinctId: string, appId: string) => Promise<string | null>
