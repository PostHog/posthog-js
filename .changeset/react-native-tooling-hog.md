---
'posthog-react-native': minor
---

The iOS and Android Hermes source map uploads use hog, PostHog's new CLI, when it is installed, and keep using posthog-cli otherwise, with a warning that posthog-cli is deprecated. With hog, the build warns about each posthog-cli variable it still reads, and suggests the job's OIDC token when a CI that supports it uploads with a personal API key. Expo's config plugin now injects Android Gradle plugin 1.9.0, so native symbol uploads on Android use hog too.
