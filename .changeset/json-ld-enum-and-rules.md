---
'posthog-js': minor
'@posthog/types': patch
---

Widen session replay JSON-LD capture to normalize Schema.org enum IRIs to bare terms (dropping non-term enum values), keep structured properties for apps, local businesses, events, and job postings, and capture free-text fields (`ListItem.name`, `CreativeWork` names and headlines, `FAQPage` questions and answers, `Event.name`, `Place.name`, and `JobPosting.title`) when no DOM text masking or blocking (`maskTextFn`, `maskTextSelector`, `blockSelector`, or `maskTextClass`/`blockClass` elements) is active.
