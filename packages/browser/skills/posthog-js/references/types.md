# SDK types

## Types

### `ActionStepStringMatching`

```ts
type ActionStepStringMatching = "contains" | "exact" | "regex";
```

### `ActionStepType`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-event"></a> `event?` | `string` \| `null` | - |
| <a id="property-href"></a> `href?` | `string` \| `null` | - |
| <a id="property-href_matching"></a> `href_matching?` | `ActionStepStringMatching` \| `null` | **Default** `StringMatching.Exact` |
| <a id="property-properties"></a> `properties?` | `object`[] | Property filters for action step matching. |
| <a id="property-selector"></a> `selector?` | `string` \| `null` | - |
| <a id="property-selector_regex"></a> `selector_regex?` | `string` \| `null` | Pre-compiled regex pattern for matching selector against `$elements_chain`. |
| <a id="property-tag_name"></a> ~~`tag_name?`~~ | `string` | **Deprecated** Only `selector` should be used now. |
| <a id="property-text"></a> `text?` | `string` \| `null` | - |
| <a id="property-text_matching"></a> `text_matching?` | `ActionStepStringMatching` \| `null` | **Default** `StringMatching.Exact` |
| <a id="property-url"></a> `url?` | `string` \| `null` | - |
| <a id="property-url_matching"></a> `url_matching?` | `ActionStepStringMatching` \| `null` | **Default** `StringMatching.Contains` |

### `BasicSurveyQuestion`

- `SurveyQuestionBase`

#### Properties

| Property | Type | Inherited from |
| ------ | ------ | ------ |
| <a id="property-branching"></a> `branching?` | \| `NextQuestionBranching` \| `EndBranching` \| `ResponseBasedBranching` \| `SpecificQuestionBranching` | `SurveyQuestionBase`.`branching` |
| <a id="property-buttontext"></a> `buttonText?` | `string` | `SurveyQuestionBase`.`buttonText` |
| <a id="property-description"></a> `description?` | `string` \| `null` | `SurveyQuestionBase`.`description` |
| <a id="property-descriptioncontenttype"></a> `descriptionContentType?` | `SurveyQuestionDescriptionContentType` | `SurveyQuestionBase`.`descriptionContentType` |
| <a id="property-id"></a> `id?` | `string` | `SurveyQuestionBase`.`id` |
| <a id="property-optional"></a> `optional?` | `boolean` | `SurveyQuestionBase`.`optional` |
| <a id="property-question"></a> `question` | `string` | `SurveyQuestionBase`.`question` |
| <a id="property-translations"></a> `translations?` | `Record`\<`string`, `SurveyQuestionTranslation`\> | `SurveyQuestionBase`.`translations` |
| <a id="property-type"></a> `type` | `"open"` | - |
| <a id="property-validation"></a> `validation?` | `SurveyValidationRule`[] | `SurveyQuestionBase`.`validation` |

### `CaptureOptions`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-set"></a> `$set?` | `Properties` | Used when `$identify` is called Will set person properties overriding previous values |
| <a id="property-set_once"></a> `$set_once?` | `Properties` | Used when `$identify` is called Will set person properties but only once, it will NOT override previous values |
| <a id="property-unset"></a> `$unset?` | `string`[] | Used to unset person properties |
| <a id="property-send_instantly"></a> `send_instantly?` | `boolean` | If set, sends the event immediately instead of adding it to the batched queue. The batched queue drains with `sendBeacon` when the page hides, and an immediate send does not use that queue. On an active page, the SDK keeps its normal transport so failed requests can be retried. By default this is `fetch`, which keeps small requests alive across a navigation, or XHR when `fetch` is unavailable. Once PostHog's own `pagehide` handler (or `unload` fallback) marks the page as unloading, the SDK prefers `sendBeacon`, unless an explicit transport, a required response, or `request_headers` prevent it. Captures from `beforeunload` or `pagehide` listeners that run before PostHog's handler still use their normal transport. This is best effort, not a guarantee: XHR and requests too large for `fetch` keepalive can be cancelled by navigation. To always use a beacon, set `{ transport: 'sendBeacon' }`, but note that accepted beacons cannot report server failures to the SDK for retries. |
| <a id="property-skip_client_rate_limiting"></a> `skip_client_rate_limiting?` | `boolean` | If set, skips the client side rate limiting |
| <a id="property-timestamp"></a> `timestamp?` | `Date` | If set, overrides the current timestamp. UTC is preferred; non-UTC input is converted to UTC. |
| <a id="property-transport"></a> `transport?` | `"XHR"` \| `"fetch"` \| `"sendBeacon"` | If set, overrides the desired transport method |
| <a id="property-uuid"></a> `uuid?` | `string` | If set, overrides the auto-generated event uuid. The value must be a valid UUID; invalid values are ignored and a new UUID is generated. Useful for cross-source idempotency (e.g. a server webhook and a browser success page both firing for the same business transaction): emit both events with the same deterministic uuid so storage can eventually deduplicate them. Capture itself does not deduplicate resent events, and PostHog does not guarantee strict immediate deduplication. |

### `Compression`

```ts
type Compression = typeof Compression[keyof typeof Compression];
```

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

```ts
type DisplaySurveyOptions = DisplaySurveyPopoverOptions | DisplaySurveyInlineOptions;
```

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

