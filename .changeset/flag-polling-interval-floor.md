---
'posthog-node': minor
---

`featureFlagsPollingInterval` now has a 5 second minimum: a lower or negative value is raised to 5000 ms, with a warning. A value above 2147483647 ms (about 24.8 days), the longest delay `setTimeout` supports, is lowered to it with a warning, because Node would otherwise run the timer after 1 ms. Set it to `0` or `null` to turn off automatic polling. Definitions still load at startup, and `reloadFeatureFlags()` still refreshes them. With polling off, the client logs a warning saying so, and if the first load fails, flag reads retry it no more than once every 5 seconds, doubling up to 60 seconds, until a load succeeds.

**Breaking changes:**

- `featureFlagsPollingInterval: 0` used to poll every 100 ms. It now turns automatic polling off. To keep polling, set an interval of at least `5000`.
- A value from 1 to 4999 ms, or a negative value, used to poll every 100 to 4999 ms (values below 100 ms were raised to 100 ms). It now polls every 5000 ms and logs a warning.
