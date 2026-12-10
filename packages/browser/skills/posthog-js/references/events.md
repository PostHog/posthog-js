# Events and properties

## Events and properties

### `posthog.capture`

```ts
capture(
   event_name: EventName,
   properties?: Properties | null,
   options?: CaptureOptions
): CaptureResult | undefined;
```

Captures an event with optional properties and configuration.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `event_name` | `EventName` | The name of the event (e.g., 'Sign Up', 'Button Click', 'Purchase') |
| `properties?` | `Properties` \| `null` | Properties to include with the event describing the user or event details |
| `options?` | `CaptureOptions` | Optional configuration for the capture request |

#### Returns

`CaptureResult` \| `undefined`

The capture result containing event data, or undefined if capture failed

#### Remarks

You can capture arbitrary object-like values as events. [Learn about capture best practices](https://posthog.com/docs/product-analytics/capture-events.md)

To send a critical event right before page navigation or reload, pass `{ transport: 'sendBeacon', send_instantly: true }`.
Passing `transport: 'sendBeacon'` alone chooses the transport without bypassing the batch queue, so add `send_instantly: true` when you can't wait for the flush interval.

The browser SDK doesn't expose a public `flush()` method for custom events. With `request_batching` enabled, queued events flush with `navigator.sendBeacon` (when available and `disable_beacon` isn't `true`) on page unload. The browser and network control final delivery, and send order isn't guaranteed.

#### Examples

```js
// basic event capture
posthog.capture('cta-button-clicked', {
    button_name: 'Get Started',
    page: 'homepage'
})
```

```js
// send immediately before page unload
posthog.capture(
    'user_clicked_reload',
    { button: 'reload' },
    { transport: 'sendBeacon', send_instantly: true }
)
```

### `posthog.register`

```ts
register(properties: Properties, days?: number): void;
```

Registers super properties that are included with all events.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `properties` | `Properties` | properties to store about the user |
| `days?` | `number` | How many days since the user's last visit to store the super properties |

#### Remarks

Super properties are stored in persistence and automatically added to every event you capture, including `$pageview` and autocaptured clicks.
These values overwrite any existing super properties with the same keys. They attach to events only, rather than setting person or group properties.

#### Examples

```js
// register a single property
posthog.register({ plan: 'premium' })
```

```js
// register multiple properties
posthog.register({
    email: 'user@example.com',
    account_type: 'business',
    signup_date: '2023-01-15'
})
```

```js
// register with custom expiration
posthog.register({ campaign: 'summer_sale' }, 7) // expires in 7 days
```

### `posthog.register_once`

```ts
register_once(
   properties: Properties,
   default_value?: any,
   days?: number
): void;
```

Registers super properties only if they haven't been set before.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `properties` | `Properties` | An associative array of properties to store about the user |
| `default_value?` | `any` | Value to override if already set in super properties (ex: 'False') Default: 'None' |
| `days?` | `number` | How many days since the users last visit to store the super properties |

#### Remarks

Unlike `register()`, this method will not overwrite existing super properties.
Use this for properties that should only be set once, like signup date or initial referrer.

#### Examples

```js
// register once-only properties
posthog.register_once({
    first_login_date: new Date().toISOString(),
    initial_referrer: document.referrer
})
```

```js
// override existing value if it matches default
posthog.register_once(
    { user_type: 'premium' },
    'unknown'  // overwrite if current value is 'unknown'
)
```

### `posthog.register_for_session`

```ts
register_for_session(properties: Properties): void;
```

Registers super properties for the current session only.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `properties` | `Properties` | An associative array of properties to store about the user |

#### Remarks

Session super properties are automatically added to all events during the current browser session.
Unlike regular super properties, these are cleared when the session ends and are stored in sessionStorage.

#### Examples

```js
// register session-specific properties
posthog.register_for_session({
    current_page_type: 'checkout',
    ab_test_variant: 'control'
})
```