```ts
type DisplaySurveyType = typeof DisplaySurveyType[keyof typeof DisplaySurveyType];
```

### `EarlyAccessFeature`

A feature that isn't publicly available yet.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-description-1"></a> `description` | `string` | - |
| <a id="property-documentationurl"></a> `documentationUrl` | `string` \| `null` | - |
| <a id="property-flagkey"></a> `flagKey` | `string` \| `null` | - |
| <a id="property-imageurl"></a> `imageUrl?` | `string` \| `null` | URL of an image that shows the feature, such as a screenshot. Empty when the feature has no image. |
| <a id="property-name-1"></a> `name` | `string` | - |
| <a id="property-payload"></a> `payload` | `JsonType` | - |
| <a id="property-stage"></a> `stage` | `"concept"` \| `"alpha"` \| `"beta"` | - |

### `EarlyAccessFeatureCallback`

```ts
type EarlyAccessFeatureCallback = (earlyAccessFeatures: EarlyAccessFeature[]) => void;
```

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `earlyAccessFeatures` | `EarlyAccessFeature`[] |

### `EarlyAccessFeatureResponse`

| Property | Type |
| ------ | ------ |
| <a id="property-earlyaccessfeatures"></a> `earlyAccessFeatures` | `EarlyAccessFeature`[] |

### `EarlyAccessFeatureStage`

```ts
type EarlyAccessFeatureStage = "concept" | "alpha" | "beta" | "general-availability";
```

### `EndBranching`

| Property | Type |
| ------ | ------ |
| <a id="property-type-1"></a> `type` | `"end"` |

### `ErrorEventArgs`

```ts
type ErrorEventArgs = [event: string | Event, source?: string | undefined, lineno?: number | undefined, colno?: number | undefined, error?: Error | undefined];
```

### `ErrorTrackingSuppressionRule`

| Property | Type |
| ------ | ------ |
| <a id="property-type-2"></a> `type` | `"AND"` \| `"OR"` |
| <a id="property-values"></a> `values` | `ErrorTrackingSuppressionRuleValue`[] |

### `ErrorTrackingSuppressionRuleValue`

| Property | Type |
| ------ | ------ |
| <a id="property-key"></a> `key` | `"$exception_types"` \| `"$exception_values"` |
| <a id="property-operator"></a> `operator` | `SurveyMatchType` |
| <a id="property-type-3"></a> `type` | `string` |
| <a id="property-value"></a> `value` | `string` \| `string`[] |

### `EvaluationReason`

```ts
type EvaluationReason = object;
```

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="code"></a> `code` | `string` |
| <a id="condition_index"></a> `condition_index` | `number` \| `undefined` |
| <a id="description"></a> `description` | `string` \| `undefined` |

### `EventHandler`

```ts
type EventHandler = (event: Event) => boolean | void;
```

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `event` | `Event` |

#### Returns

`boolean` \| `void`

### `FeatureFlagDetail`

```ts
type FeatureFlagDetail = object;
```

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

```ts
type FeatureFlagMetadata = object;
```

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="description-1"></a> `description` | `string` \| `undefined` | - |
| <a id="has_experiment"></a> `has_experiment?` | `boolean` | Whether the flag is linked to an experiment. Absent when the server does not report it. |
| <a id="id"></a> `id` | `number` | - |
| <a id="original_payload"></a> `original_payload?` | `JsonType` | - |
| <a id="payload"></a> `payload` | `JsonType` \| `undefined` | - |
| <a id="version-1"></a> `version` | `number` \| `undefined` | - |

### `FeatureFlagOptions`

```ts
type FeatureFlagOptions = object;
```

Options for feature flag lookup methods (getFeatureFlag, isFeatureEnabled, getFeatureFlagResult).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="fresh"></a> `fresh?` | `boolean` | If true, only return values loaded from the server, not cached localStorage values. Returns undefined if flags haven't been loaded from the server yet. Defaults to false. |
| <a id="send_event"></a> `send_event?` | `boolean` | Whether to send a $feature_flag_called event. Defaults to true. |

### `FeatureFlagOverrideOptions`

```ts
type FeatureFlagOverrideOptions = object;
```

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="flags"></a> `flags?` | `boolean` \| `string`[] \| `FeatureFlagOverrides` |
| <a id="payloads"></a> `payloads?` | `FeatureFlagPayloadOverrides` |
| <a id="suppresswarning"></a> `suppressWarning?` | `boolean` |

### `FeatureFlagOverrides`

```ts
type FeatureFlagOverrides = object;
```

#### Index Signature

```ts
[flagName: string]: string | boolean
```

### `FeatureFlagPayloadOverrides`

```ts
type FeatureFlagPayloadOverrides = object;
```

#### Index Signature

```ts
[flagName: string]: JsonType
```

### `FeatureFlagResult`

```ts
type FeatureFlagResult = object;
```

Result of evaluating a feature flag, including both the flag value and its payload.

#### Properties

| Property | Modifier | Type | Description |
| ------ | ------ | ------ | ------ |
| <a id="enabled-2"></a> `enabled` | `readonly` | `boolean` | Whether the returned feature flag evaluation is enabled. `false` is a conclusive off result. |
| <a id="key-1"></a> `key` | `readonly` | `string` | The key of the feature flag |
| <a id="payload-1"></a> `payload` | `readonly` | `JsonType` \| `undefined` | The JSON payload associated with this flag, if any |
| <a id="variant-1"></a> `variant` | `readonly` | `string` \| `undefined` | The variant key if this is a multivariate flag, undefined for boolean flags |

