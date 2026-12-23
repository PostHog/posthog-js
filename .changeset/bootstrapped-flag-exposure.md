---
'posthog-js': patch
'@posthog/browser-common': patch
---

Send `$experiment_exposure` for a bootstrapped config version 2 flag that the page read before flags loaded, once a `/flags` response confirms the value. Before, the exposure was sent only when the page read the flag again after the response. A config version 2 read that is held until the visitor opts in is no longer reported when the number or object value of the flag changed in the meantime.
