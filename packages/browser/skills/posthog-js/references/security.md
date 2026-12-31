# Securely install the JavaScript SDK

The [JavaScript SDK](https://posthog.com/docs/libraries/js.md) runs with the same access to your page as your own application code. Use version controls, Subresource Integrity (SRI), Content Security Policy (CSP), and nonces to control how you load it. These controls protect different boundaries; none makes untrusted code safe to run.

## Pin and update SDK versions

If you need to review SDK changes before deployment, follow [snippet versioning](https://posthog.com/docs/libraries/js/config.md#html-snippet-and-script-versioning) for CDN installations or the [package-manager lockfile guidance](https://posthog.com/docs/health-checks/keeping-sdks-current.md#npm-and-package-manager-lockfiles) for npm installations. Use an exact dependency version, commit the lockfile, and enforce frozen installs in CI.

From 1.298.1, `posthog-js` releases are published to npm with provenance, which links each release to the PostHog CI workflow that built it. With the npm CLI, `npm audit signatures` checks registry signatures and verifies provenance when a package has it. It doesn't fail when provenance is missing, and it doesn't check which repository or workflow built the package.

Version pins select releases; they don't verify the bytes returned by a CDN or proxy. The token-specific `/array/<token>/config.js` script isn't pinned by `strict_script_versioning`. From `posthog-js` 1.451.0, the SDK only loads it when [JS snippets](https://posthog.com/docs/js-snippets.md) are enabled with `opt_in_site_apps: true`.

JS snippets run JavaScript that's configured in your PostHog project rather than in your code. A change in PostHog reaches your pages without a deploy, and you can't pin it with SRI. Leave `opt_in_site_apps` off on pages that handle payment details or other sensitive input. To keep JS snippets off for an SDK instance even if `opt_in_site_apps` is set, use [`require_subresource_integrity: true`](#require-integrity-for-extension-scripts).

Review and deploy updates regularly so pins don't prevent security fixes from reaching your users. See [keeping SDKs current](https://posthog.com/docs/health-checks/keeping-sdks-current.md).

### Versioned external scripts

`array.js` is only the initial SDK bundle. Features load extra scripts on demand, including `recorder.js` for [Session Replay](https://posthog.com/docs/session-replay.md), `surveys.js` for [Surveys](https://posthog.com/docs/surveys.md), and `toolbar.js` for the [toolbar](https://posthog.com/docs/toolbar.md).

By default, these scripts use query-string compatibility URLs such as `/static/recorder.js?v=1.380.0`. Enable `strict_script_versioning: true` whenever your asset host or reverse proxy serves versioned `/static/<SDK_VERSION>/*` paths so feature scripts load from exact version paths such as `/static/1.380.0/recorder.js`:

```js
posthog.init('<ph_project_token>', {
    api_host: '<ph_client_api_host>',
    defaults: '<ph_posthog_js_defaults>',
    strict_script_versioning: true,
})
```

Versioned paths select a release rather than verifying bytes. To verify extension scripts against hashes built into the SDK, also enable [`require_subresource_integrity: true`](#require-integrity-for-extension-scripts).

## Use Subresource Integrity with a pinned script

Subresource Integrity (SRI) lets the browser check a downloaded script against an expected cryptographic hash before executing it. Use it with an exact-version URL, not a moving URL such as `/static/array.js` or `/static/1/array.js`.

### Download and review the integrity manifest

Release integrity manifests and the loader's `data-core-integrity` attribute require `posthog-js` [1.445.0 or later](https://github.com/PostHog/posthog-js/releases/tag/posthog-js%401.445.0). Use the release manifest's SHA-384 hashes instead of calculating them manually.

Download the manifest during your dependency approval or deployment process. Replace `<SDK_VERSION>` in all examples with the same exact release you have reviewed.

```bash
curl --fail --show-error --silent --location \
  "https://us-assets.i.posthog.com/static/<SDK_VERSION>/integrity.json" \
  --output posthog-integrity.json
```

The manifest's `files` object maps asset filenames to complete SRI values, such as `"array.js": "sha384-..."`. Use `files["array.js"]` for the core SDK and `files["loader.js"]` for the static loader. The npm package also includes its build's manifest at `dist/integrity.json`.

Use the CDN manifest from the regional asset host you serve; regional toolbar assets can differ. If you use a reverse proxy, it must serve the same approved bytes. Review the release and assets through your normal dependency approval process, then store the selected hashes in your application source or build artifacts.

A manifest from a compromised server doesn't establish that the code is trustworthy. Don't fetch expected hashes dynamically at page load.

### Add the hashes to the SDK loader

Use this loader instead of the inline snippet. Set `integrity` to `files["loader.js"]` and `data-core-integrity` to `files["array.js"]` from your approved manifest:

```html
<script
    src="https://us-assets.i.posthog.com/static/<SDK_VERSION>/loader.js"
    integrity="sha384-<LOADER_SHA384_BASE64_DIGEST>"
    data-core-integrity="sha384-<ARRAY_SHA384_BASE64_DIGEST>"
    data-project-token="<ph_project_token>"
    crossorigin="anonymous"
></script>
```

If you serve the loader through a reverse proxy, set `data-api-host` to your ingestion URL. Move existing initialization options into `data-config` as JSON. For function-valued options, set `data-defer-init="true"` and call `posthog.init(...)` explicitly.

Replace both complete hash placeholders and the project token. When upgrading, update the version and both hashes together. If a hash doesn't match, the browser blocks execution; don't retry without integrity.

Cross-origin SRI requires CORS response headers. PostHog's asset hosts provide these; preserve them if you use a cross-origin proxy.

### Understand the coverage

These hashes protect only `loader.js` and `array.js`. By default, they don't protect the additional scripts the SDK loads at runtime, such as the recorder, surveys, toolbar, or `config.js` (from `posthog-js` 1.451.0, loaded only with `opt_in_site_apps: true`). To verify the SDK's feature scripts too, [require integrity for extension scripts](#require-integrity-for-extension-scripts). To avoid runtime executable downloads altogether, [bundle the SDK without external scripts](#bundle-the-sdk-without-external-scripts).

### Require integrity for extension scripts

From `posthog-js` [1.452.0](https://github.com/PostHog/posthog-js/releases/tag/posthog-js%401.452.0), set `require_subresource_integrity: true` to also verify the scripts the SDK loads at runtime, such as the session recorder and surveys:

```js
posthog.init('<ph_project_token>', {
    api_host: '<ph_client_api_host>',
    require_subresource_integrity: true,
})
```

With the loader, add it to `data-config` instead.

You don't copy any new hashes. The SDK contains the hash of `extension-integrity.js`, a small file from the same release that holds the hash of every feature script. The SDK loads and verifies that file first, then uses it to verify each feature script. Pin the SDK itself first, with the loader hashes above or an exact npm version. If a feature script doesn't match, the browser blocks it and that feature stays off. If `extension-integrity.js` doesn't match or can't load, no feature script loads.

With this option on:

- The [toolbar](https://posthog.com/docs/toolbar.md) and [JS snippets](https://posthog.com/docs/js-snippets.md) don't load, because their code can't be pinned to a hash.
- Your asset host or [reverse proxy](https://posthog.com/docs/advanced/proxy.md) must serve `/static/<SDK_VERSION>/*` unchanged, with CORS headers. PostHog's asset hosts already do.
- If you host the scripts yourself, or allow only specific files through a proxy, a CSP or `prepare_external_dependency_script`, include `/static/<SDK_VERSION>/extension-integrity.js`. Releases that need it list it in `integrity.json`.

It doesn't cover third-party widgets such as Intercom. Set it on every PostHog SDK instance on the page.

## Configure Content Security Policy

CSP limits which resources the browser can load and which scripts it can execute. Follow the [CSP directives guide](https://posthog.com/docs/advanced/content-security-policy.md#content-security-policy-directives-needed) for SDK scripts, API connections, workers, and optional toolbar resources.

Keep `script-src` and `connect-src` separate in your review: permitting event ingestion doesn't require permitting remote JavaScript. From `posthog-js` 1.451.0, the SDK fetches project configuration from the assets host as JSON, so `connect-src` must allow the assets host. The SDK loads executable `config.js` through `script-src` only when `opt_in_site_apps` is `true`. Bundling the SDK doesn't remove the need to permit its API requests. Test the features you enable before enforcing your policy, and use browser console reports to find blocked resources rather than broadly adding `unsafe-inline` or `unsafe-eval`.

CSP limits where code can load from and send data to. It doesn't stop code that already runs on your page from changing the page, for example by swapping a payment detail or a wallet address. `connect-src` also doesn't cover every way data can leave the page, such as navigation, image requests, or WebRTC data channels. Treat CSP as one layer, alongside SRI and pinned versions.

For example, injected code can download a payload, run it with `eval`, and send stolen data over a WebRTC connection that it sets up through the attacker's server. A `script-src` without `unsafe-eval` blocks the payload from running, and a narrow `connect-src` can block the requests that set up the connection. Chrome 152 and later support Connection Allowlists, which block WebRTC unless you allow it. The allowlist covers every connection the page makes, so include your PostHog API and asset hosts. Firefox and Safari don't support them yet, and the CSP `webrtc` directive isn't widely supported either. The SDK doesn't use WebRTC, and only the optional [toolbar hedgehog mode](https://posthog.com/docs/advanced/content-security-policy.md#hedgehog-mode) needs `unsafe-eval`.

Use [CSP tracking](https://posthog.com/docs/csp-tracking.md) to test your policy in report-only mode before enforcement and monitor violations after deployment.

A [reverse proxy](https://posthog.com/docs/advanced/proxy.md) changes where requests go. It doesn't verify script contents or reduce the privileges of code running on your page.

## Use nonces for authorized scripts and styles

Follow [supporting nonce directives](https://posthog.com/docs/advanced/content-security-policy.md#supporting-nonce-directives) for SDK configuration. Generate an unpredictable nonce for each HTML response, and authorize the initial installation code as well as SDK-created elements.

Nonces authorize execution; they don't verify script contents or replace SRI.

## Bundle the SDK without external scripts

To avoid runtime executable downloads, [install the SDK from npm with a package manager](https://posthog.com/docs/libraries/js.md#option-2-install-via-package-manager) and follow [prevent runtime script downloads](https://posthog.com/docs/libraries/js.md#bundle-extensions) for the no-external import options and feature trade-offs. Installing from npm with the default `posthog-js` import doesn't prevent dependency downloads.

Set `disable_external_dependency_loading: true` at the first initialization of every SDK instance. This blocks the standard SDK script loader, including executable `config.js` when `opt_in_site_apps` is `true`. Without preloaded configuration, the SDK requests project configuration as JSON. Configuration, flags, and events still use the network. See the [SDK configuration reference](https://posthog.com/docs/libraries/js/1.x.x.md#posthogconfig) for available controls.

Don't combine this setup with the snippet, tag-manager installations, or another permissively configured SDK copy. No-external builds don't remove a shared loader or renderer already registered by another bundle.

Preventing script downloads doesn't sanitize remote HTML or disable bundled renderers. Review remotely configured UI separately. This setup doesn't isolate the SDK from your page or protect against a compromised package or build pipeline.

Once bundled, the SDK is part of your own static files, so protect them the same way. Serve them from versioned URLs and add `integrity` and `crossorigin` to their `<script>` tags. Most bundlers can generate these hashes with an SRI plugin. This blocks files that are changed on your CDN or host after deployment, but not code that was compromised before or during your build. If your bundler splits code into chunks that load at runtime, make sure those requests carry integrity hashes too, not only the entry `<script>` tags. A cross-origin CDN must return CORS headers, and SRI only helps if an attacker can't also change the HTML that contains the hashes.

## Review data access and verify your installation

Use only your public project token in browser code, never a [personal API key](https://posthog.com/docs/api/personal-api-keys.md). Client-side feature flags aren't authorization checks; enforce access control on your server.

Review [data collection and consent](https://posthog.com/docs/privacy/data-collection.md) and [session replay masking](https://posthog.com/docs/session-replay/privacy.md) separately. Capture opt-out settings aren't a guarantee of no network requests or script downloads.

Before deployment and after each upgrade:

- Use a clean browser profile to check the Network panel during initialization, event capture, feature flag evaluation, and optional features.
- Check for duplicate SDK installations, unexpected executable downloads, CSP violations, and integrity failures.
- For the no-external setup, verify that JSON configuration, flags, and events work without vendor script downloads. Test without CSP first, then with CSP, so blocked requests don't hide unwanted loading attempts.
- For SRI, test that an incorrect hash blocks execution and that the correct hash loads the SDK. With `require_subresource_integrity`, also check that `extension-integrity.js` and the feature scripts load with an `integrity` attribute. Check any proxy or CDN transformations that could change the bytes.
