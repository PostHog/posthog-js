---
'posthog-node': minor
---

`featureFlagsPollingInterval` now has a 5 second minimum: a lower or negative value is raised to 5000 ms, with a warning. Set it to `0` or `null` to turn off automatic polling. Definitions still load at startup, and `reloadFeatureFlags()` still refreshes them.

**Breaking changes:**

- `featureFlagsPollingInterval: 0` used to poll every 100 ms. It now turns automatic polling off. To keep polling, set an interval of at least `5000`.
- A value from 1 to 4999 ms, or a negative value, used to poll every 100 ms or more often. It now polls every 5000 ms and logs a warning.
