---
'@posthog/next': patch
---

Use first-wins duplicate cookie precedence in `getServerSidePostHog` and `onRequestError` to match browser cookie ordering.