### `FeatureFlagsCallback`

```ts
type FeatureFlagsCallback = (flags: string[], variants: Record<string, string | boolean>, context?: object) => void;
```

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `flags` | `string`[] |
| `variants` | `Record`\<`string`, `string` \| `boolean`\> |
| `context?` | \{ `errorsLoading?`: `boolean`; \} |
| `context.errorsLoading?` | `boolean` |

### `FlagVariant`

```ts
type FlagVariant = object;
```

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="flag"></a> `flag` | `string` |
| <a id="variant-2"></a> `variant` | `string` |

### `IsFeatureEnabledOptions`

```ts
type IsFeatureEnabledOptions = FeatureFlagOptions & object;
```

Options for isFeatureEnabled.

#### Type Declaration

| Name | Type | Description |
| ------ | ------ | ------ |
| `defaultValue?` | `boolean` | Value to return when the flag has no value, e.g. flags have not loaded yet or no flag with that key exists. |

### `LinkSurveyQuestion`

- `SurveyQuestionBase`

#### Properties

| Property | Type | Description | Inherited from |
| ------ | ------ | ------ | ------ |
| <a id="property-branching-1"></a> `branching?` | \| `NextQuestionBranching` \| `EndBranching` \| `ResponseBasedBranching` \| `SpecificQuestionBranching` | - | `SurveyQuestionBase`.`branching` |
| <a id="property-buttontext-1"></a> `buttonText?` | `string` | - | `SurveyQuestionBase`.`buttonText` |
| <a id="property-description-2"></a> `description?` | `string` \| `null` | - | `SurveyQuestionBase`.`description` |
| <a id="property-descriptioncontenttype-1"></a> `descriptionContentType?` | `SurveyQuestionDescriptionContentType` | - | `SurveyQuestionBase`.`descriptionContentType` |
| <a id="property-hidebutton"></a> `hideButton?` | `boolean` | Hides the button, so the survey shows only its text and a close button. Honored only when this is the survey's one question and the survey shows a close button: a web popup or the React Native survey modal. Inline web surveys, and SDKs without support for it, keep the button. | - |
| <a id="property-id-1"></a> `id?` | `string` | - | `SurveyQuestionBase`.`id` |
| <a id="property-link"></a> `link?` | `string` \| `null` | - | - |
| <a id="property-optional-1"></a> `optional?` | `boolean` | - | `SurveyQuestionBase`.`optional` |
| <a id="property-question-1"></a> `question` | `string` | - | `SurveyQuestionBase`.`question` |
| <a id="property-translations-1"></a> `translations?` | `Record`\<`string`, `SurveyQuestionTranslation`\> | - | `SurveyQuestionBase`.`translations` |
| <a id="property-type-5"></a> `type` | `"link"` | - | - |
| <a id="property-validation-1"></a> `validation?` | `SurveyValidationRule`[] | - | `SurveyQuestionBase`.`validation` |

### `Logger`

Per-level convenience logger. Each method captures a structured log record
at the corresponding severity, equivalent to
`posthog.captureLog({ body, level, attributes })`.

#### Example

```ts
posthog.logger.info('checkout completed', { order_id: 'ord_789' })
posthog.logger.error('payment failed', { code: 'E001' })
```

#### Methods

##### debug()

```ts
debug(body: string, attributes?: LogAttributes): void;
```

Debug-level detail. Verbose, only useful while diagnosing.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `body` | `string` |
| `attributes?` | `LogAttributes` |

##### error()

```ts
error(body: string, attributes?: LogAttributes): void;
```

Error. Operation failed; the app may continue.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `body` | `string` |
| `attributes?` | `LogAttributes` |

##### fatal()

```ts
fatal(body: string, attributes?: LogAttributes): void;
```

Fatal. Operation failed; the app likely cannot continue.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `body` | `string` |
| `attributes?` | `LogAttributes` |

##### info()

```ts
info(body: string, attributes?: LogAttributes): void;
```

Informational. Normal app events worth recording.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `body` | `string` |
| `attributes?` | `LogAttributes` |

##### trace()

```ts
trace(body: string, attributes?: LogAttributes): void;
```

Lowest severity. Trace-level diagnostic detail.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `body` | `string` |
| `attributes?` | `LogAttributes` |

##### warn()

```ts
warn(body: string, attributes?: LogAttributes): void;
```

Warning. Something unexpected but non-fatal.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `body` | `string` |
| `attributes?` | `LogAttributes` |

### `MultipleSurveyQuestion`

- `SurveyQuestionBase`

#### Properties