```js
// register properties for user flow tracking
posthog.register_for_session({
    selected_plan: 'pro',
    completed_steps: 3,
    flow_id: 'signup_flow_v2'
})
```

### `posthog.unregister`

```ts
unregister(property: string): void;
```

Removes a super property from persistent storage.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `property` | `string` | The name of the super property to remove |

#### Remarks

This stops the super property from being included in future events and removes it from browser persistence. It doesn't change person properties.

#### Example

```js
// remove a super property
posthog.unregister('plan_type')
```

### `posthog.unregister_for_session`

```ts
unregister_for_session(property: string): void;
```

Removes a session super property from the current session.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `property` | `string` | The name of the session super property to remove |

#### Remarks

This will stop the property from being automatically included in future events for this session.
The property is removed from sessionStorage.

#### Example

```js
// remove a session property
posthog.unregister_for_session('current_flow')
```

### `posthog.get_property`

```ts
get_property(property_name: string): any;
```

Returns the value of a super property. Returns undefined if the property doesn't exist.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `property_name` | `string` | The name of the super property you want to retrieve |

#### Returns

`any`

The stored property value, or undefined if it is not set.

#### Remarks

get_property() can only be called after the PostHog library has finished loading.
init() has a loaded function available to handle this automatically.

#### Example

```js
// grab value for '$user_id' after the posthog library has loaded
posthog.init('<ph_project_token>', {
    loaded: function(posthog) {
        user_id = posthog.get_property('$user_id');
    }
});
```

### `posthog.getSessionProperty`

```ts
getSessionProperty(property_name: string): any;
```

Returns the value of the session super property named property_name. If no such
property is set, getSessionProperty() will return the undefined value.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `property_name` | `string` | The name of the session super property you want to retrieve |

#### Returns

`any`

The stored session property value, or undefined if it is not set.

#### Remarks

This is based on browser-level `sessionStorage`, NOT the PostHog session.
getSessionProperty() can only be called after the PostHog library has finished loading.
init() has a loaded function available to handle this automatically.

#### Example

```js
// grab value for 'user_id' after the posthog library has loaded
posthog.init('<ph_project_token>', {
    loaded: function(posthog) {
        user_id = posthog.getSessionProperty('user_id');
    }
});
```

### `posthog.logger`

```ts
get logger(): Logger;
```

Logger with convenience methods for each severity level.

#### Example

```js
posthog.logger.info('checkout completed', { order_id: 'ord_789' })
posthog.logger.error('payment failed', { error_code: 'E001' })
```

#### Returns

`Logger`

### `posthog.captureLog`

```ts
captureLog(options: CaptureLogOptions): void;
```

Capture a log entry and send it to the PostHog logs endpoint.

Note: logs are not subject to the user agent (bot) filter that drops events,
so they are still sent from sessions whose events are dropped.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `options` | `CaptureLogOptions` | The log entry options |

#### Example

```js
posthog.captureLog({
  body: 'checkout completed',
  level: 'info',
  attributes: { order_id: 'ord_789', amount_cents: 4999 },
})
```

### `posthog.captureTraceFeedback`

```ts
captureTraceFeedback(traceId: string | number, userFeedback: string): void;
```

Capture written user feedback for a LLM trace. Numeric values are converted to strings.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `traceId` | `string` \| `number` | The trace ID to capture feedback for. |
| `userFeedback` | `string` | The feedback to capture. |

### `posthog.captureTraceMetric`

```ts
captureTraceMetric(
   traceId: string | number,
   metricName: string,
   metricValue: string | number | boolean
): void;
```

Capture a metric for a LLM trace. Numeric values are converted to strings.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `traceId` | `string` \| `number` | The trace ID to capture the metric for. |
| `metricName` | `string` | The name of the metric to capture. |
| `metricValue` | `string` \| `number` \| `boolean` | The value of the metric to capture. |
