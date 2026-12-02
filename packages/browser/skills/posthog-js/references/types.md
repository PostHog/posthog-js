# SDK types

## Types

### `ApiResponse`

A minimal response from Client.sendRequest.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-error"></a> `error?` | `unknown` | The transport error when the request failed before receiving an HTTP response. |
| <a id="property-json"></a> `json?` | `unknown` | The response body parsed as JSON when available. |
| <a id="property-statuscode"></a> `statusCode` | `number` | The HTTP status code returned by the transport, or a client-defined best-effort status for sendBeacon sends. |
| <a id="property-text"></a> `text?` | `string` | The response body as text when available. |

### `CapturedEventInfo`

A captured event, as observed by `onEvent`.

#### Properties

| Property | Modifier | Type | Description |
| ------ | ------ | ------ | ------ |
| <a id="property-event"></a> `event` | `readonly` | `string` | The finalized captured event name. |
| <a id="property-properties"></a> `properties` | `readonly` | `object` | The final event properties after client defaults and dynamic properties are applied. |

### `CaptureMetricOptions`

Options accepted by `posthog.metrics.count/gauge/histogram`.

#### Extended by

- `HistogramOptions`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-attributes-1"></a> `attributes?` | `MetricAttributes` | Low-cardinality dimensions to filter and group by (e.g. route, plan, region). Each distinct combination is its own series. |
| <a id="property-unit"></a> `unit?` | `string` | Unit of the value (e.g. 'ms', 'byte'). Displayed in the Metrics UI and part of the series identity — the same name with two units is two series. |

### `CaptureOptions`

Per-call capture overrides, mirroring the client's public capture options.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-delivery"></a> `delivery?` | `"immediate"` \| `"unload"` | Start delivering this event now instead of waiting for a batch. `immediate` keeps the host's normal transport, retries and queue; `unload` uses best-effort unload-safe delivery. A host that cannot honor the mode delivers the event normally. |
| <a id="property-set"></a> `set?` | `Record`\<`string`, `unknown`\> | Person properties to set, emitted as `$set`. |
| <a id="property-setonce"></a> `setOnce?` | `Record`\<`string`, `unknown`\> | Person properties to set if unset, emitted as `$set_once`. |
| <a id="property-timestamp"></a> `timestamp?` | `Date` | Override the event timestamp sent to PostHog. UTC is preferred; non-UTC input is converted to UTC. |
| <a id="property-uuid"></a> `uuid?` | `string` | Override the event UUID used for de-duplication. |

### `Client`

The host SDK surface handed to an extension in `setup`. A conforming host
provides it as an adapter over its own analytics, transport, persistence,
event, and remote-config internals.

#### Properties

| Property | Modifier | Type | Description |
| ------ | ------ | ------ | ------ |
| <a id="property-anonymousid"></a> `anonymousId` | `readonly` | `string` | The anonymous device id carried across identify calls. |
| <a id="property-cancapture"></a> `canCapture` | `readonly` | `boolean` | Whether the host currently permits data capture. |
| <a id="property-deviceid"></a> `deviceId` | `readonly` | `string` \| `undefined` | The actual persisted device id, absent in cookieless contexts. |
| <a id="property-distinctid"></a> `distinctId` | `readonly` | `string` | The id events are currently attributed to. |
| <a id="property-groups"></a> `groups` | `readonly` | `object` | Active group memberships attached to events as `$groups`. |
| <a id="property-initialpersonproperties"></a> `initialPersonProperties` | `readonly` | `object` | Initial person properties used for feature evaluation. |
| <a id="property-isoptedout"></a> `isOptedOut` | `readonly` | `boolean` | Effective consent opt-out state. Cookieless capture may still be permitted while opted out. |
| <a id="property-isratelimited"></a> `isRateLimited?` | `readonly` | `boolean` | Whether the client rate limit drops an event captured now. Reading it must not use a token. |
| <a id="property-kv"></a> `kv` | `readonly` | `KeyValueStore` | Initializable, synchronously buffered key-value storage backed by the host client's persistence. |
| <a id="property-library"></a> `library` | `readonly` | `object` | Live host SDK metadata. |
| `library.name` | `readonly` | `string` | - |
| `library.version` | `readonly` | `string` | - |
| <a id="property-logger"></a> `logger` | `readonly` | `Logger` | Logger that follows the host client's debug/noise policy. |
| <a id="property-onevent"></a> `onEvent` | `readonly` | `Listener`\<`CapturedEventInfo`\> | Fires for every captured event through a deeply readonly view. |
| <a id="property-onremoteconfig"></a> `onRemoteConfig` | `readonly` | `Listener`\<\{ `config`: \{ `analytics?`: \{ `endpoint?`: `string`; \}; `autocapture_opt_out?`: `boolean`; `autocaptureExceptions?`: `boolean` \| \{ `endpoint?`: `string`; \}; `captureDeadClicks?`: `boolean`; `capturePerformance?`: `boolean` \| \{ `__preview_web_vitals_soft_navs?`: `boolean`; `__web_vitals_max_value?`: `number`; `network_timing?`: `boolean`; `web_vitals?`: `boolean`; `web_vitals_allowed_metrics?`: readonly `SupportedWebVitalsMetrics`[]; `web_vitals_attribution?`: `boolean` \| readonly `SupportedWebVitalsMetrics`[]; `web_vitals_delayed_flush_ms?`: `number`; \}; `conversations?`: `boolean` \| \{ `collectName?`: `boolean`; `color?`: `string`; `domains?`: readonly `string`[]; `enabled`: `boolean`; `greetingText?`: `string`; `identificationFormDescription?`: `string`; `identificationFormTitle?`: `string`; `placeholderText?`: `string`; `requireEmail?`: `boolean`; `token`: `string`; `widgetEnabled?`: `boolean`; `widgetPosition?`: `WidgetPosition`; \}; `defaultIdentifiedOnly?`: `boolean`; `editorParams?`: \{ `actionId?`: `number`; `dataAttributes?`: readonly `string`[]; `distinctId?`: `string`; `featureFlags?`: \{\[`key`: `string`\]: `string` \| `boolean`; \}; `instrument?`: `boolean`; `source?`: `ToolbarSource`; `temporaryToken?`: `string`; `token?`: `string`; `toolbarVersion?`: `"toolbar"`; `userEmail?`: `string`; `userIntent?`: `ToolbarUserIntent`; \}; `elementsChainAsString?`: `boolean`; `errorTracking?`: \{ `autocaptureExceptions?`: `boolean`; `captureExtensionExceptions?`: `boolean`; `suppressionRules?`: readonly `object`[]; \}; `hasFeatureFlags?`: `boolean`; `heatmaps?`: `boolean` \| \{ `captureMode?`: `"all"` \| `"url_allowlist"`; `urlAllowlist?`: readonly `string`[]; `urlAllowlistEnforced?`: `boolean`; \}; `isAuthenticated`: `boolean`; `logs?`: \{ `captureConsoleLogs?`: `boolean`; \}; `productTours?`: `boolean`; `sessionRecording?`: `false` \| \{ `canvasFps?`: `number` \| `null`; `canvasQuality?`: `string` \| `null`; `consoleLogRecordingEnabled?`: `boolean`; `endpoint?`: `string`; `eventTriggers?`: readonly `string`[]; `linkedFlag?`: `string` \| \{ `flag`: `string`; `variant`: `string`; \} \| `null`; `masking?`: \{ `blockSelector?`: `string` \| `null`; `maskAllElementAttributes?`: `boolean`; `maskAllInputs?`: `boolean`; `maskTextSelector?`: `string` \| `null`; \}; `minimumDurationMilliseconds?`: `number`; `networkPayloadCapture?`: \{ `recordBody?`: `boolean` \| readonly `string`[] \| \{ `request`: ... \| ... \| ...; `response`: ... \| ... \| ...; \}; `recordHeaders?`: `boolean` \| \{ `request`: `boolean`; `response`: `boolean`; \}; \}; `recordCanvas?`: `boolean` \| `null`; `sampleRate?`: `string` \| `null`; `scriptConfig?`: \{ `script?`: `string`; \}; `triggerGroups?`: readonly `object`[]; `triggerMatchType?`: `"all"` \| `"any"`; `urlBlocklist?`: readonly `object`[]; `urlTriggers?`: readonly `object`[]; `version?`: `1` \| `2`; \}; `siteApps`: readonly `object`[]; `supportedCompression`: readonly `Compression`[]; `surveys?`: `boolean` \| readonly `object`[]; `toolbarParams`: \{ `actionId?`: `number`; `dataAttributes?`: readonly `string`[]; `distinctId?`: `string`; `featureFlags?`: \{\[`key`: `string`\]: `string` \| `boolean`; \}; `instrument?`: `boolean`; `source?`: `ToolbarSource`; `temporaryToken?`: `string`; `token?`: `string`; `toolbarVersion?`: `"toolbar"`; `userEmail?`: `string`; `userIntent?`: `ToolbarUserIntent`; \}; `toolbarVersion`: `"toolbar"`; \}; `ok`: `true`; \} \| \{ `ok`: `false`; \}\> | Replays the latest available remote-config outcome and fires subsequent outcomes when the host makes them available. |
| <a id="property-onsession"></a> `onSession` | `readonly` | `Listener`\<`string`\> | Observes session IDs through the host's session notifications, without creating a session. May replay an existing session on subscription. |
| <a id="property-projecttoken"></a> `projectToken` | `readonly` | `string` | Public project token used to authenticate endpoint-specific requests. |
| <a id="property-session"></a> `session` | `readonly` | `SessionContext` \| `undefined` | The current session, if one exists. Reading it need not create one. |

#### Methods

##### capture()

> **capture**(`event`, `properties?`, `options?`): `boolean`

Synchronously admits an analytics event to the client's normal pipeline.
Returns `false` when the client rate limit dropped the event, so the caller can send it again later.
An event that is dropped for another reason, for example by `before_send`, returns `true`.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `event` | `string` |
| `properties?` | `Properties` \| `null` |
| `options?` | `CaptureOptions` |

###### Returns

`boolean`

##### getExtension()

###### Call Signature

> **getExtension**\<`T`\>(`token`): `T` \| `undefined`

Returns the extension registered under a typed stable name, or `undefined` when it is not installed.

###### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-t-4"></a> `T` *extends* `Extension`\<`Client`\> |

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `token` | `ExtensionToken`\<`T`\> |

###### Returns

`T` \| `undefined`

###### Call Signature

> **getExtension**\<`T`\>(`name`): `T` \| `undefined`

Returns the extension registered under a stable name, or `undefined` when it is not installed.

###### Type Parameters

| Type Parameter | Default type |
| ------ | ------ |
| <a id="type-parameter-t-5"></a> `T` *extends* `Extension`\<`Client`\> | `Extension`\<`Client`\> |

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |

###### Returns

`T` \| `undefined`

##### registerDynamicEventProperties()

> **registerDynamicEventProperties**(`producer`): `Disposable`

Registers a synchronous producer of properties merged into every captured event.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `producer` | () => `Record`\<`string`, `unknown`\> |

###### Returns

`Disposable`

##### sendRequest()

> **sendRequest**(`path`, `init?`): `Promise`\<`ApiResponse`\>

Sends a request through the host SDK's transport.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `path` | `string` |
| `init?` | `SendRequestInit` |

###### Returns

`Promise`\<`ApiResponse`\>

### `ConversationsTraits`

User traits to send with messages

#### Indexable

> \[`key`: `string`\]: `string` \| `number` \| `boolean` \| `null` \| `undefined`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-email"></a> `email?` | `string` \| `null` |
| <a id="property-name"></a> `name?` | `string` \| `null` |

### `ConversationsUnavailableReason`

> **ConversationsUnavailableReason** = `"disabled_by_config"` \| `"consent_opted_out"` \| `"disabled_for_toolbar"` \| `"remote_config_pending"` \| `"remote_config_failed"` \| `"disabled_in_project"` \| `"missing_token"` \| `"extensions_unavailable"` \| `"load_failed"` \| `"initializing"` \| `"not_loaded"`

### `ConversationsWidgetState`

> **ConversationsWidgetState** = `"open"` \| `"closed"`

Visual state of the conversations widget

### `DisplaySurveyInlineOptions`

- `DisplaySurveyOptionsBase`

#### Properties

| Property | Type | Description | Overrides | Inherited from |
| ------ | ------ | ------ | ------ | ------ |
| <a id="property-displaytype"></a> `displayType` | `"inline"` | How the survey should be displayed. **Default** `DisplaySurveyType.Popover` | `DisplaySurveyOptionsBase`.`displayType` | - |
| <a id="property-ignoreconditions"></a> `ignoreConditions` | `boolean` | Whether to bypass the survey's targeting and display conditions. **Default** `false` | - | `DisplaySurveyOptionsBase`.`ignoreConditions` |
| <a id="property-ignoredelay"></a> `ignoreDelay` | `boolean` | Whether to bypass the survey's configured popup delay. **Default** `false` | - | `DisplaySurveyOptionsBase`.`ignoreDelay` |
| <a id="property-initialresponses"></a> `initialResponses?` | `Record`\<`number`, `SurveyResponseValue`\> | Pre-filled responses by question index (0-based). Only supported for popover surveys. | - | `DisplaySurveyOptionsBase`.`initialResponses` |
| <a id="property-properties-1"></a> `properties?` | `Properties` | Additional properties to include in all survey events (shown, sent, dismissed). | - | `DisplaySurveyOptionsBase`.`properties` |
| <a id="property-selector"></a> `selector` | `string` | CSS selector for the element where the inline survey should render. | - | - |