| Property | Type | Inherited from |
| ------ | ------ | ------ |
| <a id="property-branching-2"></a> `branching?` | \| `NextQuestionBranching` \| `EndBranching` \| `ResponseBasedBranching` \| `SpecificQuestionBranching` | `SurveyQuestionBase`.`branching` |
| <a id="property-buttontext-2"></a> `buttonText?` | `string` | `SurveyQuestionBase`.`buttonText` |
| <a id="property-choices"></a> `choices` | `string`[] | - |
| <a id="property-description-3"></a> `description?` | `string` \| `null` | `SurveyQuestionBase`.`description` |
| <a id="property-descriptioncontenttype-2"></a> `descriptionContentType?` | `SurveyQuestionDescriptionContentType` | `SurveyQuestionBase`.`descriptionContentType` |
| <a id="property-hasopenchoice"></a> `hasOpenChoice?` | `boolean` | - |
| <a id="property-id-3"></a> `id?` | `string` | `SurveyQuestionBase`.`id` |
| <a id="property-optional-2"></a> `optional?` | `boolean` | `SurveyQuestionBase`.`optional` |
| <a id="property-question-2"></a> `question` | `string` | `SurveyQuestionBase`.`question` |
| <a id="property-shuffleoptions"></a> `shuffleOptions?` | `boolean` | - |
| <a id="property-skipsubmitbutton"></a> `skipSubmitButton?` | `boolean` | - |
| <a id="property-translations-2"></a> `translations?` | `Record`\<`string`, `SurveyQuestionTranslation`\> | `SurveyQuestionBase`.`translations` |
| <a id="property-type-7"></a> `type` | `"multiple_choice"` \| `"single_choice"` | - |
| <a id="property-validation-2"></a> `validation?` | `SurveyValidationRule`[] | `SurveyQuestionBase`.`validation` |

### `NetworkRecordOptions`

```ts
type NetworkRecordOptions = object;
```

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="initiatortypes"></a> `initiatorTypes?` | `InitiatorType`[] | - |
| <a id="maskrequestfn"></a> `maskRequestFn?` | (`data`: `CapturedNetworkRequest`) => `CapturedNetworkRequest` \| `undefined` | - |
| <a id="payloadhostdenylist"></a> `payloadHostDenyList?` | `string`[] | some domains we should never record the payload for example other companies session replay ingestion payloads aren't super useful but are gigantic if this isn't provided we use a default list if this is provided - we add the provided list to the default list i.e. we never record the payloads on the default deny list |
| <a id="payloadsizelimitbytes"></a> `payloadSizeLimitBytes` | `number` | the maximum size of the request/response body to record NB this will be at most 1MB even if set larger |
| <a id="performanceentrytypetoobserve"></a> `performanceEntryTypeToObserve` | `string`[] | the PerformanceObserver will only observe these entry types |
| <a id="recordbody"></a> `recordBody?` | \| `boolean` \| `string`[] \| \{ `request`: `boolean` \| `string`[]; `response`: `boolean` \| `string`[]; \} | - |
| <a id="recordheaders"></a> `recordHeaders?` | \| `boolean` \| \{ `request`: `boolean`; `response`: `boolean`; \} | - |
| <a id="recordinitialrequests"></a> `recordInitialRequests?` | `boolean` | - |
| <a id="recordperformance"></a> `recordPerformance?` | `boolean` | whether to record PerformanceEntry events for network requests |
| <a id="streamnetworkbody"></a> `streamNetworkBody?` | `boolean` | when true, read bodies through a streaming reader that stops at payloadSizeLimitBytes instead of buffering the whole body and then enforcing the limit. Reads only a clone of the body, so it never consumes the stream the page itself reads. **Default** `false` |

### `NextQuestionBranching`

| Property | Type |
| ------ | ------ |
| <a id="property-type-5"></a> `type` | `"next_question"` |

### `OverrideFeatureFlagsOptions`

```ts
type OverrideFeatureFlagsOptions = boolean | string[] | FeatureFlagOverrides | FeatureFlagOverrideOptions;
```

Options for overriding feature flags on the client-side.

Can be:
- `false` to clear all overrides
- `string[]` to enable a list of flags
- `FeatureFlagOverrides` to set variants directly
- `FeatureFlagOverrideOptions` for granular control over flags and payloads

### `PropertyFilters`

```ts
type PropertyFilters = Record<string, {
  operator: PropertyOperator;
  values: string[];
}>;
```

### `PropertyMatchType`

```ts
type PropertyMatchType = SurveyMatchType;
```

### `PropertyOperator`

```ts
type PropertyOperator = PropertyMatchType | "gt" | "lt";
```

### `RatingSurveyQuestion`

- `SurveyQuestionBase`

#### Properties

| Property | Type | Inherited from |
| ------ | ------ | ------ |
| <a id="property-branching-3"></a> `branching?` | \| `NextQuestionBranching` \| `EndBranching` \| `ResponseBasedBranching` \| `SpecificQuestionBranching` | `SurveyQuestionBase`.`branching` |
| <a id="property-buttontext-3"></a> `buttonText?` | `string` | `SurveyQuestionBase`.`buttonText` |
| <a id="property-description-5"></a> `description?` | `string` \| `null` | `SurveyQuestionBase`.`description` |
| <a id="property-descriptioncontenttype-3"></a> `descriptionContentType?` | `SurveyQuestionDescriptionContentType` | `SurveyQuestionBase`.`descriptionContentType` |
| <a id="property-display-1"></a> `display` | `"number"` \| `"emoji"` | - |
| <a id="property-id-6"></a> `id?` | `string` | `SurveyQuestionBase`.`id` |
| <a id="property-lowerboundlabel-1"></a> `lowerBoundLabel` | `string` | - |
| <a id="property-optional-3"></a> `optional?` | `boolean` | `SurveyQuestionBase`.`optional` |
| <a id="property-question-3"></a> `question` | `string` | `SurveyQuestionBase`.`question` |
| <a id="property-scale-1"></a> `scale` | `2` \| `3` \| `5` \| `7` \| `10` | - |
| <a id="property-skipsubmitbutton-1"></a> `skipSubmitButton?` | `boolean` | - |
| <a id="property-translations-4"></a> `translations?` | `Record`\<`string`, `SurveyQuestionTranslation`\> | `SurveyQuestionBase`.`translations` |
| <a id="property-type-10"></a> `type` | `"rating"` | - |
| <a id="property-upperboundlabel-1"></a> `upperBoundLabel` | `string` | - |
| <a id="property-validation-3"></a> `validation?` | `SurveyValidationRule`[] | `SurveyQuestionBase`.`validation` |

