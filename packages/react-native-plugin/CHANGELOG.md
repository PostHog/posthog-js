# @posthog/react-native-plugin

## 3.2.0

### Minor Changes

- [#6313](https://github.com/PostHog/posthog-js/pull/6313) [`d09c965`](https://github.com/PostHog/posthog-js/commit/d09c965156a3bb9e1ee4c6e4bc90bff87b3d0702) Thanks [@ioannisj](https://github.com/ioannisj)! - Android: record React Native `NetworkingModule` OkHttp requests in session replay automatically, and expose `PosthogReactNativePlugin.networkInterceptor()` for `expo/fetch` and custom OkHttp clients. Requires `posthog-android` 4.4.2+.
  (2026-12-23)

## 3.1.0

### Minor Changes

- [#6162](https://github.com/PostHog/posthog-js/pull/6162) [`368a0a1`](https://github.com/PostHog/posthog-js/commit/368a0a199ddef5818ac25d4db3968ef337393a9e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Set up PostHog at app launch when Info.plist or AndroidManifest has `com.posthog.posthog.PROJECT_TOKEN`, so events native code captures before JS starts, such as iOS App Intents and Android App Functions, are sent. Requires posthog-ios 4.6.x (from 4.6.0) and posthog-android 4.4.x (from 4.4.0)
  (2026-12-18)

### Patch Changes

- [#6277](https://github.com/PostHog/posthog-js/pull/6277) [`1323d35`](https://github.com/PostHog/posthog-js/commit/1323d35d617eb88df83c97f33f320b13f9450979) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Require posthog-ios 4.6.0 or a later 4.6.x version, which fixes text and SVG icons going blank on screen with GPU session replay capture (`iOSCaptureMethod: 'gpu'`) on iOS 27. If your app target also adds `posthog-ios` as a Swift package pinned to 4.2.x, change that requirement to `from: "4.6.0"` and resolve packages again.
  (2026-12-18)

## 3.0.2

### Patch Changes

- [#6161](https://github.com/PostHog/posthog-js/pull/6161) [`a9b2a6a`](https://github.com/PostHog/posthog-js/commit/a9b2a6a07c642dc01203b28811740c71613d5745) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Keep native identity, consent, session replay and push following JS after a JS reload or when PostHog was set up natively first. A native instance from another project keeps its own identity and data, and only an opt-out from JS reaches it
  (2026-12-16)

## 3.0.1

### Patch Changes

- [#6192](https://github.com/PostHog/posthog-js/pull/6192) [`57c85dd`](https://github.com/PostHog/posthog-js/commit/57c85ddbd99349ec46ee936421b5fd6f4a7f02c5) Thanks [@nihar777](https://github.com/nihar777)! - Require Xcode 26.3 or later for the native plugin with CocoaPods: `pod install` now fails early on older Xcode, and the docs say so
  (2026-12-14)

## 3.0.0

### Major Changes

- [#5194](https://github.com/PostHog/posthog-js/pull/5194) [`c4fb72a`](https://github.com/PostHog/posthog-js/commit/c4fb72ab3811a016ed8bf6e8cad25628cc881bfb) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Release `@posthog/react-native-plugin` 3.0. See the [migration guide](https://github.com/PostHog/posthog-js/blob/main/packages/react-native-plugin/MIGRATION.md) for upgrade steps
  - **Breaking:** require React Native 0.75 or later
  - **Breaking:** require iOS 15 or later and macOS 12 or later
  - **Breaking:** require posthog-ios 4.2.2 or a later 4.2.x version, which needs Xcode 26
  - **Breaking:** require posthog-android 4.2.3 or a later 4.2.x version
  - Fail the Android build instead of crashing at runtime when another dependency would raise `posthog-android` past 4.2.x
  - **Breaking:** resolve posthog-ios through Swift Package Manager instead of CocoaPods trunk and ignore the `posthog.useSpm` Podfile property
  - **Breaking:** fail `pod install` for Podfiles that also include `posthog-react-native-session-replay` or the `PostHog` pod — remove them
  - **Breaking:** fail `pod install` for Podfiles that use `generate_multiple_pod_projects`, `deduplicate_targets => false`, or plugin targets with different platforms or `use_frameworks!` linkage
  - **Breaking:** require posthog-react-native 4.88.4 or later, and read the project token in `setup()` only from `projectToken`, not the deprecated `apiKey`. With an older posthog-react-native, native PostHog stays off and the plugin logs an error
  - **Breaking:** remove the legacy `start()` method — call `setup()` instead
  - **Breaking:** ignore `iOSdebouncerDelayMs` and `androidDebouncerDelayMs` when calling `setup()` directly — pass `throttleDelayMs` instead
  - **Breaking:** send native iOS and Android events (crash reports, fatal JavaScript errors, iOS rage clicks, push notification opens) to capture v1 (`/i/v1/analytics/events`) with `Authorization: Bearer <projectToken>`, replacing any `Authorization` from `requestHeaders` — serve this path on reverse proxies and self-hosted instances
  - **Breaking:** drop native events when a proxy redirects them, other than with a 307 or 308 to the same origin as `host`
  - **Breaking:** drop native events whose distinct ID is empty, whitespace-only or over 200 bytes, instead of shortening the ID
  - **Breaking:** omit `null` property values from native iOS events and keep `null` list elements in native Android events
  - **Breaking:** report `$locale` on native events as the device's preferred language, as a full language tag with region, such as `de-CH` instead of `de`, and as `he`, `id` and `yi` instead of the legacy `iw`, `in` and `ji` on Android. On iOS, an English-only app on a French device sends `fr-FR` instead of `en`
  - **Breaking:** ignore `screenshotModeBackgroundCapture` on iOS, because posthog-ios 4.0 removed background screenshot capture. Remove it, or set `iOSCaptureMethod: 'gpu'`
  - Always record session replay as masked screenshots on iOS and Android, the mode the plugin already used
  - Apply the project's mobile session replay masking setting on iOS and Android, which can add text and image masking but never remove it
  - Add `PosthogReactNativePlugin.addBeforeSend` in Swift and Kotlin to filter or edit events the native SDKs send, such as crash reports from the previous launch, which the JS `before_send` never sees
  - Load the native module as a TurboModule on React Native's New Architecture, and keep loading it as a bridge module on the old architecture
  - Add `iOSCaptureMethod` (`'standard'` or experimental `'gpu'`) to choose how iOS captures replay screenshots, set through `posthog-react-native`'s `sessionReplayConfig` (4.89.0+)
  - Add `setSessionReplayMinimumDuration`
  - Send the language set with `posthog-react-native`'s `setAppLanguage()` (4.86.0+) as `$app_language` on native events
  - Gzip `posthog-react-native`'s (5.0+) analytics, AI and log requests natively on iOS and Android, off the JS thread
  - Wait on iOS for a fatal JS exception's request before React Native aborts the app, so the next launch doesn't send the exception again
  - Leave `$is_identified` off an iOS fatal JS exception when `posthog-react-native` sends it as `null`, as on Android, instead of sending `null`
  - Pause iOS native uploads (session replay, native crash reports) while the device is on cellular and cellular data is turned off for the app, instead of sending requests that fail
  - Wait at most 30 seconds on `Retry-After` for session replay and native uploads, and double the wait after each failed upload up to 30 seconds
  - Drop native crashes recorded while the user was opted out instead of sending them after `optIn()`
  - Mark iOS native crash frames from dynamic frameworks, such as Hermes, as not in-app, so some native crash issues may be grouped again once
  - Keep iOS secure text inputs masked inside `ph-no-mask` views, and stop recording touches inside `ph-no-capture` views on Android, as on iOS since 2.13.2
  - Stop bundling posthog-ios's native surveys in apps that use React Native's Swift Package Manager integration (2026-12-01)

## 2.13.3

### Patch Changes

- [#5801](https://github.com/PostHog/posthog-js/pull/5801) [`da31915`](https://github.com/PostHog/posthog-js/commit/da31915efee6fd853f7f57e940abc9c437561fc3) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Require posthog-ios 3.98.1 to reduce main-thread hangs in iOS session replay during fast scrolls and animations
  (2026-11-19)

## 2.13.2

### Patch Changes

- [#5761](https://github.com/PostHog/posthog-js/pull/5761) [`dc7e81f`](https://github.com/PostHog/posthog-js/commit/dc7e81fbb9e57149609e45eaa62ab775d9d5ac4f) Thanks [@ioannisj](https://github.com/ioannisj)! - Require posthog-ios 3.98.0 to pick up the iOS session replay fixes since 3.92.7: skip a screenshot when `drawHierarchy` fails instead of uploading a blank frame, keep masks aligned with `screenshotModeBackgroundCapture` during scroll and animation, schedule capture without swizzling `UIView` layout, and fix replay crashes with custom `CALayer` subclasses and the iPad print panel.
  (2026-11-18)

## 2.13.1

### Patch Changes

- [#5605](https://github.com/PostHog/posthog-js/pull/5605) [`1ae99e2`](https://github.com/PostHog/posthog-js/commit/1ae99e2909dbbf5b21b374a850c56bbf2fbee52b) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix Android fatal JavaScript crash timestamps being shifted when the device clock differs from network time
  (2026-11-10)

## 2.13.0

### Minor Changes

- [#5489](https://github.com/PostHog/posthog-js/pull/5489) [`a055ee6`](https://github.com/PostHog/posthog-js/commit/a055ee65e61a876a7b399271b9df026d22dbb144) Thanks [@ioannisj](https://github.com/ioannisj)! - Require posthog-android 3.74.2. Android apps that do not set `screenshotScale` now capture session replay screenshots at one pixel per dp, so uploads are smaller. Set `screenshotScale: 1` to keep native resolution. Session replay also records `FLAG_SECURE` windows fully masked and drops frames where an animating view would expose masked content.
  (2026-10-30)

## 2.12.8

### Patch Changes

- [#5482](https://github.com/PostHog/posthog-js/pull/5482) [`dfd56e6`](https://github.com/PostHog/posthog-js/commit/dfd56e6e567b46b074a25f0e598877594dd8bab6) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Require posthog-ios 3.92.7 so session replay screenshots without masks upload at the same size as masked ones. Before, they were encoded at native scale, which could leave replay minutes behind.
  (2026-10-29)

## 2.12.7

### Patch Changes

- [#5441](https://github.com/PostHog/posthog-js/pull/5441) [`39ff01a`](https://github.com/PostHog/posthog-js/commit/39ff01a86a20ca086e7b5dbbbd938e9d2115741b) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Upgrade the Android SDK to 3.72.9, which pulls in OkHttp 4.12.1 to block the compromised eMudhra intermediate certificates.
  (2026-10-27)

## 2.12.6

### Patch Changes

- [#5271](https://github.com/PostHog/posthog-js/pull/5271) [`b21765a`](https://github.com/PostHog/posthog-js/commit/b21765ab182726e0f1597294ea1eb0575309bb27) Thanks [@posthog](https://github.com/apps/posthog)! - Report fatal JS crashes the JS error handler did not capture, such as React render errors on iOS, through native crash capture instead of dropping them (requires updating both `posthog-react-native` and `@posthog/react-native-plugin`). Apps with `errorTracking.autocapture.nativeCrashes` on and `uncaughtExceptions` off now get every fatal JS crash reported this way.
  (2026-10-14)

## 2.12.5

### Patch Changes

- [#5207](https://github.com/PostHog/posthog-js/pull/5207) [`f047084`](https://github.com/PostHog/posthog-js/commit/f047084f816817a1b2a5646886d56bbe4c02b5e5) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Require posthog-android 3.71.6, which keeps replay uploads separate when the session or distinct ID changes and fixes corrupt gzip request bodies on Android.
  (2026-10-05)

## 2.12.4

### Patch Changes

- [#5193](https://github.com/PostHog/posthog-js/pull/5193) [`e4672b6`](https://github.com/PostHog/posthog-js/commit/e4672b6602b8f03bdf0f81571e5eded63899b985) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Require posthog-ios 3.88.2 to fix replay attribution across session and identity changes and a camera-picker replay crash.
  (2026-10-02)

## 2.12.3

### Patch Changes

- [#5151](https://github.com/PostHog/posthog-js/pull/5151) [`512d4c7`](https://github.com/PostHog/posthog-js/commit/512d4c77747b4b436104d746e8ed160680cda176) Thanks [@arnohillen](https://github.com/arnohillen)! - Require posthog-ios 3.86.1 and posthog-android 3.71.4, which stop session replay when the project is over its mobile session replay quota
  (2026-09-30)

## 2.12.2

### Patch Changes

- [#5142](https://github.com/PostHog/posthog-js/pull/5142) [`b4d4375`](https://github.com/PostHog/posthog-js/commit/b4d43752b866c1b52ce644ebe381a81053431197) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Require posthog-android 3.71.2, which stops event properties from overriding `$process_person_profile` and `$is_identified` on native events
  (2026-09-29)

## 2.12.1

### Patch Changes

- [#5135](https://github.com/PostHog/posthog-js/pull/5135) [`7e14f4d`](https://github.com/PostHog/posthog-js/commit/7e14f4de50da7b51c33a22b40357403f6a9236fb) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Keep the JS layer's `$process_person_profile` and `$is_identified` on fatal JS crashes captured through the Android native SDK, so they stay correct once posthog-android stops letting event properties override them
  (2026-09-28)

## 2.12.0

### Minor Changes

- [#5111](https://github.com/PostHog/posthog-js/pull/5111) [`f8d7db4`](https://github.com/PostHog/posthog-js/commit/f8d7db4f4bf990e24ef46aeb33fcd0871c9aabab) Thanks [@ioannisj](https://github.com/ioannisj)! - Add `getSessionReplayDebugProperties()` to read the native SDK's session replay debug map
  (2026-09-25)

- [#5062](https://github.com/PostHog/posthog-js/pull/5062) [`63b38ad`](https://github.com/PostHog/posthog-js/commit/63b38ad01c1cd2a89e56c924242013b594138af0) Thanks [@github-actions](https://github.com/apps/github-actions)! - Add `errorTracking.autocapture.androidNdkCrashes` to capture native C/C++ (NDK) crashes on Android 12+ (requires `@posthog/react-native-plugin` 2.12.0). Update `posthog-android` to 3.71.1 so these crashes are stamped at the right time when the device clock disagrees with network time.
  (2026-09-25)

## 2.11.0

### Minor Changes

- [#5100](https://github.com/PostHog/posthog-js/pull/5100) [`17fb79b`](https://github.com/PostHog/posthog-js/commit/17fb79b4b5cb5c06460b7d4ac6c693547e9ecf1f) Thanks [@ioannisj](https://github.com/ioannisj)! - Attach the native session replay debug properties to native crash `$exception` events; requires posthog-ios 3.83.0 and posthog-android 3.70.0.
  (2026-09-25)

## 2.10.0

### Minor Changes

- [#5040](https://github.com/PostHog/posthog-js/pull/5040) [`ecdce70`](https://github.com/PostHog/posthog-js/commit/ecdce7043ffde8d3f7fbac50a5a86dd833798cce) Thanks [@hpouillot](https://github.com/hpouillot)! - Capture fatal React Native JavaScript exceptions through the embedded native SDK, which persists them to its own disk queue synchronously, so a crash is not lost when the process terminates before AsyncStorage finishes writing. The JS queue copy is dropped when native takes the event, so each crash is still sent once.

  Enabling `errorTracking.autocapture.uncaughtExceptions` now initializes the native PostHog SDK on its own, since that queue is what makes the fatal path durable. Apps that previously enabled neither session replay, native crash autocapture nor push will see one additional `/config` request per launch as a result: the native SDKs fetch remote config at setup regardless of `preloadFeatureFlags`. (2026-09-23)

## 2.9.4

### Patch Changes

- [#4973](https://github.com/PostHog/posthog-js/pull/4973) [`d59ac46`](https://github.com/PostHog/posthog-js/commit/d59ac4625a9c80487d96ff483f27cd921b5aa7a2) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Stop the native SDKs keeping their own opt-out state, so the consent the JS client resolves is the one they use at setup. Requires `posthog-android` 3.66.0 and `posthog-ios` 3.76.0.
  (2026-09-16)

## 2.9.3

### Patch Changes

- [#4929](https://github.com/PostHog/posthog-js/pull/4929) [`87aadf7`](https://github.com/PostHog/posthog-js/commit/87aadf706a77bfa9d886728b1083bbb3a55d557c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Android: a notification tap that launched the app is no longer captured as `$push_notification_opened` while the JS client is opted out, even if an earlier launch had opted the native SDK in.
  (2026-09-15)

## 2.9.2

### Patch Changes

- [#4921](https://github.com/PostHog/posthog-js/pull/4921) [`197a212`](https://github.com/PostHog/posthog-js/commit/197a21252befe38dcd652c3fc49c5b30710adf35) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - iOS: a notification tap that launched the app is no longer captured as `$push_notification_opened` while the JS client is opted out, even if an earlier launch had opted the native SDK in.
  (2026-09-15)

- [#4921](https://github.com/PostHog/posthog-js/pull/4921) [`197a212`](https://github.com/PostHog/posthog-js/commit/197a21252befe38dcd652c3fc49c5b30710adf35) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Capture `$push_notification_opened` on iOS when a notification tap cold-launches the app, or set `com.posthog.posthog.CAPTURE_PUSH_NOTIFICATION_OPENED` to `false` in `Info.plist` to opt out before any PostHog code runs, as in posthog-flutter.
  (2026-09-15)

## 2.9.1

### Patch Changes

- [#4919](https://github.com/PostHog/posthog-js/pull/4919) [`61ef6a6`](https://github.com/PostHog/posthog-js/commit/61ef6a6f2d7e8387d7c316fbd88fdf447fd7de8d) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Count a PostHog notification tap once when both `capturePushNotificationOpened` and automatic capture report it, using the dedupe added in `posthog-android` 3.65.0 and `posthog-ios` 3.75.0. Update the native SDKs to `posthog-android` 3.65.2 and `posthog-ios` 3.75.2.
  (2026-09-15)

## 2.9.0

### Minor Changes

- [#4928](https://github.com/PostHog/posthog-js/pull/4928) [`c7e592f`](https://github.com/PostHog/posthog-js/commit/c7e592fdedd1dc0f6378a3cf80d5f9801e72f591) Thanks [@marandaneto](https://github.com/marandaneto)! - Add initialization-only `sessionReplayConfig.captureTouches` to disable replay touch coordinates without stopping screenshots on Android and iOS.
  (2026-09-14)

## 2.8.1

### Patch Changes

- [#4925](https://github.com/PostHog/posthog-js/pull/4925) [`ffea9f7`](https://github.com/PostHog/posthog-js/commit/ffea9f76ac434ce0c335d92c83f8110c19ccc5ba) Thanks [@aramslegit](https://github.com/aramslegit)! - Require posthog-ios 3.73.3 so React Native apps get the session replay masking fixes shipped in posthog-ios 3.73.2 and 3.73.3.
  (2026-09-12)

## 2.8.0

### Minor Changes

- [#4907](https://github.com/PostHog/posthog-js/pull/4907) [`fa6381b`](https://github.com/PostHog/posthog-js/commit/fa6381b072f2411460ff305aa7b9b230f351efa4) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add experimental Android-only `screenshotScale`, `screenshotCompressionQuality`, and `screenshotColorMode` options to `sessionReplayConfig`, and bump `com.posthog:posthog-android` to 3.63.1.
  (2026-09-11)

## 2.7.0

### Minor Changes

- [#4886](https://github.com/PostHog/posthog-js/pull/4886) [`652a5bc`](https://github.com/PostHog/posthog-js/commit/652a5bc2b7a5c4c66d82ed886482f854c41be87d) Thanks [@itsalysialynn](https://github.com/itsalysialynn)! - Expose rageClickConfig for tuning or disabling native iOS rage click detection from React Native.
  (2026-09-11)

## 2.6.0

### Minor Changes

- [#4858](https://github.com/PostHog/posthog-js/pull/4858) [`233f501`](https://github.com/PostHog/posthog-js/commit/233f501c039ca254dee1112596cff9c1026dde62) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Capture `$push_notification_opened` on Android when a notification is tapped while the app is already running, not just on a cold start. Remove any manual `capturePushNotificationOpened` call you wired to `messaging().onNotificationOpenedApp` for Android: that tap is now captured automatically, so the manual call counts it a second time.
  (2026-09-10)

## 2.5.2

### Patch Changes

- [#4789](https://github.com/PostHog/posthog-js/pull/4789) [`f8013ed`](https://github.com/PostHog/posthog-js/commit/f8013ed497fdf37765358df23152b328c339e586) Thanks [@gabrieldonadel](https://github.com/gabrieldonadel)! - Skip the explicit Kotlin plugin when AGP provides built-in Kotlin

  Android Gradle Plugin 9 registers the `kotlin` extension itself, so applying
  `kotlin-android` on top of it fails configuration with "Cannot add extension with
  name 'kotlin'". The plugin is now applied only when nothing has registered that
  extension yet, which keeps AGP 8 working unchanged and covers AGP 10, where the
  `android.builtInKotlin` opt-out is removed. (2026-09-07)

## 2.5.1

### Patch Changes

- [#4677](https://github.com/PostHog/posthog-js/pull/4677) [`c984623`](https://github.com/PostHog/posthog-js/commit/c9846233872234a32050df3657836bf633ee82b6) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Update the native SDKs to `posthog-ios` 3.70.1 and `posthog-android` 3.61.0, fixing session replay masks drifting off their content during scroll, a crash when replay console-log capture tears down on iOS, and web-scoped surveys showing on native Android.
  (2026-08-28)

## 2.5.0

### Minor Changes

- [#4529](https://github.com/PostHog/posthog-js/pull/4529) [`ad6d5c6`](https://github.com/PostHog/posthog-js/commit/ad6d5c6b4bbcac41c40eb9a775ae863f917740a4) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add `sessionReplayConfig.verifyScreenshotMaskAlignment` for Android session replay. This option requires `@posthog/react-native-plugin`.
  (2026-08-24)

## 2.4.3

### Patch Changes

- [#4630](https://github.com/PostHog/posthog-js/pull/4630) [`97e1cf8`](https://github.com/PostHog/posthog-js/commit/97e1cf813e11fefc71b396e5cd816116d74f708c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix session replay started with `startRecording()` capturing nothing on Android by bumping `com.posthog:posthog-android` to `3.60.7`.
  (2026-08-24)

## 2.4.2

### Patch Changes

- [#4624](https://github.com/PostHog/posthog-js/pull/4624) [`41f276d`](https://github.com/PostHog/posthog-js/commit/41f276dbd987d776259bcbadc6a8fefcfa6a038d) Thanks [@marandaneto](https://github.com/marandaneto)! - Require posthog-ios 3.69.10 so native dSYMs are uploaded after they are ready.
  (2026-08-24)

## 2.4.1

### Patch Changes

- [#4585](https://github.com/PostHog/posthog-js/pull/4585) [`6a35dc7`](https://github.com/PostHog/posthog-js/commit/6a35dc7e38e944b779c6f6e47a666575fc2f5a09) Thanks [@marandaneto](https://github.com/marandaneto)! - Export the package metadata so consumers can resolve the installed plugin version.
  (2026-08-21)

## 2.4.0

### Minor Changes

- [#4505](https://github.com/PostHog/posthog-js/pull/4505) [`ace454d`](https://github.com/PostHog/posthog-js/commit/ace454d792e1f279114ee18984cc601616d5f448) Thanks [@marandaneto](https://github.com/marandaneto)! - Add native Swift Package Manager support for React Native 0.87's experimental CocoaPods-free iOS integration.
  (2026-08-13)

## 2.3.1

### Patch Changes

- [#4457](https://github.com/PostHog/posthog-js/pull/4457) [`bfdab20`](https://github.com/PostHog/posthog-js/commit/bfdab20be329b9f08fb70812db6d7f3578444db9) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Fix Android compilation with React Native 0.86.
  (2026-08-07)

## 2.3.0

### Minor Changes

- [#4429](https://github.com/PostHog/posthog-js/pull/4429) [`1b6ed5a`](https://github.com/PostHog/posthog-js/commit/1b6ed5ad44147774db4818c1dd8150625183d5a6) Thanks [@ioannisj](https://github.com/ioannisj)! - Add the native push notification bridge, so `posthog-react-native` can register device tokens and capture notification opens through the native PostHog SDKs.
  - Forwards the push config (`capturePushNotificationSubscriptions`, `capturePushNotificationOpened`) to posthog-ios and posthog-android at setup.
  - Bridges `registerPushNotificationToken`, `unregisterPushNotificationToken`, `capturePushNotificationOpened`, `setOptOut`, and `reset` for runtime control from JS.
  - Supports a JS `pushIdentityProvider` for projects that require identity-verified subscriptions.
  - Captures cold-start notification opens on Android by inspecting the launch Activity's intent at setup, which posthog-android's own lifecycle integration cannot observe in React Native apps. (2026-08-05)

## 2.2.4

### Patch Changes

- [#4392](https://github.com/PostHog/posthog-js/pull/4392) [`3d48c4b`](https://github.com/PostHog/posthog-js/commit/3d48c4bce2f44a5e9ec776b0f3ea2da19254cd27) Thanks [@github-actions](https://github.com/apps/github-actions)! - Raise the minimum posthog-ios dependency to 3.69.0 to include the rage-click sheet dismissal fix.
  (2026-08-03)

## 2.2.3

### Patch Changes

- [#4154](https://github.com/PostHog/posthog-js/pull/4154) [`7c9de2f`](https://github.com/PostHog/posthog-js/commit/7c9de2f6dd0114fd5d222dba6749fbae69e7d688) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Bump `com.posthog:posthog-android` to `3.54.0` to pick up the session replay ANR fix from 3.53.7: clearing the replay buffer on session rotation (e.g. `identify()` at login) no longer blocks the main thread waiting on the replay executor.
  (2026-07-15)

## 2.2.2

### Patch Changes

- [#4148](https://github.com/PostHog/posthog-js/pull/4148) [`f4694e9`](https://github.com/PostHog/posthog-js/commit/f4694e93eb951beb5eeb87a12cc3d74829d85949) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Require posthog-ios 3.64.7 or later, so release builds can skip conflicting dSYM uploads (the Expo plugin's `skipOnConflict` option) instead of failing when a dSYM with the same UUID but different content already exists in PostHog.
  (2026-07-14)

## 2.2.1

### Patch Changes

- [#4126](https://github.com/PostHog/posthog-js/pull/4126) [`c5477ce`](https://github.com/PostHog/posthog-js/commit/c5477ceb7b7cab752edd43bc77208c871df2fc69) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix fatal JS errors being double-reported on Android in minified release builds: the plugin's dedup matched serialized class-name strings, which R8/ProGuard renaming can defeat. It now registers `JavascriptException` in posthog-android's `errorTrackingConfig.ignoredExceptionTypes` (requires core 6.24.0), which matches by class across the cause chain and is unaffected by minification.
  (2026-07-10)

## 2.2.0

### Minor Changes

- [#4110](https://github.com/PostHog/posthog-js/pull/4110) [`da33d9e`](https://github.com/PostHog/posthog-js/commit/da33d9e6ae76d9f72284e2a590d0df002c2e9ce7) Thanks [@ioannisj](https://github.com/ioannisj)! - Add macOS support so the plugin builds on react-native-macos targets. The podspec now declares an `osx` platform, and all iOS-only posthog-ios APIs (session replay config, surveys, session-recording controls) are guarded with `#if os(iOS)`. Session replay remains iOS-only; macOS gets native error tracking.
  (2026-07-10)

## 2.1.2

### Patch Changes

- [#3970](https://github.com/PostHog/posthog-js/pull/3970) [`0f83f93`](https://github.com/PostHog/posthog-js/commit/0f83f93a6e78605444b2fe914e12c526ac3250d3) Thanks [@github-actions](https://github.com/apps/github-actions)! - Add a `requestHeaders` option to send custom headers (e.g. `Authorization`) with SDK requests, including session replay and native error/crash uploads via the native plugin. Useful for reverse-proxy setups that require authentication.
  (2026-07-01)

## 2.1.1

### Patch Changes

- [#3931](https://github.com/PostHog/posthog-js/pull/3931) [`8b62007`](https://github.com/PostHog/posthog-js/commit/8b62007a4e41c77b26b6c5828b0f399972541856) Thanks [@ioannisj](https://github.com/ioannisj)! - Raise the native SDK floor to the releases that skip session-replay event-trigger gating for React Native: posthog-ios `~> 3.61.1` and `com.posthog:posthog-android:3.51.1`. Required for React Native event-triggered session replay to record.
  (2026-06-23)

## 2.1.0

### Minor Changes

- [#3861](https://github.com/PostHog/posthog-js/pull/3861) [`c3a38fd`](https://github.com/PostHog/posthog-js/commit/c3a38fd9680c80f5115fababd610be7c17557b96) Thanks [@ioannisj](https://github.com/ioannisj)! - Add `addExceptionStep(message, properties?)` for breadcrumb-style exception steps. Steps accumulate in a rolling, byte-bounded buffer (configurable via `errorTracking.exceptionSteps`) and are attached to every captured `$exception` as `$exception_steps`, giving the error tracking UI a timeline of recent activity before each error. When native crash capture is enabled, steps are forwarded to the embedded native SDK so native crashes carry the same timeline.
  (2026-06-19)

## 2.0.1

### Patch Changes

- [#3824](https://github.com/PostHog/posthog-js/pull/3824) [`bd80c7c`](https://github.com/PostHog/posthog-js/commit/bd80c7ce90a802c88674178799864a248dda089c) Thanks [@ioannisj](https://github.com/ioannisj)! - Drop native captures of fatal React Native JS errors that the JS layer already reports, so a fatal JS error no longer produces two `$exception` events. Works on Android (both architectures) and iOS (old architecture only). On the iOS new architecture, fatal JS exception events surface as a generic `SIGABRT` crash event with no JS-error text in any field, so they currently cannot be filtered
  (2026-06-12)

- [#3824](https://github.com/PostHog/posthog-js/pull/3824) [`bd80c7c`](https://github.com/PostHog/posthog-js/commit/bd80c7ce90a802c88674178799864a248dda089c) Thanks [@ioannisj](https://github.com/ioannisj)! - Apply the session replay configuration at native SDK setup even when replay starts disabled, so recording turned on later (e.g. `startRecording` or a linked feature flag) uses screenshot mode, the configured masking, and the configured snapshot endpoint instead of wireframe/default settings
  (2026-06-12)

## 2.0.0

### Major Changes

- [#3783](https://github.com/PostHog/posthog-js/pull/3783) [`04da1f8`](https://github.com/PostHog/posthog-js/commit/04da1f8dd142366de03c0adf305ca5bec490e27a) Thanks [@ioannisj](https://github.com/ioannisj)! - First release under the new name `@posthog/react-native-plugin`, picking up from `posthog-react-native-session-replay@1.6.0`. Alongside the existing session replay support, the plugin now enables native error tracking — iOS and Android crash autocapture via the underlying PostHog mobile SDKs. It will be consumed by future versions of `posthog-react-native`.
  (2026-06-10)
