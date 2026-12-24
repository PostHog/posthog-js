# Getting started

The React Native SDK runs in iOS and Android apps, including Expo apps.

To send your first event, install `posthog-react-native` and the peer dependencies that the [install guide](https://posthog.com/docs/product-analytics/installation/react-native) lists for Expo or the React Native CLI.

Then wrap your app in `PostHogProvider` with your project token and host from your [project settings](https://app.posthog.com/project/settings), and call `capture` on the client that `usePostHog` returns.

## Install

```bash
npm install posthog-react-native
```

Install the storage and device peer dependencies listed in the [install guide](https://posthog.com/docs/product-analytics/installation/react-native) for Expo or bare React Native. On React Native Web and macOS, use `@react-native-async-storage/async-storage` rather than `expo-file-system`.

## Initialize

Wrap your app in `PostHogProvider`.

```tsx
import { PostHogProvider } from 'posthog-react-native'

export default function App() {
  return (
    <PostHogProvider projectToken="<ph_project_token>" options={{ host: 'https://us.i.posthog.com' }}>
      <YourApp />
    </PostHogProvider>
  )
}
```

## Capture an event

```tsx
import { usePostHog } from 'posthog-react-native'

const posthog = usePostHog()
posthog.capture('signed_up', { plan: 'pro' })
```

## Identify a user

```tsx
posthog.identify('user_123', { email: 'user@example.com' })
```

## Offline behavior

The SDK keeps capturing events while the device is offline. With the default `persistence: 'file'`, events stay queued in device file storage across app restarts and flush once the device is online.

- `maxQueueSize` sets the maximum number of queued events.
- When the queue is full, the oldest event is evicted first.

## Disable for local development

Pass `disabled: __DEV__` in `PostHogProvider` options to turn off tracking during development. Calls through `usePostHog()` still work as safe no-ops.

```tsx
import { PostHogProvider } from 'posthog-react-native'

export function App() {
  return (
    <PostHogProvider
      projectToken="<ph_project_token>"
      options={{ host: 'https://us.i.posthog.com', disabled: __DEV__ }}
    >
      <YourApp />
    </PostHogProvider>
  )
}
```

## Proxy, projects, and allowlists

- Set up a [reverse proxy](https://posthog.com/docs/advanced/proxy) so tracking blockers don't drop events.
- If you run a website and mobile app together, [group them in one project](https://posthog.com/docs/settings/projects) to track users across platforms.
- If a firewall or WAF blocks PostHog requests, allowlist PostHog's public IPs listed in the [webhook IP allowlist](https://posthog.com/docs/data-pipelines/destinations/webhook).

## Label autocaptured views

Enable touch autocapture on `PostHogProvider` to capture `$autocapture` events with a view hierarchy snapshot for its children. By default, PostHog names touched elements from the React component `displayName` or `name`.

Set `ph-label` to override an element's label, or add `ph-no-capture` to ignore the entire touch event whenever that prop appears anywhere in the touched view's ancestor hierarchy.

```tsx
<View ph-label="my-special-label" />
<View ph-no-capture>
  <Text>Sensitive view here</Text>
</View>
```

When `captureScreens` is enabled, PostHog tracks only the screen name by default. Pass `navigation` to `autocapture` to transform names or attach route params.

`routeToProperties` receives the screen name returned by `routeToName`. Return `undefined` to omit params on sensitive screens.

```tsx
<PostHogProvider
  projectToken="<ph_project_token>"
  autocapture={{
    captureTouches: true,
    captureScreens: true,
    navigation: {
      routeToName: (name, params) => (name !== 'SensitiveScreen' && params?.id ? `${name}/${params.id}` : name),
      routeToProperties: (name, params) => (name === 'SensitiveScreen' ? undefined : params),
    },
  }}
>
  <YourApp />
</PostHogProvider>
```

## Filter with before_send

Pass `before_send` via `PostHogProvider`'s `options` prop or `new PostHog(...)` to edit, redact, or drop JavaScript events before they queue. Return the event to send it, or `null` to drop it.

```tsx
const IGNORED_SCREENS = new Set(['Splash', 'Debug'])

<PostHogProvider
  projectToken="<ph_project_token>"
  options={{
    host: 'https://us.i.posthog.com',
    before_send: (event) => {
      // Filter autocaptured screens (swap to an allowlist to keep only listed screens)
      if (event?.event === '$screen') {
        const screenName = event.properties?.['$screen_name'] as string | undefined
        return screenName && IGNORED_SCREENS.has(screenName) ? null : event
      }

      // Redact sensitive properties
      if (event?.properties?.email) {
        event.properties.email = '***'
      }

      // Customize or suppress $exception events
      if (event?.event === '$exception') {
        const exception = (event.properties?.['$exception_list'] as Array<{ type?: string }> | undefined)?.[0]
        if (exception?.type === 'IgnoredError') {
          return null
        }
        event.properties = {
          ...event.properties,
          custom_property: 'custom_value',
          $exception_fingerprint: 'MyCustomGroup',
        }
      }

      return event
    },
  }}
>
  <YourApp />
</PostHogProvider>
```

To inspect events during debugging without sending them, log `event?.event` and `event?.properties` in `before_send` and return `null`.

`before_send` runs only on events captured in JavaScript. Native events from `@posthog/react-native-plugin` (native crash reports from the previous launch, push notification opens, and session replay) never reach it.

Fatal JavaScript errors sent natively pass through both hooks. Use `PosthogReactNativePlugin.addBeforeSend` in Swift or Kotlin to [filter native events](https://posthog.com/docs/error-tracking/installation/react-native#filtering-native-events-with-addbeforesend).

## Choose an iOS dependency path for the native plugin

The optional `@posthog/react-native-plugin` package needs `posthog-ios`. Choose one path to resolve it.

| Path                       | Requirements                                                                                             | Setup                                                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| CocoaPods                  | React Native 0.75 or later and Xcode 26.3 or later                                                       | Run `pod install` in `ios`. The plugin podspec resolves `posthog-ios` 4.0 through Swift Package Manager. This is the default. |
| Full Swift Package Manager | `@posthog/react-native-plugin` 3.0 or later, Xcode 26 or later, and an iOS 15 or later deployment target | Run `npx react-native spm add --deintegrate --yes` in `ios`. Don't run `pod install`.                                         |

The full path uses React Native's experimental integration without CocoaPods. Every native dependency in your app must support it. `--deintegrate` removes CocoaPods from the iOS project, so commit or back up the project first. PostHog verifies this path with an iOS-only React Native 0.87.1 app and React Native Community CLI 20.2.0. It is not verified with Expo.

Both paths need an iOS 15 or later deployment target (macOS 12 or later for React Native macOS apps).

## Minimum versions

| Feature                                                                                                        | Minimum version                                                 |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `evaluationContexts`                                                                                           | 4.21.0                                                          |
| Logs (`captureLog`, `logger`, `flushLogs`)                                                                     | 4.44.0                                                          |
| `disableRemoteFeatureFlags`                                                                                    | 4.49.0                                                          |
| Push options (`capturePushNotificationSubscriptions`, `capturePushNotificationOpened`, `pushIdentityProvider`) | 4.62.0 and `@posthog/react-native-plugin` (3.0.0 on 5.x)        |
| `androidNdkCrashes`                                                                                            | 4.78.0 and `@posthog/react-native-plugin` 2.12.0 (3.0.0 on 5.x) |
| `setAppLanguage()`                                                                                             | 4.86.0                                                          |

## App store privacy forms

Releasing on the App Store or Google Play? See [what the stores ask for](https://posthog.com/docs/session-replay/store-privacy-details), including which data types to declare for PostHog.

## Upgrade from an older major

| From  | Change                                                                                                                                                                                                                                                                                                     |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.x.x | Replace `PostHog.setup(...)` with `new PostHog(token, options)` or `PostHogProvider`. Call methods on the instance rather than the `PostHog` class. `PostHogProvider` replaces `captureApplicationLifecycleEvents` and `recordScreenViews`. Remove `captureDeepLinks`, `android`, and `iOS`.               |
| 2.x.x | Replace `await PostHog.initAsync(...)` with `new PostHog(token, options)`.                                                                                                                                                                                                                                 |
| 3.x.x | Rename `captureNativeAppLifecycleEvents` and `autocapture={{ captureLifecycleEvents: true }}` to `captureAppLifecycleEvents`. Remove `captureMode` and `maskPhotoLibraryImages`. Call `setPersonPropertiesForFlags` and `setGroupPropertiesForFlags` in place of `personProperties` and `groupProperties`. |
| 4.x.x | See the [migration guide](https://github.com/PostHog/posthog-js/blob/main/packages/react-native/MIGRATION.md).                                                                                                                                                                                             |

1.x.x wrapped the native iOS and Android SDKs. Later majors are written in JavaScript. On iOS, the SDK migrates the persisted distinct ID and anonymous ID. On Android, it can't load them, so call `identify` when the app loads. Anonymous Android users appear as new users.

The SDK can't detect a real install. It stores a marker the first time it loads and sends `Application Installed` then. Expect more `Application Installed` events after you upgrade from 1.x.x.
