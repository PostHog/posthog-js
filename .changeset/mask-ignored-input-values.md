---
'posthog-js': patch
'@posthog/browser': patch
'@posthog/browser-common': patch
'@posthog/types': patch
---

Session replay masks the value of `ph-ignore-input` fields in snapshots, and masks inputs whose `autocomplete` is a password or a one-time code. Snapshots mask the default value of a masked field that was cleared. The choice in a `ph-ignore-input` radio button, checkbox or select is left out of snapshots and input events, but clicks still show which one was used. Picking a radio button no longer records the values of blocked or ignored ones in its group. Masked fields, including those masked by default, no longer record their value in ARIA attributes, and a masked select without a `maskInputFn` always records five asterisks and leaves out its `selectedcontent`. The raw `srcdoc` attribute of an iframe and markup in a `data:` URL are no longer recorded, so a frame that the recorder cannot read replays empty
