# SDK utils

## SDK utils

### `sampleByDistinctId`

```ts
function sampleByDistinctId(percent: number): BeforeSendFn;
```

Return a `before_send` hook that samples by distinct ID.
A given ID sends either all its events or none. A rate of 0.5 keeps roughly
half of distinct IDs, not half of each ID's events.

Import it from `posthog-js/customizations` and pass it to `before_send`.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `percent` | `number` | Fraction of IDs to keep, from 0 (none) to 1 (all). |

#### Returns

`BeforeSendFn`

#### Example

```ts
import { sampleByDistinctId } from 'posthog-js/customizations'

posthog.init('<ph_project_token>', { before_send: sampleByDistinctId(0.4) })
```

### `sampleBySessionId`

```ts
function sampleBySessionId(percent: number): BeforeSendFn;
```

Return a `before_send` hook that samples by session ID.
A given session sends either all its events or none. A rate of 0.5 keeps
roughly half of sessions, not half of each session's events.

Import it from `posthog-js/customizations` and pass it to `before_send`.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `percent` | `number` | Fraction of sessions to keep, from 0 (none) to 1 (all). |

#### Returns

`BeforeSendFn`

#### Example

```ts
import { sampleBySessionId } from 'posthog-js/customizations'

posthog.init('<ph_project_token>', { before_send: sampleBySessionId(0.25) })
```

### `sampleByEvent`

```ts
function sampleByEvent(eventNames: string[], percent: number): BeforeSendFn;
```

Return a `before_send` hook that samples events with the listed names.
Other events are kept. Sampling applies to individual events.

Import it from `posthog-js/customizations` and pass it to `before_send`.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `eventNames` | `string`[] | Event names to sample. |
| `percent` | `number` | Fraction of matching events to keep, from 0 (none) to 1 (all). |

#### Returns

`BeforeSendFn`

### `posthog.on`

```ts
on(event: "eventCaptured" | "featureFlagsReloading", cb: (...args: any[]) => void): () => void;
```

Exposes a set of events that PostHog will emit.
e.g. `eventCaptured` is emitted immediately before trying to send an event

Unlike `onFeatureFlags` and `onSessionId` these are not called when the
listener is registered, the first callback will be the next event
_after_ registering a listener

Available events:
- `eventCaptured`: Emitted immediately before trying to send an event
- `featureFlagsReloading`: Emitted when feature flags are being reloaded (e.g. after `identify()`, `group()`, or `reloadFeatureFlags()`)

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `event` | `"eventCaptured"` \| `"featureFlagsReloading"` | The event to listen for. |
| `cb` | (...`args`: `any`[]) => `void` | The callback function to call when the event is emitted. |

#### Returns

A function that can be called to unsubscribe the listener.

() => `void`

#### Examples

```js
posthog.on('eventCaptured', (event) => {
  console.log(event)
})
```

```js
// Track when feature flags are reloading to show a loading state
posthog.on('featureFlagsReloading', () => {
  console.log('Feature flags are being reloaded...')
})
```

### `posthog.getEarlyAccessFeatures`

```ts
getEarlyAccessFeatures(
   callback: EarlyAccessFeatureCallback,
   force_reload?: boolean,
   stages?: EarlyAccessFeatureStage[]
): void;
```

Get the list of early access features. To check enrollment status, use `isFeatureEnabled`. [Learn more in the docs](https://posthog.com/docs/feature-flags/early-access-feature-management.md#option-2-custom-implementation)

#### Parameters

| Parameter | Type | Default value | Description |
| ------ | ------ | ------ | ------ |
| `callback` | `EarlyAccessFeatureCallback` | `undefined` | The callback function will be called when the early access features are loaded. |
| `force_reload?` | `boolean` | `false` | Whether to force a reload of the early access features. |
| `stages?` | `EarlyAccessFeatureStage`[] | `undefined` | The stages of the early access features to load. |

#### Example

```js
posthog.getEarlyAccessFeatures((features) => {
    const betaFeatures = features.filter((feature) => feature.stage === 'beta')
    console.log(betaFeatures)
}, true, ['concept', 'beta'])
```

### `posthog.updateEarlyAccessFeatureEnrollment`

```ts
updateEarlyAccessFeatureEnrollment(
   key: string,
   isEnrolled: boolean,
   stage?: string
): void;
```

Opt the user in or out of an early access feature. [Learn more in the docs](https://posthog.com/docs/feature-flags/early-access-feature-management.md#option-2-custom-implementation)

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | The key of the feature flag to update. |
| `isEnrolled` | `boolean` | Whether the user is enrolled in the feature. |
| `stage?` | `string` | The stage of the feature flag to update. |

#### Example

```js
// Opt in to an early access feature
posthog.updateEarlyAccessFeatureEnrollment('beta-feature', true)

// Opt out
posthog.updateEarlyAccessFeatureEnrollment('beta-feature', false)
```

### `posthog.loadToolbar`

```ts
loadToolbar(params: ToolbarParams): boolean;
```

Returns whether the [toolbar](https://posthog.com/docs/toolbar.md) loaded.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `params` | `ToolbarParams` | Toolbar parameters. |

#### Returns

`boolean`

Whether the toolbar loaded.

### `posthog.getPageViewId`

```ts
getPageViewId(): string | undefined;
```

Returns the current page view ID.

#### Returns

`string` \| `undefined`

The current page view ID, or undefined if no page view has been captured.

### `posthog.flagsEndpointWasHit`

```ts
get flagsEndpointWasHit(): boolean;
```

Whether feature flags have been initialized for this instance.

#### Remarks

Despite the name, this is a proxy for processed feature flag values. It may be true for
bootstrapped flags before a network request completes.

#### Returns

`boolean`

True once the SDK has processed feature flag values.

### `posthog.version`

```ts
version: string;
```

The library version.

### `obscurePath`

```ts
function obscurePath(url: URL, options?: object): URL;
```

Randomize the pathname for a proxy that decodes this format. The host is public,
so this provides no confidentiality or authentication. The proxy must forward
the query string separately. Static assets keep their cache keys by default.

Direct calls use fresh nonces. SDK routes stay stable within a page for batching
and rotate on reload, including replay. The SDK leaves Conversations widget paths
unchanged. Older recorders with a different proxy mount may still capture signed
widget requests. Upgrade all recorders on the page.

Strip the proxy mount and base64url-decode the unpadded segment. The first eight
bytes are the nonce. XOR the remainder with consecutive SHA-256 blocks over the
nonce, UTF-8 protocol + "//" + hostname (no port), and a one-byte counter from zero.
Require four trailing zero bytes, remove them and decode the UTF-8 pathname.
Reject non-absolute and double-slash paths and verify the resolved origin before
forwarding. Paths over 8,188 bytes and unsupported runtimes pass through unchanged.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `url` | `URL` | Absolute request URL. The returned copy preserves query and fragment. |
| `options?` | \{ `obscureStatic?`: `boolean`; \} | Optional path rewriting settings. |
| `options.obscureStatic?` | `boolean` | Include static assets. Defaults to false. |

#### Returns

`URL`

#### Example

```ts
import { obscurePath } from 'posthog-js/customizations'
posthog.init(token, { api_host: 'https://proxy.example.com', ui_host: 'https://us.posthog.com', rewriteRequestPath: obscurePath })
```
