---
'@posthog/webpack-plugin': patch
---

Fail the build when sourcemaps that could not be uploaded also cannot be deleted, even with `sourcemaps.failOnError: false`, so they are not published. Watch builds still only log the error.
