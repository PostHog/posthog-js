# Session replay

## Session replay

### `posthog.startSessionRecording`

```ts
startSessionRecording(override?:
  | true
  | {
  event_trigger?: true;
  linked_flag?: boolean;
  sampling?: boolean;
  url_trigger?: true;
}): void;
```

Turns session recording on and sets `disable_session_recording` to `false`.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `override?` | \| `true` \| \{ `event_trigger?`: `true`; `linked_flag?`: `boolean`; `sampling?`: `boolean`; `url_trigger?`: `true`; \} | optional boolean to override the default sampling behavior - ensures the next session recording to start will not be skipped by sampling or linked_flag config. `true` is shorthand for { sampling: true, linked_flag: true } |

#### Examples

```js
// Start and ignore controls
posthog.startSessionRecording(true)
```

```js
// Start and override specific controls
posthog.startSessionRecording({
  sampling: true,
  linked_flag: false,
  url_trigger: true,
})
```

### `posthog.stopSessionRecording`

```ts
stopSessionRecording(): void;
```

Turns session recording off and sets `disable_session_recording` to `true`.

#### Example

```js
// Stop session recording
posthog.stopSessionRecording()
```

### `posthog.sessionRecordingStarted`

```ts
sessionRecordingStarted(): boolean;
```

Returns whether session recording is currently running.

#### Returns

`boolean`

Whether session recording is currently running.

#### Example

```js
// Stop session recording if it's running
if (posthog.sessionRecordingStarted()) {
  posthog.stopSessionRecording()
}
```

### `posthog.get_session_replay_url`

```ts
get_session_replay_url(options?: object): string;
```

Returns the Replay url for the current session.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `options?` | \{ `timestampLookBack?`: `number`; `withTimestamp?`: `boolean`; \} | Options for the URL. |
| `options.timestampLookBack?` | `number` | How many seconds to look back for the timestamp. |
| `options.withTimestamp?` | `boolean` | Whether to include the timestamp in the URL. |

#### Returns

`string`

The URL for the current session replay, or an empty string if sessions are unavailable.

#### Examples

```js
// basic usage
posthog.get_session_replay_url()
```

```js
// timestamp
posthog.get_session_replay_url({ withTimestamp: true })
```

```js
// timestamp and lookback
posthog.get_session_replay_url({
  withTimestamp: true,
  timestampLookBack: 30 // look back 30 seconds
})
```

### `posthog.get_session_id`

```ts
get_session_id(): string;
```

Returns the current session_id.

#### Returns

`string`

The stored session ID for the current session. This may be an empty string if the client is not yet fully initialized.

#### Remarks

This should only be used for informative purposes.
Any actual internal use case for the session_id should be handled by the sessionManager.

### `posthog.onSessionId`

```ts
onSessionId(callback: SessionIdChangedCallback): () => void;
```

Register an event listener that runs whenever the session id or window id change.
If there is already a session id, the listener is called immediately in addition to being called on future changes.

Can be used, for example, to sync the PostHog session id with a backend session.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `callback` | `SessionIdChangedCallback` | Called once a session ID is present or when it or the window ID changes. |

#### Returns

Unsubscribe function.

() => `void`

#### Example

```js
posthog.onSessionId(function(sessionId, windowId) { // do something })
```

### `posthog.markUserActivity`

```ts
markUserActivity(reason?: string): void;
```

Tells PostHog the user is active when they interact without using the page, for example by voice.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `reason?` | `string` | optional label shown on the recording timeline: up to 64 letters, digits, `_`, `.` or `-`. Any other value is dropped. Replay masking does not apply to it, and the format check cannot tell a label from a name or a number, so pass a fixed label such as `voice_turn`, never what the user said or who they are. |

#### Remarks

Sessions and session replay only count clicks, key presses, scrolls, and touches as activity.
Call this when your app knows the user is engaged without that input, such as while they speak to a voice agent.
While the page is visible, it keeps the session from timing out, and while session replay records, it also wakes
an idle recording and counts toward the recording's active time. Calls on a page that is not visible and calls
less than a second apart are ignored.
Activity ends about 5 seconds after the last call, so call it repeatedly while the engagement lasts, for example
from events that fire while someone speaks. Calls up to 5 seconds apart count as one continuous active stretch.
Call it for the conversation, not for background data updates, or a page left open keeps recording.

#### Example

```js
// partial transcripts arrive several times a second while the user speaks
speechToText.on('partial_transcript', () => posthog.markUserActivity('user_speech'))
// audio chunks arrive while the agent replies
voiceAgent.on('audio_chunk', () => posthog.markUserActivity('agent_speech'))
```