### `DisplaySurveyOptions`

> **DisplaySurveyOptions** = `DisplaySurveyPopoverOptions` \| `DisplaySurveyInlineOptions`

Options for `posthog.displaySurvey()`.

### `DisplaySurveyOptionsBase`

- `DisplaySurveyPopoverOptions`
- `DisplaySurveyInlineOptions`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-displaytype-1"></a> `displayType` | `DisplaySurveyType` | How the survey should be displayed. **Default** `DisplaySurveyType.Popover` |
| <a id="property-ignoreconditions-1"></a> `ignoreConditions` | `boolean` | Whether to bypass the survey's targeting and display conditions. **Default** `false` |
| <a id="property-ignoredelay-1"></a> `ignoreDelay` | `boolean` | Whether to bypass the survey's configured popup delay. **Default** `false` |
| <a id="property-initialresponses-1"></a> `initialResponses?` | `Record`\<`number`, `SurveyResponseValue`\> | Pre-filled responses by question index (0-based). Only supported for popover surveys. |
| <a id="property-properties-2"></a> `properties?` | `Properties` | Additional properties to include in all survey events (shown, sent, dismissed). |

### `DisplaySurveyPopoverOptions`

Options for displaying a survey as a popover.

#### Extends

- `DisplaySurveyOptionsBase`

#### Properties

| Property | Type | Description | Overrides | Inherited from |
| ------ | ------ | ------ | ------ | ------ |
| <a id="property-displaytype"></a> `displayType` | `"popover"` | How the survey should be displayed. **Default** `DisplaySurveyType.Popover` | `DisplaySurveyOptionsBase`.`displayType` | - |
| <a id="property-ignoreconditions"></a> `ignoreConditions` | `boolean` | Whether to bypass the survey's targeting and display conditions. **Default** `false` | - | `DisplaySurveyOptionsBase`.`ignoreConditions` |
| <a id="property-ignoredelay"></a> `ignoreDelay` | `boolean` | Whether to bypass the survey's configured popup delay. **Default** `false` | - | `DisplaySurveyOptionsBase`.`ignoreDelay` |
| <a id="property-initialresponses"></a> `initialResponses?` | `Record`\<`number`, `SurveyResponseValue`\> | Pre-filled responses by question index (0-based). Only supported for popover surveys. | - | `DisplaySurveyOptionsBase`.`initialResponses` |
| <a id="property-position"></a> `position?` | `SurveyPosition` | Override the survey's configured position. | - | - |
| <a id="property-properties-2"></a> `properties?` | `Properties` | Additional properties to include in all survey events (shown, sent, dismissed). | - | `DisplaySurveyOptionsBase`.`properties` |
| <a id="property-selector-1"></a> `selector?` | `string` | CSS selector for the element to position the survey next to (when position is NextToTrigger). | - | - |
| <a id="property-skipshownevent"></a> `skipShownEvent?` | `boolean` | When true, `survey shown` events will not be emitted automatically. | - | - |

### `DisplaySurveyType`

> **DisplaySurveyType** = *typeof* `DisplaySurveyType`\[keyof *typeof* `DisplaySurveyType`\]

### `Disposable`

A resource handle with idempotent, best-effort cleanup.

#### Methods

##### dispose()

> **dispose**(): `void`

Release resources owned by this object.

###### Returns

`void`

### `EarlyAccessFeatureResponse`

| Property | Type |
| ------ | ------ |
| <a id="property-earlyaccessfeatures"></a> `earlyAccessFeatures` | `EarlyAccessFeature`[] |

### `ErrorEventArgs`

> **ErrorEventArgs** = \[`event`: `string` \| `Event`, `source?`: `string` \| `undefined`, `lineno?`: `number` \| `undefined`, `colno?`: `number` \| `undefined`, `error?`: `Error` \| `undefined`\]

### `EvaluationReason`

> **EvaluationReason** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="code"></a> `code` | `string` |
| <a id="condition_index"></a> `condition_index` | `number` \| `undefined` |
| <a id="description"></a> `description` | `string` \| `undefined` |

### `EventHandler`

> **EventHandler** = (`event`) => `boolean` \| `void`

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `event` | `Event` |

#### Returns

`boolean` \| `void`

### `Extension`

A shared browser extension. The client calls `setup(client)` once to start it
and optional `dispose()` once for final best-effort resource cleanup.
Everything an extension consumes flows through its host, Client by default.

`setup` may be async so an extension can read async KV state or remote config
before it is ready. Async extensions must guard work after each `await` so
cleanup cannot be followed by late listener, timer, or patch installation.
The disposables an extension creates in setup are its own to release.

An extension that exposes app-facing controls extends `Extension` with named
methods that share its state, e.g.:

```ts
interface SessionReplayExtension extends Extension {
    startRecording(): void
    stopRecording(): void
    isActive(): boolean
}
```

#### Type Parameters

| Type Parameter | Default type |
| ------ | ------ |
| <a id="type-parameter-host"></a> `Host` | `Client` |

#### Properties

| Property | Modifier | Type | Description |
| ------ | ------ | ------ | ------ |
| <a id="property-bindings"></a> `bindings?` | `readonly` | `Readonly`\<`Record`\<`string`, `Extension`\<`Client`\>\>\> | Additional lookup targets whose lifecycle belongs to this extension. |
| <a id="property-name-2"></a> `name` | `readonly` | `string` | Stable extension name used for diagnostics and de-duplication within a client instance. |

#### Methods

##### dispose()?

> `optional` **dispose**(): `void`

Release final resources synchronously. Feature-level start/stop remains extension-owned.

###### Returns

`void`

##### flush()?

> `optional` **flush**(`reason?`): `Promise`\<`void`\>

Flush buffered work. Shutdown awaits this within the host's timeout before disposal.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `reason?` | `"shutdown"` \| `"flush"` |

###### Returns

`Promise`\<`void`\>

##### setup()

> **setup**(`client`): `void` \| `Promise`\<`void`\>

Start the extension with the host client's capability surface. Called once
after construction; return a promise when setup needs asynchronous state.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `client` | `Host` |

###### Returns

`void` \| `Promise`\<`void`\>

### `ExtensionToken`

> **ExtensionToken**\<`T`\> = `string` & `object`

A typed stable name for resolving an installed extension.

Tokens are plain strings at runtime, so independently compiled scripts can
share them without a registry or object-identity contract. The generic brand
lets `Client.getExtension` infer the extension type. A token's string
value must match an installed extension's stable `name` or one of its `bindings` keys.

#### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-t-15"></a> `T` |

#### Type Declaration

| Name | Type |
| ------ | ------ |
| `[extensionTokenType]` | `T` |

### `FeatureFlagDetail`

> **FeatureFlagDetail** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="enabled-1"></a> `enabled` | `boolean` |
| <a id="failed"></a> `failed?` | `boolean` |
| <a id="key"></a> `key` | `string` |
| <a id="metadata"></a> `metadata` | `FeatureFlagMetadata` \| `undefined` |
| <a id="original_enabled"></a> `original_enabled?` | `boolean` |
| <a id="original_variant"></a> `original_variant?` | `string` |
| <a id="reason"></a> `reason` | `EvaluationReason` \| `undefined` |
| <a id="variant"></a> `variant` | `string` \| `undefined` |

### `FeatureFlagMetadata`

> **FeatureFlagMetadata** = `object`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="description-1"></a> `description` | `string` \| `undefined` | - |
| <a id="has_experiment"></a> `has_experiment?` | `boolean` | Whether the flag is linked to an experiment. Absent when the server does not report it. |
| <a id="id"></a> `id` | `number` | - |
| <a id="original_payload"></a> `original_payload?` | `JsonType` | - |
| <a id="payload"></a> `payload` | `JsonType` \| `undefined` | - |
| <a id="version-1"></a> `version` | `number` \| `undefined` | - |

### `FeatureFlagsConfigSource`

##### get()

> **get**(): `Readonly`\<`FeatureFlagsConfig`\>

###### Returns

`Readonly`\<`FeatureFlagsConfig`\>

### `FeatureFlagsReloadResult`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-status"></a> `status` | `"loaded"` \| `"error"` \| `"skipped"` \| `"cancelled"` | loaded: evaluation completed; error: request/evaluation failed; skipped: evaluation unavailable; cancelled: reset/disposal. |

### `FlagsResponse`

Flags returns feature flags and their payloads

#### Extends

- `RemoteConfig`

#### Properties

| Property | Type | Description | Inherited from |
| ------ | ------ | ------ | ------ |
| <a id="property-analytics"></a> `analytics?` | `object` | Custom endpoint configuration for analytics events. | `RemoteConfig`.`analytics` |
| `analytics.endpoint?` | `string` | - | - |
| <a id="property-autocapture_opt_out"></a> `autocapture_opt_out?` | `boolean` | If true, disables autocapture. When absent or not a boolean, the SDK keeps the last known server value; a visitor with no stored value keeps autocapture off until a response containing the field arrives. | `RemoteConfig`.`autocapture_opt_out` |
| <a id="property-autocaptureexceptions"></a> `autocaptureExceptions?` | `boolean` \| \{ `endpoint?`: `string`; \} | Exception autocapture configuration. | `RemoteConfig`.`autocaptureExceptions` |
| <a id="property-capturedeadclicks"></a> `captureDeadClicks?` | `boolean` | Whether to capture dead clicks. | `RemoteConfig`.`captureDeadClicks` |
| <a id="property-captureperformance"></a> `capturePerformance?` | `boolean` \| `PerformanceCaptureConfig` | Performance capture configuration shared by replay and web vitals. | `RemoteConfig`.`capturePerformance` |
| <a id="property-conversations"></a> `conversations?` | `boolean` \| `ConversationsRemoteConfig` | Conversations widget configuration. | `RemoteConfig`.`conversations` |
| <a id="property-defaultidentifiedonly"></a> `defaultIdentifiedOnly?` | `boolean` | Whether to capture only identified users by default. | `RemoteConfig`.`defaultIdentifiedOnly` |
| <a id="property-editorparams"></a> ~~`editorParams?`~~ | `ToolbarParams` | **Deprecated** Renamed to `toolbarParams`; still present on older API responses. | `RemoteConfig`.`editorParams` |
| <a id="property-elementschainasstring"></a> `elementsChainAsString?` | `boolean` | Whether `$elements_chain` is sent as a string rather than an array. | `RemoteConfig`.`elementsChainAsString` |
| <a id="property-errorswhilecomputingflags"></a> `errorsWhileComputingFlags` | `boolean` | - | - |
| <a id="property-errortracking"></a> `errorTracking?` | `object` | Error tracking configuration. | `RemoteConfig`.`errorTracking` |
| `errorTracking.autocaptureExceptions?` | `boolean` | - | - |
| `errorTracking.captureExtensionExceptions?` | `boolean` | - | - |
| `errorTracking.suppressionRules?` | `ErrorTrackingSuppressionRule`[] | - | - |
| <a id="property-evaluatedat"></a> `evaluatedAt?` | `number` | - | - |
| <a id="property-featureflagpayloads-1"></a> `featureFlagPayloads` | `Record`\<`string`, `JsonType`\> | - | - |
| <a id="property-featureflags-1"></a> `featureFlags` | `Record`\<`string`, `string` \| `boolean`\> | - | - |
| <a id="property-flags-1"></a> `flags` | `Record`\<`string`, `FeatureFlagDetail`\> | - | - |
| <a id="property-hasfeatureflags"></a> `hasFeatureFlags?` | `boolean` | Whether the team has any feature flags enabled. | `RemoteConfig`.`hasFeatureFlags` |
| <a id="property-heatmaps"></a> `heatmaps?` | `boolean` \| `HeatmapsRemoteConfig` | Whether heatmaps are enabled, and which URLs heatmap data may be captured on. | `RemoteConfig`.`heatmaps` |
| <a id="property-isauthenticated"></a> `isAuthenticated` | `boolean` | Whether the current user is authenticated. | `RemoteConfig`.`isAuthenticated` |
| <a id="property-logs"></a> `logs?` | `object` | Log capture configuration. | `RemoteConfig`.`logs` |
| `logs.captureConsoleLogs?` | `boolean` | - | - |
| <a id="property-minimalflagcalledevents"></a> `minimalFlagCalledEvents?` | `boolean` | Server-controlled gate for minimal `$feature_flag_called` events. `true` only when the project opted in; omitted otherwise. Absence always means full events. | - |
| <a id="property-producttours"></a> `productTours?` | `boolean` | Whether product tours are enabled. | `RemoteConfig`.`productTours` |
| <a id="property-requestid"></a> `requestId?` | `string` | - | - |
| <a id="property-sessionrecording"></a> `sessionRecording?` | `false` \| `SessionRecordingRemoteConfig` | Session recording configuration. | `RemoteConfig`.`sessionRecording` |
| <a id="property-siteapps"></a> `siteApps` | `object`[] | Site apps available to the client. | `RemoteConfig`.`siteApps` |
| <a id="property-supportedcompression"></a> `supportedCompression` | `Compression`[] | Supported compression algorithms. | `RemoteConfig`.`supportedCompression` |
| <a id="property-surveys"></a> `surveys?` | `boolean` \| `Survey`[] | Whether surveys are enabled, optionally including their definitions. | `RemoteConfig`.`surveys` |
| <a id="property-toolbarparams"></a> `toolbarParams` | `ToolbarParams` | Parameters for the toolbar. | `RemoteConfig`.`toolbarParams` |
| <a id="property-toolbarversion"></a> ~~`toolbarVersion`~~ | `"toolbar"` | **Deprecated** Moved to `toolbarParams`. | `RemoteConfig`.`toolbarVersion` |

