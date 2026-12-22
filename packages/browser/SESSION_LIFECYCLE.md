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

## When replay goes idle

Both browser recorders have a shorter clock, normally five minutes. A recording
can go idle while the analytics session is still active. A DOM change can reveal
that the user went idle, but it cannot count as the user coming back.

```text
09:00    Last click in S1. The laptop sleeps.
09:05    Recording idle threshold passes. No JavaScript runs.
09:40    An analytics capture wakes the page and starts S2.
09:41    The user clicks.
```

At 09:40 the recorder discovers the gap. The idle marker belongs to S1 at 09:05.
If the user reset their identity during the gap, omit the marker. Start S2 with
a full snapshot and hold its data. The 09:41 click releases it. If the click
itself woke the page, it should release the new recording on the same turn.

## What survives a rotation?

[`rotateRecording`](../browser-common/src/replay/recording-lifecycle.ts) reads
the current recording and the incoming IDs. It returns the work in order.
For the sleeping tab above, both recorders follow the same sequence.

1. Emit `$session_ending` for S1 with the time of its last interaction.
2. Mark S1 idle. Backdate its marker to the idle threshold.
3. Restart recording. Flush eligible S1 data under its own sampling decision
   and hold. Clear S1 overrides. Install the S2 hold **before** starting rrweb.
4. Emit `$session_id_change` and `$session_starting` only if S2 actually started.

A stop or opt-out during the flush cancels the restart. A nested reset can
start S3 while S2 is starting. In either case, drop the remaining S2 effects.
The first snapshot can arrive synchronously and fill the buffer or release
the hold. Never reapply the hold after startup.

Only expiry links the two sessions. A sibling adoption skips the ending and
starting markers. Reset also skips the idle marker. Reset already flushed
eligible data before the identity changed, so discard any old work that
arrives during teardown.

## When can data leave the tab?

A recording can be running while its data is held. Consent, sampling, triggers,
URL blocking and minimum duration still apply after release.

| How recording started                             | Before interaction     | On clean unload                  |
| ------------------------------------------------- | ---------------------- | -------------------------------- |
| Fresh visit, no activity yet                      | Hold from the start    | A visible passive visit can ship |
| Session changed while idle or activity is unknown | Hold from the rotation | Discard unconfirmed data         |
| User is active, or only the window changed        | No new hold            | Apply ordinary delivery rules    |

An interaction, a matching event trigger or an explicit override can release a
hold. A URL or feature flag match alone is not evidence of user activity.
At the buffer limit keep the beginning, stop appending and take one recovery
snapshot on release. If the same interaction also wakes an idle recorder, that
one snapshot covers both gaps.

A stop may still be waiting on compression. Keep the hold until those events
have drained. A restart can reuse held data only for the same session, window
and compatible identity and privacy settings. Discard and opt-out must never
flush the data they are removing.

See the [replay ingestion contract](https://github.com/PostHog/sdk-specs/blob/main/openspec/specs/session-replay-ingestion-controls/spec.md),
the [recorder tests](src/__tests__/extensions/replay/lazy-sessionrecording.test.ts),
[compression tests](src/__tests__/extensions/replay/lazy-sessionrecording-compression.test.ts)
and [browser-next timing tests](../browser-next/tests/session-recording-timing.spec.ts).

Both recorders use the [recording rules](../browser-common/src/replay/recording-lifecycle.ts).
The [examples](../browser-common/tests/recording-lifecycle.spec.ts) show how a single
interaction can close two gaps with one snapshot.
