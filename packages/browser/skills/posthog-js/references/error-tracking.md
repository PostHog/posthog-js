# Error tracking

## Error tracking

### `posthog.captureException`

```ts
captureException(error: unknown, additionalProperties?: Properties): CaptureResult | undefined;
```

Captures a caught exception manually.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `error` | `unknown` | The error or exception-like value to capture. |
| `additionalProperties?` | `Properties` | Any additional properties to add to the error event. |

#### Returns

`CaptureResult` \| `undefined`

The result of the capture, or undefined if exception capture is unavailable.

#### Examples

```js
// Capture a caught exception
try {
  // something that might throw
} catch (error) {
  posthog.captureException(error)
}
```

```js
// With additional properties
posthog.captureException(error, {
  customProperty: 'value',
  anotherProperty: ['I', 'can be a list'],
})
```

### `posthog.startExceptionAutocapture`

```ts
startExceptionAutocapture(config?: ExceptionAutoCaptureConfig): void;
```

Turns exception autocapture on and updates the `capture_exceptions` config option.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `config?` | `ExceptionAutoCaptureConfig` | optional configuration option to control the exception autocapture behavior |

#### Examples

```js
// Start with default exception autocapture rules. No-op if already enabled
posthog.startExceptionAutocapture()
```

```js
// Start and override controls
posthog.startExceptionAutocapture({
  capture_unhandled_errors: true,
  capture_unhandled_rejections: true,
  capture_console_errors: false,
})
```

### `posthog.stopExceptionAutocapture`

```ts
stopExceptionAutocapture(): void;
```

Turns exception autocapture off by setting `capture_exceptions` to `false`.

#### Example

```js
// Stop capturing exceptions automatically
posthog.stopExceptionAutocapture()
```

### `posthog.addExceptionStep`

```ts
addExceptionStep(message: string, properties?: Properties): void;
```

Add a breadcrumb-like step that will be attached to the next captured exception.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `message` | `string` | The step message. |
| `properties?` | `Properties` | Additional context for this step. |

#### Example

```js
posthog.addExceptionStep('Checkout button clicked', {
  checkout_id: 'ch_123',
})
```