### `RemoteConfigFeatureFlagCallback`

```ts
type RemoteConfigFeatureFlagCallback = (payload: JsonType) => void;
```

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `payload` | `JsonType` |

### `RequestCallback`

```ts
type RequestCallback = (response: RequestResponse) => void;
```

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `response` | `RequestResponse` |

### `ResetOptions`

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-bootstrap"></a> `bootstrap?` | `BootstrapConfig` | Identity, feature flag, and session values to apply after resetting. |
| <a id="property-resetdeviceid"></a> `resetDeviceID?` | `boolean` | Whether to generate a new device ID as well as a new distinct ID. **Default** `false` |

### `ResponseBasedBranching`

| Property | Type |
| ------ | ------ |
| <a id="property-responsevalues"></a> `responseValues` | `Record`\<`string`, `any`\> |
| <a id="property-type-6"></a> `type` | `"response_based"` |

### `SessionIdChangedCallback`

```ts
type SessionIdChangedCallback = (sessionId: string, windowId: string | null | undefined, changeReason?: object) => void;
```

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `sessionId` | `string` | - |
| `windowId` | `string` \| `null` \| `undefined` | - |
| `changeReason?` | \{ `activityTimeout`: `boolean`; `crossTabAdoption?`: `boolean`; `noSessionId`: `boolean`; `sessionPastMaximumLength`: `boolean`; \} | - |
| `changeReason.activityTimeout` | `boolean` | - |
| `changeReason.crossTabAdoption?` | `boolean` | This tab picked up a session rotation another tab had already written to storage, instead of minting its own. |
| `changeReason.noSessionId` | `boolean` | - |
| `changeReason.sessionPastMaximumLength` | `boolean` | - |

### `SessionRecordingEventTrigger`

V2 event trigger - always an object with name, optionally with property filters.
The server normalizes bare event name strings to this shape before sending.

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-name-5"></a> `name` | `string` |
| <a id="property-properties-3"></a> `properties?` | `SessionRecordingTriggerPropertyFilter`[] |

### `SessionRecordingTriggerGroup`

V2 Trigger Group - represents a single trigger group with its own conditions and sample rate

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-conditions-1"></a> `conditions` | `object` |
| `conditions.events?` | `SessionRecordingEventTrigger`[] |
| `conditions.flag?` | `string` \| `FlagVariant` |
| `conditions.matchType` | `"all"` \| `"any"` |
| `conditions.properties?` | `SessionRecordingTriggerPropertyFilter`[] |
| `conditions.urls?` | `SessionRecordingUrlTrigger`[] |
| <a id="property-id-7"></a> `id` | `string` |
| <a id="property-mindurationms"></a> `minDurationMs?` | `number` |
| <a id="property-name-6"></a> `name` | `string` |
| <a id="property-samplerate-1"></a> `sampleRate` | `number` |

### `SessionRecordingTriggerPropertyFilter`

| Property | Type |
| ------ | ------ |
| <a id="property-key-2"></a> `key` | `string` |
| <a id="property-operator-1"></a> `operator?` | \| `"regex"` \| `"not_regex"` \| `"exact"` \| `"is_not"` \| `"icontains"` \| `"not_icontains"` \| `"gt"` \| `"lt"` |
| <a id="property-type-11"></a> `type` | `"event"` \| `"person"` |
| <a id="property-value-3"></a> `value?` | `string` \| `number` \| `boolean` \| `string`[] |

### `SessionRecordingUrlTrigger`

| Property | Type |
| ------ | ------ |
| <a id="property-matching"></a> `matching` | `"regex"` |
| <a id="property-url-7"></a> `url` | `string` |

### `SessionStartReason`

```ts
type SessionStartReason =
  | "sampling_overridden"
  | "recording_initialized"
  | "linked_flag_matched"
  | "linked_flag_overridden"
  | "sampled"
  | "session_id_changed"
  | "url_trigger_matched"
  | "event_trigger_matched";
```

Why session recording started for the current session.

### `SeverityLevel`

```ts
type SeverityLevel = "fatal" | "error" | "warning" | "log" | "info" | "debug";
```

### `SpecificQuestionBranching`

| Property | Type |
| ------ | ------ |
| <a id="property-index"></a> `index` | `number` |
| <a id="property-type-7"></a> `type` | `"specific_question"` |

### `Survey`

