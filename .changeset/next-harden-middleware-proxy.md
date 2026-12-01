---
'@posthog/next': major
---

Harden `postHogMiddleware` proxy (allowlist forwarded headers, route `/static/*` and `/array/*` to PostHog assets hosts, harden URL validation) and unify middleware consent options onto `consent?: ConsentConfig` (replacing `consentCookieName` / `consentCookiePrefix` and making `seedAnonymousCookie: false` a pure cookie-seeding toggle)
