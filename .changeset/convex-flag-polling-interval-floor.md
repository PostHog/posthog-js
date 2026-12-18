---
'@posthog/convex': minor
---

`POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS` now defaults to 30 seconds and has a 5 second minimum: a lower or negative value is raised to 5, with a warning. Set it to `0` to turn off the automatic flag definition refresh loop, which logs a warning saying so. `reloadFeatureFlags()` still refreshes definitions on demand. A value that isn't an integer still logs a warning and falls back to the default.

**Breaking changes:**

- The default interval changed from 60 seconds to 30 seconds. Set `POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS` to `60` to keep the old cadence.
- `0` used to fall back to the 60 second default. It now turns automatic polling off.
- A value from 1 to 4 used to poll at that interval, and a negative value fell back to the 60 second default. Both now poll every 5 seconds and log a warning.