A survey definition returned as part of browser remote config.

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-appearance-1"></a> `appearance` | `SurveyAppearance` \| `null` |
| <a id="property-conditions-2"></a> `conditions` | \| \{ `actions`: \| \{ `values`: `SurveyActionType`[]; \} \| `null`; `cancelEvents`: \| \{ `values`: `SurveyEventWithFilters`[]; \} \| `null`; `deviceTypes?`: `string`[]; `deviceTypesMatchType?`: `SurveyMatchType`; `events`: \| \{ `repeatedActivation?`: `boolean`; `values`: `SurveyEventWithFilters`[]; \} \| `null`; `linkedFlagVariant?`: `string`; `seenSurveyWaitPeriodInDays?`: `number`; `selector?`: `string`; `url?`: `string`; `urlMatchType?`: `SurveyMatchType`; \} \| `null` |
| <a id="property-current_iteration-1"></a> `current_iteration` | `number` \| `null` |
| <a id="property-current_iteration_start_date"></a> `current_iteration_start_date` | `string` \| `null` |
| <a id="property-description-6"></a> `description?` | `string` |
| <a id="property-enable_partial_responses"></a> `enable_partial_responses?` | `boolean` \| `null` |
| <a id="property-end_date-1"></a> `end_date` | `string` \| `null` |
| <a id="property-feature_flag_keys"></a> `feature_flag_keys` | `object`[] \| `null` |
| <a id="property-id-8"></a> `id` | `string` |
| <a id="property-internal_targeting_flag_key-1"></a> `internal_targeting_flag_key` | `string` \| `null` |
| <a id="property-linked_flag_key-1"></a> `linked_flag_key` | `string` \| `null` |
| <a id="property-name-7"></a> `name` | `string` |
| <a id="property-questions"></a> `questions` | `SurveyQuestion`[] |
| <a id="property-schedule"></a> `schedule?` | `SurveySchedule` \| `null` |
| <a id="property-start_date-1"></a> `start_date` | `string` \| `null` |
| <a id="property-targeting_flag_key"></a> `targeting_flag_key` | `string` \| `null` |
| <a id="property-translations-5"></a> `translations?` | `Record`\<`string`, `SurveyTranslation`\> |
| <a id="property-type-12"></a> `type` | `SurveyType` |

### `SurveyActionType`

| Property | Type |
| ------ | ------ |
| <a id="property-id-9"></a> `id` | `number` |
| <a id="property-name-8"></a> `name` | `string` \| `null` |
| <a id="property-steps-1"></a> `steps?` | `ActionStepType`[] |

### `SurveyAppearance`

Browser survey appearance, including browser-only placement and rendering options.

#### Extends

- `Omit`\<`SurveyAppearance`, `"position"` \| `"widgetType"`\>

#### Properties

