---
'@posthog/core': patch
'@posthog/browser-common': patch
'@posthog/browser': patch
'posthog-js': patch
'posthog-react-native': patch
---

Extend credit card redaction to Mastercard 2-series prefixes (2221-2720) and 19-digit Visa PANs, and require Luhn validation for whole-value autocapture card matches so Luhn-invalid IDs are preserved
