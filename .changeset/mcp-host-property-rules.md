---
'@posthog/mcp': minor
---

`eventProperties` and `resultProperties` follow one set of rules. Both ignore keys the SDK owns: any starting with `$mcp_` or `$exception_`, and `$session_id`, `$set`, `$groups`, `$process_person_profile`, `$debug_images`, `$cymbal_errors`. This changes what an `eventProperties` caller can set: it could replace `$mcp_*` properties, `$session_id` and `$set`, and its `$process_person_profile` chose person processing. Set person properties and groups through `identify` now, person processing through `eventOptions`, and change the rest in `beforeSend`. A return that is not a key-value object (an array, a string) is logged and adds nothing, where it used to become numbered keys. Values get the credential redaction and size limits `$mcp_response` gets, whatever `captureParameters`, `captureResponses` and `captureErrorMessages` say.