| Property | Type | Description | Overrides | Inherited from |
| ------ | ------ | ------ | ------ | ------ |
| <a id="property-allowgoback"></a> `allowGoBack?` | `boolean` | - | - | `Omit.allowGoBack` |
| <a id="property-autodisappear"></a> `autoDisappear?` | `boolean` | - | - | `Omit.autoDisappear` |
| <a id="property-backbuttontext-1"></a> `backButtonText?` | `string` | - | - | `Omit.backButtonText` |
| <a id="property-backgroundcolor-1"></a> `backgroundColor?` | `string` | - | - | `Omit.backgroundColor` |
| <a id="property-bordercolor-1"></a> `borderColor?` | `string` | - | - | `Omit.borderColor` |
| <a id="property-boxpadding"></a> `boxPadding?` | `string` | - | - | - |
| <a id="property-descriptiontextcolor"></a> ~~`descriptionTextColor?`~~ | `string` | **Deprecated** Not currently used. | - | - |
| <a id="property-disableautofocus"></a> `disableAutofocus?` | `boolean` | - | - | - |
| <a id="property-disabledbuttonopacity"></a> `disabledButtonOpacity?` | `string` | - | - | - |
| <a id="property-displayintroscreen"></a> `displayIntroScreen?` | `boolean` | - | - | `Omit.displayIntroScreen` |
| <a id="property-displaythankyoumessage"></a> `displayThankYouMessage?` | `boolean` | - | - | `Omit.displayThankYouMessage` |
| <a id="property-fontfamily-2"></a> `fontFamily?` | `string` | - | `Omit.fontFamily` | - |
| <a id="property-hidecancelbutton"></a> `hideCancelButton?` | `boolean` | - | - | - |
| <a id="property-inputbackground"></a> `inputBackground?` | `string` | - | - | `Omit.inputBackground` |
| <a id="property-inputbackgroundcolor"></a> ~~`inputBackgroundColor?`~~ | `string` | **Deprecated** Use `inputBackground` instead. | - | - |
| <a id="property-inputtextcolor"></a> `inputTextColor?` | `string` | - | - | `Omit.inputTextColor` |
| <a id="property-introscreenbuttontext"></a> `introScreenButtonText?` | `string` | - | - | `Omit.introScreenButtonText` |
| <a id="property-introscreendescription"></a> `introScreenDescription?` | `string` | - | - | `Omit.introScreenDescription` |
| <a id="property-introscreendescriptioncontenttype"></a> `introScreenDescriptionContentType?` | `SurveyQuestionDescriptionContentType` | - | - | `Omit.introScreenDescriptionContentType` |
| <a id="property-introscreenheader"></a> `introScreenHeader?` | `string` | - | - | `Omit.introScreenHeader` |
| <a id="property-maxwidth-1"></a> `maxWidth?` | `string` | - | - | - |
| <a id="property-placeholder"></a> `placeholder?` | `string` | - | - | `Omit.placeholder` |
| <a id="property-position-1"></a> `position?` | `SurveyPosition` | - | - | - |
| <a id="property-ratingbuttonactivecolor"></a> `ratingButtonActiveColor?` | `string` | - | - | `Omit.ratingButtonActiveColor` |
| <a id="property-ratingbuttoncolor"></a> `ratingButtonColor?` | `string` | - | - | `Omit.ratingButtonColor` |
| <a id="property-ratingbuttonhovercolor"></a> `ratingButtonHoverColor?` | `string` | - | - | - |
| <a id="property-shufflequestions"></a> `shuffleQuestions?` | `boolean` | - | - | `Omit.shuffleQuestions` |
| <a id="property-skipbuttontext"></a> `skipButtonText?` | `string` | - | - | `Omit.skipButtonText` |
| <a id="property-submitbuttoncolor"></a> `submitButtonColor?` | `string` | - | - | `Omit.submitButtonColor` |
| <a id="property-submitbuttontext-1"></a> `submitButtonText?` | `string` | - | - | `Omit.submitButtonText` |
| <a id="property-submitbuttontextcolor"></a> `submitButtonTextColor?` | `string` | - | - | `Omit.submitButtonTextColor` |
| <a id="property-surveypopupdelayseconds"></a> `surveyPopupDelaySeconds?` | `number` | - | - | `Omit.surveyPopupDelaySeconds` |
| <a id="property-tabposition"></a> `tabPosition?` | `SurveyTabPosition` | - | - | - |
| <a id="property-textcolor-1"></a> `textColor?` | `string` | - | - | `Omit.textColor` |
| <a id="property-thankyoumessageclosebuttontext"></a> `thankYouMessageCloseButtonText?` | `string` | - | - | `Omit.thankYouMessageCloseButtonText` |
| <a id="property-thankyoumessagedescription"></a> `thankYouMessageDescription?` | `string` | - | - | `Omit.thankYouMessageDescription` |
| <a id="property-thankyoumessagedescriptioncontenttype"></a> `thankYouMessageDescriptionContentType?` | `SurveyQuestionDescriptionContentType` | - | - | `Omit.thankYouMessageDescriptionContentType` |
| <a id="property-thankyoumessageheader"></a> `thankYouMessageHeader?` | `string` | - | - | `Omit.thankYouMessageHeader` |
| <a id="property-whitelabel-1"></a> `whiteLabel?` | `boolean` | - | - | - |
| <a id="property-widgetcolor"></a> `widgetColor?` | `string` | - | - | `Omit.widgetColor` |
| <a id="property-widgetlabel"></a> `widgetLabel?` | `string` | - | - | `Omit.widgetLabel` |
| <a id="property-widgetselector"></a> `widgetSelector?` | `string` | - | - | `Omit.widgetSelector` |
| <a id="property-widgettype"></a> `widgetType?` | `SurveyWidgetType` | - | - | - |
| <a id="property-zindex-1"></a> `zIndex?` | `string` | - | - | - |

### `SurveyCallback`

```ts
type SurveyCallback = (surveys: Survey[], context?: object) => void;
```

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `surveys` | `Survey`[] |
| `context?` | \{ `error?`: `string`; `isLoaded`: `boolean`; \} |
| `context.error?` | `string` |
| `context.isLoaded` | `boolean` |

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

```ts
type SurveyEventName = typeof SurveyEventName[keyof typeof SurveyEventName];
```

### `SurveyEventProperties`

```ts
type SurveyEventProperties = typeof SurveyEventProperties[keyof typeof SurveyEventProperties];
```

### `SurveyEventType`

```ts
type SurveyEventType = typeof SurveyEventType[keyof typeof SurveyEventType];
```

### `SurveyEventWithFilters`

| Property | Type |
| ------ | ------ |
| <a id="property-name-9"></a> `name` | `string` |
| <a id="property-propertyfilters"></a> `propertyFilters?` | `PropertyFilters` |

### `SurveyMatchType`

```ts
type SurveyMatchType = typeof SurveyMatchType[keyof typeof SurveyMatchType];
```

### `SurveyPosition`

```ts
type SurveyPosition = typeof SurveyPosition[keyof typeof SurveyPosition];
```

### `SurveyQuestion`

```ts
type SurveyQuestion =
  | BasicSurveyQuestion
  | LinkSurveyQuestion
  | RatingSurveyQuestion
  | MultipleSurveyQuestion;
```

### `SurveyQuestionBase`

- `BasicSurveyQuestion`
- `LinkSurveyQuestion`
- `RatingSurveyQuestion`
- `MultipleSurveyQuestion`

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-branching"></a> `branching?` | \| `NextQuestionBranching` \| `EndBranching` \| `ResponseBasedBranching` \| `SpecificQuestionBranching` |
| <a id="property-buttontext"></a> `buttonText?` | `string` |
| <a id="property-description"></a> `description?` | `string` \| `null` |
| <a id="property-descriptioncontenttype"></a> `descriptionContentType?` | `SurveyQuestionDescriptionContentType` |
| <a id="property-id-1"></a> `id?` | `string` |
| <a id="property-optional"></a> `optional?` | `boolean` |
| <a id="property-question"></a> `question` | `string` |
| <a id="property-translations"></a> `translations?` | `Record`\<`string`, `SurveyQuestionTranslation`\> |
| <a id="property-validation"></a> `validation?` | `SurveyValidationRule`[] |

