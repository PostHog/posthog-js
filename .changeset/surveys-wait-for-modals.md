---
'@posthog/browser-common': patch
'posthog-js': patch
---

Popover surveys no longer appear on top of an open modal dialog, where they could not be used. While a modal is open, Radix-based dialogs (shadcn/ui and others) turn off clicks on the rest of the page and most modal libraries keep keyboard focus inside the dialog, so the survey's close button did nothing and the survey came back on every page. Popover surveys now wait until the modal closes, and a survey that is already on screen when a modal opens stays clickable, so it can always be closed. Surveys shown with `displaySurvey()` still appear straight away.