### `GetMessagesResponse`

Response from fetching messages

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-has_more"></a> `has_more` | `boolean` | Whether there are more messages to fetch |
| <a id="property-messages"></a> `messages` | `Message`[] | Array of messages |
| <a id="property-ticket_id"></a> `ticket_id` | `string` | ID of the ticket |
| <a id="property-ticket_status"></a> `ticket_status` | `TicketStatus` | Current status of the ticket |
| <a id="property-unread_count"></a> `unread_count` | `number` | Number of unread messages from the team |

### `GetTicketsOptions`

Options for fetching tickets list

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-limit"></a> `limit?` | `number` | Number of tickets to return (default: 20) |
| <a id="property-offset"></a> `offset?` | `number` | Pagination offset (default: 0) |
| <a id="property-status"></a> `status?` | `string` | Filter by ticket status (e.g., 'open', 'closed') |

### `GetTicketsResponse`

Response from fetching tickets list

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-count"></a> `count` | `number` | Total count of tickets |
| <a id="property-results"></a> `results` | `Ticket`[] | Array of tickets |

### `HistogramOptions`

Options accepted by `posthog.metrics.histogram`.

#### Extends

- `CaptureMetricOptions`

#### Properties

| Property | Type | Description | Inherited from |
| ------ | ------ | ------ | ------ |
| <a id="property-attributes-2"></a> `attributes?` | `MetricAttributes` | Low-cardinality dimensions to filter and group by (e.g. route, plan, region). Each distinct combination is its own series. | `CaptureMetricOptions`.`attributes` |
| <a id="property-bounds"></a> `bounds?` | `number`[] | Upper bucket boundaries, finite and strictly increasing. A value lands in the first bucket whose boundary is greater than or equal to it, and values above the last boundary land in an overflow bucket. Defaults to the OpenTelemetry defaults `[0, 5, 10, 25, 50, 75, 100, 250, 500, 750, 1000, 2500, 5000, 7500, 10000]`. The first sample of a histogram (name and unit) fixes its bounds until the client resets. A later sample that passes different bounds is recorded in the fixed buckets and logs a warning, once per flush window. A sample with invalid bounds is dropped with a warning. The client fixes the bounds of at most `maxSeriesPerFlush` histograms. Past that limit, the client drops samples of a new histogram that pass bounds other than the defaults, and logs one warning. Each client fixes bounds on its own. PostHog stores one set of bounds per histogram series and reads every client's counts against it. Every client must therefore pass the same bounds for the same histogram. | - |
| <a id="property-unit-1"></a> `unit?` | `string` | Unit of the value (e.g. 'ms', 'byte'). Displayed in the Metrics UI and part of the series identity — the same name with two units is two series. | `CaptureMetricOptions`.`unit` |

### `InferredSelector`

| Property | Type |
| ------ | ------ |
| <a id="property-autodata"></a> `autoData` | `string` |
| <a id="property-excludetext"></a> `excludeText?` | `boolean` |
| <a id="property-precision"></a> `precision?` | `number` |
| <a id="property-text-1"></a> `text` | `string` \| `null` |

### `JSONContent`

| Property | Type |
| ------ | ------ |
| <a id="property-attrs"></a> `attrs?` | `Record`\<`string`, `any`\> |
| <a id="property-content"></a> `content?` | `JSONContent`[] |
| <a id="property-marks"></a> `marks?` | `object`[] |
| <a id="property-text-3"></a> `text?` | `string` |
| <a id="property-type-4"></a> `type?` | `string` |

### `KeyValueStore`

Key-value store for small extension state. A host may initialize an asynchronous
backend before exposing synchronous operations over its in-memory buffer. Writes
must update that buffer before returning; ordered durable flushing remains the
host's responsibility. Reads treat `undefined` values as absent.

Keys map verbatim to the host client's shared persistence. In browser-v1,
unknown keys are normally included as event properties, collisions overwrite
host/core state, and reset clears them. Every SDK-owned key therefore needs an
explicit event/hidden/derived exposure policy in each host, and sensitive data
must not be stored unless its transmission is approved. Values must be
JSON-serializable.

#### Methods

##### get()

###### Call Signature

> **get**\<`T`\>(`keys`): `Partial`\<`T`\>

Read several initialized values in one operation. Missing keys are omitted.

###### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-t-7"></a> `T` *extends* `object` |

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `keys` | readonly (keyof `T` & `string`)[] |

###### Returns

`Partial`\<`T`\>

###### Call Signature

> **get**\<`T`\>(`key`): `T` \| `undefined`

Read one initialized value by key, returning `undefined` when it is missing.

###### Type Parameters

| Type Parameter | Default type |
| ------ | ------ |
| <a id="type-parameter-t-8"></a> `T` | `unknown` |

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |

###### Returns

`T` \| `undefined`

##### initialize()

> **initialize**(): `void` \| `Promise`\<`void`\>

Populate the in-memory buffer from durable storage. Calls are idempotent.

###### Returns

`void` \| `Promise`\<`void`\>

##### remove()

> **remove**(`keyOrKeys`): `void`

Remove one or several values from the initialized buffer in one operation.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `keyOrKeys` | `string` \| readonly `string`[] |

###### Returns

`void`

##### set()

###### Call Signature

> **set**(`key`, `value`): `void`

Immediately update the initialized buffer. `null` is durable; `undefined` is
accepted for compatibility but treated as absent by reads and is not portable.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |
| `value` | `unknown` |

###### Returns

`void`

###### Call Signature

> **set**(`values`): `void`

Coherently update several related values in the initialized buffer.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `values` | `Record`\<`string`, `unknown`\> |

###### Returns

`void`

### `KnownUnsafeEditableEvent`

> **KnownUnsafeEditableEvent** = *typeof* `knownUnsafeEditableEvent`\[`number`\]

These events can be processed by the `beforeCapture` function
but can cause unexpected confusion in data.

Some features of PostHog rely on receiving 100% of these events

### `Listener`

> **Listener**\<`T`\> = (`handler`) => `Disposable`

Call it with a handler to start listening; dispose the returned
Disposable to stop. There is one `Listener` per event type, so every
event carries its own payload type. The handler is called synchronously, and
stateful listeners may replay their current value during registration when
documented. The returned disposable unregisters it from future payloads.

#### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-t-16"></a> `T` |

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `handler` | (`payload`) => `void` |

#### Returns

`Disposable`

### `Logger`

> **Logger** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="createlogger"></a> `createLogger` | (`prefix`) => `Logger` |
| <a id="critical"></a> `critical` | (...`args`) => `void` |
| <a id="debug-1"></a> `debug` | (...`args`) => `void` |
| <a id="error"></a> `error` | (...`args`) => `void` |
| <a id="info"></a> `info` | (...`args`) => `void` |
| <a id="warn"></a> `warn` | (...`args`) => `void` |

### `LogSdkContext`

SDK-internal context the host SDK passes to `buildOtlpLogRecord` at capture
time. Each SDK populates the fields that apply to it: browser fills
`currentUrl`, mobile fills `screenName` / `appState`. Missing fields are
omitted from the OTLP record (no stray attributes).

Internal to `@posthog/core` — customers don't see this in autocomplete.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-activefeatureflags"></a> `activeFeatureFlags?` | `string`[] | - |
| <a id="property-appstate"></a> `appState?` | `"foreground"` \| `"background"` | Mobile-only — app foreground/background state at capture time |
| <a id="property-currenturl"></a> `currentUrl?` | `string` | Web-only — current page URL |
| <a id="property-distinctid-1"></a> `distinctId?` | `string` | - |
| <a id="property-lastactivitytimestamp"></a> `lastActivityTimestamp?` | `number` | Web-only — ms epoch of the most recent session activity |
| <a id="property-screenname"></a> `screenName?` | `string` | Mobile-only — current screen / view name |
| <a id="property-sessionid-1"></a> `sessionId?` | `string` | - |
| <a id="property-sessionstarttimestamp"></a> `sessionStartTimestamp?` | `number` | Web-only — ms epoch when the current session started |
| <a id="property-windowid"></a> `windowId?` | `string` | Web-only — current window id |

### `MarkAsReadResponse`

Response from marking messages as read

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-success"></a> `success` | `boolean` | Whether the operation was successful |
| <a id="property-unread_count-1"></a> `unread_count` | `number` | Number of unread messages (should be 0 after marking as read) |

### `Message`

A message in a conversation

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-author_name"></a> `author_name?` | `string` | Display name of the message author |
| <a id="property-author_type"></a> `author_type` | `MessageAuthorType` | Type of the message author |
| <a id="property-content-1"></a> `content` | `string` | The message content as plain text (fallback) |
| <a id="property-created_at"></a> `created_at` | `string` | ISO timestamp when the message was created |
| <a id="property-id-2"></a> `id` | `string` | Unique identifier for the message |
| <a id="property-is_private"></a> `is_private` | `boolean` | Whether this is an internal note (not shown to customer) |
| <a id="property-rich_content"></a> `rich_content?` | `TipTapDoc` | Rich content in TipTap JSON format (preferred for rendering) Falls back to `content` if missing or invalid |

### `MessageAuthorType`

> **MessageAuthorType** = `"customer"` \| `"AI"` \| `"human"`

Author types for messages in a conversation

### `NextOptions`

> **NextOptions** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="revalidate"></a> `revalidate` | `false` \| `0` \| `number` |
| <a id="tags"></a> `tags` | `string`[] |

### `OtlpAnyValue`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-arrayvalue"></a> `arrayValue?` | `object` | - |
| `arrayValue.values` | `OtlpAnyValue`[] | - |
| <a id="property-boolvalue"></a> `boolValue?` | `boolean` | - |
| <a id="property-doublevalue"></a> `doubleValue?` | `number` | - |
| <a id="property-intvalue"></a> `intValue?` | `string` \| `number` | proto3 JSON maps int64 to a string, which is the form the SDK emits. `number` stays valid because encoded records persist in the logs queue: one written by an earlier version rehydrates in the numeric form and is re-sent unchanged. The wire format accepts both. |
| <a id="property-kvlistvalue"></a> `kvlistValue?` | `object` | - |
| `kvlistValue.values` | `OtlpKeyValue`[] | - |
| <a id="property-stringvalue"></a> `stringValue?` | `string` | - |

### `OtlpExemplar`

A sampled measurement linked to the span it was recorded in. IDs are lowercase hex.

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-asdouble"></a> `asDouble` | `number` |
| <a id="property-filteredattributes"></a> `filteredAttributes` | `OtlpKeyValue`[] |
| <a id="property-spanid"></a> `spanId` | `string` |
| <a id="property-timeunixnano"></a> `timeUnixNano` | `string` |
| <a id="property-traceid"></a> `traceId` | `string` |

### `OtlpHistogramDataPoint`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-attributes"></a> `attributes` | `OtlpKeyValue`[] | - |
| <a id="property-bucketcounts"></a> `bucketCounts` | `number`[] | - |
| <a id="property-count"></a> `count` | `number` | Plain JSON numbers, not strings — see the ingest's u64 handling. |
| <a id="property-exemplars"></a> `exemplars?` | `OtlpExemplar`[] | - |
| <a id="property-explicitbounds"></a> `explicitBounds` | `number`[] | - |
| <a id="property-max"></a> `max` | `number` | - |
| <a id="property-min"></a> `min` | `number` | - |
| <a id="property-starttimeunixnano"></a> `startTimeUnixNano` | `string` | - |
| <a id="property-sum"></a> `sum` | `number` | - |
| <a id="property-timeunixnano-1"></a> `timeUnixNano` | `string` | - |

### `OtlpKeyValue`

| Property | Type |
| ------ | ------ |
| <a id="property-key-1"></a> `key` | `string` |
| <a id="property-value-2"></a> `value` | `OtlpAnyValue` |

### `OtlpLogRecord`

| Property | Type |
| ------ | ------ |
| <a id="property-attributes-5"></a> `attributes` | `OtlpKeyValue`[] |
| <a id="property-body-1"></a> `body` | `object` |
| `body.stringValue` | `string` |
| <a id="property-flags-2"></a> `flags?` | `number` |
| <a id="property-observedtimeunixnano"></a> `observedTimeUnixNano` | `string` |
| <a id="property-severitynumber"></a> `severityNumber` | `number` |
| <a id="property-severitytext"></a> `severityText` | `OtlpSeverityText` |
| <a id="property-spanid"></a> `spanId?` | `string` |
| <a id="property-timeunixnano"></a> `timeUnixNano` | `string` |
| <a id="property-traceid"></a> `traceId?` | `string` |

### `OtlpLogsPayload`

| Property | Type |
| ------ | ------ |
| <a id="property-resourcelogs"></a> `resourceLogs` | `object`[] |

### `OtlpMetric`

