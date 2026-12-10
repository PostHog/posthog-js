# Getting started

The JavaScript Web SDK runs in the browser.

To send your first event, run the AI wizard, add the HTML snippet, or install `posthog-js` and call `posthog.init` once. The snippet and npm install need your project token and host from your [project settings](https://app.posthog.com/project/settings).

After `init`, PostHog captures pageviews and clicks by itself, so loading a page sends your first event to the Activity page in PostHog. Use `capture` for your own events.

For server-side JavaScript, use the [Node.js SDK](/docs/libraries/node).

<a id="installation"></a>

## Install with the AI wizard

Run the [AI wizard](/docs/ai-engineering/ai-wizard) in your project directory to detect your framework, install PostHog, and configure your project:

```bash
npx -y @posthog/wizard@latest
```

## Install with the HTML snippet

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

## Install with a package manager

```bash
npm install posthog-js
```

## Initialize

```ts
import posthog from 'posthog-js'

posthog.init('<ph_project_token>', {
    api_host: '<ph_client_api_host>',
    defaults: '<ph_posthog_js_defaults>',
})
```

See [Configuration](/docs/libraries/js/config), [Security](/docs/libraries/js/security), and [Persistence](/docs/libraries/js/persistence) for setup guides.

<a id="capturing-events"></a>

## Capture an event

```ts
posthog.capture('signed_up', { plan: 'pro' })
```

<a id="identifying-users"></a><a id="anonymous-and-identified-events"></a><a id="capturing-anonymous-events"></a><a id="capturing-identified-events"></a>

## Identify a user

```ts
posthog.identify('user_123', { email: 'user@example.com' })
```
