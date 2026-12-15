# PostHog React Native package

Please see the main [PostHog docs](https://posthog.com/docs).

## Install

```sh
npm install posthog-react-native @posthog/react-native-plugin
cd ios && pod install
```

In Expo, run `npx expo prebuild` or use a development build. Install `@posthog/react-native-plugin` in every iOS and Android app: on iOS it gzips analytics, AI and log requests (without it they're sent uncompressed; Android always sends them uncompressed) and adds session replay, native crash reporting and push notification capture. Expo Go and react-native-web work without it.

Upgrading from 4.x? See [MIGRATION.md](https://github.com/PostHog/posthog-js/blob/main/packages/react-native/MIGRATION.md).

SDK usage examples and code snippets live in the official documentation so they stay up to date.

## Documentation

- [React Native library docs](https://posthog.com/docs/libraries/react-native)

## Questions??

### [Check out our community page.](https://posthog.com/posts)
