# Which session owns this event?

Two tabs can share a session. Each tab has its own window ID. A recording belongs to
one such pair. The most useful question when a tab wakes up is **what happened in
the other tab while this one was asleep?**

This is the browser contract for `posthog-js`. It builds on the
[SDK session manager](https://github.com/PostHog/sdk-specs/blob/main/openspec/specs/session-manager/spec.md).
All times below use the default timeouts. The examples assume storage is available
and shared by both tabs.

## How a session starts

The first event needs both IDs. A reload can resume both. A new tab can reuse the
stored session but needs its own window. An empty window ID alone is no reason
to start another session.

When the application supplies a bootstrap session ID, its UUIDv7 timestamp tells
us when that session started. A deferred bootstrap after reset takes precedence
over storage. Check it again when it is used. An ID more than a minute in the
future or more than 24 hours old cannot start the session.

## Which clock matters?

An interaction advances the session's last activity. The session start stays fixed.
An internal read-only check, such as one caused by a background DOM mutation, can
supply missing IDs and enforce the lifetime limit. It cannot extend a valid session
or rotate it for inactivity. An unload inspection is stricter still. It can only
return a valid pair of IDs that the tab already knows.

| Clock                           | At the limit             | Beyond the limit                                     |
| ------------------------------- | ------------------------ | ---------------------------------------------------- |
| Inactivity, normally 30 minutes | Continue                 | Check storage before starting a session for activity |
| Lifetime, 24 hours              | Continue if still active | Check storage even on a read-only check              |

The idle timer also checks storage. If a sibling kept the session active, the timer
rearms. It leaves adoption to the next event. If the session really expired, the
timer clears it and its registered properties. It never allocates replacement IDs.

## How tabs agree

```text
Monday 09:00    A starts S1. B opens the same site and shares S1.
Monday 09:05    B goes to sleep.
Tuesday 09:01   A starts S2 and saves it.
Tuesday 09:02   B wakes. Its cached copy of S1 is over 24 hours old.
```

B adopts S2, keeps its window ID and notifies listeners once. Starting S3 would
split one visit and overwrite A's work. B must check **S2's** age and activity
together. A recently active S2 that is itself over 24 hours old must still rotate.
A later start time attached to the _same_ expired ID cannot give it another day.

Even a tab that is closing has to check what it is about to write. Suppose A has
an unsaved click at 09:01:01, B saves activity at 09:01:10 and A closes at
09:01:11. A must leave B's later timestamp in storage. If B has replaced or
cleared the session, A must leave that change alone too.

## What listeners can rely on

| What changed                         | Session ID          | Window ID                 | What listeners see                  |
| ------------------------------------ | ------------------- | ------------------------- | ----------------------------------- |
| More activity in the same window     | Keep                | Keep                      | No notification                     |
| A new window joins a session         | Keep                | Create                    | Window change                       |
| Another tab already rotated          | Adopt               | Keep or create if missing | Cross-tab adoption                  |
| Timeout or lifetime limit            | Create              | Create                    | Expiry reason, possibly both limits |
| First use or first check after reset | Create or bootstrap | Create                    | Missing prior session               |

Commit both IDs before notifying listeners. The first callback on subscription can
report the current IDs without a change reason. That is an observation, not a new
visit. Previous-page context survives a reload within the session and ends when the
session changes. Reset clears the old identity immediately. A later session must
never link the two identities.

## Following the rules in code

[Session rules](src/session-lifecycle.ts) answer two questions. `needsStorageRefresh`
asks whether another tab might have changed the answer. `resolveSession` chooses
**continue**, **adopt** or **start** from the timestamps and IDs alone.
[SessionIdManager](src/sessionid.ts) supplies the time, reads storage, allocates
missing IDs and publishes changes. The [examples](src/__tests__/session-lifecycle.test.ts)
run without a browser, storage or timers.

The [session tests](src/__tests__/sessionid.test.ts) exercise the time boundaries and
bootstrap. The [two-tab tests](src/__tests__/cross-tab-persistence.test.ts) use real
storage with immediate and debounced writes. The [browser scenarios](playwright/mocked/session-rotation/sdk.spec.ts)
cover reloads, callbacks and pageviews.
