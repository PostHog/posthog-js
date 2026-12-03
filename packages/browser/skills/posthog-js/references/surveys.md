# Surveys

## Surveys

### `posthog.displaySurvey`

```ts
displaySurvey(surveyId: string, options?: DisplaySurveyOptions): void;
```

Display a survey programmatically as either a popover or inline element.

#### Parameters

| Parameter | Type | Default value | Description |
| ------ | ------ | ------ | ------ |
| `surveyId` | `string` | `undefined` | The survey ID to display. |
| `options?` | `DisplaySurveyOptions` | `DEFAULT_DISPLAY_SURVEY_OPTIONS` | Display configuration. Defaults to a popover that respects dashboard conditions and delays. |

#### Examples

```js
// Display as popover (respects all conditions defined in the dashboard)
posthog.displaySurvey('survey-id-123')
```

```js
// Display inline in a specific element
posthog.displaySurvey('survey-id-123', {
  displayType: DisplaySurveyType.Inline,
  ignoreConditions: false,
  ignoreDelay: false,
  selector: '#survey-container'
})
```

```js
// Force display ignoring conditions and delays
posthog.displaySurvey('survey-id-123', {
  displayType: DisplaySurveyType.Popover,
  ignoreConditions: true,
  ignoreDelay: true
})
```

### `posthog.getActiveMatchingSurveys`

```ts
getActiveMatchingSurveys(callback: SurveyCallback, forceReload?: boolean): void;
```

Get surveys that should be enabled for the current user. See [fetching surveys documentation](https://posthog.com/docs/surveys/implementing-custom-surveys.md#fetching-surveys-manually) for more details.

#### Parameters

| Parameter | Type | Default value | Description |
| ------ | ------ | ------ | ------ |
| `callback` | `SurveyCallback` | `undefined` | The callback function will be called when the surveys are loaded or updated. |
| `forceReload?` | `boolean` | `false` | Whether to force a reload of the surveys. |

#### Example

```js
posthog.getActiveMatchingSurveys((surveys) => {
     // do something
})
```

### `posthog.getSurveys`

```ts
getSurveys(callback: SurveyCallback, forceReload?: boolean): void;
```

Get list of all surveys.

#### Parameters

| Parameter | Type | Default value | Description |
| ------ | ------ | ------ | ------ |
| `callback` | `SurveyCallback` | `undefined` | Function that receives the array of surveys. |
| `forceReload?` | `boolean` | `false` | Optional boolean to force an API call for updated surveys. |

#### Example

```js
function callback(surveys, context) {
  // do something
}

posthog.getSurveys(callback, false)
```

### `posthog.onSurveysLoaded`

```ts
onSurveysLoaded(callback: SurveyCallback): () => void;
```

Register an event listener that runs when surveys are loaded.

Callback parameters:
- surveys: Survey[]: An array containing all survey objects fetched from PostHog using the getSurveys method
- context: { isLoaded: boolean, error?: string }: An object indicating if the surveys were loaded successfully

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `callback` | `SurveyCallback` | The callback function will be called when surveys are loaded or updated. |

#### Returns

A function that can be called to unsubscribe the listener.

() => `void`

#### Example

```js
posthog.onSurveysLoaded((surveys, context) => { // do something })
```

### `posthog.onActiveMatchingSurveysChanged`

```ts
onActiveMatchingSurveysChanged(callback: SurveyCallback): () => void;
```

Register an event listener that runs when the set of active matching surveys changes.
The listener receives the initial matching set and updates after event/action triggers,
cancellation, consumption, session expiry, definitions refresh, captured pageviews,
feature-flag updates, marking a survey as seen, and reset. Unchanged results are suppressed.

URL conditions are re-evaluated on captured `$pageview` events, including automatic SPA
pageviews when `capture_pageview` is `'history_change'`. With automatic pageviews disabled,
capture `$pageview` after navigation. This does not observe arbitrary DOM mutations or time
passing; selector, device and wait-period conditions are checked on the supported updates.

The optional callback context distinguishes load errors from a successfully loaded empty
result. New subscribers receive the current snapshot without replaying earlier errors:
a settled unavailable state is `([], { isLoaded: false })`, while usable cached definitions
are evaluated normally. An initial load already in progress delivers when it resolves.
Recoverable load failures keep the subscription alive. Unsubscribing prevents any
further delivery, including callbacks from an outstanding initial request.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `callback` | `SurveyCallback` | The callback to call with active matching surveys. |

#### Returns

A function that can be called to unsubscribe the listener.

() => `void`

#### Example

```js
const unsubscribe = posthog.onActiveMatchingSurveysChanged((surveys) => {
    // respond to changes in currently matching surveys
})
```

### `posthog.canRenderSurveyAsync`

```ts
canRenderSurveyAsync(surveyId: string, forceReload?: boolean): Promise<SurveyRenderReason>;
```

Checks the feature flags associated with this Survey to see if the survey can be rendered.

#### Parameters

| Parameter | Type | Default value | Description |
| ------ | ------ | ------ | ------ |
| `surveyId` | `string` | `undefined` | The ID of the survey to check. |
| `forceReload?` | `boolean` | `false` | If true, the survey will be reloaded from the server, Default: false |

#### Returns

`Promise`\<`SurveyRenderReason`\>

A SurveyRenderReason object indicating if the survey can be rendered.

#### Example

```js
posthog.canRenderSurveyAsync(surveyId).then((result) => {
    if (result.visible) {
        // Survey can be rendered
        console.log('Survey can be rendered')
    } else {
        // Survey cannot be rendered
        console.log('Survey cannot be rendered:', result.disabledReason)
    }
})
```

### `posthog.cancelPendingSurvey`

```ts
cancelPendingSurvey(surveyId: string): void;
```

Cancels a pending survey that is waiting to be displayed (e.g., due to a popup delay).

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `surveyId` | `string` | The survey ID whose pending display should be cancelled. |
