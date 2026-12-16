# PostHog React Native plugin

Native iOS and Android features for [`posthog-react-native`](https://github.com/PostHog/posthog-js/tree/main/packages/react-native). Install it in every iOS and Android app that uses `posthog-react-native`:

- Gzip for analytics, AI and log requests on iOS (posthog-react-native 5.0 and later). Without the plugin, these requests are sent uncompressed. Android always sends them uncompressed, because React Native drops their `Content-Encoding` header.
- Session replay
- Native crash reporting
- Push notification capture

```bash
npm install posthog-react-native @posthog/react-native-plugin
cd ios && pod install
```

In Expo, run `npx expo prebuild` or use a development build. Expo Go and react-native-web don't load native modules, so `posthog-react-native` works there without the plugin.

Please see the main [PostHog docs](https://posthog.com/docs).

SDK usage examples and code snippets live in the official documentation so they stay up to date.

## Documentation

- [React Native library docs](https://posthog.com/docs/libraries/react-native)

## Upgrading

- [Migrating from 2.x to 3.0](https://github.com/PostHog/posthog-js/blob/main/packages/react-native-plugin/MIGRATION.md)
