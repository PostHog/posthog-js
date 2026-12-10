# Setup and getting started

## Getting started

The JavaScript Web SDK runs in the browser.

To send your first event, run the AI wizard, add the HTML snippet, or install `posthog-js` and call `posthog.init` once. The snippet and npm install need your project token and host from your [project settings](https://app.posthog.com/project/settings).

After `init`, PostHog captures pageviews and clicks by itself, so loading a page sends your first event to the Activity page in PostHog. Use `capture` for your own events.

For server-side JavaScript, use the [Node.js SDK](https://posthog.com/docs/libraries/node.md).

### Install with the AI wizard

Run the [AI wizard](https://posthog.com/docs/ai-engineering/ai-wizard.md) in your project directory to detect your framework, install PostHog, and configure your project:

```bash
npx -y @posthog/wizard@latest
```

### Install with the HTML snippet

Paste the snippet inside your site's `<head>` tags so PostHog loads on every page. Replace the project token and host with your own.

The snippet loads the latest SDK and calls `init`, so you can skip the package install and initialize steps below.

<!-- prettier-ignore -->
```html
<script>
    !function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.crossOrigin="anonymous",p.async=!0,p.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],Object.defineProperty(u,"toString",{configurable:!0,enumerable:!0,writable:!0,value:function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e}}),Object.defineProperty(u.people,"toString",{configurable:!0,enumerable:!0,writable:!0,value:function(){return u.toString(1)+".people (stub)"}}),o="init capture register register_once register_for_session unregister unregister_for_session getFeatureFlag getFeatureFlagResult isFeatureEnabled reloadFeatureFlags updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures on onFeatureFlags onSessionId getSurveys getActiveMatchingSurveys renderSurvey canRenderSurvey getNextSurveyStep identify setPersonProperties group resetGroups setPersonPropertiesForFlags resetPersonPropertiesForFlags setGroupPropertiesForFlags resetGroupPropertiesForFlags reset get_distinct_id getGroups get_session_id get_session_replay_url alias set_config startSessionRecording stopSessionRecording sessionRecordingStarted captureException loadToolbar get_property getSessionProperty createPersonProfile opt_in_capturing opt_out_capturing has_opted_in_capturing has_opted_out_capturing clear_opt_in_out_capturing debug".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);
    posthog.init('<ph_project_token>', {
        api_host: '<ph_client_api_host>',
        defaults: '<ph_posthog_js_defaults>',
    })
</script>
```

For ES5 support (such as Internet Explorer 11), replace `/static/array.js` in the snippet with `/static/array.full.es5.js`.

To pin the snippet version, change `/static/array.js` in its `p.src` line to `/static/1/array.js` or `/static/<SDK_VERSION>/array.js` and keep the rest unchanged. Minor pins like `/static/1.380/array.js` return 404.

Change the path back to `/static/array.js` to unpin. Snippet paths don't affect npm installs.

For TypeScript types with the `<script>` tag, install `@posthog/types@1` and declare `window.posthog`:

```bash
npm install @posthog/types@1
```

```ts
// posthog.d.ts
import type { PostHog } from '@posthog/types'

declare global {
    interface Window {
        posthog?: PostHog
    }
}

export {}
```

You can also import `PostHogConfig` (as `Partial<PostHogConfig>`) and `Properties` from `@posthog/types` to type config objects and event properties.

`posthog-js`, `posthog-node`, `posthog-react-native`, and `@posthog/react` bundle their own types on npm, so you don't need `@posthog/types` when installing them. `posthog-js-lite` ships different types.

### Install with a package manager

```bash
npm install posthog-js
```

### Initialize

```ts
import posthog from 'posthog-js'

posthog.init('<ph_project_token>', {
    api_host: '<ph_client_api_host>',
    defaults: '<ph_posthog_js_defaults>',
})
```

See [Configuration](https://posthog.com/docs/libraries/js/config.md), [Security](https://posthog.com/docs/libraries/js/security.md), and [Persistence](https://posthog.com/docs/libraries/js/persistence.md) for setup guides.

### Capture an event

```ts
posthog.capture('signed_up', { plan: 'pro' })
```

### Identify a user

```ts
posthog.identify('user_123', { email: 'user@example.com' })
```

## Setup

### `posthog.init`

```ts
init(
   token: string,
   config?: Partial<PostHogConfig>,
   name?: string
): PostHog;
```

Initialize a PostHog SDK instance with your project token and configuration options.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `token` | `string` | Your PostHog project token |
| `config?` | `Partial`\<`PostHogConfig`\> | Configuration options overriding defaults |
| `name?` | `string` | Optional name when running multiple PostHog instances |

#### Returns

`PostHog`

The initialized `PostHog` instance

#### Remarks

Call `posthog.init()` once on page load. If your app already knows the signed-in user at startup,
call `posthog.identify()` inside the `loaded` callback.

At startup, the SDK fetches project remote config (unless already on the page) and evaluates feature flags via `/flags`. `capture()` calls after `init()` don't wait for those responses. In DevTools Network panel, filter by `api_host`. Without a reverse proxy, scripts and remote config load from the regional assets host (such as `us-assets.i.posthog.com`), and `/flags` uses `flags_api_host` if set.

Attribution (UTM and campaign parameters) is read from the URL when an event is captured, and the initial URL is stored on the user's first captured event. Calling `init()` after client-side navigation away from the landing URL loses those URL parameters, though client-side navigation doesn't change `document.referrer`. If you disable `capture_pageview`, capture a custom event on landing to keep attribution. To delay Session Replay while keeping attribution, initialize on page load with `disable_session_recording: true` and call `posthog.startSessionRecording()` later (project settings and consent still apply).

When you initialize extra named instances via the third `name` parameter, each instance is attached
to `posthog[name]` and returned directly. Disable `autocapture: false` on secondary instances so clicks
and pageviews aren't captured twice. See [configuration options](https://posthog.com/docs/libraries/js/config.md).

#### Examples

```js
// Basic initialization
posthog.init('<ph_project_token>', {
    api_host: '<ph_client_api_host>',
    defaults: '<ph_posthog_js_defaults>',
})
```

```js
// Identify inside the loaded callback
posthog.init('<ph_project_token>', {
    api_host: '<ph_client_api_host>',
    loaded: (ph) => {
        ph.identify('user_123', { email: 'user@example.com' })
    },
})
```

```js
// Secondary named instance without duplicate autocapture
const secondary = posthog.init('<other_project_token>', {
    api_host: '<ph_client_api_host>',
    autocapture: false,
}, 'secondary')
secondary.capture('secondary_event')
```

### `posthog.set_config`

```ts
set_config(config: Partial<PostHogConfig>): void;
```

Updates the configuration of the PostHog instance.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `config` | `Partial`\<`PostHogConfig`\> | A dictionary of new configuration values to update |

### `posthog.debug`

```ts
debug(debug?: boolean): void;
```

Enables or disables debug mode for detailed logging.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `debug?` | `boolean` | If true, will enable debug mode. |

#### Remarks

Debug mode logs all PostHog calls to the browser console for troubleshooting.
Can also be enabled by adding `?__posthog_debug=true` to the URL.

Bundled apps (such as React or Vue) usually don't expose `window.posthog`. To run SDK methods from DevTools in Chrome or Firefox (not Safari), initialize with `debug: true`, find `[PostHog.js] Starting in debug mode` in the console, expand the logged object, and right-click `this` to pick **Store as global variable** (creates `temp1` in Chrome or `temp0` in Firefox).

#### Examples

```js
// enable debug mode
posthog.debug(true)
```

```js
// disable debug mode
posthog.debug(false)
```

### `posthog.shutdown`

```ts
shutdown(): Promise<void>;
```

Flushes any queued events and resolves once teardown is complete.

#### Returns

`Promise`\<`void`\>

Resolves once best-effort cleanup and queue flushing complete.

#### Remarks

This exists primarily for parity with the server-side
[Node.js SDK](https://posthog.com/docs/libraries/node.md), whose `shutdown()` you call once before a
process exits. In the browser there is no process to exit, so this method
performs synchronous best-effort extension cleanup, flushes the request
queues, and always resolves.

It is safe to call in isomorphic teardown code (for example a Nuxt/Next module
that calls `shutdown()` on both the server and the client) so the same
symmetric cleanup works in either environment without throwing.

#### Example

```js
// symmetric teardown that runs on both server and client
await posthog.shutdown()
```

### `posthog`

```ts
const posthog: PostHog;
```

The default PostHog JavaScript Web SDK singleton instance.

### `new PostHog(...)`

```ts
new PostHog(): PostHog;
```

Creates an uninitialized PostHog instance.

#### Returns

`PostHog`

#### Remarks

Most browser applications should use the default exported singleton and call `posthog.init()`.
Construct a new instance only when you need to manage a separate SDK instance manually.

#### Example

```js
const instance = new PostHog()
instance.init('<ph_project_token>', { api_host: '<ph_client_api_host>' })
```