| Property | Type |
| ------ | ------ |
| <a id="property-gauge"></a> `gauge?` | `object` |
| `gauge.dataPoints` | `OtlpNumberDataPoint`[] |
| <a id="property-histogram"></a> `histogram?` | `object` |
| `histogram.aggregationTemporality` | `number` |
| `histogram.dataPoints` | `OtlpHistogramDataPoint`[] |
| <a id="property-name-3"></a> `name` | `string` |
| <a id="property-sum-1"></a> `sum?` | `object` |
| `sum.aggregationTemporality` | `number` |
| `sum.dataPoints` | `OtlpNumberDataPoint`[] |
| `sum.isMonotonic` | `boolean` |
| <a id="property-unit"></a> `unit?` | `string` |

### `OtlpMetricsPayload`

| Property | Type |
| ------ | ------ |
| <a id="property-resourcemetrics"></a> `resourceMetrics` | `object`[] |

### `OtlpNumberDataPoint`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-asdouble-1"></a> `asDouble` | `number` | - |
| <a id="property-attributes-1"></a> `attributes` | `OtlpKeyValue`[] | - |
| <a id="property-exemplars-1"></a> `exemplars?` | `OtlpExemplar`[] | - |
| <a id="property-starttimeunixnano-1"></a> `startTimeUnixNano?` | `string` | - |
| <a id="property-timeunixnano-2"></a> `timeUnixNano` | `string` | Unix nanos as a decimal string (uint64 doesn't fit in JS Number). |

### `OtlpSeverityEntry`

| Property | Type |
| ------ | ------ |
| <a id="property-number-1"></a> `number` | `number` |
| <a id="property-text-5"></a> `text` | `OtlpSeverityText` |

### `OtlpSeverityText`

> **OtlpSeverityText** = `"TRACE"` \| `"DEBUG"` \| `"INFO"` \| `"WARN"` \| `"ERROR"` \| `"FATAL"`

### `PersistentStore`

| Property | Type |
| ------ | ------ |
| <a id="property-_error"></a> `_error` | (`error`) => `void` |
| <a id="property-_get"></a> `_get` | (`name`) => `any` |
| <a id="property-_is_supported"></a> `_is_supported` | () => `boolean` |
| <a id="property-_parse"></a> `_parse` | (`name`) => `any` |
| <a id="property-_remove"></a> `_remove` | (`name`, `cross_subdomain?`) => `void` |
| <a id="property-_set"></a> `_set` | (`name`, `value`, `expire_days?`, `cross_subdomain?`, `secure?`, `debug?`) => `boolean` |

### `PostHogFeatureFlags`

Legacy constructor and configuration mapping for the shared flags extension.

#### Extends

- `PostHogFeatureFlags`

#### Constructors

##### Constructor

> **new PostHogFeatureFlags**(`instance`): `PostHogFeatureFlags`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `instance` | `PostHog` |

###### Returns

`PostHogFeatureFlags`

#### Properties

| Property | Modifier | Type | Default value | Description | Overrides | Inherited from |
| ------ | ------ | ------ | ------ | ------ | ------ | ------ |
| <a id="_override_warning"></a> `_override_warning` | `public` | `boolean` | `undefined` | - | - | `PostHogFeatureFlags`.`_override_warning` |
| <a id="anon_distinct_id"></a> `$anon_distinct_id` | `public` | `string` \| `undefined` | `undefined` | - | - | `PostHogFeatureFlags`.`$anon_distinct_id` |
| <a id="featureflageventhandlers"></a> `featureFlagEventHandlers` | `public` | `FeatureFlagsCallback`[] | `undefined` | - | - | `PostHogFeatureFlags`.`featureFlagEventHandlers` |
| <a id="name-3"></a> `name` | `readonly` | `ExtensionToken`\<`PostHogFeatureFlags`\> | `FeatureFlagsExtension` | Stable extension name used for diagnostics and de-duplication within a client instance. | `PostHogFeatureFlags`.`name` | - |

#### Accessors

##### hasLoadedFlags

###### Get Signature

> **get** **hasLoadedFlags**(): `boolean`

###### Returns

`boolean`

#### Methods

##### \_callFlagsEndpoint()

> **\_callFlagsEndpoint**(`options?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `options?` | \{ `disableFlags?`: `boolean`; \} |
| `options.disableFlags?` | `boolean` |

###### Returns

`void`

##### \_fireFeatureFlagsCallbacks()

> **\_fireFeatureFlagsCallbacks**(`errorsLoading?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `errorsLoading?` | `boolean` |

###### Returns

`void`

##### \_prepareFeatureFlagsForCallbacks()

> **\_prepareFeatureFlagsForCallbacks**(): `object`

###### Returns

`object`

| Name | Type |
| ------ | ------ |
| `flags` | `string`[] |
| `flagVariants` | `Record`\<`string`, `string` \| `boolean`\> |

##### addFeatureFlagsHandler()

> **addFeatureFlagsHandler**(`handler`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `handler` | `FeatureFlagsCallback` |

###### Returns

`void`

##### destroy()

> **destroy**(): `void`

###### Returns

`void`

##### dispose()

> **dispose**(): `void`

Release final resources synchronously. Feature-level start/stop remains extension-owned.

###### Returns

`void`

##### ensureFlagsLoaded()

> **ensureFlagsLoaded**(): `void`

###### Returns

`void`

##### getAllFeatureFlags()

> **getAllFeatureFlags**(): `FeatureFlagResult`[]

###### Returns

`FeatureFlagResult`[]

##### getEarlyAccessFeatures()

> **getEarlyAccessFeatures**(`callback`, `force_reload?`, `stages?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `callback` | `EarlyAccessFeatureCallback` |
| `force_reload?` | `boolean` |
| `stages?` | `EarlyAccessFeatureStage`[] |

###### Returns

`void`

##### getFeatureFlag()

> **getFeatureFlag**(`key`, `options?`): `string` \| `boolean` \| `undefined`

Get feature flag's value for user.

By default, this method may return cached values from localStorage if the `/flags` endpoint
hasn't responded yet. This reduces flicker but means you might briefly see stale values
(e.g., a flag that was made globally inactive on the server).

An evaluated boolean flag returns `true` or `false`; `undefined` means no current evaluation
is available for the key. Globally inactive flags are omitted from the remote `/flags`
response, so after that response loads they are unavailable rather than represented by
a `false` result.

### Usage:

 if(posthog.getFeatureFlag('my-flag') === 'some-variant') { // do something }

 // Only use fresh values from the server (returns undefined until /flags responds)
 if(posthog.getFeatureFlag('my-flag', { fresh: true }) === 'some-variant') { // do something }

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | Key of the feature flag. |
| `options?` | `FeatureFlagOptions` | Optional settings. |

###### Returns

`string` \| `boolean` \| `undefined`

The flag value, or undefined if no current evaluation is available.

##### getFeatureFlagDetails()

> **getFeatureFlagDetails**(`key`): `FeatureFlagDetail` \| `undefined`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |

###### Returns

`FeatureFlagDetail` \| `undefined`

##### ~~getFeatureFlagPayload()~~

> **getFeatureFlagPayload**(`key`): `JsonType`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |

###### Returns

`JsonType`

###### Deprecated

Use `getFeatureFlagResult()` instead which properly tracks the feature flag call.
`getFeatureFlagPayload()` does not emit the `$feature_flag_called` event which may result in
missing analytics. This method will be removed in a future version.

##### getFeatureFlagResult()

> **getFeatureFlagResult**(`key`, `options?`): `FeatureFlagResult` \| `undefined`

Get a feature flag result including both the flag value and payload, while properly tracking the call.
This method emits the `$feature_flag_called` event by default.

By default, this method may return cached values from localStorage if the `/flags` endpoint
hasn't responded yet. This reduces flicker but means you might briefly see stale values
(e.g., a flag that was made globally inactive on the server).

A result with `enabled: false` is a conclusive off evaluation. `undefined` means no current
evaluation is available for the key. This includes globally inactive flags, which are omitted
from the remote `/flags` response.

### Usage:

 const result = posthog.getFeatureFlagResult('my-flag')
 if (result?.enabled) {
 console.log('Flag is enabled with payload:', result.payload)
 }

 // Only use fresh values from the server
 const freshResult = posthog.getFeatureFlagResult('my-flag', { fresh: true })

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | Key of the feature flag. |
| `options?` | `FeatureFlagOptions` | Options for the feature flag lookup. |

###### Returns

`FeatureFlagResult` \| `undefined`

The feature flag result including key, enabled, variant, and payload.

##### getFlagPayloads()

> **getFlagPayloads**(): `Record`\<`string`, `JsonType`\>

###### Returns

`Record`\<`string`, `JsonType`\>

##### getFlags()

> **getFlags**(): `string`[]

###### Returns

`string`[]

##### getFlagsWithDetails()

> **getFlagsWithDetails**(): `Record`\<`string`, `FeatureFlagDetail`\>

###### Returns

`Record`\<`string`, `FeatureFlagDetail`\>

##### getFlagVariants()

> **getFlagVariants**(): `Record`\<`string`, `string` \| `boolean`\>

###### Returns

`Record`\<`string`, `string` \| `boolean`\>

##### getRemoteConfigPayload()

> **getRemoteConfigPayload**(`key`, `callback`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |
| `callback` | `RemoteConfigFeatureFlagCallback` |

###### Returns

`void`

##### initialize()

> **initialize**(): `void`

###### Returns

`void`

##### isFeatureEnabled()

###### Call Signature

> **isFeatureEnabled**(`key`, `options?`): `boolean`

See if feature flag is enabled for user.

By default, this method may return cached values from localStorage if the `/flags` endpoint
hasn't responded yet. This reduces flicker but means you might briefly see stale values
(e.g., a flag that was made globally inactive on the server).

A `false` result means the flag value evaluated off; it does not mean the SDK observed the
flag's global active setting. When no current evaluation is available, this method returns
`options.defaultValue` if provided, otherwise `undefined`. Globally inactive flags are omitted
from the remote `/flags` response and therefore have no value.

### Usage:

 if(posthog.isFeatureEnabled('beta-feature')) { // do something }

 // Only use fresh values from the server
 if(posthog.isFeatureEnabled('beta-feature', { fresh: true })) { // do something }

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | Key of the feature flag. |
| `options?` | `FeatureFlagOptions` & `object` & `object` | Optional settings. |

###### Returns

`boolean`

Whether the flag is enabled; when the flag has no value, defaultValue if given, otherwise undefined.

###### Call Signature

> **isFeatureEnabled**(`key`, `options?`): `boolean` \| `undefined`

See if feature flag is enabled for user.

By default, this method may return cached values from localStorage if the `/flags` endpoint
hasn't responded yet. This reduces flicker but means you might briefly see stale values
(e.g., a flag that was made globally inactive on the server).

A `false` result means the flag value evaluated off; it does not mean the SDK observed the
flag's global active setting. When no current evaluation is available, this method returns
`options.defaultValue` if provided, otherwise `undefined`. Globally inactive flags are omitted
from the remote `/flags` response and therefore have no value.

### Usage:

 if(posthog.isFeatureEnabled('beta-feature')) { // do something }

 // Only use fresh values from the server
 if(posthog.isFeatureEnabled('beta-feature', { fresh: true })) { // do something }

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | Key of the feature flag. |
| `options?` | `IsFeatureEnabledOptions` | Optional settings. |

###### Returns

`boolean` \| `undefined`

Whether the flag is enabled; when the flag has no value, defaultValue if given, otherwise undefined.

##### onFeatureFlags()

> **onFeatureFlags**(`callback`): () => `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `callback` | `FeatureFlagsCallback` |

###### Returns

() => `void`

##### onReloading()

> **onReloading**(`handler`): () => `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `handler` | () => `void` |

###### Returns

() => `void`

##### ~~override()~~

> **override**(`flags`, `suppressWarning?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `flags` | `boolean` \| `string`[] \| `Record`\<`string`, `string` \| `boolean`\> |
| `suppressWarning?` | `boolean` |

###### Returns

`void`

###### Deprecated

Use overrideFeatureFlags instead. This will be removed in a future version.

##### overrideFeatureFlags()

> **overrideFeatureFlags**(`overrideOptions`): `void`

Override feature flags on the client-side. Useful for setting non-persistent feature flags,
or for testing/debugging feature flags in the PostHog app.

### Usage:

 - posthog.featureFlags.overrideFeatureFlags(false) // clear all overrides
 - posthog.featureFlags.overrideFeatureFlags(['beta-feature']) // enable flags
 - posthog.featureFlags.overrideFeatureFlags({'beta-feature': 'variant'}) // set variants
 - posthog.featureFlags.overrideFeatureFlags({ flags: ['beta-feature'] }) // enable flags
 - posthog.featureFlags.overrideFeatureFlags({ flags: {'beta-feature': 'variant'} }) // set variants
 - posthog.featureFlags.overrideFeatureFlags({ // set both flags and payloads
 flags: {'beta-feature': 'variant'},
 payloads: { 'beta-feature': { someData: true } }
 })
 - posthog.featureFlags.overrideFeatureFlags({ // only override payloads
 payloads: { 'beta-feature': { someData: true } }
 })

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `overrideOptions` | `OverrideFeatureFlagsOptions` |

###### Returns

`void`

##### receivedFeatureFlags()

> **receivedFeatureFlags**(`response`, `errorsLoading?`, `options?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `response` | `Partial`\<`FlagsResponse`\> |
| `errorsLoading?` | `boolean` |
| `options?` | \{ `partialResponse?`: `boolean`; \} |
| `options.partialResponse?` | `boolean` |

###### Returns

`void`

##### reloadFeatureFlags()

> **reloadFeatureFlags**(): `void`

Reloads feature flags asynchronously.

Constraints:

1. Avoid parallel requests
2. Delay a few milliseconds after each reloadFeatureFlags call to batch subsequent changes together

###### Returns

`void`

##### reloadFeatureFlagsAsync()

> **reloadFeatureFlagsAsync**(): `Promise`\<`FeatureFlagsReloadResult`\>

Await the next requested evaluation, rather than cached or locally injected flag changes.

###### Returns

`Promise`\<`FeatureFlagsReloadResult`\>

##### removeFeatureFlagsHandler()

> **removeFeatureFlagsHandler**(`handler`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `handler` | `FeatureFlagsCallback` |

###### Returns

`void`

##### reset()

> **reset**(): `void`

###### Returns

`void`

##### resetFlagCallReported()

> **resetFlagCallReported**(): `void`

###### Returns

`void`

##### resetGroupPropertiesForFlags()

> **resetGroupPropertiesForFlags**(`group_type?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `group_type?` | `string` |

###### Returns

`void`

##### resetPersonPropertiesForFlags()

> **resetPersonPropertiesForFlags**(`reloadFeatureFlags?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `reloadFeatureFlags?` | `boolean` |

###### Returns

`void`

##### sendFlagCallsPendingCapture()

> **sendFlagCallsPendingCapture**(): `void`

Sends `$feature_flag_called` for the flags read while capture was off, once the client can capture.

###### Returns

`void`

##### setAnonymousDistinctId()

> **setAnonymousDistinctId**(`anon_distinct_id`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `anon_distinct_id` | `string` \| `undefined` |

###### Returns

`void`

##### setGroupPropertiesForFlags()

> **setGroupPropertiesForFlags**(`properties`, `reloadFeatureFlags?`): `void`

Set override group properties for feature flags.
This is used when dealing with new groups / where you don't want to wait for ingestion
to update properties.
Takes in an object, the key of which is the group type.
For example:
 setGroupPropertiesForFlags({'organization': { name: 'CYZ', employees: '11' } })

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `properties` | \{\[`type`: `string`\]: `Properties`; \} |
| `reloadFeatureFlags?` | `boolean` |

###### Returns

`void`

##### setPersonPropertiesForFlags()

> **setPersonPropertiesForFlags**(`properties`, `reloadFeatureFlags?`): `void`

Set override person properties for feature flags.
This is used when dealing with new persons / where you don't want to wait for ingestion
to update user properties.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `properties` | `Properties` |
| `reloadFeatureFlags?` | `boolean` |

###### Returns

`void`

##### setReloadingPaused()

> **setReloadingPaused**(`isPaused`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `isPaused` | `boolean` |

###### Returns

`void`

##### setup()

> **setup**(`client`): `void` \| `Promise`\<`void`\>

Start the extension with the host client's capability surface. Called once
after construction; return a promise when setup needs asynchronous state.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `client` | `Client` |

###### Returns

`void` \| `Promise`\<`void`\>

##### unsetPersonPropertiesForFlags()

> **unsetPersonPropertiesForFlags**(`propertyNames`, `reloadFeatureFlags?`): `void`

Remove override person properties used for feature flags.
This is the counterpart to setPersonPropertiesForFlags, used when person properties
are unset so flags re-evaluate without the removed values.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `propertyNames` | `string`[] |
| `reloadFeatureFlags?` | `boolean` |

###### Returns

`void`

##### updateConfig()

> **updateConfig**(`config`, `remoteRequestsDisabled`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `config` | `PostHogConfig` |
| `remoteRequestsDisabled` | `boolean` |

###### Returns

`void`

##### updateEarlyAccessFeatureEnrollment()

> **updateEarlyAccessFeatureEnrollment**(`key`, `isEnrolled`, `stage?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |
| `isEnrolled` | `boolean` |
| `stage?` | `string` |

###### Returns

`void`

##### updateFlags()

> **updateFlags**(`flags`, `payloads?`, `options?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `flags` | `Record`\<`string`, `boolean` \| `string`\> |
| `payloads?` | `Record`\<`string`, `JsonType`\> |
| `options?` | \{ `merge?`: `boolean`; \} |
| `options.merge?` | `boolean` |

###### Returns

`void`

### `PostHogFeatureFlags`

A shared browser extension. The client calls `setup(client)` once to start it
and optional `dispose()` once for final best-effort resource cleanup.
Everything an extension consumes flows through its host, Client by default.

`setup` may be async so an extension can read async KV state or remote config
before it is ready. Async extensions must guard work after each `await` so
cleanup cannot be followed by late listener, timer, or patch installation.
The disposables an extension creates in setup are its own to release.

An extension that exposes app-facing controls extends `Extension` with named
methods that share its state, e.g.:

```ts
interface SessionReplayExtension extends Extension {
    startRecording(): void
    stopRecording(): void
    isActive(): boolean
}
```

#### Extended by

- `PostHogFeatureFlags`

#### Implements

- `Extension`

#### Constructors

##### Constructor

> **new PostHogFeatureFlags**(`configSource`): `PostHogFeatureFlags`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `configSource` | `FeatureFlagsConfigSource` |

###### Returns

`PostHogFeatureFlags`

#### Properties

| Property | Modifier | Type | Description |
| ------ | ------ | ------ | ------ |
| <a id="_override_warning-1"></a> `_override_warning` | `public` | `boolean` | - |
| <a id="anon_distinct_id-1"></a> `$anon_distinct_id` | `public` | `string` \| `undefined` | - |
| <a id="featureflageventhandlers-1"></a> `featureFlagEventHandlers` | `public` | `FeatureFlagsCallback`[] | - |
| <a id="name-4"></a> `name` | `readonly` | `string` | Stable extension name used for diagnostics and de-duplication within a client instance. |

#### Accessors

##### hasLoadedFlags

###### Get Signature

> **get** **hasLoadedFlags**(): `boolean`

###### Returns

`boolean`

#### Methods

##### \_callFlagsEndpoint()

> **\_callFlagsEndpoint**(`options?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `options?` | \{ `disableFlags?`: `boolean`; \} |
| `options.disableFlags?` | `boolean` |

###### Returns

`void`

##### \_fireFeatureFlagsCallbacks()

> **\_fireFeatureFlagsCallbacks**(`errorsLoading?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `errorsLoading?` | `boolean` |

###### Returns

`void`

##### \_prepareFeatureFlagsForCallbacks()

> **\_prepareFeatureFlagsForCallbacks**(): `object`

###### Returns

`object`

| Name | Type |
| ------ | ------ |
| `flags` | `string`[] |
| `flagVariants` | `Record`\<`string`, `string` \| `boolean`\> |

##### addFeatureFlagsHandler()

> **addFeatureFlagsHandler**(`handler`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `handler` | `FeatureFlagsCallback` |

###### Returns

`void`

##### destroy()

> **destroy**(): `void`

###### Returns

`void`

##### dispose()

> **dispose**(): `void`

Release final resources synchronously. Feature-level start/stop remains extension-owned.

###### Returns

`void`

##### ensureFlagsLoaded()

> **ensureFlagsLoaded**(): `void`

###### Returns

`void`

##### getAllFeatureFlags()

> **getAllFeatureFlags**(): `FeatureFlagResult`[]

###### Returns

`FeatureFlagResult`[]

##### getEarlyAccessFeatures()

> **getEarlyAccessFeatures**(`callback`, `force_reload?`, `stages?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `callback` | `EarlyAccessFeatureCallback` |
| `force_reload?` | `boolean` |
| `stages?` | `EarlyAccessFeatureStage`[] |

###### Returns

`void`

##### getFeatureFlag()

> **getFeatureFlag**(`key`, `options?`): `string` \| `boolean` \| `undefined`

Get feature flag's value for user.

By default, this method may return cached values from localStorage if the `/flags` endpoint
hasn't responded yet. This reduces flicker but means you might briefly see stale values
(e.g., a flag that was made globally inactive on the server).

An evaluated boolean flag returns `true` or `false`; `undefined` means no current evaluation
is available for the key. Globally inactive flags are omitted from the remote `/flags`
response, so after that response loads they are unavailable rather than represented by
a `false` result.

### Usage:

 if(posthog.getFeatureFlag('my-flag') === 'some-variant') { // do something }

 // Only use fresh values from the server (returns undefined until /flags responds)
 if(posthog.getFeatureFlag('my-flag', { fresh: true }) === 'some-variant') { // do something }

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | Key of the feature flag. |
| `options?` | `FeatureFlagOptions` | Optional settings. |

###### Returns

`string` \| `boolean` \| `undefined`

The flag value, or undefined if no current evaluation is available.

##### getFeatureFlagDetails()

> **getFeatureFlagDetails**(`key`): `FeatureFlagDetail` \| `undefined`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |

###### Returns

`FeatureFlagDetail` \| `undefined`

##### ~~getFeatureFlagPayload()~~

> **getFeatureFlagPayload**(`key`): `JsonType`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |

###### Returns

`JsonType`

###### Deprecated

Use `getFeatureFlagResult()` instead which properly tracks the feature flag call.
`getFeatureFlagPayload()` does not emit the `$feature_flag_called` event which may result in
missing analytics. This method will be removed in a future version.

##### getFeatureFlagResult()

> **getFeatureFlagResult**(`key`, `options?`): `FeatureFlagResult` \| `undefined`

Get a feature flag result including both the flag value and payload, while properly tracking the call.
This method emits the `$feature_flag_called` event by default.

By default, this method may return cached values from localStorage if the `/flags` endpoint
hasn't responded yet. This reduces flicker but means you might briefly see stale values
(e.g., a flag that was made globally inactive on the server).

A result with `enabled: false` is a conclusive off evaluation. `undefined` means no current
evaluation is available for the key. This includes globally inactive flags, which are omitted
from the remote `/flags` response.

### Usage:

 const result = posthog.getFeatureFlagResult('my-flag')
 if (result?.enabled) {
 console.log('Flag is enabled with payload:', result.payload)
 }

 // Only use fresh values from the server
 const freshResult = posthog.getFeatureFlagResult('my-flag', { fresh: true })

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | Key of the feature flag. |
| `options?` | `FeatureFlagOptions` | Options for the feature flag lookup. |

###### Returns

`FeatureFlagResult` \| `undefined`

The feature flag result including key, enabled, variant, and payload.

##### getFlagPayloads()

> **getFlagPayloads**(): `Record`\<`string`, `JsonType`\>

###### Returns

`Record`\<`string`, `JsonType`\>

##### getFlags()

> **getFlags**(): `string`[]

###### Returns

`string`[]

##### getFlagsWithDetails()

> **getFlagsWithDetails**(): `Record`\<`string`, `FeatureFlagDetail`\>

###### Returns

`Record`\<`string`, `FeatureFlagDetail`\>

##### getFlagVariants()

> **getFlagVariants**(): `Record`\<`string`, `string` \| `boolean`\>

###### Returns

`Record`\<`string`, `string` \| `boolean`\>

##### getRemoteConfigPayload()

> **getRemoteConfigPayload**(`key`, `callback`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |
| `callback` | `RemoteConfigFeatureFlagCallback` |

###### Returns

`void`

##### initialize()

> **initialize**(): `void`

###### Returns

`void`

##### isFeatureEnabled()

###### Call Signature

> **isFeatureEnabled**(`key`, `options?`): `boolean`

See if feature flag is enabled for user.

By default, this method may return cached values from localStorage if the `/flags` endpoint
hasn't responded yet. This reduces flicker but means you might briefly see stale values
(e.g., a flag that was made globally inactive on the server).

A `false` result means the flag value evaluated off; it does not mean the SDK observed the
flag's global active setting. When no current evaluation is available, this method returns
`options.defaultValue` if provided, otherwise `undefined`. Globally inactive flags are omitted
from the remote `/flags` response and therefore have no value.

### Usage:

 if(posthog.isFeatureEnabled('beta-feature')) { // do something }

 // Only use fresh values from the server
 if(posthog.isFeatureEnabled('beta-feature', { fresh: true })) { // do something }

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | Key of the feature flag. |
| `options?` | `FeatureFlagOptions` & `object` & `object` | Optional settings. |

###### Returns

`boolean`

Whether the flag is enabled; when the flag has no value, defaultValue if given, otherwise undefined.

###### Call Signature

> **isFeatureEnabled**(`key`, `options?`): `boolean` \| `undefined`

See if feature flag is enabled for user.

By default, this method may return cached values from localStorage if the `/flags` endpoint
hasn't responded yet. This reduces flicker but means you might briefly see stale values
(e.g., a flag that was made globally inactive on the server).

A `false` result means the flag value evaluated off; it does not mean the SDK observed the
flag's global active setting. When no current evaluation is available, this method returns
`options.defaultValue` if provided, otherwise `undefined`. Globally inactive flags are omitted
from the remote `/flags` response and therefore have no value.

### Usage:

 if(posthog.isFeatureEnabled('beta-feature')) { // do something }

 // Only use fresh values from the server
 if(posthog.isFeatureEnabled('beta-feature', { fresh: true })) { // do something }

###### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `key` | `string` | Key of the feature flag. |
| `options?` | `IsFeatureEnabledOptions` | Optional settings. |

###### Returns

`boolean` \| `undefined`

Whether the flag is enabled; when the flag has no value, defaultValue if given, otherwise undefined.

##### onFeatureFlags()

> **onFeatureFlags**(`callback`): () => `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `callback` | `FeatureFlagsCallback` |

###### Returns

() => `void`

##### onReloading()

> **onReloading**(`handler`): () => `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `handler` | () => `void` |

###### Returns

() => `void`

##### ~~override()~~

> **override**(`flags`, `suppressWarning?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `flags` | `boolean` \| `string`[] \| `Record`\<`string`, `string` \| `boolean`\> |
| `suppressWarning?` | `boolean` |

###### Returns

`void`

###### Deprecated

Use overrideFeatureFlags instead. This will be removed in a future version.

##### overrideFeatureFlags()

> **overrideFeatureFlags**(`overrideOptions`): `void`

Override feature flags on the client-side. Useful for setting non-persistent feature flags,
or for testing/debugging feature flags in the PostHog app.

### Usage:

 - posthog.featureFlags.overrideFeatureFlags(false) // clear all overrides
 - posthog.featureFlags.overrideFeatureFlags(['beta-feature']) // enable flags
 - posthog.featureFlags.overrideFeatureFlags({'beta-feature': 'variant'}) // set variants
 - posthog.featureFlags.overrideFeatureFlags({ flags: ['beta-feature'] }) // enable flags
 - posthog.featureFlags.overrideFeatureFlags({ flags: {'beta-feature': 'variant'} }) // set variants
 - posthog.featureFlags.overrideFeatureFlags({ // set both flags and payloads
 flags: {'beta-feature': 'variant'},
 payloads: { 'beta-feature': { someData: true } }
 })
 - posthog.featureFlags.overrideFeatureFlags({ // only override payloads
 payloads: { 'beta-feature': { someData: true } }
 })

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `overrideOptions` | `OverrideFeatureFlagsOptions` |

###### Returns

`void`

##### receivedFeatureFlags()

> **receivedFeatureFlags**(`response`, `errorsLoading?`, `options?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `response` | `Partial`\<`FlagsResponse`\> |
| `errorsLoading?` | `boolean` |
| `options?` | \{ `partialResponse?`: `boolean`; \} |
| `options.partialResponse?` | `boolean` |

###### Returns

`void`

##### reloadFeatureFlags()

> **reloadFeatureFlags**(): `void`

Reloads feature flags asynchronously.

Constraints:

1. Avoid parallel requests
2. Delay a few milliseconds after each reloadFeatureFlags call to batch subsequent changes together

###### Returns

`void`

##### reloadFeatureFlagsAsync()

> **reloadFeatureFlagsAsync**(): `Promise`\<`FeatureFlagsReloadResult`\>

Await the next requested evaluation, rather than cached or locally injected flag changes.

###### Returns

`Promise`\<`FeatureFlagsReloadResult`\>

##### removeFeatureFlagsHandler()

> **removeFeatureFlagsHandler**(`handler`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `handler` | `FeatureFlagsCallback` |

###### Returns

`void`

##### reset()

> **reset**(): `void`

###### Returns

`void`

##### resetFlagCallReported()

> **resetFlagCallReported**(): `void`

###### Returns

`void`

##### resetGroupPropertiesForFlags()

> **resetGroupPropertiesForFlags**(`group_type?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `group_type?` | `string` |

###### Returns

`void`

##### resetPersonPropertiesForFlags()

> **resetPersonPropertiesForFlags**(`reloadFeatureFlags?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `reloadFeatureFlags?` | `boolean` |

###### Returns

`void`

##### sendFlagCallsPendingCapture()

> **sendFlagCallsPendingCapture**(): `void`

Sends `$feature_flag_called` for the flags read while capture was off, once the client can capture.

###### Returns

`void`

##### setAnonymousDistinctId()

> **setAnonymousDistinctId**(`anon_distinct_id`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `anon_distinct_id` | `string` \| `undefined` |

###### Returns

`void`

##### setGroupPropertiesForFlags()

> **setGroupPropertiesForFlags**(`properties`, `reloadFeatureFlags?`): `void`

Set override group properties for feature flags.
This is used when dealing with new groups / where you don't want to wait for ingestion
to update properties.
Takes in an object, the key of which is the group type.
For example:
 setGroupPropertiesForFlags({'organization': { name: 'CYZ', employees: '11' } })

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `properties` | \{\[`type`: `string`\]: `Properties`; \} |
| `reloadFeatureFlags?` | `boolean` |

###### Returns

`void`

##### setPersonPropertiesForFlags()

> **setPersonPropertiesForFlags**(`properties`, `reloadFeatureFlags?`): `void`

Set override person properties for feature flags.
This is used when dealing with new persons / where you don't want to wait for ingestion
to update user properties.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `properties` | `Properties` |
| `reloadFeatureFlags?` | `boolean` |

###### Returns

`void`

##### setReloadingPaused()

> **setReloadingPaused**(`isPaused`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `isPaused` | `boolean` |

###### Returns

`void`

##### setup()

> **setup**(`client`): `void` \| `Promise`\<`void`\>

Start the extension with the host client's capability surface. Called once
after construction; return a promise when setup needs asynchronous state.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `client` | `Client` |

###### Returns

`void` \| `Promise`\<`void`\>

##### unsetPersonPropertiesForFlags()

> **unsetPersonPropertiesForFlags**(`propertyNames`, `reloadFeatureFlags?`): `void`

Remove override person properties used for feature flags.
This is the counterpart to setPersonPropertiesForFlags, used when person properties
are unset so flags re-evaluate without the removed values.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `propertyNames` | `string`[] |
| `reloadFeatureFlags?` | `boolean` |

###### Returns

`void`

##### updateEarlyAccessFeatureEnrollment()

> **updateEarlyAccessFeatureEnrollment**(`key`, `isEnrolled`, `stage?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |
| `isEnrolled` | `boolean` |
| `stage?` | `string` |

###### Returns

`void`

##### updateFlags()

> **updateFlags**(`flags`, `payloads?`, `options?`): `void`

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `flags` | `Record`\<`string`, `boolean` \| `string`\> |
| `payloads?` | `Record`\<`string`, `JsonType`\> |
| `options?` | \{ `merge?`: `boolean`; \} |
| `options.merge?` | `boolean` |

###### Returns

`void`

### `ProductTour`

| Property | Type |
| ------ | ------ |
| <a id="property-appearance"></a> `appearance?` | `ProductTourAppearance` |
| <a id="property-auto_launch"></a> `auto_launch?` | `boolean` |
| <a id="property-conditions"></a> `conditions?` | `ProductTourConditions` |
| <a id="property-current_iteration"></a> `current_iteration?` | `number` |
| <a id="property-description-4"></a> `description?` | `string` |
| <a id="property-disable_image_preload"></a> `disable_image_preload?` | `boolean` |
| <a id="property-display_frequency"></a> `display_frequency?` | `ProductTourDisplayFrequency` |
| <a id="property-end_date"></a> `end_date` | `string` \| `null` |
| <a id="property-id-4"></a> `id` | `string` |
| <a id="property-internal_targeting_flag_key"></a> `internal_targeting_flag_key?` | `string` |
| <a id="property-linked_flag_key"></a> `linked_flag_key?` | `string` |
| <a id="property-name-4"></a> `name` | `string` |
| <a id="property-start_date"></a> `start_date` | `string` \| `null` |
| <a id="property-steps"></a> `steps` | `ProductTourStep`[] |
| <a id="property-tour_type"></a> `tour_type` | `ProductTourType` |

### `ProductTourAppearance`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-backgroundcolor"></a> `backgroundColor?` | `string` | - |
| <a id="property-bordercolor"></a> `borderColor?` | `string` | - |
| <a id="property-borderradius-1"></a> `borderRadius?` | `number` | - |
| <a id="property-boxshadow"></a> `boxShadow?` | `string` | - |
| <a id="property-buttonborderradius"></a> `buttonBorderRadius?` | `number` | - |
| <a id="property-buttoncolor"></a> `buttonColor?` | `string` | - |
| <a id="property-dismissonclickoutside"></a> `dismissOnClickOutside?` | `boolean` | defaults to true, auto-set to false for announcements/banners |
| <a id="property-fontfamily-1"></a> `fontFamily?` | `string` | - |
| <a id="property-showoverlay"></a> `showOverlay?` | `boolean` | - |
| <a id="property-textcolor"></a> `textColor?` | `string` | - |
| <a id="property-whitelabel"></a> `whiteLabel?` | `boolean` | - |
| <a id="property-zindex"></a> `zIndex?` | `number` | - |

### `ProductTourButtonAction`

> **ProductTourButtonAction** = `"dismiss"` \| `"link"` \| `"next_step"` \| `"previous_step"` \| `"trigger_tour"`

Button actions available on modal steps

### `ProductTourCallback`

> **ProductTourCallback** = (`tours`, `context?`) => `void`

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `tours` | `ProductTour`[] |
| `context?` | \{ `error?`: `string`; `isLoaded`: `boolean`; \} |
| `context.error?` | `string` |
| `context.isLoaded` | `boolean` |

#### Returns

`void`

### `ProductTourConditions`

| Property | Type |
| ------ | ------ |
| <a id="property-actions"></a> `actions?` | \{ `values`: `SurveyActionType`[]; \} \| `null` |
| <a id="property-autoshowdelayseconds"></a> `autoShowDelaySeconds?` | `number` |
| <a id="property-cancelevents"></a> `cancelEvents?` | \{ `values`: `SurveyEventWithFilters`[]; \} \| `null` |
| <a id="property-devicetypes"></a> `deviceTypes?` | `string`[] |
| <a id="property-events"></a> `events?` | \{ `values`: `SurveyEventWithFilters`[]; \} \| `null` |
| <a id="property-linkedflagvariant"></a> `linkedFlagVariant?` | `string` |
| <a id="property-seentourwaitperiod"></a> `seenTourWaitPeriod?` | `ProductTourWaitPeriod` |
| <a id="property-selector-3"></a> `selector?` | `string` |
| <a id="property-url-3"></a> `url?` | `string` |
| <a id="property-urlmatchtype"></a> `urlMatchType?` | `SurveyMatchType` |

### `ProductTourDismissReason`

> **ProductTourDismissReason** = `"user_clicked_skip"` \| `"user_clicked_outside"` \| `"escape_key"` \| `"element_unavailable"` \| `"container_unavailable"`

### `ProductTourDisplayFrequency`

> **ProductTourDisplayFrequency** = `"show_once"` \| `"until_interacted"` \| `"always"`

### `ProductTourEventName`

> **ProductTourEventName** = *typeof* `ProductTourEventName`\[keyof *typeof* `ProductTourEventName`\]

### `ProductTourEventProperties`

> **ProductTourEventProperties** = *typeof* `ProductTourEventProperties`\[keyof *typeof* `ProductTourEventProperties`\]

### `ProductTourRenderReason`

> **ProductTourRenderReason** = `"auto"` \| `"api"` \| `"trigger"` \| `"event"`

### `ProductTourSelectorError`

> **ProductTourSelectorError** = `"not_found"` \| `"multiple_matches"` \| `"not_visible"`

### `ProductTourStep`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-bannerconfig"></a> `bannerConfig?` | `ProductTourBannerConfig` | Banner configuration (only for banner steps) |
| <a id="property-buttons"></a> `buttons?` | `ProductTourStepButtons` | Button configuration for modal steps |
| <a id="property-content-2"></a> `content` | `JSONContent` \| `null` | - |
| <a id="property-contenthtml"></a> `contentHtml?` | `string` | Pre-rendered HTML content from the editor. If present, SDK should use this instead of rendering from JSONContent. |
| <a id="property-id-5"></a> `id` | `string` | - |
| <a id="property-inferencedata"></a> `inferenceData?` | `InferredSelector` | Enhanced element data for more reliable lookup at runtime |
| <a id="property-linkedsurveyid"></a> `linkedSurveyId?` | `string` | ID of the auto-created survey for this step (set by backend) |
| <a id="property-linkedsurveyquestionid"></a> `linkedSurveyQuestionId?` | `string` | ID of the survey question (set by backend, used for event tracking) |
| <a id="property-maxwidth"></a> `maxWidth?` | `number` | Maximum tooltip width in pixels (defaults to 320px) |
| <a id="property-modalposition"></a> `modalPosition?` | `SurveyPosition` | Position for modal/survey steps (defaults to middle_center) |
| <a id="property-progressiontrigger"></a> `progressionTrigger` | `"button"` \| `"click"` | - |
| <a id="property-selector-4"></a> `selector?` | `string` | - |
| <a id="property-survey"></a> `survey?` | `ProductTourSurveyQuestion` | Inline survey question config - if present, this is a survey step |
| <a id="property-translations-3"></a> `translations?` | `Record`\<`string`, `ProductTourStepTranslation`\> | translation data for this tour step |
| <a id="property-type-8"></a> `type` | `ProductTourStepType` | - |
| <a id="property-usemanualselector"></a> `useManualSelector?` | `boolean` | Use CSS selector instead of inference. Defaults to false (use inference). |

### `ProductTourStepButton`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-action-1"></a> `action` | `ProductTourButtonAction` | - |
| <a id="property-link-1"></a> `link?` | `string` | URL to open when action is 'link' |
| <a id="property-text-6"></a> `text` | `string` | - |
| <a id="property-tourid"></a> `tourId?` | `string` | Tour ID to trigger when action is 'trigger_tour' |

### `ProductTourStepButtons`

| Property | Type |
| ------ | ------ |
| <a id="property-primary-2"></a> `primary?` | `ProductTourStepButton` |
| <a id="property-secondary"></a> `secondary?` | `ProductTourStepButton` |

### `ProductTourStepTranslation`

all translatable content for a given tour step

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-buttons-1"></a> `buttons?` | `object` |
| `buttons.primary?` | `Pick`\<`ProductTourStepButton`, `"text"`\> |
| `buttons.secondary?` | `Pick`\<`ProductTourStepButton`, `"text"`\> |
| <a id="property-content-3"></a> `content?` | `JSONContent` \| `null` |
| <a id="property-contenthtml-1"></a> `contentHtml?` | `string` |
| <a id="property-survey-1"></a> `survey?` | `Pick`\<`ProductTourSurveyQuestion`, `"questionText"` \| `"lowerBoundLabel"` \| `"upperBoundLabel"` \| `"submitButtonText"` \| `"backButtonText"`\> |

### `ProductTourStepType`

> **ProductTourStepType** = `"element"` \| `"modal"` \| `"survey"` \| `"banner"`

### `ProductTourSurveyQuestion`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-backbuttontext"></a> `backButtonText?` | `string` | - |
| <a id="property-display"></a> `display?` | `"number"` \| `"emoji"` | Rating display type - emoji or number |
| <a id="property-lowerboundlabel"></a> `lowerBoundLabel?` | `string` | Label for low end of rating scale (e.g., "Not likely") |
| <a id="property-questiontext"></a> `questionText` | `string` | - |
| <a id="property-scale"></a> `scale?` | `3` \| `5` \| `10` | Rating scale - 3 or 5 for emoji, 5 or 10 for number |
| <a id="property-submitbuttontext"></a> `submitButtonText?` | `string` | - |
| <a id="property-type-9"></a> `type` | `ProductTourSurveyQuestionType` | - |
| <a id="property-upperboundlabel"></a> `upperBoundLabel?` | `string` | Label for high end of rating scale (e.g., "Very likely") |

### `ProductTourSurveyQuestionType`

> **ProductTourSurveyQuestionType** = `"open"` \| `"rating"`

### `ProductTourType`

> **ProductTourType** = `"tour"` \| `"announcement"` \| `"banner"`

maps to main repo EffectiveProductTourType

### `ProductTourWaitPeriod`

| Property | Type |
| ------ | ------ |
| <a id="property-days"></a> `days` | `number` |
| <a id="property-types"></a> `types` | `ProductTourType`[] |

### `QueuedRequestWithOptions`

- `RequestWithOptions`

#### Extended by

- `RetriableRequestWithOptions`

#### Properties

| Property | Type | Description | Inherited from |
| ------ | ------ | ------ | ------ |
| <a id="property-batchgroup"></a> `batchGroup?` | `string` | requests sharing a batchKey are still sent separately when this differs | - |
| <a id="property-batchkey"></a> `batchKey?` | `string` | key of queue, e.g. 'sessionRecording' vs 'event' | - |
| <a id="property-callback"></a> `callback?` | (`response`) => `void` | - | `RequestWithOptions`.`callback` |
| <a id="property-compression"></a> `compression?` | `Compression` \| `"best-available"` | - | `RequestWithOptions`.`compression` |
| <a id="property-compressionfallback"></a> `compressionFallback?` | `Compression` | Used when best-available compression negotiation does not select a format. | `RequestWithOptions`.`compressionFallback` |
| <a id="property-data"></a> `data?` | `Record`\<`string`, `any`\> \| `Record`\<`string`, `any`\>[] | - | `RequestWithOptions`.`data` |
| <a id="property-disabletransport"></a> `disableTransport?` | (`"XHR"` \| `"fetch"` \| `"sendBeacon"`)[] | - | `RequestWithOptions`.`disableTransport` |
| <a id="property-fetchoptions"></a> `fetchOptions?` | `object` | - | `RequestWithOptions`.`fetchOptions` |
| `fetchOptions.cache?` | `RequestCache` | - | - |
| `fetchOptions.next?` | `NextOptions` | - | - |
| <a id="property-firecallbackondrop"></a> `fireCallbackOnDrop?` | `boolean` | When set, `_send_request` invokes `callback` with a synthetic response on the paths that otherwise drop a request without notifying the caller (client not loaded, server rate limit). Opt-in so existing callers keep their current behavior; the logs pipeline uses it to keep records for a later retry instead of losing them silently. | `RequestWithOptions`.`fireCallbackOnDrop` |
| <a id="property-headers"></a> `headers?` | `Record`\<`string`, `any`\> | - | `RequestWithOptions`.`headers` |
| <a id="property-method-1"></a> `method?` | `"POST"` \| `"GET"` | - | `RequestWithOptions`.`method` |
| <a id="property-noretries"></a> `noRetries?` | `boolean` | - | `RequestWithOptions`.`noRetries` |
| <a id="property-ondispatch"></a> `onDispatch?` | () => `void` | Called each time `_send_request` hands the request to the transport. It is not called on the paths that drop the request before the network. | `RequestWithOptions`.`onDispatch` |
| <a id="property-onsend"></a> `onSend?` | (`url`) => `void` | Called by the fetch and XHR transports with the final request URL, just before they send it. Body encoding can run between `onDispatch` and this call. | `RequestWithOptions`.`onSend` |
| <a id="property-prefersynccompression"></a> `preferSyncCompression?` | `boolean` | Bypasses asynchronous CompressionStream gzip in favor of synchronous compression. Used for immediate requests so compression does not delay dispatch until after a navigation or page unload. | `RequestWithOptions`.`preferSyncCompression` |
| <a id="property-timeout"></a> `timeout?` | `number` | - | `RequestWithOptions`.`timeout` |
| <a id="property-timestampmode"></a> `timestampMode?` | `"body"` \| `"capture-body"` \| `"query"` | Controls where the request dispatch time is sent. - `body` adds ISO `sent_at` to the request object, or every object in an array (for example, flags and recordings). - `capture-body` wraps events in `{ api_key, batch, sent_at }` with an ISO timestamp. - `query` adds numeric `sent_at` to POST requests or cache-busting `_` to GET requests. | `RequestWithOptions`.`timestampMode` |
| <a id="property-transport-1"></a> `transport?` | `"XHR"` \| `"fetch"` \| `"sendBeacon"` | - | `RequestWithOptions`.`transport` |
| <a id="property-url-4"></a> `url` | `string` | - | `RequestWithOptions`.`url` |
| <a id="property-urlqueryargs"></a> `urlQueryArgs?` | `object` | - | `RequestWithOptions`.`urlQueryArgs` |
| `urlQueryArgs.compression` | `Compression` | - | - |

### `RemoteConfigFeatureFlagCallback`

> **RemoteConfigFeatureFlagCallback** = (`payload`) => `void`

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `payload` | `JsonType` |

#### Returns

`void`

### `RequestRestoreLinkPayload`

Payload for requesting a self-service restore link email

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-email-2"></a> `email` | `string` |
| <a id="property-request_url"></a> `request_url` | `string` |

### `RequestRestoreLinkResponse`

Response from self-service restore link request

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-ok"></a> `ok` | `true` |

### `RequestTarget`

> **RequestTarget** = `"api"` \| `"flags"` \| `"assets"`

Configured host used to resolve a relative request path.

### `RequestTransport`

> **RequestTransport** = `"XHR"` \| `"fetch"` \| `"sendBeacon"`

Browser transport requested for a send.

### `RequestWithOptions`

- `QueuedRequestWithOptions`

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-callback-1"></a> `callback?` | (`response`) => `void` | - |
| <a id="property-compression-1"></a> `compression?` | `Compression` \| `"best-available"` | - |
| <a id="property-compressionfallback-1"></a> `compressionFallback?` | `Compression` | Used when best-available compression negotiation does not select a format. |
| <a id="property-data-1"></a> `data?` | `Record`\<`string`, `any`\> \| `Record`\<`string`, `any`\>[] | - |
| <a id="property-disabletransport-1"></a> `disableTransport?` | (`"XHR"` \| `"fetch"` \| `"sendBeacon"`)[] | - |
| <a id="property-fetchoptions-1"></a> `fetchOptions?` | `object` | - |
| `fetchOptions.cache?` | `RequestCache` | - |
| `fetchOptions.next?` | `NextOptions` | - |
| <a id="property-firecallbackondrop-1"></a> `fireCallbackOnDrop?` | `boolean` | When set, `_send_request` invokes `callback` with a synthetic response on the paths that otherwise drop a request without notifying the caller (client not loaded, server rate limit). Opt-in so existing callers keep their current behavior; the logs pipeline uses it to keep records for a later retry instead of losing them silently. |
| <a id="property-headers-1"></a> `headers?` | `Record`\<`string`, `any`\> | - |
| <a id="property-method-2"></a> `method?` | `"POST"` \| `"GET"` | - |
| <a id="property-noretries-1"></a> `noRetries?` | `boolean` | - |
| <a id="property-ondispatch-1"></a> `onDispatch?` | () => `void` | Called each time `_send_request` hands the request to the transport. It is not called on the paths that drop the request before the network. |
| <a id="property-onsend-1"></a> `onSend?` | (`url`) => `void` | Called by the fetch and XHR transports with the final request URL, just before they send it. Body encoding can run between `onDispatch` and this call. |
| <a id="property-prefersynccompression-1"></a> `preferSyncCompression?` | `boolean` | Bypasses asynchronous CompressionStream gzip in favor of synchronous compression. Used for immediate requests so compression does not delay dispatch until after a navigation or page unload. |
| <a id="property-timeout-1"></a> `timeout?` | `number` | - |
| <a id="property-timestampmode-1"></a> `timestampMode?` | `"body"` \| `"capture-body"` \| `"query"` | Controls where the request dispatch time is sent. - `body` adds ISO `sent_at` to the request object, or every object in an array (for example, flags and recordings). - `capture-body` wraps events in `{ api_key, batch, sent_at }` with an ISO timestamp. - `query` adds numeric `sent_at` to POST requests or cache-busting `_` to GET requests. |
| <a id="property-transport-2"></a> `transport?` | `"XHR"` \| `"fetch"` \| `"sendBeacon"` | - |
| <a id="property-url-5"></a> `url` | `string` | - |
| <a id="property-urlqueryargs-1"></a> `urlQueryArgs?` | `object` | - |
| `urlQueryArgs.compression` | `Compression` | - |

### `RestoreFromTokenPayload`

Payload for restoring ticket access from a one-time token

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-current_url"></a> `current_url?` | `string` | Optional current URL for backend observability |
| <a id="property-distinct_id"></a> `distinct_id?` | `string` | Optional distinct ID for debugging/observability |
| <a id="property-restore_token"></a> `restore_token` | `string` | Opaque one-time restore token from email link |
| <a id="property-widget_session_id"></a> `widget_session_id` | `string` | Current browser widget session ID requesting restore |

### `RestoreFromTokenResponse`

Response from restore token exchange endpoint

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-code"></a> `code?` | `string` | Optional machine-readable backend code |
| <a id="property-migrated_ticket_ids"></a> `migrated_ticket_ids?` | `string`[] | Migrated ticket IDs, if any |
| <a id="property-status-2"></a> `status` | `RestoreFromTokenStatus` | Restore result |
| <a id="property-widget_session_id-1"></a> `widget_session_id?` | `string` | Canonical widget session ID to use after restore |

### `RestoreFromTokenStatus`

> **RestoreFromTokenStatus** = `"success"` \| `"expired"` \| `"invalid"` \| `"used"`

### `RetriableRequestWithOptions`

- `QueuedRequestWithOptions`

#### Properties

| Property | Type | Description | Inherited from |
| ------ | ------ | ------ | ------ |
| <a id="property-batchgroup-1"></a> `batchGroup?` | `string` | requests sharing a batchKey are still sent separately when this differs | `QueuedRequestWithOptions`.`batchGroup` |
| <a id="property-batchkey-1"></a> `batchKey?` | `string` | key of queue, e.g. 'sessionRecording' vs 'event' | `QueuedRequestWithOptions`.`batchKey` |
| <a id="property-callback-2"></a> `callback?` | (`response`) => `void` | - | `QueuedRequestWithOptions`.`callback` |
| <a id="property-compression-2"></a> `compression?` | `Compression` \| `"best-available"` | - | `QueuedRequestWithOptions`.`compression` |
| <a id="property-compressionfallback-2"></a> `compressionFallback?` | `Compression` | Used when best-available compression negotiation does not select a format. | `QueuedRequestWithOptions`.`compressionFallback` |
| <a id="property-data-2"></a> `data?` | `Record`\<`string`, `any`\> \| `Record`\<`string`, `any`\>[] | - | `QueuedRequestWithOptions`.`data` |
| <a id="property-disabletransport-2"></a> `disableTransport?` | (`"XHR"` \| `"fetch"` \| `"sendBeacon"`)[] | - | `QueuedRequestWithOptions`.`disableTransport` |
| <a id="property-fetchoptions-2"></a> `fetchOptions?` | `object` | - | `QueuedRequestWithOptions`.`fetchOptions` |
| `fetchOptions.cache?` | `RequestCache` | - | - |
| `fetchOptions.next?` | `NextOptions` | - | - |
| <a id="property-firecallbackondrop-2"></a> `fireCallbackOnDrop?` | `boolean` | When set, `_send_request` invokes `callback` with a synthetic response on the paths that otherwise drop a request without notifying the caller (client not loaded, server rate limit). Opt-in so existing callers keep their current behavior; the logs pipeline uses it to keep records for a later retry instead of losing them silently. | `QueuedRequestWithOptions`.`fireCallbackOnDrop` |
| <a id="property-headers-2"></a> `headers?` | `Record`\<`string`, `any`\> | - | `QueuedRequestWithOptions`.`headers` |
| <a id="property-method-3"></a> `method?` | `"POST"` \| `"GET"` | - | `QueuedRequestWithOptions`.`method` |
| <a id="property-noretries-2"></a> `noRetries?` | `boolean` | - | `QueuedRequestWithOptions`.`noRetries` |
| <a id="property-ondispatch-2"></a> `onDispatch?` | () => `void` | Called each time `_send_request` hands the request to the transport. It is not called on the paths that drop the request before the network. | `QueuedRequestWithOptions`.`onDispatch` |
| <a id="property-onsend-2"></a> `onSend?` | (`url`) => `void` | Called by the fetch and XHR transports with the final request URL, just before they send it. Body encoding can run between `onDispatch` and this call. | `QueuedRequestWithOptions`.`onSend` |
| <a id="property-prefersynccompression-2"></a> `preferSyncCompression?` | `boolean` | Bypasses asynchronous CompressionStream gzip in favor of synchronous compression. Used for immediate requests so compression does not delay dispatch until after a navigation or page unload. | `QueuedRequestWithOptions`.`preferSyncCompression` |
| <a id="property-retriesperformedsofar"></a> `retriesPerformedSoFar?` | `number` | - | - |
| <a id="property-timeout-2"></a> `timeout?` | `number` | - | `QueuedRequestWithOptions`.`timeout` |
| <a id="property-timestampmode-2"></a> `timestampMode?` | `"body"` \| `"capture-body"` \| `"query"` | Controls where the request dispatch time is sent. - `body` adds ISO `sent_at` to the request object, or every object in an array (for example, flags and recordings). - `capture-body` wraps events in `{ api_key, batch, sent_at }` with an ISO timestamp. - `query` adds numeric `sent_at` to POST requests or cache-busting `_` to GET requests. | `QueuedRequestWithOptions`.`timestampMode` |
| <a id="property-transport-3"></a> `transport?` | `"XHR"` \| `"fetch"` \| `"sendBeacon"` | - | `QueuedRequestWithOptions`.`transport` |
| <a id="property-url-6"></a> `url` | `string` | - | `QueuedRequestWithOptions`.`url` |
| <a id="property-urlqueryargs-2"></a> `urlQueryArgs?` | `object` | - | `QueuedRequestWithOptions`.`urlQueryArgs` |
| `urlQueryArgs.compression` | `Compression` | - | - |

### `SendMessagePayload`

Payload for sending a message via the conversations API

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-distinct_id-1"></a> `distinct_id` | `string` | Distinct ID for linking to PostHog Person |
| <a id="property-identity_distinct_id"></a> `identity_distinct_id?` | `string` | Verified distinct_id for HMAC identity mode (requires identity_hash) |
| <a id="property-identity_hash"></a> `identity_hash?` | `string` | HMAC-SHA256 of identity_distinct_id, signed with the Secret API key from Support settings. Project secret API keys (project settings) and personal API keys are rejected. |
| <a id="property-message"></a> `message` | `string` | The message content to send |
| <a id="property-session_context"></a> `session_context?` | `SessionContext` | Session context captured when creating a new ticket Stored in a JSONField for flexibility |
| <a id="property-session_id"></a> `session_id?` | `string` | Session ID captured when creating a new ticket Stored as a separate queryable DB field |
| <a id="property-ticket_id-1"></a> `ticket_id` | `string` \| `null` | Ticket ID to send the message to (null to create a new ticket) |
| <a id="property-traits"></a> `traits` | `object` | User identification traits |
| `traits.email` | `string` \| `null` | - |
| `traits.name` | `string` \| `null` | - |
| <a id="property-widget_session_id-2"></a> `widget_session_id` | `string` | Widget session ID for access control |

### `SendMessageResponse`

Response from sending a message

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-created_at-1"></a> `created_at` | `string` | ISO timestamp when the message was created |
| <a id="property-message_id"></a> `message_id` | `string` | ID of the newly created message |
| <a id="property-ticket_id-2"></a> `ticket_id` | `string` | ID of the ticket this message belongs to |
| <a id="property-ticket_status-1"></a> `ticket_status` | `TicketStatus` | Current status of the ticket |
| <a id="property-unread_count-2"></a> `unread_count` | `number` | Number of unread messages from the team After customer sends a message, this is always 0 |

### `SendRequestInit`

Options for sending a request through Client.sendRequest.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-body"></a> `body?` | `unknown` | JSON-serialized by the client. |
| <a id="property-compression-1"></a> `compression?` | `Compression` \| `"best-available"` | Compression used by the browser transport. |
| <a id="property-headers"></a> `headers?` | `Record`\<`string`, `string`\> | Additional headers merged with the host SDK's configured request headers. |
| <a id="property-method"></a> `method?` | `"POST"` \| `"GET"` | HTTP method to use; the host transport's default applies when omitted. |
| <a id="property-query"></a> `query?` | `Record`\<`string`, `string`\> | Query string parameters appended to the request URL. |
| <a id="property-sentat"></a> `sentAt?` | `"body"` \| `"query"` | Where POST requests add `sent_at`. For GET, `query` adds the cache-busting `_` parameter and `body` has no effect. |
| <a id="property-target"></a> `target?` | `RequestTarget` | Configured host to send through; defaults to the regular API host. |
| <a id="property-timeoutms"></a> `timeoutMs?` | `number` | Abort the request if it does not complete within this many milliseconds. |
| <a id="property-transport"></a> `transport?` | `RequestTransport` | Browser transport to prefer. Fetch is the normal runtime transport. Use `sendBeacon` only for an eligible best-effort teardown POST. Its response confirms browser handoff, not delivery. |

### `SessionContext`

Session context captured when creating a new ticket

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-current_url-1"></a> `current_url?` | `string` | Page URL where the ticket was created |
| <a id="property-session_replay_url"></a> `session_replay_url?` | `string` | URL to the session replay at the time the ticket was created Includes timestamp to jump to the exact moment |

### `SessionContext`

The current session, stamped on events to tie them to a session and a browser tab.

#### Properties

| Property | Modifier | Type | Description |
| ------ | ------ | ------ | ------ |
| <a id="property-lastactivitytimestamp"></a> `lastActivityTimestamp` | `readonly` | `number` | Most recent session activity, as a Unix timestamp in milliseconds. |
| <a id="property-sessionid-1"></a> `sessionId` | `readonly` | `string` | The stable session identifier attached to events captured during this session. |
| <a id="property-sessionstarttimestamp"></a> `sessionStartTimestamp` | `readonly` | `number` | When the session started, as a Unix timestamp in milliseconds. |
| <a id="property-windowid"></a> `windowId` | `readonly` | `string` | The logical browser tab/window identifier attached alongside the session id. |

### `SessionStartReason`

> **SessionStartReason** = `"sampling_overridden"` \| `"recording_initialized"` \| `"linked_flag_matched"` \| `"linked_flag_overridden"` \| `"sampled"` \| `"session_id_changed"` \| `"url_trigger_matched"` \| `"event_trigger_matched"`

Why session recording started for the current session.

### `SeverityLevel`

> **SeverityLevel** = `"fatal"` \| `"error"` \| `"warning"` \| `"log"` \| `"info"` \| `"debug"`

### `ShowTourOptions`

| Property | Type |
| ------ | ------ |
| <a id="property-enablestrictvalidation"></a> `enableStrictValidation?` | `boolean` |
| <a id="property-reason"></a> `reason?` | `ProductTourRenderReason` |

### `SiteApp`

> **SiteApp** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="errored"></a> `errored` | `boolean` |
| <a id="id-1"></a> `id` | `string` |
| <a id="loaded"></a> `loaded` | `boolean` |
| <a id="processedbuffer"></a> `processedBuffer` | `boolean` |
| <a id="processevent"></a> `processEvent?` | (`globals`) => `void` |

### `SiteAppGlobals`

> **SiteAppGlobals** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="event"></a> `event` | `object` |
| `event.distinct_id?` | `string` |
| `event.elements_chain?` | `string` |
| `event.event` | `EventName` |
| `event.properties` | `Properties` |
| `event.timestamp?` | `Date` |
| `event.uuid` | `string` |
| <a id="groups"></a> `groups` | `Record`\<`string`, \{ `id`: `string`; `properties`: `Properties`; `type`: `string`; \}\> |
| <a id="person"></a> `person` | `object` |
| `person.properties` | `Properties` |

### `SiteAppLoader`

> **SiteAppLoader** = `object`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="id-2"></a> `id` | `string` |
| <a id="init-1"></a> `init` | (`config`) => `object` |

### `SnippetArrayItem`

> **SnippetArrayItem** = \[`method`: `string`, `args`: `any`[]\]

### `SurveyCallback`

> **SurveyCallback** = (`surveys`, `context?`) => `void`

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `surveys` | `Survey`[] |
| `context?` | \{ `error?`: `string`; `isLoaded`: `boolean`; \} |
| `context.error?` | `string` |
| `context.isLoaded` | `boolean` |

#### Returns

`void`

### `SurveyElement`

| Property | Type |
| ------ | ------ |
| <a id="property-el_text"></a> `$el_text?` | `string` |
| <a id="property-attr_class"></a> `attr_class?` | `string`[] |
| <a id="property-attr_id"></a> `attr_id?` | `string` |
| <a id="property-attributes-6"></a> `attributes?` | `Record`\<`string`, `any`\> |
| <a id="property-event_id"></a> `event_id?` | `number` |
| <a id="property-group_id"></a> `group_id?` | `number` |
| <a id="property-href-1"></a> `href?` | `string` |
| <a id="property-nth_child"></a> `nth_child?` | `number` |
| <a id="property-nth_of_type"></a> `nth_of_type?` | `number` |
| <a id="property-order"></a> `order?` | `number` |
| <a id="property-tag_name-1"></a> `tag_name?` | `string` |
| <a id="property-text-8"></a> `text?` | `string` |

### `SurveyEventName`

> **SurveyEventName** = *typeof* `SurveyEventName`\[keyof *typeof* `SurveyEventName`\]

### `SurveyEventProperties`

> **SurveyEventProperties** = *typeof* `SurveyEventProperties`\[keyof *typeof* `SurveyEventProperties`\]

### `SurveyEventType`

> **SurveyEventType** = *typeof* `SurveyEventType`\[keyof *typeof* `SurveyEventType`\]

### `SurveyQuestionBranchingType`

> **SurveyQuestionBranchingType** = *typeof* `SurveyQuestionBranchingType`\[keyof *typeof* `SurveyQuestionBranchingType`\]

### `SurveyQuestionType`

> **SurveyQuestionType** = *typeof* `SurveyQuestionType`\[keyof *typeof* `SurveyQuestionType`\]

### `SurveyResponseValue`

> **SurveyResponseValue** = `SurveyResponseValue`

### `SurveyResponseValue`

> **SurveyResponseValue** = `string` \| `number` \| `string`[] \| `null`

### `SurveyWithTypeAndAppearance`

> **SurveyWithTypeAndAppearance** = `Pick`\<`Survey`, `"id"` \| `"type"` \| `"appearance"`\>

### `Ticket`

A support ticket in the conversations system

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-created_at-2"></a> `created_at` | `string` | ISO timestamp when the ticket was created |
| <a id="property-id-10"></a> `id` | `string` | Unique identifier for the ticket |
| <a id="property-last_message"></a> `last_message?` | `string` | Preview of the last message |
| <a id="property-last_message_at"></a> `last_message_at?` | `string` | ISO timestamp of the last message |
| <a id="property-message_count"></a> `message_count` | `number` | Total number of messages in this ticket |
| <a id="property-messages-1"></a> `messages?` | `Message`[] | Array of messages (only present in detailed ticket view) |
| <a id="property-status-3"></a> `status` | `TicketStatus` | Current status of the ticket |
| <a id="property-unread_count-3"></a> `unread_count?` | `number` | Number of unread messages from the team |

### `TicketStatus`

> **TicketStatus** = `"new"` \| `"open"` \| `"pending"` \| `"on_hold"` \| `"resolved"`

Status of a support ticket

### `TipTapDoc`

TipTap document - the root node of rich content

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-content-4"></a> `content?` | `TipTapNode`[] |
| <a id="property-type-13"></a> `type` | `"doc"` |

### `TipTapMark`

TipTap mark types for inline formatting

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-attrs-1"></a> `attrs?` | `object` |
| `attrs.href?` | `string` |
| `attrs.target?` | `string` |
| <a id="property-type-14"></a> `type` | `"link"` \| `"bold"` \| `"italic"` \| `"underline"` \| `"strike"` \| `"code"` |

### `TipTapNode`

TipTap node representing content in the document tree

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-attrs-2"></a> `attrs?` | `Record`\<`string`, `unknown`\> |
| <a id="property-content-5"></a> `content?` | `TipTapNode`[] |
| <a id="property-marks-1"></a> `marks?` | `TipTapMark`[] |
| <a id="property-text-9"></a> `text?` | `string` |
| <a id="property-type-15"></a> `type` | `string` |

### `ToolbarVersion`

> **ToolbarVersion** = `"toolbar"`

### `UserProvidedTraits`

User-provided identification data (collected via the widget form)

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-email-3"></a> `email?` | `string` |
| <a id="property-name-10"></a> `name?` | `string` |
