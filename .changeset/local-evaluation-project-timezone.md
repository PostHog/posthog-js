---
'posthog-node': patch
---

Local evaluation of version 1 flags reads dates as the flags service does: when the flag definitions name the project's timezone, a date without a UTC offset, in a filter or a person property, and a relative date filter are read in that timezone. Without a timezone, dates are read as before.
