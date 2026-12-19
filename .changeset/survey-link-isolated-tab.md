---
'@posthog/browser-common': patch
'posthog-js': patch
---

Open survey Link question destinations from a native link in a new tab without opener or referrer access.

The link is hidden in default session replay and excluded from generic click autocapture. Survey responses still count clicks, Enter and middle-button activations. Browser context-menu actions and long presses can open the link without sending a survey response.
