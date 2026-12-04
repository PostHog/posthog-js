---
'@posthog/rollup-plugin': patch
---

fix: skip chunks without a sourcemap during upload, so Vite 8 builds (for example SvelteKit) do not fail