### `SurveyQuestionBranchingType`

```ts
type SurveyQuestionBranchingType = typeof SurveyQuestionBranchingType[keyof typeof SurveyQuestionBranchingType];
```

### `SurveyQuestionDescriptionContentType`

```ts
type SurveyQuestionDescriptionContentType = "html" | "text";
```

### `SurveyQuestionTranslation`

| Property | Type |
| ------ | ------ |
| <a id="property-buttontext-1"></a> `buttonText?` | `string` |
| <a id="property-choices"></a> `choices?` | `string`[] |
| <a id="property-description-1"></a> `description?` | `string` \| `null` |
| <a id="property-link"></a> `link?` | `string` \| `null` |
| <a id="property-lowerboundlabel"></a> `lowerBoundLabel?` | `string` |
| <a id="property-question-1"></a> `question?` | `string` |
| <a id="property-upperboundlabel"></a> `upperBoundLabel?` | `string` |

### `SurveyQuestionType`

```ts
type SurveyQuestionType = typeof SurveyQuestionType[keyof typeof SurveyQuestionType];
```

### `SurveyRenderReason`

Represents the result of checking if a survey can be rendered.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-disabledreason"></a> `disabledReason?` | `string` | The reason why the survey cannot be rendered, if applicable |
| <a id="property-visible"></a> `visible` | `boolean` | Whether the survey is visible/can be rendered |

### `SurveyResponseValue`

```ts
type SurveyResponseValue = string | number | string[] | null;
```

### `SurveySchedule`

```ts
type SurveySchedule = typeof SurveySchedule[keyof typeof SurveySchedule];
```

### `SurveyTabPosition`

```ts
type SurveyTabPosition = typeof SurveyTabPosition[keyof typeof SurveyTabPosition];
```

### `SurveyTranslation`

| Property | Type |
| ------ | ------ |
| <a id="property-backbuttontext"></a> `backButtonText?` | `string` |
| <a id="property-introscreenbuttontext"></a> `introScreenButtonText?` | `string` |
| <a id="property-introscreendescription"></a> `introScreenDescription?` | `string` |
| <a id="property-introscreenheader"></a> `introScreenHeader?` | `string` |
| <a id="property-name-5"></a> `name?` | `string` |
| <a id="property-skipbuttontext"></a> `skipButtonText?` | `string` |
| <a id="property-submitbuttontext"></a> `submitButtonText?` | `string` |
| <a id="property-thankyoumessageclosebuttontext"></a> `thankYouMessageCloseButtonText?` | `string` |
| <a id="property-thankyoumessagedescription"></a> `thankYouMessageDescription?` | `string` |
| <a id="property-thankyoumessageheader"></a> `thankYouMessageHeader?` | `string` |

### `SurveyType`

```ts
type SurveyType = typeof SurveyType[keyof typeof SurveyType];
```

### `SurveyValidationRule`

| Property | Type |
| ------ | ------ |
| <a id="property-errormessage"></a> `errorMessage?` | `string` |
| <a id="property-type-8"></a> `type` | `SurveyValidationType` |
| <a id="property-value-3"></a> `value?` | `number` |

### `SurveyValidationType`

```ts
type SurveyValidationType = typeof SurveyValidationType[keyof typeof SurveyValidationType];
```

### `SurveyWidgetType`

```ts
type SurveyWidgetType = typeof SurveyWidgetType[keyof typeof SurveyWidgetType];
```

### `SurveyWithTypeAndAppearance`

```ts
type SurveyWithTypeAndAppearance = Pick<Survey, "id" | "type" | "appearance">;
```

### `ToolbarParams`

Parameters for loading the PostHog toolbar

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-actionid"></a> `actionId?` | `number` | Action ID to edit |
| <a id="property-dataattributes"></a> `dataAttributes?` | `string`[] | Data attributes to capture |
| <a id="property-distinctid-2"></a> `distinctId?` | `string` | Distinct ID of the user |
| <a id="property-featureflags-2"></a> `featureFlags?` | `Record`\<`string`, `string` \| `boolean`\> | Feature flags |
| <a id="property-instrument"></a> `instrument?` | `boolean` | Whether to instrument |
| <a id="property-source"></a> `source?` | `ToolbarSource` | Source of the toolbar params |
| <a id="property-temporarytoken"></a> `temporaryToken?` | `string` | Private temporary user token |
| <a id="property-token-1"></a> `token?` | `string` | Public posthog-js token |
| <a id="property-toolbarversion-2"></a> `toolbarVersion?` | `"toolbar"` | Toolbar version |
| <a id="property-useremail"></a> `userEmail?` | `string` | Email of the user |
| <a id="property-userintent"></a> `userIntent?` | `ToolbarUserIntent` | User intent for the toolbar |

### `ToolbarSource`

```ts
type ToolbarSource = "url" | "localstorage";
```

### `ToolbarUserIntent`

```ts
type ToolbarUserIntent = "add-action" | "edit-action";
```

Toolbar types

### `ToolbarVersion`

```ts
type ToolbarVersion = "toolbar";
```
