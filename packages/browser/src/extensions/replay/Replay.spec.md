# Replay

Session replay in the browser SDK: decides when to record, runs the rrweb recorder from the lazy-loaded bundle, and buffers and sends the recording.

## entrances

- rrweb recorder events: the rrweb recorder hands replay the visitor's page changes, inputs and network requests
  handler: LazyLoadedSessionRecording in external/lazy-loaded-session-recorder.ts
  trust: visitor
- host app activity marks: the host app calls posthog.markUserActivity to say the visitor is engaged without DOM input, such as by voice
  handler: PostHog in packages/browser/src/posthog-core.ts
  trust: host-app

## invariants

- an idle rotation sends no recording before interaction: When the session rotates after inactivity, replay holds the new session's recording. The flush timer does not send it while the visitor has not interacted.
  over: replay data buffered in a recording epoch that began with an idle-timeout rotation
  via: does not flush a rotation-born session on the timer without interaction
  because: an idle tab left open must not ship recordings nobody watched; sdk-specs session-replay-ingestion-controls, Requirement: Interaction hold for unconfirmed-activity recording epochs
  crossing: visitor -> egress
  entrances: rrweb recorder events
  kinds: output
  checklist: destination-confinement dismissed: this is about whether a recording leaves, not where it goes; the host app sets api_host
  checklist: redaction declared as replay redacts network bodies that may hold a password by default
  checklist: commit-ordered-effects dismissed: no transaction comes before the send; the hold is read at each flush
  checklist: circuit-breaker-policy dismissed: the hold depends on visitor activity, not on send failures
  checklist: declared-target-coverage dismissed: recordings go to one destination; there is no fan-out
- an activity mark on a hidden page changes nothing: When the host app calls markUserActivity while the page is hidden, the call neither checks the session nor adds a marker, so it cannot rotate the session or wake replay.
  over: every markUserActivity call made while document.visibilityState is hidden
  via: does nothing on a hidden page
  because: a background tab whose app keeps reporting activity must not ship recordings nobody watched, and a session check there can rotate the session into a recording with no interaction hold
  crossing: host-app -> egress
  entrances: host app activity marks
  refuted: removed the hidden-page return in markUserActivity -> does nothing on a hidden page failed because the call kept the session alive (2026-12-07)
  kinds: output
  checklist: destination-confinement dismissed: this is about whether a hidden tab's call affects a recording at all, not where the recording goes
  checklist: redaction dismissed: the call is ignored, so its reason never reaches a recording
  checklist: commit-ordered-effects dismissed: the visibility check runs before any write
  checklist: circuit-breaker-policy dismissed: the rule depends on page visibility, not on send failures
  checklist: declared-target-coverage dismissed: recordings go to one destination; there is no fan-out
- activity marks are throttled to one a second: markUserActivity ignores a call that comes less than a second after the last one it acted on.
  over: every markUserActivity call on a visible page while capturing is on
  via: ignores calls less than a second apart
  because: any script on the page can call markUserActivity in a loop, and each call it acts on writes to the session and the recording
  crossing: host-app -> sdk-state
  entrances: host app activity marks
  refuted: removed the one-second check in markUserActivity -> ignores calls less than a second apart failed because every call added a marker (2026-12-07)
  kinds: output
  checklist: destination-confinement dismissed: the throttle limits how often a call acts, not where a recording goes
  checklist: redaction dismissed: the reason is cut to 100 characters and documented as unmasked; the throttle does not touch it
  checklist: commit-ordered-effects dismissed: the throttle check runs before any write
  checklist: circuit-breaker-policy dismissed: the throttle depends on call timing, not on send failures
  checklist: declared-target-coverage dismissed: recordings go to one destination; there is no fan-out
- replay redacts network bodies that may hold a password by default: With no custom network masking callback, replay replaces any request or response body that may contain a password with a redaction notice.
  over: network request and response bodies replay records when the host app sets no maskCapturedNetworkRequestFn
  via: should redact password when no masking config is set
  because: a visitor's password must never reach a recording; sdk-specs session-replay-privacy, Scenario: Default body scrubbing runs without a custom callback
  crossing: visitor -> egress
  entrances: rrweb recorder events
  kinds: output, credential
  checklist: capability-authorization dismissed: replay authorizes nothing with the body; it only must not copy it
  checklist: revalidated-permission dismissed: no deferred work acts with the visitor's permission
  checklist: destination-confinement dismissed: the rule is that the body never leaves, whatever the destination
  checklist: message-authenticity dismissed: no signed message is accepted here
  checklist: encrypted-storage dismissed: replay keeps network bodies only in memory, so there is nothing to encrypt
  checklist: key-rotation-compatibility dismissed: no keys are involved
  checklist: redaction declared as replay redacts network bodies that may hold a password by default
  checklist: separation-of-duties dismissed: no approval roles are involved
  checklist: commit-ordered-effects dismissed: no transaction comes before the send
  checklist: circuit-breaker-policy dismissed: nothing here suppresses sends based on failures
  checklist: declared-target-coverage dismissed: recordings go to one destination; there is no fan-out
