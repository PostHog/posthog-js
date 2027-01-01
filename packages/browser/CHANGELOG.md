# posthog-js

## 1.469.0

### Minor Changes

- [#6412](https://github.com/PostHog/posthog-js/pull/6412) [`dbb8f35`](https://github.com/PostHog/posthog-js/commit/dbb8f352fd7bace2063b4ce3b0ae85881c442d8f) Thanks [@ReeceJones](https://github.com/ReeceJones)! - Add `obscurePath` for reverse proxies that decode randomized request paths.
  (2026-12-31)

## 1.468.1

### Patch Changes

- [`17d9355`](https://github.com/PostHog/posthog-js/commit/17d9355a3760c9443f6f8e0f62674fe4e19050d7) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay records a cleared masked field as empty instead of showing its default value
  (2026-12-31)

- [#6368](https://github.com/PostHog/posthog-js/pull/6368) [`8729a97`](https://github.com/PostHog/posthog-js/commit/8729a9701754635a41c5020ade35e784f7fc3bc5) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay masks inputs whose `autocomplete` is a password or a one-time code
  (2026-12-31)

- [#6358](https://github.com/PostHog/posthog-js/pull/6358) [`708a5a8`](https://github.com/PostHog/posthog-js/commit/708a5a81bdb29be556bd4732388c5d86de344e19) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay masks the value of `ph-ignore-input` fields in snapshots
  (2026-12-31)

- [#6317](https://github.com/PostHog/posthog-js/pull/6317) [`04ae2d4`](https://github.com/PostHog/posthog-js/commit/04ae2d451d1079741e50eb7c9120035f93409429) Thanks [@baggelisp](https://github.com/baggelisp)! - `PostHogFeature` captures `$feature_view` and `$feature_interaction` for the new flag when its `flag` prop changes. `useFeatureFlagEnabled`, `useFeatureFlagVariantKey`, `useFeatureFlagPayload` and `useFeatureFlagResult` no longer return the previous flag's value for one render after `flag` or the client changes.
  (2026-12-31)

- [#6372](https://github.com/PostHog/posthog-js/pull/6372) [`30f4225`](https://github.com/PostHog/posthog-js/commit/30f4225a8ee35d6f7b9cabfc8bb6c094ed6b7cd9) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay no longer records the value of a blocked radio button when another one in its group is picked
  (2026-12-31)
- Updated dependencies [[`8729a97`](https://github.com/PostHog/posthog-js/commit/8729a9701754635a41c5020ade35e784f7fc3bc5), [`708a5a8`](https://github.com/PostHog/posthog-js/commit/708a5a81bdb29be556bd4732388c5d86de344e19)]:
  - @posthog/types@1.430.3
  - @posthog/browser-common@0.17.1

## 1.468.0

### Minor Changes

- [#6411](https://github.com/PostHog/posthog-js/pull/6411) [`e37b5ad`](https://github.com/PostHog/posthog-js/commit/e37b5ad97d62ecd1162826c4a98f0858a5c68c30) Thanks [@haacked](https://github.com/haacked)! - Keep the properties a project's test-account filter reads on minimal `$feature_flag_called` events, from the keep list in `/flags` responses and local-evaluation definitions.
  (2026-12-30)

### Patch Changes

- Updated dependencies [[`e37b5ad`](https://github.com/PostHog/posthog-js/commit/e37b5ad97d62ecd1162826c4a98f0858a5c68c30)]:
  - @posthog/core@1.75.0
  - @posthog/browser-common@0.17.0

## 1.467.18

### Patch Changes

- [#6357](https://github.com/PostHog/posthog-js/pull/6357) [`3ea947a`](https://github.com/PostHog/posthog-js/commit/3ea947a8f4754723262f23dab5fa88e6b3d3044f) Thanks [@cavalcanticampos](https://github.com/cavalcanticampos)! - Stop heatmap click and mousemove handlers from throwing uncaught errors into the page when recording a point fails.
  (2026-12-30)

- [#6330](https://github.com/PostHog/posthog-js/pull/6330) [`1f15466`](https://github.com/PostHog/posthog-js/commit/1f154661d885db418a33c33aa11f3de7a30d5485) Thanks [@suryaprakashpandey](https://github.com/suryaprakashpandey)! - Mask personal data query params in the `url.full` attribute of captured logs when `mask_personal_data_properties` is on, including params listed in `custom_personal_data_properties`. Logs previously sent the page URL unmasked.
  (2026-12-30)

- [#6287](https://github.com/PostHog/posthog-js/pull/6287) [`f322412`](https://github.com/PostHog/posthog-js/commit/f322412a67e81ef60e98baa6824fa3e8f1362e9d) Thanks [@josunghoon53](https://github.com/josunghoon53)! - Detect the Pixel Tablet as a tablet: `$device_type` is now `Tablet` and `$device` is `Android Tablet` instead of `Mobile` and `Android`.
  (2026-12-30)

- [#6286](https://github.com/PostHog/posthog-js/pull/6286) [`151ccdd`](https://github.com/PostHog/posthog-js/commit/151ccdd8f2b617758c8adcf32ee1a8d0e6d0d416) Thanks [@itsvedantkumar](https://github.com/itsvedantkumar)! - `posthog.reset()` now also clears which surveys were abandoned, so the next person on the same browser sends `survey abandoned` when they leave a survey half answered, even if the previous person already abandoned it.
  (2026-12-30)
- Updated dependencies [[`f322412`](https://github.com/PostHog/posthog-js/commit/f322412a67e81ef60e98baa6824fa3e8f1362e9d), [`151ccdd`](https://github.com/PostHog/posthog-js/commit/151ccdd8f2b617758c8adcf32ee1a8d0e6d0d416), [`22ac0d1`](https://github.com/PostHog/posthog-js/commit/22ac0d1676966d40bfc6d2168950260cb8369a31)]:
  - @posthog/core@1.74.9
  - @posthog/browser-common@0.16.21

## 1.467.17

### Patch Changes

- [#6391](https://github.com/PostHog/posthog-js/pull/6391) [`617f2ce`](https://github.com/PostHog/posthog-js/commit/617f2ce2773123599bdf1e1a3ab4c82fb888fc2a) Thanks [@Abhist17](https://github.com/Abhist17)! - Keep refilling the exception and session replay rate limits after the system clock moves backward
  (2026-12-29)
- Updated dependencies [[`617f2ce`](https://github.com/PostHog/posthog-js/commit/617f2ce2773123599bdf1e1a3ab4c82fb888fc2a)]:
  - @posthog/core@1.74.8

## 1.467.16

### Patch Changes

- [#6402](https://github.com/PostHog/posthog-js/pull/6402) [`3aef82b`](https://github.com/PostHog/posthog-js/commit/3aef82b089287352049025b64deacecfbae6b712) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Fix scroll depth tracking causing "ResizeObserver loop completed with undelivered notifications" errors on pages where another script changes the page height.
  (2026-12-29)

- [#6403](https://github.com/PostHog/posthog-js/pull/6403) [`a5ae2dd`](https://github.com/PostHog/posthog-js/commit/a5ae2dd57e75831a21c4661d5404af9c319aa2b7) Thanks [@bujnovskyf](https://github.com/bujnovskyf)! - Recognize Claude, Perplexity and Mistral crawlers and user-triggered fetchers in bot detection.
  (2026-12-29)

- [#6399](https://github.com/PostHog/posthog-js/pull/6399) [`188ae0b`](https://github.com/PostHog/posthog-js/commit/188ae0b7dba2b1df4d889a773e640baf2a0dc862) Thanks [@sandeep97reddy](https://github.com/sandeep97reddy)! - fix: prevent duplicate site app initialization, duplicate event listeners, and stuck event buffering
  (2026-12-29)
- Updated dependencies [[`a5ae2dd`](https://github.com/PostHog/posthog-js/commit/a5ae2dd57e75831a21c4661d5404af9c319aa2b7)]:
  - @posthog/core@1.74.7

## 1.467.15

### Patch Changes

- [#6298](https://github.com/PostHog/posthog-js/pull/6298) [`41f4965`](https://github.com/PostHog/posthog-js/commit/41f4965b0c5992b3958fde9bf262f45d0c0718f7) Thanks [@clr182](https://github.com/clr182)! - Keep `@media` and `@layer` rules in place in replays when a long `<style>` element was recorded as several text nodes, as iOS Safari does.
  (2026-12-29)

## 1.467.14

### Patch Changes

- [#6394](https://github.com/PostHog/posthog-js/pull/6394) [`b309b9d`](https://github.com/PostHog/posthog-js/commit/b309b9dc064678a6ef014540fd0e8b5283193bb6) Thanks [@cavalcanticampos](https://github.com/cavalcanticampos)! - fix: treat `Object.prototype` keys such as `constructor` as unknown property filter operators
  (2026-12-28)
- Updated dependencies [[`b309b9d`](https://github.com/PostHog/posthog-js/commit/b309b9dc064678a6ef014540fd0e8b5283193bb6)]:
  - @posthog/core@1.74.6
  - @posthog/browser-common@0.16.20

## 1.467.13

### Patch Changes

- [#6355](https://github.com/PostHog/posthog-js/pull/6355) [`e7fe6dd`](https://github.com/PostHog/posthog-js/commit/e7fe6dd5eef8093a7ab85c7220f1b62f6d0299af) Thanks [@ioannisj](https://github.com/ioannisj)! - Extend credit card redaction to Mastercard 2-series prefixes (2221-2720) and 19-digit Visa PANs, and require Luhn validation for whole-value autocapture card matches so Luhn-invalid IDs are preserved
  (2026-12-24)
- Updated dependencies [[`e7fe6dd`](https://github.com/PostHog/posthog-js/commit/e7fe6dd5eef8093a7ab85c7220f1b62f6d0299af)]:
  - @posthog/core@1.74.5
  - @posthog/browser-common@0.16.19

## 1.467.12

### Patch Changes

- [#6332](https://github.com/PostHog/posthog-js/pull/6332) [`0bb7d5a`](https://github.com/PostHog/posthog-js/commit/0bb7d5a490c08afbe44a47d73f65447612f3405c) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Respect the page's referrer policy, such as `no-referrer`, on Fetch requests while still omitting page paths and query strings from referrers. On `no-referrer` pages using a same-origin reverse proxy, session replay turns off if authorized domains are set, and the Support widget turns off if its Allowed domains are set, unless the proxy adds an `Origin` header with the site's origin.
  (2026-12-23)

## 1.467.11

### Patch Changes

- [#6309](https://github.com/PostHog/posthog-js/pull/6309) [`76bee03`](https://github.com/PostHog/posthog-js/commit/76bee030d05a9760126bec6551cf20175775ec17) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - perf: reduce per-capture sessionStorage and serialization overhead
  (2026-12-23)

## 1.467.10

### Patch Changes

- [#6307](https://github.com/PostHog/posthog-js/pull/6307) [`64e315f`](https://github.com/PostHog/posthog-js/commit/64e315f6acc2a0319c8a98b07cb76d18043ba46d) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - perf: reduce redundant cookie and storage I/O during persistence writes and event capture
  (2026-12-23)
- Updated dependencies [[`64e315f`](https://github.com/PostHog/posthog-js/commit/64e315f6acc2a0319c8a98b07cb76d18043ba46d)]:
  - @posthog/browser-common@0.16.18

## 1.467.9

### Patch Changes

- [#6285](https://github.com/PostHog/posthog-js/pull/6285) [`7948d7c`](https://github.com/PostHog/posthog-js/commit/7948d7c019189987db35dc90fe53dd0162e3fcca) Thanks [@josunghoon53](https://github.com/josunghoon53)! - Detect Microsoft Edge on iOS and Android from its `EdgiOS/` and `EdgA/` user agent markers: `$browser` now reports `Microsoft Edge` instead of `Mobile Safari` or `Chrome`, so Mobile Safari and Chrome counts drop for that traffic.
  (2026-12-23)
- Updated dependencies [[`7948d7c`](https://github.com/PostHog/posthog-js/commit/7948d7c019189987db35dc90fe53dd0162e3fcca)]:
  - @posthog/core@1.74.4

## 1.467.8

### Patch Changes

- [#6306](https://github.com/PostHog/posthog-js/pull/6306) [`525426c`](https://github.com/PostHog/posthog-js/commit/525426cb6dcc00b2991664be2e6b50c40108a884) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Cache static environment properties (timezone and user-agent/device detection) across event captures to reduce per-capture CPU overhead.
  (2026-12-23)
- Updated dependencies [[`525426c`](https://github.com/PostHog/posthog-js/commit/525426cb6dcc00b2991664be2e6b50c40108a884), [`93cdc31`](https://github.com/PostHog/posthog-js/commit/93cdc310d08e714a4494147f751985ed5379bf16)]:
  - @posthog/browser-common@0.16.17
  - @posthog/core@1.74.3

## 1.467.7

### Patch Changes

- [#6305](https://github.com/PostHog/posthog-js/pull/6305) [`28c1dfa`](https://github.com/PostHog/posthog-js/commit/28c1dfafeb11013480e25267543162adb45ed7a3) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Skip redundant initial person info computation and cookie truncation on repeated captures
  (2026-12-22)

## 1.467.6

### Patch Changes

- [#6325](https://github.com/PostHog/posthog-js/pull/6325) [`a71095f`](https://github.com/PostHog/posthog-js/commit/a71095fed1e285c0f469b634ba61348d5c065440) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop bundling the unused persisted-property key list in the browser SDK, making it about 0.4 KB gzipped smaller
  (2026-12-22)
- Updated dependencies [[`a71095f`](https://github.com/PostHog/posthog-js/commit/a71095fed1e285c0f469b634ba61348d5c065440)]:
  - @posthog/core@1.74.2
  - @posthog/browser-common@0.16.16

## 1.467.5

### Patch Changes

- [#6323](https://github.com/PostHog/posthog-js/pull/6323) [`0783fdc`](https://github.com/PostHog/posthog-js/commit/0783fdcb2a40e0c085225797057aa318f1d7631a) Thanks [@marandaneto](https://github.com/marandaneto)! - Compile optional chaining to a shorter form, making `array.js`, `module.js` and `main.js` about 1 KB gzipped smaller
  (2026-12-22)

## 1.467.4

### Patch Changes

- [#6245](https://github.com/PostHog/posthog-js/pull/6245) [`fbe673e`](https://github.com/PostHog/posthog-js/commit/fbe673ea23083ed3c9be35aa5d650346973e2ab0) Thanks [@ruangustavo](https://github.com/ruangustavo)! - Session replay no longer re-encodes data URI images that are blocked.
  (2026-12-22)

## 1.467.3

### Patch Changes

- [#6014](https://github.com/PostHog/posthog-js/pull/6014) [`6da7641`](https://github.com/PostHog/posthog-js/commit/6da76411a61fa2e0e5c9f98ab89f6875f97328f6) Thanks [@haacked](https://github.com/haacked)! - Keep `$ip`, `$cookieless_mode`, `$raw_user_agent`, `$host`, `$timezone` and `$cookieless_extra` on minimal `$feature_flag_called` events, so cookieless ingestion no longer drops them and posthog-node keeps the visitor IP its framework integrations attach.
  (2026-12-21)

- [#6016](https://github.com/PostHog/posthog-js/pull/6016) [`f6d3194`](https://github.com/PostHog/posthog-js/commit/f6d3194f8668bbcddb2f9f3cdbf8c25f96dbda71) Thanks [@haacked](https://github.com/haacked)! - Keep the browser, OS, device type and viewport properties on minimal `$feature_flag_called` events from client SDKs, so a flag call that starts a session no longer blanks the session's initial device properties. Minimal events marked with `$is_server: true` drop `$current_url` and these device properties, because on a server they describe the backend request. posthog-node therefore strips them unless its `isServer` option is `false`. Minimal events from every SDK drop `$pathname`.
  (2026-12-21)
- Updated dependencies [[`6da7641`](https://github.com/PostHog/posthog-js/commit/6da76411a61fa2e0e5c9f98ab89f6875f97328f6), [`f6d3194`](https://github.com/PostHog/posthog-js/commit/f6d3194f8668bbcddb2f9f3cdbf8c25f96dbda71)]:
  - @posthog/core@1.74.1

## 1.467.2

### Patch Changes

- [#6271](https://github.com/PostHog/posthog-js/pull/6271) [`c847a30`](https://github.com/PostHog/posthog-js/commit/c847a30bc4a28e362ce7dfc419245c3debd86be1) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Stop copy and cut autocapture (`capture_copied_text`) from sending the selected text when the selection includes a `ph-no-capture` or `ph-sensitive` element.
  (2026-12-18)
- Updated dependencies [[`c847a30`](https://github.com/PostHog/posthog-js/commit/c847a30bc4a28e362ce7dfc419245c3debd86be1)]:
  - @posthog/browser-common@0.16.15

## 1.467.1

### Patch Changes

- [#6252](https://github.com/PostHog/posthog-js/pull/6252) [`9645be0`](https://github.com/PostHog/posthog-js/commit/9645be092bccea1a5028e0c83f4220f2a97bae64) Thanks [@fasyy612](https://github.com/fasyy612)! - Redact session replay network bodies that contain a credential keyword in any letter case, such as `accessToken`, `apiKey` or `Password`. The default scrubber matched only lowercase keywords.
  (2026-12-18)
- Updated dependencies [[`699453a`](https://github.com/PostHog/posthog-js/commit/699453af3fd2498a8db8e041204994d5bcc5e684), [`9645be0`](https://github.com/PostHog/posthog-js/commit/9645be092bccea1a5028e0c83f4220f2a97bae64)]:
  - @posthog/core@1.74.0
  - @posthog/browser-common@0.16.14

## 1.467.0

### Minor Changes

- [#6247](https://github.com/PostHog/posthog-js/pull/6247) [`30371e1`](https://github.com/PostHog/posthog-js/commit/30371e102a247a6caed723ce1a064fe8edda6b1e) Thanks [@haacked](https://github.com/haacked)! - When the experimental `metrics.flags` option is on, the browser SDK splits the network time of each `/flags` attempt into phases from the request's Resource Timing entry. `posthog.flags.request.queue_duration`, `dns_duration`, `connect_duration`, `response_wait_duration` and `download_duration` add up to `posthog.flags.request.network_duration`. `posthog.flags.request.tls_duration` records the TLS part of connect time. These histograms carry the attributes of `posthog.flags.request.duration` plus `posthog.connection.reused`, which is true when the request used a connection that started before it, and `posthog.connection.protocol`. The SDK records the phases only when every time in the entry is set and in order, and not for requests that a service worker handles. Browsers expose these times for a cross-origin request only when the response has a `Timing-Allow-Origin` header that allows the page's origin, so without that header the SDK records no phases. An attempt that gets no response, such as one the SDK aborts on timeout, records no phases. The existing histograms are unchanged. The option, the metric names, and their attributes may change or be removed in any release.
  (2026-12-18)

### Patch Changes

- [#6168](https://github.com/PostHog/posthog-js/pull/6168) [`99db3c3`](https://github.com/PostHog/posthog-js/commit/99db3c37860b49a17a7295e001dcf6fc95f1ce12) Thanks [@okxint](https://github.com/okxint)! - Send queued events as soon as the page is hidden, so they aren't lost when a mobile browser closes a background tab
  (2026-12-18)

- [#6230](https://github.com/PostHog/posthog-js/pull/6230) [`4bfc329`](https://github.com/PostHog/posthog-js/commit/4bfc329afb8f8a84d0bddae294e552f2ef927eba) Thanks [@josunghoon53](https://github.com/josunghoon53)! - Detect `$search_engine` from the referrer host only, so a referrer whose path or query mentions a search engine (such as `https://github.com/google/zx`) is no longer counted as a search referral. Google is matched on Google's own domains only, so ad referrers such as `googleadservices.com` no longer get `$search_engine=google`.
  (2026-12-18)

- [#6203](https://github.com/PostHog/posthog-js/pull/6203) [`9d60438`](https://github.com/PostHog/posthog-js/commit/9d604385174b04706805cc390ef8c141a013dc7b) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Reduce browser SDK bundle size by removing duplicate internal helpers.
  (2026-12-18)
- Updated dependencies [[`30371e1`](https://github.com/PostHog/posthog-js/commit/30371e102a247a6caed723ce1a064fe8edda6b1e), [`4bfc329`](https://github.com/PostHog/posthog-js/commit/4bfc329afb8f8a84d0bddae294e552f2ef927eba)]:
  - @posthog/types@1.430.2
  - @posthog/browser-common@0.16.13

## 1.466.2

### Patch Changes

- [#6202](https://github.com/PostHog/posthog-js/pull/6202) [`3016155`](https://github.com/PostHog/posthog-js/commit/3016155f0f5f6207b8ad26098c65c2437359ad5d) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Reduce browser SDK bundle size by ~1 KB by deduplicating Meta Conversions API identifier (`$fbc`/`$fbp`) handling.
  (2026-12-17)

## 1.466.1

### Patch Changes

- [#6201](https://github.com/PostHog/posthog-js/pull/6201) [`8fc0ac7`](https://github.com/PostHog/posthog-js/commit/8fc0ac79e9013f2b2e65e3009b0986e4c5075d5d) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Reduce browser SDK bundle size by ~2.3 KB by tree-shaking default persistence key policy entries.
  (2026-12-17)

## 1.466.0

### Minor Changes

- [#6198](https://github.com/PostHog/posthog-js/pull/6198) [`f126d80`](https://github.com/PostHog/posthog-js/commit/f126d80fae6841da9e57ce3decddad05c99b4eb1) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Promote `extensionClasses` to a supported config option and deprecate `__extensionClasses`.
  (2026-12-17)

### Patch Changes

- [#6178](https://github.com/PostHog/posthog-js/pull/6178) [`9bc952b`](https://github.com/PostHog/posthog-js/commit/9bc952b5e9d069b3be36da762ed5358258c67111) Thanks [@itsvedantkumar](https://github.com/itsvedantkumar)! - Show a survey's open choice label as written, so existing open choices lose the colon that was always added ("Other:" now shows as "Other"); to keep it, add the colon to the choice text.
  (2026-12-17)
- Updated dependencies [[`9bc952b`](https://github.com/PostHog/posthog-js/commit/9bc952b5e9d069b3be36da762ed5358258c67111)]:
  - @posthog/browser-common@0.16.12

## 1.465.2

### Patch Changes

- [#6237](https://github.com/PostHog/posthog-js/pull/6237) [`73cbf77`](https://github.com/PostHog/posthog-js/commit/73cbf77e857320495ea959402e27fdffa29aa722) Thanks [@marandaneto](https://github.com/marandaneto)! - docs: explain that setPersonProperties before identify creates a billed person profile under identified_only
  (2026-12-17)
- Updated dependencies [[`73cbf77`](https://github.com/PostHog/posthog-js/commit/73cbf77e857320495ea959402e27fdffa29aa722)]:
  - @posthog/core@1.73.7
  - @posthog/types@1.430.1

## 1.465.1

### Patch Changes

- [#6231](https://github.com/PostHog/posthog-js/pull/6231) [`bd02d41`](https://github.com/PostHog/posthog-js/commit/bd02d41415350a33d140caa938cab246995c4bba) Thanks [@josunghoon53](https://github.com/josunghoon53)! - Read `$initial_ph_keyword` from the stored initial referrer instead of the current page referrer.
  (2026-12-17)
- Updated dependencies [[`bd02d41`](https://github.com/PostHog/posthog-js/commit/bd02d41415350a33d140caa938cab246995c4bba)]:
  - @posthog/browser-common@0.16.11

## 1.465.0

### Minor Changes

- [#6100](https://github.com/PostHog/posthog-js/pull/6100) [`1bbc80e`](https://github.com/PostHog/posthog-js/commit/1bbc80ea3101edfc99490a164acd7a7a37a3561d) Thanks [@ksvat](https://github.com/ksvat)! - Add `posthog.markUserActivity()` so apps without DOM input, such as voice apps, keep sessions and recordings active
  (2026-12-17)

### Patch Changes

- [#5848](https://github.com/PostHog/posthog-js/pull/5848) [`b38619c`](https://github.com/PostHog/posthog-js/commit/b38619c66e8721ccac3a1851eb4feaf088552543) Thanks [@heavykenny](https://github.com/heavykenny)! - Recover a failed session replay upload when a supported browser reloads the same tab.
  (2026-12-17)
- Updated dependencies [[`1bbc80e`](https://github.com/PostHog/posthog-js/commit/1bbc80ea3101edfc99490a164acd7a7a37a3561d), [`b38619c`](https://github.com/PostHog/posthog-js/commit/b38619c66e8721ccac3a1851eb4feaf088552543)]:
  - @posthog/types@1.430.0
  - @posthog/browser-common@0.16.10

## 1.464.2

### Patch Changes

- [#5892](https://github.com/PostHog/posthog-js/pull/5892) [`006079f`](https://github.com/PostHog/posthog-js/commit/006079fb2b09258b700d63ab93c7d9581dfb9c1f) Thanks [@jakesciotto](https://github.com/jakesciotto)! - Stop `$dead_click` and `$dead_swipe` from reporting a click or swipe made before a consent change, such as an opt-out followed by an opt-in, a switch into or out of cookieless mode, a consent change in another tab, or a `reset()`.
  (2026-12-16)

## 1.464.1

### Patch Changes

- [#6239](https://github.com/PostHog/posthog-js/pull/6239) [`83375cd`](https://github.com/PostHog/posthog-js/commit/83375cd8bf469c464ca66fc87b7d231a4745a702) Thanks [@adboio](https://github.com/adboio)! - Remove leftover product tours handling from survey event matching. `SurveyEventProperties.PRODUCT_TOUR_ID` and `RemoteConfig.productTours` are now deprecated.
  (2026-12-16)
- Updated dependencies [[`83375cd`](https://github.com/PostHog/posthog-js/commit/83375cd8bf469c464ca66fc87b7d231a4745a702)]:
  - @posthog/browser-common@0.16.9

## 1.464.0

### Minor Changes

- [#5981](https://github.com/PostHog/posthog-js/pull/5981) [`8a04a7b`](https://github.com/PostHog/posthog-js/commit/8a04a7bd41807b9bdeecdcd72f91db85ff9a8bbc) Thanks [@adboio](https://github.com/adboio)! - Remove product tours. `posthog.productTours`, its types, the `disable_product_tours` option and the `posthog-js/dist/product-tours`, `posthog-js/dist/product-tours-preview` and `posthog-js/dist/element-inference` imports remain as deprecated no-ops so existing code keeps working.
  (2026-12-16)

### Patch Changes

- Updated dependencies [[`8a04a7b`](https://github.com/PostHog/posthog-js/commit/8a04a7bd41807b9bdeecdcd72f91db85ff9a8bbc)]:
  - @posthog/types@1.429.3

## 1.463.0

### Minor Changes

- [#6209](https://github.com/PostHog/posthog-js/pull/6209) [`5b2e345`](https://github.com/PostHog/posthog-js/commit/5b2e34598b8d2b09d9fddfdc47226beff0dc3ddb) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Load the `posthog.metrics` aggregator on demand from `metrics.js`, making `array.js`, `module.js` and `main.js` about 3 KB gzipped smaller; samples recorded before it loads are queued (up to 1000), and `array.no-external.js`, `posthog-js/no-external` and the full bundles keep it bundled, while `module.slim.no-external` and lazy builds with `disable_external_dependency_loading: true` no longer send `posthog.metrics` samples unless you `import 'posthog-js/dist/metrics'` (snippet users switch to `array.no-external.js` or `array.full.js`).
  (2026-12-16)

### Patch Changes

- [#6210](https://github.com/PostHog/posthog-js/pull/6210) [`2e380e6`](https://github.com/PostHog/posthog-js/commit/2e380e69ea7a9c40bb0f7c2a54a4899be653243c) Thanks [@kccrcodes](https://github.com/kccrcodes)! - Send queued analytics events before replay batches on page unload, including when ingestion URLs are rewritten.
  (2026-12-16)

- [#6145](https://github.com/PostHog/posthog-js/pull/6145) [`a4368b2`](https://github.com/PostHog/posthog-js/commit/a4368b2cce62761765a4e60a333cca571daced6b) Thanks [@pcbeingused33](https://github.com/pcbeingused33)! - Stop capturing web vitals when `set_config` disables `capture_performance`, and start them when it enables it.
  (2026-12-16)

- [#6143](https://github.com/PostHog/posthog-js/pull/6143) [`fc78e4d`](https://github.com/PostHog/posthog-js/commit/fc78e4da23e4d7f11ed11458520dc5b21a129776) Thanks [@pcbeingused33](https://github.com/pcbeingused33)! - fix: a listener that throws on an emitted event such as `eventCaptured` no longer stops `capture()`, so the event is still sent
  (2026-12-16)

- [#6213](https://github.com/PostHog/posthog-js/pull/6213) [`58c3e1e`](https://github.com/PostHog/posthog-js/commit/58c3e1e02c481739fcd27d6c0588ac2489917ab2) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Warn (with `debug` on) when an option such as `autocapture`, `capture_heatmaps`, `capture_exceptions` or `capture_webmcp` is set but its extension is missing from a slim bundle's `__extensionClasses`
  (2026-12-16)
- Updated dependencies [[`a4368b2`](https://github.com/PostHog/posthog-js/commit/a4368b2cce62761765a4e60a333cca571daced6b), [`5b2e345`](https://github.com/PostHog/posthog-js/commit/5b2e34598b8d2b09d9fddfdc47226beff0dc3ddb), [`cbb0476`](https://github.com/PostHog/posthog-js/commit/cbb04764a2f3d3b684f1b6096b00df3f08521858), [`fc78e4d`](https://github.com/PostHog/posthog-js/commit/fc78e4da23e4d7f11ed11458520dc5b21a129776), [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3), [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3)]:
  - @posthog/browser-common@0.16.8
  - @posthog/types@1.429.2
  - @posthog/core@1.73.5

## 1.462.0

### Minor Changes

- [#6207](https://github.com/PostHog/posthog-js/pull/6207) [`63a5768`](https://github.com/PostHog/posthog-js/commit/63a57686391e0092198ce9c05cb066b4c10323fa) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Load network request metrics (`metrics.network`) on demand from `network-metrics.js`, making `array.js`, `module.js` and `main.js` about 1 KB gzipped smaller; `array.no-external.js` and `posthog-js/no-external` keep it bundled, while `module.slim.no-external` and `disable_external_dependency_loading: true` no longer record network requests unless you `import 'posthog-js/dist/network-metrics'`.
  (2026-12-15)

- [#6038](https://github.com/PostHog/posthog-js/pull/6038) [`fa886f1`](https://github.com/PostHog/posthog-js/commit/fa886f1039b55b8ab734a225eaecdf2799528693) Thanks [@phillram](https://github.com/phillram)! - Survey link questions can now hide their button with `hideButton`, so an announcement shows only its text and the close button. The button is hidden only when the link question is the survey's only question and the survey shows a close button: a web popup or the React Native survey modal. Inline web surveys keep the button.
  (2026-12-15)

### Patch Changes

- Updated dependencies [[`63a5768`](https://github.com/PostHog/posthog-js/commit/63a57686391e0092198ce9c05cb066b4c10323fa), [`fa886f1`](https://github.com/PostHog/posthog-js/commit/fa886f1039b55b8ab734a225eaecdf2799528693)]:
  - @posthog/types@1.429.1
  - @posthog/core@1.73.4
  - @posthog/browser-common@0.16.7

## 1.461.1

### Patch Changes

- [#6208](https://github.com/PostHog/posthog-js/pull/6208) [`2ae9416`](https://github.com/PostHog/posthog-js/commit/2ae9416eed4c36de0043c65456a7854fc5d3712a) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Read `document.cookie` less often during `init()` and `capture()` when using `localStorage+cookie` persistence
  (2026-12-15)

## 1.461.0

### Minor Changes

- [#6199](https://github.com/PostHog/posthog-js/pull/6199) [`76fa289`](https://github.com/PostHog/posthog-js/commit/76fa2896d0fcb277d88123e81004c80a232c087e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Load WebMCP tool-call capture (`capture_webmcp`) on demand from `webmcp.js`, making `array.js`, `module.js` and `main.js` about 2.7 KB gzipped smaller; builds that never load extension scripts (`array.no-external.js`, `posthog-js/no-external`, `module.slim.no-external`, or `disable_external_dependency_loading: true`) no longer capture WebMCP calls or add `context`/`llm_model` to tools unless you use a build with extensions bundled (`array.full.no-external.js` or `posthog-js/full/no-external`) or `import 'posthog-js/dist/webmcp'`.
  (2026-12-15)

## 1.460.0

### Minor Changes

- [#6087](https://github.com/PostHog/posthog-js/pull/6087) [`38034f5`](https://github.com/PostHog/posthog-js/commit/38034f50eaecb7a4f420d27e53cd4e07d6231eb6) Thanks [@kccrcodes](https://github.com/kccrcodes)! - Call `on_request_error` with `statusCode: 0` when a request gets no HTTP response at all (for example when an ad blocker or a network failure stops it), once per failed attempt
  (2026-12-14)

### Patch Changes

- [#6086](https://github.com/PostHog/posthog-js/pull/6086) [`df80204`](https://github.com/PostHog/posthog-js/commit/df80204b7e778589733a26315a2150ccd94b13b0) Thanks [@kccrcodes](https://github.com/kccrcodes)! - Warn in the console when `capture`, `identify`, `reset`, or `shutdown` run before `init()`, instead of only in debug mode, including during server-side rendering
  (2026-12-14)
- Updated dependencies [[`38034f5`](https://github.com/PostHog/posthog-js/commit/38034f50eaecb7a4f420d27e53cd4e07d6231eb6), [`df80204`](https://github.com/PostHog/posthog-js/commit/df80204b7e778589733a26315a2150ccd94b13b0)]:
  - @posthog/types@1.429.0
  - @posthog/browser-common@0.16.6

## 1.459.2

### Patch Changes

- [#6096](https://github.com/PostHog/posthog-js/pull/6096) [`90c6f1d`](https://github.com/PostHog/posthog-js/commit/90c6f1d0a4e2514df918809c5cd5d8e0e51de995) Thanks [@clr182](https://github.com/clr182)! - Resolve relative CSS `url()` paths correctly when they climb above the site root (for example `../images/a.jpg` on `/sign-in`) or the page URL has a `/` in its query, so those images load in session replays.
  (2026-12-14)
- Updated dependencies [[`63b6b58`](https://github.com/PostHog/posthog-js/commit/63b6b5802853c6e16004ebb28ae440c1c0310c6b)]:
  - @posthog/core@1.73.2

## 1.459.1

### Patch Changes

- [#6172](https://github.com/PostHog/posthog-js/pull/6172) [`5e622a6`](https://github.com/PostHog/posthog-js/commit/5e622a600640807faf4232176c060e118e475eb0) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop sending `$feature_flag_called` and `$experiment_exposure` when surveys and product tours check their linked, targeting and feature flags, and when session replay evaluates its linked flag or a trigger group flag. These internal reads no longer count users as exposed to an experiment on those flags. This reverts the replay flag read added in 1.458.0.
  (2026-12-14)
- Updated dependencies [[`5e622a6`](https://github.com/PostHog/posthog-js/commit/5e622a600640807faf4232176c060e118e475eb0)]:
  - @posthog/browser-common@0.16.5

## 1.459.0

### Minor Changes

- [#6174](https://github.com/PostHog/posthog-js/pull/6174) [`cd1ba14`](https://github.com/PostHog/posthog-js/commit/cd1ba147f5868dd1950c78c2955366d38d29d02d) Thanks [@marandaneto](https://github.com/marandaneto)! - Web experiments now load their HTML sanitizer on demand from a separate extension script, `web-experiments.js`, the same way session replay, surveys and other features load theirs. This makes `array.js`, `module.js` and `main.js` about 30 KB smaller. Like those features, builds that never load extension scripts (`array.no-external.js`, `posthog-js/no-external`, `module.slim.no-external`, or any build with `disable_external_dependency_loading: true`) no longer apply HTML changes from web experiments; CSS changes still apply. To keep them, use a build with extensions bundled (`array.full.no-external.js` or `posthog-js/full/no-external`), or add `import 'posthog-js/dist/web-experiments'` next to your `posthog-js` import.
  (2026-12-14)

## 1.458.10

### Patch Changes

- [#6169](https://github.com/PostHog/posthog-js/pull/6169) [`f781104`](https://github.com/PostHog/posthog-js/commit/f78110447226243a9bbb2f2ba2232d02a23de613) Thanks [@ioannisj](https://github.com/ioannisj)! - Fix scroll depth (`$prev_pageview_max_scroll*` and `$prev_pageview_max_content*`) taking the previous page's values in Next.js Pages Router apps and any router that calls `pushState` before rendering the new page. These metrics will drop after upgrading: the old values were inflated, so this is a correction, not a regression.
  (2026-12-13)

## 1.458.9

### Patch Changes

- [#6171](https://github.com/PostHog/posthog-js/pull/6171) [`f7abb30`](https://github.com/PostHog/posthog-js/commit/f7abb30436cad32cf5d1aad81131d7e033565719) Thanks [@ioannisj](https://github.com/ioannisj)! - Detect QQ Browser from its `QQBrowser/` and `MQQBrowser/` user agent markers: `$browser` now reports `QQ Browser` instead of `Chrome` (or `Mobile Safari` on iOS), so Chrome counts drop for that traffic.
  (2026-12-11)
- Updated dependencies [[`f7abb30`](https://github.com/PostHog/posthog-js/commit/f7abb30436cad32cf5d1aad81131d7e033565719)]:
  - @posthog/core@1.73.1

## 1.458.8

### Patch Changes

- [#6105](https://github.com/PostHog/posthog-js/pull/6105) [`f63ee6e`](https://github.com/PostHog/posthog-js/commit/f63ee6e1810cff8ee139cb8038eb6101b736f45e) Thanks [@ksvat](https://github.com/ksvat)! - Stop session replay on opt-out, send what it recorded before the opt-out and could already send, and start a new recording on opt-in
  (2026-12-11)

## 1.458.7

### Patch Changes

- [#6152](https://github.com/PostHog/posthog-js/pull/6152) [`79225af`](https://github.com/PostHog/posthog-js/commit/79225af498bfd3d2fb9c2a4176906c978a60ec6f) Thanks [@willwearing](https://github.com/willwearing)! - Forward the `expires_at` of signed identity claims to conversations, so the server can verify claims that it signs with an expiry.
  (2026-12-10)

- [#6152](https://github.com/PostHog/posthog-js/pull/6152) [`79225af`](https://github.com/PostHog/posthog-js/commit/79225af498bfd3d2fb9c2a4176906c978a60ec6f) Thanks [@willwearing](https://github.com/willwearing)! - Keep the signed identity and Conversations widget requests out of session recordings, including behind a reverse proxy path or a `rewriteRequestPath` hook. Clear the widget's ticket list when the identity changes, and drop Conversations responses that arrive for the previous identity.
  (2026-12-10)
- Updated dependencies [[`79225af`](https://github.com/PostHog/posthog-js/commit/79225af498bfd3d2fb9c2a4176906c978a60ec6f), [`79225af`](https://github.com/PostHog/posthog-js/commit/79225af498bfd3d2fb9c2a4176906c978a60ec6f)]:
  - @posthog/browser-common@0.16.4
  - @posthog/types@1.428.2

## 1.458.6

### Patch Changes

- [#6102](https://github.com/PostHog/posthog-js/pull/6102) [`66a4ed5`](https://github.com/PostHog/posthog-js/commit/66a4ed50f3c652eccf536d303658907f6dbdc894) Thanks [@ioannisj](https://github.com/ioannisj)! - Fix stale cross-origin iframe content in session replay after a full snapshot; the page and the iframe both need this SDK version. In standalone @posthog/rrweb, events relayed from cross-origin iframes no longer count toward checkoutEveryNth.
  (2026-12-10)
- Updated dependencies [[`66a4ed5`](https://github.com/PostHog/posthog-js/commit/66a4ed50f3c652eccf536d303658907f6dbdc894)]:
  - @posthog/browser-common@0.16.3

## 1.458.5

### Patch Changes

- [#6109](https://github.com/PostHog/posthog-js/pull/6109) [`8bcb037`](https://github.com/PostHog/posthog-js/commit/8bcb037ca22538355bc34224951efa411aa5ac1b) Thanks [@gantoine](https://github.com/gantoine)! - Skipping an optional survey question now records no answer (`null`) for every question type, instead of `""` for open text and `[]` for multiple choice. Blank text and empty lists no longer count as answers, so a survey dismissed or abandoned after only skipping is no longer reported as partially completed. With partial responses enabled, no in-progress `survey sent` event is sent until a question has an answer.
  (2026-12-10)
- Updated dependencies [[`8bcb037`](https://github.com/PostHog/posthog-js/commit/8bcb037ca22538355bc34224951efa411aa5ac1b)]:
  - @posthog/core@1.72.2
  - @posthog/browser-common@0.16.2

## 1.458.4

### Patch Changes

- [#6104](https://github.com/PostHog/posthog-js/pull/6104) [`5f95ec2`](https://github.com/PostHog/posthog-js/commit/5f95ec231f52f00587f9f75c6eb08e532ef24b0a) Thanks [@ksvat](https://github.com/ksvat)! - Keep session replay from one PostHog instance out of another instance's recording when two record the same page
  (2026-12-10)

## 1.458.3

### Patch Changes

- [#6103](https://github.com/PostHog/posthog-js/pull/6103) [`f09ccda`](https://github.com/PostHog/posthog-js/commit/f09ccda607723eb89076d5655a01b8a019f92809) Thanks [@ksvat](https://github.com/ksvat)! - Decode only the canvas argument types the recorder produces during replay, and apply only canvas context methods and properties.
  (2026-12-09)

- [#6107](https://github.com/PostHog/posthog-js/pull/6107) [`3e4ce0f`](https://github.com/PostHog/posthog-js/commit/3e4ce0f6dfde6bc8dfef8406ae20dff50433d750) Thanks [@ksvat](https://github.com/ksvat)! - Apply only the canvas API's own methods and setters during canvas replay, and report recorded WebGL references to objects that replay never created.
  (2026-12-09)

- [`f06586f`](https://github.com/PostHog/posthog-js/commit/f06586f7ee396e00e70a78f69096ec5bd1641372) Thanks [@ksvat](https://github.com/ksvat)! - Load a recorded canvas image during replay only when every argument of its command is supported.
  (2026-12-09)

- [#6129](https://github.com/PostHog/posthog-js/pull/6129) [`8d21903`](https://github.com/PostHog/posthog-js/commit/8d21903fc375d1e8216d90c5bf19e719a52ae146) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix session replay dropping the `layer()`, `supports()` and media conditions of a same-origin `@import`, which made layered or print-only stylesheets apply differently in the replay than on the page. An imported sheet that itself imports a cross-origin sheet, or declares `@namespace`, is still recorded without its conditions, so the nested sheet keeps loading in the replay.
  (2026-12-09)

## 1.458.2

### Patch Changes

- [#6124](https://github.com/PostHog/posthog-js/pull/6124) [`318b6b9`](https://github.com/PostHog/posthog-js/commit/318b6b985b56c309da4ae24c1f99f44451115157) Thanks [@marandaneto](https://github.com/marandaneto)! - Reduce main-thread blocking when gzipping large request bodies in Firefox
  (2026-12-09)

- [#6118](https://github.com/PostHog/posthog-js/pull/6118) [`26b5a33`](https://github.com/PostHog/posthog-js/commit/26b5a3325292c2142a4e1728d04e5effb867b17f) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix surveys sending two completed `survey sent` events when a visitor quickly taps two auto-submitting choices or double-clicks Submit.
  (2026-12-09)
- Updated dependencies [[`318b6b9`](https://github.com/PostHog/posthog-js/commit/318b6b985b56c309da4ae24c1f99f44451115157), [`26b5a33`](https://github.com/PostHog/posthog-js/commit/26b5a3325292c2142a4e1728d04e5effb867b17f)]:
  - @posthog/core@1.72.1
  - @posthog/browser-common@0.16.1

## 1.458.1

### Patch Changes

- [#6117](https://github.com/PostHog/posthog-js/pull/6117) [`3f547bc`](https://github.com/PostHog/posthog-js/commit/3f547bca482d125829c187e9d4e55a82f11823b8) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix a Firefox page freeze of about 10 seconds when session replay records canvases (`recordCanvas`) and the page hands a canvas to a Web Worker after recording has started; in Firefox those canvases are no longer recorded
  (2026-12-09)

## 1.458.0

### Minor Changes

- [#6028](https://github.com/PostHog/posthog-js/pull/6028) [`92fc4f9`](https://github.com/PostHog/posthog-js/commit/92fc4f98f6b7ee0149c39791918d91a603eca545) Thanks [@ioannisj](https://github.com/ioannisj)! - Send `$feature_flag_called` when session replay evaluates its linked flag or a trigger group flag, so the flag's Usage tab counts replay reads. This can count users as exposed to an experiment on that flag. Versions before 1.417.0 that load the unversioned recorder from the PostHog CDN also send these events without upgrading.
  (2026-12-08)

- [#5995](https://github.com/PostHog/posthog-js/pull/5995) [`38eeb14`](https://github.com/PostHog/posthog-js/commit/38eeb14fb09b294a06fe0677e200435bc624051e) Thanks [@gantoine](https://github.com/gantoine)! - Add a Skip action to optional survey questions and keep Submit disabled until the question is answered. The Skip label is configurable and translatable through the new `skipButtonText` appearance field. Tests that click Submit on an unanswered optional question need to click Skip (`.form-skip` on web) instead.
  (2026-12-08)

### Patch Changes

- [#6094](https://github.com/PostHog/posthog-js/pull/6094) [`2b289ad`](https://github.com/PostHog/posthog-js/commit/2b289ad362ba8a7f6979cc6a758064a08a341e5e) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop autocapture from capturing card numbers grouped by spaces in element text, attribute values and copied text. Autocapture now leaves out element text and attribute values longer than 100,000 characters.
  (2026-12-08)
- Updated dependencies [[`92fc4f9`](https://github.com/PostHog/posthog-js/commit/92fc4f98f6b7ee0149c39791918d91a603eca545), [`2b289ad`](https://github.com/PostHog/posthog-js/commit/2b289ad362ba8a7f6979cc6a758064a08a341e5e), [`38eeb14`](https://github.com/PostHog/posthog-js/commit/38eeb14fb09b294a06fe0677e200435bc624051e)]:
  - @posthog/browser-common@0.16.0
  - @posthog/core@1.72.0

## 1.457.14

### Patch Changes

- [#6031](https://github.com/PostHog/posthog-js/pull/6031) [`0fef219`](https://github.com/PostHog/posthog-js/commit/0fef219ffb984a765a09bbc283a33ac8ef5bc7ba) Thanks [@gantoine](https://github.com/gantoine)! - Skipping an optional single-choice question no longer follows the open choice's branch. The last question now always ends the survey when it is skipped, its answer has no branch, or it uses next-question branching, instead of moving past the last question.
  (2026-12-07)
- Updated dependencies [[`0fef219`](https://github.com/PostHog/posthog-js/commit/0fef219ffb984a765a09bbc283a33ac8ef5bc7ba)]:
  - @posthog/browser-common@0.15.8

## 1.457.13

### Patch Changes

- [#6091](https://github.com/PostHog/posthog-js/pull/6091) [`af373ff`](https://github.com/PostHog/posthog-js/commit/af373ff252807a7017271b8da9f3a46530b42e48) Thanks [@ioannisj](https://github.com/ioannisj)! - Autocapture no longer captures the text, link URL, or most attributes of elements inside a `contenteditable` element, including parts of it marked `contenteditable="false"`. `contenteditable=""` and `contenteditable="plaintext-only"` count as editable. `data-ph-capture-attribute-*` values are still captured. Content slotted into an editor inside a closed shadow root can't be detected, so set `ph-no-capture` on the host element to exclude it.
  (2026-12-07)
- Updated dependencies [[`af373ff`](https://github.com/PostHog/posthog-js/commit/af373ff252807a7017271b8da9f3a46530b42e48)]:
  - @posthog/browser-common@0.15.7

## 1.457.12

### Patch Changes

- [#6070](https://github.com/PostHog/posthog-js/pull/6070) [`50475c9`](https://github.com/PostHog/posthog-js/commit/50475c91bd3722a67a568717426662e8b92ebae4) Thanks [@pauldambra](https://github.com/pauldambra)! - Update DOMPurify to 3.5.0.
  (2026-12-07)
- Updated dependencies [[`50475c9`](https://github.com/PostHog/posthog-js/commit/50475c91bd3722a67a568717426662e8b92ebae4)]:
  - @posthog/browser-common@0.15.6

## 1.457.11

### Patch Changes

- [#6055](https://github.com/PostHog/posthog-js/pull/6055) [`a733c00`](https://github.com/PostHog/posthog-js/commit/a733c008b4ad3580788d0d26d7fd21e82442ed87) Thanks [@AkashBR](https://github.com/AkashBR)! - Capture `console.error` calls with a non-Error value when posthog-js is served from the PostHog CDN. The console wrapper builds their stack itself, so it ends in SDK frames, and the filter for exceptions thrown by the SDK dropped them. Other exceptions whose stack ends in the SDK are still dropped.
  (2026-12-05)

## 1.457.10

### Patch Changes

- [#6049](https://github.com/PostHog/posthog-js/pull/6049) [`41c7a37`](https://github.com/PostHog/posthog-js/commit/41c7a37c0c592c35ca30a79622ba96370215538e) Thanks [@marandaneto](https://github.com/marandaneto)! - Keep a session recording that is waiting for user interaction when the app stops and restarts recording in the same session
  (2026-12-04)
- Updated dependencies [[`3b6bd14`](https://github.com/PostHog/posthog-js/commit/3b6bd1492ffc7dc92f94ce34a5df9a68ed4ccf1e)]:
  - @posthog/core@1.71.3

## 1.457.9

### Patch Changes

- [#6062](https://github.com/PostHog/posthog-js/pull/6062) [`7f7c334`](https://github.com/PostHog/posthog-js/commit/7f7c3345f007a7d02117aecfd53b4af2262c6df4) Thanks [@mohamedsalem401](https://github.com/mohamedsalem401)! - Drop exceptions that match the suppression rules saved on an earlier page load when they are captured before remote config loads.
  (2026-12-04)

## 1.457.8

### Patch Changes

- [#6046](https://github.com/PostHog/posthog-js/pull/6046) [`24f4dd4`](https://github.com/PostHog/posthog-js/commit/24f4dd413829c1ea01a37d552569a9a5af59cf1c) Thanks [@marandaneto](https://github.com/marandaneto)! - Replace an invalid or placeholder persisted `distinct_id` (such as `null`, `false`, `'undefined'` or `'null'`) with a new anonymous ID on init, without carrying over the previous identity's state.
  (2026-12-04)
- Updated dependencies [[`24f4dd4`](https://github.com/PostHog/posthog-js/commit/24f4dd413829c1ea01a37d552569a9a5af59cf1c)]:
  - @posthog/core@1.71.2

## 1.457.7

### Patch Changes

- [#6050](https://github.com/PostHog/posthog-js/pull/6050) [`c59b460`](https://github.com/PostHog/posthog-js/commit/c59b460fc161a8233cd0ae38d285b1dafcf6feee) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix `getRemoteConfigPayload` returning undefined for `/flags?v=2` responses, and decode JSON payloads like `getFeatureFlagPayload`.
  (2026-12-04)
- Updated dependencies [[`c59b460`](https://github.com/PostHog/posthog-js/commit/c59b460fc161a8233cd0ae38d285b1dafcf6feee)]:
  - @posthog/browser-common@0.15.5

## 1.457.6

### Patch Changes

- [#6054](https://github.com/PostHog/posthog-js/pull/6054) [`f36bb04`](https://github.com/PostHog/posthog-js/commit/f36bb04882626563bcc35ba30c7f85933dbb6c37) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Mask configured personal-data URL query parameters even when their keys are percent-encoded or `+`-encoded.
  (2026-12-04)
- Updated dependencies [[`acdf36a`](https://github.com/PostHog/posthog-js/commit/acdf36ab3e384d188c56905fd05260377a1d88dc), [`f36bb04`](https://github.com/PostHog/posthog-js/commit/f36bb04882626563bcc35ba30c7f85933dbb6c37)]:
  - @posthog/core@1.71.1
  - @posthog/browser-common@0.15.4

## 1.457.5

### Patch Changes

- [#6044](https://github.com/PostHog/posthog-js/pull/6044) [`e89454a`](https://github.com/PostHog/posthog-js/commit/e89454a0683da5d573ff3c9e1139d58c4589fb9c) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Record DOM nested up to 100 levels deep in session replay when event compression is on, instead of cutting it at 50. An event sent uncompressed is still cut at 50 levels so capture can parse it.

  Mask text inside the shadow DOM of an element marked for text masking, including when that element has no other children or is added after recording starts. Mask the document of a same-origin iframe marked for text masking. (2026-12-03)

- Updated dependencies [[`e89454a`](https://github.com/PostHog/posthog-js/commit/e89454a0683da5d573ff3c9e1139d58c4589fb9c)]:
  - @posthog/browser-common@0.15.3

## 1.457.4

### Patch Changes

- [#6045](https://github.com/PostHog/posthog-js/pull/6045) [`776662a`](https://github.com/PostHog/posthog-js/commit/776662aabffa5d84711dbbdd385a30278220bcf0) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Stop webpack's source-map-loader and Vite from warning about missing posthog-js sources
  (2026-12-03)

## 1.457.3

### Patch Changes

- [#6043](https://github.com/PostHog/posthog-js/pull/6043) [`8d6f361`](https://github.com/PostHog/posthog-js/commit/8d6f361c18436e2f7e5a2302db6927fcfc644561) Thanks [@clr182](https://github.com/clr182)! - Record deeply nested content in a same-origin iframe after a full snapshot. The recorder's 50-level DOM depth limit now counts from the iframe's own document, not from the top of the parent page.
  (2026-12-03)

## 1.457.2

### Patch Changes

- [#6025](https://github.com/PostHog/posthog-js/pull/6025) [`30c7309`](https://github.com/PostHog/posthog-js/commit/30c730999224c904413eabbf4647b32e465bee84) Thanks [@posthog](https://github.com/apps/posthog)! - Session replay restarts its recorder when rrweb stops recording before the first full snapshot, so the recording does not play back black.
  (2026-12-03)

## 1.457.1

### Patch Changes

- [#6029](https://github.com/PostHog/posthog-js/pull/6029) [`3642eea`](https://github.com/PostHog/posthog-js/commit/3642eeaca4c5604689f5e900fd56afe836457664) Thanks [@clr182](https://github.com/clr182)! - Show the click indicator for every click in a replay, not only the first one.
  (2026-12-03)

## 1.457.0

### Minor Changes

- [#5907](https://github.com/PostHog/posthog-js/pull/5907) [`65cfeb1`](https://github.com/PostHog/posthog-js/commit/65cfeb15cab682e4a0e25880d83cfb6b5ec4ff65) Thanks [@gewenyu99](https://github.com/gewenyu99)! - Bundle an official coding-agent skill under `skills/posthog-js/` alongside source-generated topic-split SDK reference files.
  (2026-12-03)

- [#6007](https://github.com/PostHog/posthog-js/pull/6007) [`af4f754`](https://github.com/PostHog/posthog-js/commit/af4f7546ff9d9aa6e980f4228b3ad8d21745c614) Thanks [@jordanm-posthog](https://github.com/jordanm-posthog)! - Heatmaps now respect the project's heatmap capture URL allowlist. When the allowlist is enforced, heatmap data is only sent for URLs that match it.
  (2026-12-03)

### Patch Changes

- [#5880](https://github.com/PostHog/posthog-js/pull/5880) [`e0c82c8`](https://github.com/PostHog/posthog-js/commit/e0c82c8a0ef36f6cf1baf92742ef8e2f7f2df882) Thanks [@posthog](https://github.com/apps/posthog)! - Feature flags no longer reload on every event while a Meta `$fbc` or `$fbp` ID waits for delivery.
  (2026-12-03)
- Updated dependencies [[`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252), [`af4f754`](https://github.com/PostHog/posthog-js/commit/af4f7546ff9d9aa6e980f4228b3ad8d21745c614)]:
  - @posthog/core@1.70.0
  - @posthog/browser-common@0.15.2
  - @posthog/types@1.428.1

## 1.456.7

### Patch Changes

- [#5998](https://github.com/PostHog/posthog-js/pull/5998) [`6bf8ee4`](https://github.com/PostHog/posthog-js/commit/6bf8ee4c19fa9af586f414144ee0fd0bf8b60bdc) Thanks [@clr182](https://github.com/clr182)! - Show a same-origin iframe's current content in replay after a full snapshot when `recordCrossOriginIframes` is on, instead of an earlier copy that lost later content and styles.
  (2026-12-02)

- [#6020](https://github.com/PostHog/posthog-js/pull/6020) [`c715d1c`](https://github.com/PostHog/posthog-js/commit/c715d1c8b76e32724d54fc978b89d146e3b3d2fa) Thanks [@pauldambra](https://github.com/pauldambra)! - Fix the replay scroll position after seeking backward.
  (2026-12-02)

## 1.456.6

### Patch Changes

- [#5991](https://github.com/PostHog/posthog-js/pull/5991) [`38426a3`](https://github.com/PostHog/posthog-js/commit/38426a37bd194c39209958eb06bfca261003f2e2) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop a stale feature flag cache from reloading flags in a loop when `onFeatureFlags` callbacks read flags and the flags response leaves the cache stale
  (2026-12-02)
- Updated dependencies [[`38426a3`](https://github.com/PostHog/posthog-js/commit/38426a37bd194c39209958eb06bfca261003f2e2)]:
  - @posthog/browser-common@0.15.1

## 1.456.5

### Patch Changes

- [#5704](https://github.com/PostHog/posthog-js/pull/5704) [`69ff0d0`](https://github.com/PostHog/posthog-js/commit/69ff0d0d639aac30a0cc941650f73244e88134af) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Capture startup errors and unhandled rejections, buffering them until remote exception capture is enabled.
  (2026-12-01)
- Updated dependencies [[`69ff0d0`](https://github.com/PostHog/posthog-js/commit/69ff0d0d639aac30a0cc941650f73244e88134af)]:
  - @posthog/core@1.69.9

## 1.456.4

### Patch Changes

- [#5792](https://github.com/PostHog/posthog-js/pull/5792) [`f6e6c98`](https://github.com/PostHog/posthog-js/commit/f6e6c98dcf1b1c21ef8bda4e7cd0da286461967b) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Share exception capture and autocapture internals with `@posthog/browser-common`.
  (2026-12-01)

- [#5794](https://github.com/PostHog/posthog-js/pull/5794) [`397d03c`](https://github.com/PostHog/posthog-js/commit/397d03c820c00beb478c2f764415fc623517d985) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Share session replay triggers, sampling, network capture and event compression internals with `@posthog/browser-common`.
  (2026-12-01)

- [#5793](https://github.com/PostHog/posthog-js/pull/5793) [`68ee603`](https://github.com/PostHog/posthog-js/commit/68ee603374f194b18dd5e124ec1540152eb55e5f) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Render surveys, product tours and conversations without a stylesheet when `prepare_external_dependency_stylesheet` throws, reload the toolbar once per Turbolinks page replacement, and stop conversations polling after `reset()`.
  (2026-12-01)

- [#5790](https://github.com/PostHog/posthog-js/pull/5790) [`0dc4520`](https://github.com/PostHog/posthog-js/commit/0dc4520b0cb9ae05c081c41d6e51f6ab7caaf9a2) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Stop web vitals from starting after fresh remote config disables them, and stop capture and discard buffered metrics on `shutdown()`.
  (2026-12-01)

- [#5914](https://github.com/PostHog/posthog-js/pull/5914) [`82658c3`](https://github.com/PostHog/posthog-js/commit/82658c3d5f82e6cb80f2a979f57d9cd8e1e34b59) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop property, survey, action, and web experiment regex filters with nested repetition, such as `(a+)+`, from stalling event capture. Filters using these patterns no longer match, under both `regex` and `not_regex`, and log a warning.
  (2026-12-01)
- Updated dependencies [[`f6e6c98`](https://github.com/PostHog/posthog-js/commit/f6e6c98dcf1b1c21ef8bda4e7cd0da286461967b), [`397d03c`](https://github.com/PostHog/posthog-js/commit/397d03c820c00beb478c2f764415fc623517d985), [`68ee603`](https://github.com/PostHog/posthog-js/commit/68ee603374f194b18dd5e124ec1540152eb55e5f), [`f78fc84`](https://github.com/PostHog/posthog-js/commit/f78fc84e6bf1e9690e301605c7bd9c3afb63b489), [`0dc4520`](https://github.com/PostHog/posthog-js/commit/0dc4520b0cb9ae05c081c41d6e51f6ab7caaf9a2), [`82658c3`](https://github.com/PostHog/posthog-js/commit/82658c3d5f82e6cb80f2a979f57d9cd8e1e34b59)]:
  - @posthog/browser-common@0.15.0
  - @posthog/core@1.69.7

## 1.456.3

### Patch Changes

- [#5743](https://github.com/PostHog/posthog-js/pull/5743) [`07416ba`](https://github.com/PostHog/posthog-js/commit/07416ba60a29d4bb516352aa31609e329924e655) Thanks [@pauldambra](https://github.com/pauldambra)! - Keep fragment-only and `blob:` URLs in CSS unchanged in session recordings, so SVG filters, masks and gradients referenced by `url(#id)` replay correctly.
  (2026-12-01)

## 1.456.2

### Patch Changes

- [#5958](https://github.com/PostHog/posthog-js/pull/5958) [`2f66914`](https://github.com/PostHog/posthog-js/commit/2f6691416520c45855c1fc00783b65870b8eabbb) Thanks [@marandaneto](https://github.com/marandaneto)! - fix(replay): record the layout viewport size while iOS visitors pinch-zoom
  (2026-11-30)

- [#5956](https://github.com/PostHog/posthog-js/pull/5956) [`b7f1661`](https://github.com/PostHog/posthog-js/commit/b7f1661f57f8f5cdf609ba4f03fda1d8b706a7d9) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop Safari logging cross-origin frame access errors when recording pages with cross-origin iframes
  (2026-11-30)
- Updated dependencies [[`a030387`](https://github.com/PostHog/posthog-js/commit/a030387a755f7a1d21abc6faf3064c10ca6315c5)]:
  - @posthog/core@1.69.4

## 1.456.1

### Patch Changes

- [#5917](https://github.com/PostHog/posthog-js/pull/5917) [`436c544`](https://github.com/PostHog/posthog-js/commit/436c5441f83ae9ee6b3dc85b3204fb65fad5f4c5) Thanks [@ioannisj](https://github.com/ioannisj)! - Fix `tracing_headers` not following consent changes in `cookieless_mode: "on_reject"`: the session ID header was missing after opting in and still sent after opting out. `fetch` requests to `tracing_headers` hosts also no longer keep PostHog ID headers the SDK has no current value for, including ones set by the app or by another PostHog instance on the page
  (2026-11-30)

- [#5953](https://github.com/PostHog/posthog-js/pull/5953) [`8050232`](https://github.com/PostHog/posthog-js/commit/8050232560784d3cc68de82451ab82a3603b21a4) Thanks [@marandaneto](https://github.com/marandaneto)! - fix(sentry): only add the PostHog recording URL to Sentry events once the session's recording has been sent, so sessions dropped for being below the minimum duration (or still buffering for triggers) no longer get a dead replay link
  (2026-11-30)

## 1.456.0

### Minor Changes

- [#5888](https://github.com/PostHog/posthog-js/pull/5888) [`27859a5`](https://github.com/PostHog/posthog-js/commit/27859a56c775ae19eed800044149d8af8aacb50c) Thanks [@posthog](https://github.com/apps/posthog)! - Add `error_tracking.release` to identify exception releases at startup by name and version or PostHog release ID.
  (2026-11-30)

### Patch Changes

- [#5937](https://github.com/PostHog/posthog-js/pull/5937) [`0996f03`](https://github.com/PostHog/posthog-js/commit/0996f0381626ca8847181ff4c7d1d649dd84d4ef) Thanks [@posthog](https://github.com/apps/posthog)! - `register_for_session` writes its tracked key list to session storage only when a new key is registered, so session replay no longer writes to storage on every recorded event.
  (2026-11-30)
- Updated dependencies [[`27859a5`](https://github.com/PostHog/posthog-js/commit/27859a56c775ae19eed800044149d8af8aacb50c), [`d65dde7`](https://github.com/PostHog/posthog-js/commit/d65dde750ee315a1b36dcd954b8f82f4824e53c0)]:
  - @posthog/types@1.428.0
  - @posthog/core@1.69.3

## 1.455.4

### Patch Changes

- [#5876](https://github.com/PostHog/posthog-js/pull/5876) [`52d422b`](https://github.com/PostHog/posthog-js/commit/52d422bdb3400d54edd85b3ea709a7a444ae4c93) Thanks [@marandaneto](https://github.com/marandaneto)! - Session replay no longer records when `blockSelector` or `maskTextSelector` is not a valid selector in the visitor's browser, and logs an error naming it. Before, an invalid `blockSelector` recorded the content it was meant to block in the first snapshot and then broke recording, and an invalid `maskTextSelector` recorded text unmasked.
  (2026-11-26)

- [#5876](https://github.com/PostHog/posthog-js/pull/5876) [`52d422b`](https://github.com/PostHog/posthog-js/commit/52d422bdb3400d54edd85b3ea709a7a444ae4c93) Thanks [@marandaneto](https://github.com/marandaneto)! - Session replay stops recording an iframe's content once the iframe is blocked with the block class or block selector.
  (2026-11-26)

## 1.455.3

### Patch Changes

- [#5901](https://github.com/PostHog/posthog-js/pull/5901) [`2673945`](https://github.com/PostHog/posthog-js/commit/267394593ee2b1c3f294b7951e8402a712d5ebea) Thanks [@marandaneto](https://github.com/marandaneto)! - Autocapture works again in Internet Explorer 11. The label-click check added to rage-click detection called `Element.closest`, which IE11 doesn't have, so the click after a label click failed to be captured.
  (2026-11-26)

## 1.455.2

### Patch Changes

- [#5772](https://github.com/PostHog/posthog-js/pull/5772) [`e6b10dc`](https://github.com/PostHog/posthog-js/commit/e6b10dc87febb5f5c95a1b580eef859beb3c7f62) Thanks [@Vivek1898](https://github.com/Vivek1898)! - Stop counting the browser's forwarded click from a `<label>` as a second click, so clicking a label no longer triggers a false rage click
  (2026-11-25)
- Updated dependencies [[`e6b10dc`](https://github.com/PostHog/posthog-js/commit/e6b10dc87febb5f5c95a1b580eef859beb3c7f62)]:
  - @posthog/browser-common@0.14.2

## 1.455.1

### Patch Changes

- [#5839](https://github.com/PostHog/posthog-js/pull/5839) [`c95186e`](https://github.com/PostHog/posthog-js/commit/c95186e7ca6415bfa70ddc3b371bebb49295af9e) Thanks [@srednoff888-art](https://github.com/srednoff888-art)! - Stopping exception autocapture no longer removes `window.onerror`, `window.onunhandledrejection`, or `console.error` handlers installed on top of PostHog's.
  (2026-11-25)

## 1.455.0

### Minor Changes

- [#5729](https://github.com/PostHog/posthog-js/pull/5729) [`6cd9664`](https://github.com/PostHog/posthog-js/commit/6cd96645135e79dbe122223963e96e62561650e3) Thanks [@andehen](https://github.com/andehen)! - Send `$experiment_exposure` for config version 2 experiment splits, and send the reason code and rule attribution on `$feature_flag_called` for config version 2 flags in place of `$feature_flag_reason`.
  (2026-11-25)

- [#5729](https://github.com/PostHog/posthog-js/pull/5729) [`6cd9664`](https://github.com/PostHog/posthog-js/commit/6cd96645135e79dbe122223963e96e62561650e3) Thanks [@andehen](https://github.com/andehen)! - Request `/flags/?v=4` instead of `/flags/?v=2` and read its typed flag records. For a well-formed response, flag getters, payloads, `onFeatureFlags` callbacks and `$feature_flag_called` events return and send the same values as before, and older posthog-js versions can still read the stored flags. A PostHog server that does not serve `v=4` answers as it does for `v=2`, and that response is read as before.

  A `v=4` flag record with a field of the wrong JSON type, such as a string `metadata.version`, reads as a disabled flag without a payload. Other flags in the same response are not affected. Tests that mock `/flags` may need to match the new URL. (2026-11-25)

### Patch Changes

- Updated dependencies [[`6cd9664`](https://github.com/PostHog/posthog-js/commit/6cd96645135e79dbe122223963e96e62561650e3), [`6cd9664`](https://github.com/PostHog/posthog-js/commit/6cd96645135e79dbe122223963e96e62561650e3)]:
  - @posthog/browser-common@0.14.1

## 1.454.8

### Patch Changes

- [#5874](https://github.com/PostHog/posthog-js/pull/5874) [`053d7a6`](https://github.com/PostHog/posthog-js/commit/053d7a66b95c4f3bfae579760be7df723f683890) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Session replay restarts its recorder when it stops taking full snapshots, and no longer starts a second recorder when it restarts during its own start.
  (2026-11-25)

- [#5862](https://github.com/PostHog/posthog-js/pull/5862) [`0023700`](https://github.com/PostHog/posthog-js/commit/0023700ed4efa941793ac8ac86fc52d7a13a9050) Thanks [@AyobamiH](https://github.com/AyobamiH)! - Avoid crashes when XHR tracing encounters a missing or faulty `send` accessor.
  (2026-11-25)

## 1.454.7

### Patch Changes

- [#5864](https://github.com/PostHog/posthog-js/pull/5864) [`b3ce2a8`](https://github.com/PostHog/posthog-js/commit/b3ce2a8abc3b980cdcbfe82daec6daae6cf38597) Thanks [@joaohenriquesfr](https://github.com/joaohenriquesfr)! - Add the private `__preview_replay_early_fetch_response` option, which stops Session Replay from holding back streamed fetch responses while it records their body. In WebKit, a request aborted while its body is being read then rejects with a `TypeError` instead of an `AbortError`.
  (2026-11-25)
- Updated dependencies [[`b3ce2a8`](https://github.com/PostHog/posthog-js/commit/b3ce2a8abc3b980cdcbfe82daec6daae6cf38597)]:
  - @posthog/types@1.427.2

## 1.454.6

### Patch Changes

- [#5849](https://github.com/PostHog/posthog-js/pull/5849) [`b9be6b0`](https://github.com/PostHog/posthog-js/commit/b9be6b04fb7c22e8c514a8bc4d4b07070ccb147d) Thanks [@yoarajota](https://github.com/yoarajota)! - Request URLs keep query values that contain `=`, query keys without a value, and the URL fragment when the SDK adds `compression`, `retry_count` or timestamp params. A `rewriteRequestPath` URL ending in `?sig=abc==` was sent as `?sig=abc`, and `?debug` was sent as `?debug=undefined`.
  (2026-11-25)

## 1.454.5

### Patch Changes

- [#5789](https://github.com/PostHog/posthog-js/pull/5789) [`6715a04`](https://github.com/PostHog/posthog-js/commit/6715a04401ec840ac78cc1998a1dfcce4bf0d906) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Stop feature flag reloads requested from reloading listeners from recursing.
  (2026-11-25)

- [#5787](https://github.com/PostHog/posthog-js/pull/5787) [`c17ad19`](https://github.com/PostHog/posthog-js/commit/c17ad19fa3977385ac5c277769ab14e1dc8719e1) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Honor `delivery: 'immediate'` from shared browser extensions as `send_instantly`.
  (2026-11-25)
- Updated dependencies [[`6715a04`](https://github.com/PostHog/posthog-js/commit/6715a04401ec840ac78cc1998a1dfcce4bf0d906), [`c17ad19`](https://github.com/PostHog/posthog-js/commit/c17ad19fa3977385ac5c277769ab14e1dc8719e1)]:
  - @posthog/browser-common@0.14.0

## 1.454.4

### Patch Changes

- [#5742](https://github.com/PostHog/posthog-js/pull/5742) [`fa50a00`](https://github.com/PostHog/posthog-js/commit/fa50a00aae4f28caa12c9dd8de2afb7f58b40c29) Thanks [@pauldambra](https://github.com/pauldambra)! - Stop session replay recording the contents of an iframe that is blocked with the block class or block selector.
  (2026-11-24)

- [#5858](https://github.com/PostHog/posthog-js/pull/5858) [`9d28601`](https://github.com/PostHog/posthog-js/commit/9d286015038da56a284b610b607af6fd2b5268e6) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Preserve campaign and referrer properties when `cookieWinsOnConflict` adopts a shared cross-subdomain cookie
  (2026-11-24)

- [#5805](https://github.com/PostHog/posthog-js/pull/5805) [`e4d5c4f`](https://github.com/PostHog/posthog-js/commit/e4d5c4f1ca64710b5bd41705bfe872aba11f2508) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Tracing headers no longer break an app's request when the distinct ID cannot be sent as a header value: the request goes out without the PostHog tracing headers, and a `fetch(Request)` keeps its body.
  (2026-11-24)

## 1.454.3

### Patch Changes

- [#5744](https://github.com/PostHog/posthog-js/pull/5744) [`962bf43`](https://github.com/PostHog/posthog-js/commit/962bf436da05f0382ed69d7cc380e9f92d39ede9) Thanks [@pauldambra](https://github.com/pauldambra)! - Stop session replay recording play, pause and other media events that a page dispatches on elements that are not audio or video.
  (2026-11-24)

## 1.454.2

### Patch Changes

- [#5857](https://github.com/PostHog/posthog-js/pull/5857) [`2f8247d`](https://github.com/PostHog/posthog-js/commit/2f8247d2dcb40bab0495d390b953768f1e1f32bb) Thanks [@slshults](https://github.com/slshults)! - Updated DOMPurify from 3.4.13 to 3.4.18.
  (2026-11-23)
- Updated dependencies [[`2f8247d`](https://github.com/PostHog/posthog-js/commit/2f8247d2dcb40bab0495d390b953768f1e1f32bb)]:
  - @posthog/browser-common@0.13.1

## 1.454.1

### Patch Changes

- [#5833](https://github.com/PostHog/posthog-js/pull/5833) [`8140a3a`](https://github.com/PostHog/posthog-js/commit/8140a3af766a512fd3d3ba5cec5efe8c6e406516) Thanks [@jakesciotto](https://github.com/jakesciotto)! - Stop heatmaps and dead clicks from sending interactions that happened while capturing was off, such as clicks before the visitor consented.
  (2026-11-23)

## 1.454.0

### Minor Changes

- [#5851](https://github.com/PostHog/posthog-js/pull/5851) [`54220f6`](https://github.com/PostHog/posthog-js/commit/54220f673c69fd4ff1b40cb7df61eea713a0032b) Thanks [@ella-c-ph](https://github.com/ella-c-ph)! - Capture the Snapchat click ID as `sccid` when the landing URL spells it `ScCid` or `SsCid`. When `mask_personal_data_properties` is on, also mask `ScCid`, `SsCid` and `sscid` in captured URLs, including landing URLs stored by older SDK versions.
  (2026-11-23)

### Patch Changes

- Updated dependencies [[`54220f6`](https://github.com/PostHog/posthog-js/commit/54220f673c69fd4ff1b40cb7df61eea713a0032b)]:
  - @posthog/browser-common@0.13.0
  - @posthog/types@1.427.1

## 1.453.3

### Patch Changes

- [#5797](https://github.com/PostHog/posthog-js/pull/5797) [`7f9920a`](https://github.com/PostHog/posthog-js/commit/7f9920ae31bed45df8a8d138185e9bef5114e065) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop sending replay debug properties on events captured while session replay is off
  (2026-11-23)

## 1.453.2

### Patch Changes

- [#5829](https://github.com/PostHog/posthog-js/pull/5829) [`1c8b544`](https://github.com/PostHog/posthog-js/commit/1c8b544e9725a51497e0d2c74b9f021c31029a9e) Thanks [@srednoff888-art](https://github.com/srednoff888-art)! - Name survey buttons by their visible text instead of a hard-coded English "Submit survey" label, so screen readers and voice control match the configured or translated button text. Tests that find the button by the name "Submit survey" need to use the visible button text or the `.form-submit` class instead.
  (2026-11-20)
- Updated dependencies [[`1c8b544`](https://github.com/PostHog/posthog-js/commit/1c8b544e9725a51497e0d2c74b9f021c31029a9e)]:
  - @posthog/browser-common@0.12.2

## 1.453.1

### Patch Changes

- [#5830](https://github.com/PostHog/posthog-js/pull/5830) [`895636b`](https://github.com/PostHog/posthog-js/commit/895636b1e013f0f1ac02c446452fccd6a6204f6a) Thanks [@marandaneto](https://github.com/marandaneto)! - Only attach the queue-size debug property while the queue is backed up: `$sdk_debug_retry_queue_size` on web when requests are waiting to be retried, and `$sdk_debug_pending_queue_size` on React Native once the queue reaches `flushAt`
  (2026-11-20)

- [#5824](https://github.com/PostHog/posthog-js/pull/5824) [`363fe3a`](https://github.com/PostHog/posthog-js/commit/363fe3a555aa53532c2f8bd10c8c020104fb2106) Thanks [@marandaneto](https://github.com/marandaneto)! - Only register `$sdk_debug_extensions_init_method` and `$sdk_debug_extensions_init_time_ms` when extensions were loaded and their initialization took measurable time.
  (2026-11-20)

## 1.453.0

### Minor Changes

- [#5709](https://github.com/PostHog/posthog-js/pull/5709) [`1016d81`](https://github.com/PostHog/posthog-js/commit/1016d81c33ba0f673d0bcc2c49a851cb0e102f52) Thanks [@marandaneto](https://github.com/marandaneto)! - Add an explicit per-select session replay masking policy.
  (2026-11-19)

### Patch Changes

- [#5820](https://github.com/PostHog/posthog-js/pull/5820) [`2cdc70c`](https://github.com/PostHog/posthog-js/commit/2cdc70c2a454644cfb24bfaa11916cec42555977) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix: reduce main-thread work when validating native gzip output
  (2026-11-19)
- Updated dependencies [[`1016d81`](https://github.com/PostHog/posthog-js/commit/1016d81c33ba0f673d0bcc2c49a851cb0e102f52), [`2cdc70c`](https://github.com/PostHog/posthog-js/commit/2cdc70c2a454644cfb24bfaa11916cec42555977)]:
  - @posthog/types@1.427.0
  - @posthog/core@1.69.2

## 1.452.0

### Minor Changes

- [#5766](https://github.com/PostHog/posthog-js/pull/5766) [`6680554`](https://github.com/PostHog/posthog-js/commit/6680554eef7c225f83ab4ec8ca3f4a8691b663db) Thanks [@marandaneto](https://github.com/marandaneto)! - Add opt-in `require_subresource_integrity` to verify lazy-loaded extension scripts against SHA-384 hashes built into the trusted SDK bundle; it disables site apps and the toolbar and doesn't cover the initial loader unless pinned, third-party widgets or a malicious release with valid hashes.
  (2026-11-19)

### Patch Changes

- Updated dependencies [[`6680554`](https://github.com/PostHog/posthog-js/commit/6680554eef7c225f83ab4ec8ca3f4a8691b663db)]:
  - @posthog/types@1.426.0

## 1.451.3

### Patch Changes

- [#5715](https://github.com/PostHog/posthog-js/pull/5715) [`4e53c65`](https://github.com/PostHog/posthog-js/commit/4e53c65f62e094d8c630bad0b51eaabc3c4582b1) Thanks [@marandaneto](https://github.com/marandaneto)! - Skip autocapture when ancestor privacy checks cannot complete.
  (2026-11-19)

- [#5715](https://github.com/PostHog/posthog-js/pull/5715) [`4e53c65`](https://github.com/PostHog/posthog-js/commit/4e53c65f62e094d8c630bad0b51eaabc3c4582b1) Thanks [@marandaneto](https://github.com/marandaneto)! - Honor autocapture privacy markers across shadow hosts and slots before collecting text and attributes.
  (2026-11-19)
- Updated dependencies [[`4e53c65`](https://github.com/PostHog/posthog-js/commit/4e53c65f62e094d8c630bad0b51eaabc3c4582b1), [`4e53c65`](https://github.com/PostHog/posthog-js/commit/4e53c65f62e094d8c630bad0b51eaabc3c4582b1), [`4e53c65`](https://github.com/PostHog/posthog-js/commit/4e53c65f62e094d8c630bad0b51eaabc3c4582b1)]:
  - @posthog/browser-common@0.12.1

## 1.451.2

### Patch Changes

- [#5774](https://github.com/PostHog/posthog-js/pull/5774) [`58bf16f`](https://github.com/PostHog/posthog-js/commit/58bf16f64d1ed8151c26ca254fb50c353dfa4f3d) Thanks [@DanielVisca](https://github.com/DanielVisca)! - Stop including the first dropped event's name in the console warning shown when the bot user agent filter drops events
  (2026-11-18)

## 1.451.1

### Patch Changes

- [#5798](https://github.com/PostHog/posthog-js/pull/5798) [`4c9fcaf`](https://github.com/PostHog/posthog-js/commit/4c9fcaf10c848223ec8d079d8441c5f8994bc38d) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fixed requests being blocked by web application firewalls running the OWASP Core Rule Set (ModSecurity and others) for visitors whose session was sampled out of session replay. The `ph_<token>_posthog` cookie stored that decision with a `!` prefix that rule 942190 flags as SQL injection. The decision now uses a plain letter, and this version removes old `!` values from the cookie on the next page load, whether or not replay starts on that page. Versions before 1.417.0 that load the unversioned recorder from the PostHog CDN stop writing new `!` values without upgrading, but only replace old ones on pages where the recorder loads.
  (2026-11-18)

## 1.451.0

### Minor Changes

- [#5765](https://github.com/PostHog/posthog-js/pull/5765) [`91537b4`](https://github.com/PostHog/posthog-js/commit/91537b41bd6f5399e82c4c193d464c4c73a51bca) Thanks [@marandaneto](https://github.com/marandaneto)! - Load remote config as JSON with `fetch` instead of executable `config.js` when site apps are disabled (the default). The SDK no longer falls back to `config.js` when the JSON request fails.

  **Action may be required if you use a Content Security Policy without a reverse proxy:** remote config is now fetched from the assets host, so `connect-src` must allow it, not only `script-src`. Add `https://us-assets.i.posthog.com` (US), `https://eu-assets.i.posthog.com` (EU), or `https://*.posthog.com` to `connect-src`. Otherwise remote config fails to load, so features such as session recording, surveys, and autocapture use their default or saved settings. Feature flags are unaffected. Sites using a reverse proxy, no CSP, or `opt_in_site_apps: true` need no change. (2026-11-18)

## 1.450.1

### Patch Changes

- [#5735](https://github.com/PostHog/posthog-js/pull/5735) [`ea89609`](https://github.com/PostHog/posthog-js/commit/ea89609c816e40fc47d6dfbe44dac02dd1b80e2f) Thanks [@ioannisj](https://github.com/ioannisj)! - Send base64 beacon bodies as bare `text/plain` so `/i/v0/e/` accepts page-unload events when gzip compression is disabled or unavailable
  (2026-11-17)

## 1.450.0

### Minor Changes

- [#5693](https://github.com/PostHog/posthog-js/pull/5693) [`d8389d7`](https://github.com/PostHog/posthog-js/commit/d8389d7a4e7070e26c3baab96b77f8c0607df82a) Thanks [@marandaneto](https://github.com/marandaneto)! - Treat failed flag evaluations as unavailable: Node `getFeatureFlag()`/`isFeatureEnabled()` return `undefined`, `getAllFlags()` omits failed keys, and no failed values or payloads are exposed.
  (2026-11-15)

### Patch Changes

- Updated dependencies [[`d8389d7`](https://github.com/PostHog/posthog-js/commit/d8389d7a4e7070e26c3baab96b77f8c0607df82a)]:
  - @posthog/core@1.68.0
  - @posthog/browser-common@0.12.0

## 1.449.2

### Patch Changes

- [#5737](https://github.com/PostHog/posthog-js/pull/5737) [`9852049`](https://github.com/PostHog/posthog-js/commit/9852049ec29819e6ac5e3609077a2bdd458f2253) Thanks [@TueHaulund](https://github.com/TueHaulund)! - record: throttle scroll events per element, so a resting scroll offset is no longer dropped when another element scrolls in the same 100ms window (e.g. Silk sheets on Safari before 26.2, which has no `scrollend`).
  (2026-11-14)

## 1.449.1

### Patch Changes

- Updated dependencies [[`ec79e8a`](https://github.com/PostHog/posthog-js/commit/ec79e8a47db0bff6de7f3fbcb3ef7bcd24991097)]:
  - @posthog/browser-common@0.11.0

## 1.449.0

### Minor Changes

- [#5721](https://github.com/PostHog/posthog-js/pull/5721) [`6cebc6c`](https://github.com/PostHog/posthog-js/commit/6cebc6cdeddc7356fed62247f3736a91a2543bed) Thanks [@haacked](https://github.com/haacked)! - When the experimental `metrics.flags` option is on, the browser SDK splits each `/flags` attempt that gets a response into three histograms with the same attributes as `posthog.flags.request.duration`. `posthog.flags.request.pre_send_duration` runs from dispatch until the request starts, which includes body compression. `posthog.flags.request.network_duration` runs from the request start until the last byte of the response arrives, taken from the request's Resource Timing entry. `posthog.flags.request.main_thread_duration` runs from that last byte until the SDK's callback runs, which includes reading and parsing the response body. The three add up to the total. An attempt records them only when the browser reports its Resource Timing entry within 5 seconds of the callback and that entry can't belong to another `/flags` request that this copy of the SDK sends to the same URL, so it may record the total without them. `posthog.flags.request.duration` is unchanged. The option, the metric names, and their attributes may change or be removed in any release.
  (2026-11-13)

### Patch Changes

- Updated dependencies [[`6cebc6c`](https://github.com/PostHog/posthog-js/commit/6cebc6cdeddc7356fed62247f3736a91a2543bed)]:
  - @posthog/types@1.425.1

## 1.448.0

### Minor Changes

- [#5675](https://github.com/PostHog/posthog-js/pull/5675) [`6af1863`](https://github.com/PostHog/posthog-js/commit/6af1863c12ed5755d8caf13fd878b594d5bc6b15) Thanks [@DanielVisca](https://github.com/DanielVisca)! - Add `trace_propagation_targets`: an opt-in allowlist of hostnames or origins that receive a W3C `traceparent` header on `fetch` and `XMLHttpRequest` requests, so backend traces can continue from the browser. Unlisted hosts never get the header, and a `traceparent` set by the app or by OpenTelemetry instrumentation is never overwritten or duplicated.
  (2026-11-13)

### Patch Changes

- Updated dependencies [[`6af1863`](https://github.com/PostHog/posthog-js/commit/6af1863c12ed5755d8caf13fd878b594d5bc6b15)]:
  - @posthog/types@1.425.0

## 1.447.15

### Patch Changes

- [#5670](https://github.com/PostHog/posthog-js/pull/5670) [`753e5bf`](https://github.com/PostHog/posthog-js/commit/753e5bfda9aa216337f6b59a806666cf43f861a7) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix dropdown selection masking without changing custom multiselect behavior.
  (2026-11-12)

## 1.447.14

### Patch Changes

- [#5618](https://github.com/PostHog/posthog-js/pull/5618) [`f2af66f`](https://github.com/PostHog/posthog-js/commit/f2af66f094f748ba20fe3c60f20f588290ba1171) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix dropdown replay updates and blocked-value leaks, and preserve custom mask passthrough.
  (2026-11-12)

## 1.447.13

### Patch Changes

- [#5685](https://github.com/PostHog/posthog-js/pull/5685) [`d669687`](https://github.com/PostHog/posthog-js/commit/d6696875ef18c1fe64e79938a23d2a37dc2e7dee) Thanks [@DanielVisca](https://github.com/DanielVisca)! - fix(metrics): export browser metrics once a minute by default instead of every 10 seconds. Every tab of an app writes to the same series, so busy series exceeded the backend's per-series point limit and were undercounted. An explicit `metrics.flushIntervalMs` still wins.
  (2026-11-12)

- [#5686](https://github.com/PostHog/posthog-js/pull/5686) [`9e97237`](https://github.com/PostHog/posthog-js/commit/9e97237013bbc6ab00f8d5389521c19234344b8b) Thanks [@DanielVisca](https://github.com/DanielVisca)! - fix(metrics): `metrics.network` no longer records server-sent event streams. A `text/event-stream` response stays open for as long as the page listens, so it was timed as a request lasting minutes and pinned the duration percentiles to the top bucket.
  (2026-11-12)

- [#5687](https://github.com/PostHog/posthog-js/pull/5687) [`fbadce0`](https://github.com/PostHog/posthog-js/commit/fbadce05632fef7574a39994ab2cb9e5d06823a3) Thanks [@miguel-heygen](https://github.com/miguel-heygen)! - Session replay: in browsers that cannot encode WebP (Safari), send opaque canvas frames as JPEG at the configured quality instead of the lossless PNG the browser falls back to
  (2026-11-12)

- [#5677](https://github.com/PostHog/posthog-js/pull/5677) [`14e5893`](https://github.com/PostHog/posthog-js/commit/14e589340b6b20306d9082aad3e823ce10c8fd4e) Thanks [@DanielVisca](https://github.com/DanielVisca)! - chore(browser): remove an unused `_botFilterWarned` field that was declared on the internal `DeprecatedWebPerformanceObserver` class
  (2026-11-12)
- Updated dependencies [[`d669687`](https://github.com/PostHog/posthog-js/commit/d6696875ef18c1fe64e79938a23d2a37dc2e7dee), [`9e97237`](https://github.com/PostHog/posthog-js/commit/9e97237013bbc6ab00f8d5389521c19234344b8b)]:
  - @posthog/types@1.424.1

## 1.447.12

### Patch Changes

- [#5444](https://github.com/PostHog/posthog-js/pull/5444) [`a07707b`](https://github.com/PostHog/posthog-js/commit/a07707b71a860996a39651e193b1abef23694276) Thanks [@brandonweeks](https://github.com/brandonweeks)! - Let bundlers tree-shake the slim build's extension bundles, so an app keeps only the bundles it imports.
  (2026-11-11)

## 1.447.11

### Patch Changes

- [#5663](https://github.com/PostHog/posthog-js/pull/5663) [`d6dbd3a`](https://github.com/PostHog/posthog-js/commit/d6dbd3a6f7aa9ac91f7c5ed6217c45768604bae9) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Add `imageUrl` to the `EarlyAccessFeature` type
  (2026-11-11)
- Updated dependencies [[`d6dbd3a`](https://github.com/PostHog/posthog-js/commit/d6dbd3a6f7aa9ac91f7c5ed6217c45768604bae9)]:
  - @posthog/types@1.424.0

## 1.447.10

### Patch Changes

- [#5635](https://github.com/PostHog/posthog-js/pull/5635) [`fc00120`](https://github.com/PostHog/posthog-js/commit/fc0012058241622dcc8bbb0978087ff9a2ea5fce) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Use the gradient PostHog logo in the survey and product tour footer branding, and the one-color (mono) logo on dark backgrounds
  (2026-11-10)
- Updated dependencies [[`fc00120`](https://github.com/PostHog/posthog-js/commit/fc0012058241622dcc8bbb0978087ff9a2ea5fce)]:
  - @posthog/browser-common@0.10.8

## 1.447.9

### Patch Changes

- [#5647](https://github.com/PostHog/posthog-js/pull/5647) [`a95d952`](https://github.com/PostHog/posthog-js/commit/a95d95235af803c2ebabeb69c5e77ec5f1d5c793) Thanks [@zocario](https://github.com/zocario)! - fix(replay): full snapshots no longer force the layout of `content-visibility` content the browser skips
  (2026-11-10)

## 1.447.8

### Patch Changes

- [#5619](https://github.com/PostHog/posthog-js/pull/5619) [`8006468`](https://github.com/PostHog/posthog-js/commit/80064688f89a6b1a8c729957d4b04dda03b8bdae) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve observed CSS-variable shorthands across full session replay snapshots, including uninterrupted session rotations.
  (2026-11-10)

- [#5644](https://github.com/PostHog/posthog-js/pull/5644) [`145fb45`](https://github.com/PostHog/posthog-js/commit/145fb457d5fa09aaf819743a85df00159e6d9645) Thanks [@RoderickQiu](https://github.com/RoderickQiu)! - Warn once in debug mode when history-based pageviews are explicitly configured without the required history autocapture extension.
  (2026-11-10)

## 1.447.7

### Patch Changes

- [#5595](https://github.com/PostHog/posthog-js/pull/5595) [`b5e9b69`](https://github.com/PostHog/posthog-js/commit/b5e9b69437837064210974577c1351be21c88ca3) Thanks [@DanielVisca](https://github.com/DanielVisca)! - Warn once in the console, even outside debug mode, when the bot user agent filter drops events, and document that `captureLog` logs bypass the filter.
  (2026-11-10)
- Updated dependencies [[`b5e9b69`](https://github.com/PostHog/posthog-js/commit/b5e9b69437837064210974577c1351be21c88ca3), [`fee9bee`](https://github.com/PostHog/posthog-js/commit/fee9bee95c7978fd81c0e2dde6d3ec8a766e7082)]:
  - @posthog/types@1.423.0
  - @posthog/core@1.66.0

## 1.447.6

### Patch Changes

- [#5617](https://github.com/PostHog/posthog-js/pull/5617) [`b20c48d`](https://github.com/PostHog/posthog-js/commit/b20c48d3d157b2384a3258e7406d921440154989) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix session recording errors when adopted stylesheets are locked by another script.
  (2026-11-09)

## 1.447.5

### Patch Changes

- [#5559](https://github.com/PostHog/posthog-js/pull/5559) [`9fe341d`](https://github.com/PostHog/posthog-js/commit/9fe341d374566bc50275ffae8c7d91a0f1f717d0) Thanks [@adityareddy-dev](https://github.com/adityareddy-dev)! - Continue replaying mutation batches when a removal has the wrong parent or an addition targets a leaf node.
  (2026-11-09)

- [#5610](https://github.com/PostHog/posthog-js/pull/5610) [`eaab1fc`](https://github.com/PostHog/posthog-js/commit/eaab1fc9c1f5762903291d61cd5cd8eb96de5021) Thanks [@posthog](https://github.com/apps/posthog)! - Fix session replay failing to rebuild a snapshot when the replay document already has a root element
  (2026-11-09)

- [#5546](https://github.com/PostHog/posthog-js/pull/5546) [`21bd08e`](https://github.com/PostHog/posthog-js/commit/21bd08ef2d37e1d1d70c6139aa71f789eea2050f) Thanks [@adityareddy-dev](https://github.com/adityareddy-dev)! - Collapse buffered text changes to the final value per node and simplify attribute mutation storage.
  (2026-11-09)

## 1.447.4

### Patch Changes

- [#5433](https://github.com/PostHog/posthog-js/pull/5433) [`7ceaa14`](https://github.com/PostHog/posthog-js/commit/7ceaa141efb9b5b5d036621eaff537ccef7da915) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop parsing the persistence entry on every capture() to refresh the Meta $fbc and $fbp identifiers; capture() now compares the stored text and only parses it when a sibling tab or subdomain changed it.
  (2026-11-09)

## 1.447.3

### Patch Changes

- [#5562](https://github.com/PostHog/posthog-js/pull/5562) [`8e042cb`](https://github.com/PostHog/posthog-js/commit/8e042cba3dbb63e861f2aaea8612bceea298a1c6) Thanks [@adityareddy-dev](https://github.com/adityareddy-dev)! - Preserve non-empty CDATA content with text masking and rebuild it as text in HTML documents.
  (2026-11-06)

## 1.447.2

### Patch Changes

- [#5561](https://github.com/PostHog/posthog-js/pull/5561) [`ab49034`](https://github.com/PostHog/posthog-js/commit/ab49034bb69cdf840318c6ab824492e76a72751d) Thanks [@adityareddy-dev](https://github.com/adityareddy-dev)! - Mask hidden input values in session replay when `maskAllInputs` is enabled, and accept `hidden` in `maskInputOptions`.
  (2026-11-06)
- Updated dependencies [[`ab49034`](https://github.com/PostHog/posthog-js/commit/ab49034bb69cdf840318c6ab824492e76a72751d)]:
  - @posthog/types@1.421.1

## 1.447.1

### Patch Changes

- [#5576](https://github.com/PostHog/posthog-js/pull/5576) [`9ee327d`](https://github.com/PostHog/posthog-js/commit/9ee327d090bffbb564627404b9819994c1327dda) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Reworded the description of the `llm_model` argument that `capture_webmcp` adds to WebMCP tools, so it no longer points the model at its system prompt.
  (2026-11-05)

## 1.447.0

### Minor Changes

- [#5580](https://github.com/PostHog/posthog-js/pull/5580) [`aa66d4c`](https://github.com/PostHog/posthog-js/commit/aa66d4c676a87298f26b66e36a222b49c582ed0f) Thanks [@haacked](https://github.com/haacked)! - `metrics.histogram()` accepts a `bounds` option that sets the histogram's bucket boundaries, and `beforeSend` sees and can change them. The first sample of a histogram (name and unit) fixes its bounds until the client resets. A later sample with different bounds is recorded in the fixed buckets and logs a warning, and a sample with invalid bounds is dropped. The experimental `posthog.flags.request.duration` histogram now uses the bounds `[50, 75, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000]` ms, so its p50 and p95 resolve between 50ms and 5s. This changes the metric's buckets, which its experimental status allows.
  (2026-11-05)

### Patch Changes

- Updated dependencies [[`aa66d4c`](https://github.com/PostHog/posthog-js/commit/aa66d4c676a87298f26b66e36a222b49c582ed0f)]:
  - @posthog/core@1.64.0
  - @posthog/types@1.421.0

## 1.446.3

### Patch Changes

- [#5560](https://github.com/PostHog/posthog-js/pull/5560) [`e22dedb`](https://github.com/PostHog/posthog-js/commit/e22dedbd6f7393e2bcebee84bae6b5185d9fe67a) Thanks [@adityareddy-dev](https://github.com/adityareddy-dev)! - Use native sibling accessors when recording insertion positions so patched DOM getters do not reorder replayed nodes.
  (2026-11-05)

## 1.446.2

### Patch Changes

- [#5542](https://github.com/PostHog/posthog-js/pull/5542) [`7be658c`](https://github.com/PostHog/posthog-js/commit/7be658c34060839750a54bb9d65c5ce1ef89048e) Thanks [@adityareddy-dev](https://github.com/adityareddy-dev)! - Avoid duplicate same-origin iframe observers after full snapshots during session recording.
  (2026-11-05)

## 1.446.1

### Patch Changes

- [#5544](https://github.com/PostHog/posthog-js/pull/5544) [`8ddb57f`](https://github.com/PostHog/posthog-js/commit/8ddb57fc895a04f92797d8f574a660659dff096b) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix tree shaking of unselected extensions and shared utilities when using the slim SDK.
  (2026-11-05)
- Updated dependencies [[`8ddb57f`](https://github.com/PostHog/posthog-js/commit/8ddb57fc895a04f92797d8f574a660659dff096b)]:
  - @posthog/core@1.63.2
  - @posthog/browser-common@0.10.7

## 1.446.0

### Minor Changes

- [#5547](https://github.com/PostHog/posthog-js/pull/5547) [`742f73f`](https://github.com/PostHog/posthog-js/commit/742f73f01e05fe6413704840d2ba6c0ad5cdf6ec) Thanks [@haacked](https://github.com/haacked)! - Add the experimental `metrics.flags` option. When it is on, the browser SDK records the round trip of every `/flags` HTTP attempt as the histogram `posthog.flags.request.duration`, with the server host, the response status or error type, and the browser's timezone as attributes. The option, the metric name, and its attributes may change or be removed in any release.
  (2026-11-04)

### Patch Changes

- [#5547](https://github.com/PostHog/posthog-js/pull/5547) [`742f73f`](https://github.com/PostHog/posthog-js/commit/742f73f01e05fe6413704840d2ba6c0ad5cdf6ec) Thanks [@haacked](https://github.com/haacked)! - `posthog.metrics` drops a counter, gauge, or histogram recorded after `posthog.shutdown()`. A late sample no longer restarts the metrics flush timer.
  (2026-11-04)
- Updated dependencies [[`742f73f`](https://github.com/PostHog/posthog-js/commit/742f73f01e05fe6413704840d2ba6c0ad5cdf6ec)]:
  - @posthog/types@1.420.0

## 1.445.6

### Patch Changes

- [#5548](https://github.com/PostHog/posthog-js/pull/5548) [`24917f0`](https://github.com/PostHog/posthog-js/commit/24917f02ec86c871e806fb2206ae0493a85bd1a5) Thanks [@haacked](https://github.com/haacked)! - The XHR transport now reports a timed-out request as `{ statusCode: 0, error }` with a named `AbortError`, as the fetch transport does. Feature flag requests sent over XHR now retry on timeout and record a `timeout` flag error.
  (2026-11-04)

## 1.445.5

### Patch Changes

- [#5488](https://github.com/PostHog/posthog-js/pull/5488) [`358a77e`](https://github.com/PostHog/posthog-js/commit/358a77e55f9a5597d2ec36e2fc61442d580110e6) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - A `$feature_flag_called` event that the client rate limit drops is now sent again at the next capture. Before, the flag was marked as reported and its exposure was lost.
  (2026-11-04)
- Updated dependencies [[`358a77e`](https://github.com/PostHog/posthog-js/commit/358a77e55f9a5597d2ec36e2fc61442d580110e6)]:
  - @posthog/browser-common@0.10.6

## 1.445.4

### Patch Changes

- [#5541](https://github.com/PostHog/posthog-js/pull/5541) [`13457bd`](https://github.com/PostHog/posthog-js/commit/13457bd62c8ec7e7fcc0f8c1afe0395c3aaebb2b) Thanks [@adityareddy-dev](https://github.com/adityareddy-dev)! - Preserve CSS URL fragments when resolving relative paths in session recordings.
  (2026-11-04)

- [#5543](https://github.com/PostHog/posthog-js/pull/5543) [`720059d`](https://github.com/PostHog/posthog-js/commit/720059d13d7bc9bd7a118350ced0250234b419ae) Thanks [@veryayskiy](https://github.com/veryayskiy)! - skip the support widget's initial ticket list request for new anonymous visitors
  (2026-11-04)

## 1.445.3

### Patch Changes

- [#5521](https://github.com/PostHog/posthog-js/pull/5521) [`a265612`](https://github.com/PostHog/posthog-js/commit/a265612621f6d8dd0eae5e2ba9bb6fd4dfe251d3) Thanks [@phillram](https://github.com/phillram)! - Web experiments that run on a feature flag now honor each variant's URL conditions, so a variant only changes the pages it targets.
  (2026-11-04)

## 1.445.2

### Patch Changes

- [#5481](https://github.com/PostHog/posthog-js/pull/5481) [`5764ddd`](https://github.com/PostHog/posthog-js/commit/5764ddda162d28d0535133658ac68486376234a6) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - Feature flags read before the user opts in to capturing now send `$feature_flag_called` when the user opts in, without being read again. This fixes missing exposures from the React and React Native hooks, which read a flag once on mount.
  (2026-11-04)
- Updated dependencies [[`5764ddd`](https://github.com/PostHog/posthog-js/commit/5764ddda162d28d0535133658ac68486376234a6)]:
  - @posthog/browser-common@0.10.5
  - @posthog/core@1.63.1

## 1.445.1

### Patch Changes

- [#5504](https://github.com/PostHog/posthog-js/pull/5504) [`7e023a2`](https://github.com/PostHog/posthog-js/commit/7e023a2b1159cb8003d07b84df02898c7810869a) Thanks [@seandph](https://github.com/seandph)! - fix: `opt_in_capturing()` now captures the `$opt_in` event (or the custom `captureEventName`) only when the user was not already opted in. Consent tools often re-apply stored consent on every page load, which sent one billed `$opt_in` event per page. Opting out and back in, or calling `reset()` first, still captures it.
  (2026-11-03)

## 1.445.0

### Minor Changes

- [#5494](https://github.com/PostHog/posthog-js/pull/5494) [`b033b8c`](https://github.com/PostHog/posthog-js/commit/b033b8cf7075d0f46f7b60a9d5c8c704e3672aec) Thanks [@marandaneto](https://github.com/marandaneto)! - Add release integrity manifests and customer-pinned core integrity support to the static loader.
  (2026-11-03)

## 1.444.4

### Patch Changes

- [#5492](https://github.com/PostHog/posthog-js/pull/5492) [`84a5277`](https://github.com/PostHog/posthog-js/commit/84a52778d41beb19700751f5cf8e7c49d7343fc9) Thanks [@marandaneto](https://github.com/marandaneto)! - Sanitize web experiment HTML transforms; unsupported tags and attributes are now removed.
  (2026-11-02)

- [#5505](https://github.com/PostHog/posthog-js/pull/5505) [`3fbb667`](https://github.com/PostHog/posthog-js/commit/3fbb66717cd21013241fdb9b81639e2b4730ad85) Thanks [@majicmaj](https://github.com/majicmaj)! - Recognize self-declared Lightpanda headless browsers in bot detection.
  (2026-11-02)

- [#5503](https://github.com/PostHog/posthog-js/pull/5503) [`89c3a6b`](https://github.com/PostHog/posthog-js/commit/89c3a6b54aa35b971af850a55c37c04d3417b842) Thanks [@abdullah129026](https://github.com/abdullah129026)! - Fix tab widget surveys ignoring the selected position. The popup is only centred next to the tab for the default right position or next to trigger; any other position picked in the survey appearance settings is now honoured.
  (2026-11-02)
- Updated dependencies [[`3fbb667`](https://github.com/PostHog/posthog-js/commit/3fbb66717cd21013241fdb9b81639e2b4730ad85), [`89c3a6b`](https://github.com/PostHog/posthog-js/commit/89c3a6b54aa35b971af850a55c37c04d3417b842)]:
  - @posthog/core@1.62.1
  - @posthog/browser-common@0.10.4

## 1.444.3

### Patch Changes

- [#5493](https://github.com/PostHog/posthog-js/pull/5493) [`5e872e1`](https://github.com/PostHog/posthog-js/commit/5e872e169b7649f939294948b61ff535b612fa7f) Thanks [@marandaneto](https://github.com/marandaneto)! - Respect external script loading policies when reusing scripts or inserting deferred dependencies.
  (2026-11-02)

- [#5491](https://github.com/PostHog/posthog-js/pull/5491) [`aedb488`](https://github.com/PostHog/posthog-js/commit/aedb4882264c88bc4d7ab94c1f6035ddacc6c72f) Thanks [@marandaneto](https://github.com/marandaneto)! - Sanitize survey HTML descriptions while preserving rich text formatting.
  (2026-11-02)
- Updated dependencies [[`aedb488`](https://github.com/PostHog/posthog-js/commit/aedb4882264c88bc4d7ab94c1f6035ddacc6c72f)]:
  - @posthog/browser-common@0.10.3

## 1.444.2

### Patch Changes

- [#5512](https://github.com/PostHog/posthog-js/pull/5512) [`bc6b54c`](https://github.com/PostHog/posthog-js/commit/bc6b54cba31b5c976996c4f530b5b2936e28e52c) Thanks [@robbie-c](https://github.com/robbie-c)! - Fix session replay keeping a stylesheet's old CSS when a `<link>` changes to a sheet the recorder cannot read
  (2026-11-02)

## 1.444.1

### Patch Changes

- [#5490](https://github.com/PostHog/posthog-js/pull/5490) [`0bf0316`](https://github.com/PostHog/posthog-js/commit/0bf03165e65ff81d67fd398dc191dd070d1d7921) Thanks [@robbie-c](https://github.com/robbie-c)! - Fix session replay missing stylesheets that load after 5 seconds or after a `<link>` changes its `rel` or `href`
  (2026-11-02)

## 1.444.0

### Minor Changes

- [#5480](https://github.com/PostHog/posthog-js/pull/5480) [`9bd0e80`](https://github.com/PostHog/posthog-js/commit/9bd0e807d019f06b08cd998b0bb72bac6dd2352e) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Add support widget theming: `conversations.theme` init option, `posthog.conversations.setTheme()`, dark mode, and `--ph-conv-*` CSS custom properties
  (2026-10-30)

### Patch Changes

- Updated dependencies [[`9bd0e80`](https://github.com/PostHog/posthog-js/commit/9bd0e807d019f06b08cd998b0bb72bac6dd2352e)]:
  - @posthog/types@1.419.0

## 1.443.0

### Minor Changes

- [#5470](https://github.com/PostHog/posthog-js/pull/5470) [`41ae7fd`](https://github.com/PostHog/posthog-js/commit/41ae7fd024a582c811e85bae16e284467ae4ee3d) Thanks [@marandaneto](https://github.com/marandaneto)! - Add a nonblocking local bootstrap with early-call queuing, and make hosted and local loaders honor the selected latest, major, or exact-version SDK namespace.
  (2026-10-30)

## 1.442.1

### Patch Changes

- [#5341](https://github.com/PostHog/posthog-js/pull/5341) [`de6b06f`](https://github.com/PostHog/posthog-js/commit/de6b06f8a53faac5113ba979aa48472e6965a2b5) Thanks [@sebxt](https://github.com/sebxt)! - Keep the rest of the URL when masking personal data query params and a query value contains `?` or the hash contains `#`.
  (2026-10-29)
- Updated dependencies [[`de6b06f`](https://github.com/PostHog/posthog-js/commit/de6b06f8a53faac5113ba979aa48472e6965a2b5)]:
  - @posthog/browser-common@0.10.2

## 1.442.0

### Minor Changes

- [#5467](https://github.com/PostHog/posthog-js/pull/5467) [`afde45e`](https://github.com/PostHog/posthog-js/commit/afde45e3d38272d1512c2f5de66e9a249895ade2) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Add `posthog.conversations.open()` and `posthog.conversations.close()` to open and close the support chat panel
  (2026-10-29)

## 1.441.2

### Patch Changes

- [#5421](https://github.com/PostHog/posthog-js/pull/5421) [`34833f2`](https://github.com/PostHog/posthog-js/commit/34833f2df9a6252a6dd03bcc19ca6af755a23953) Thanks [@frostfire575](https://github.com/frostfire575)! - Session replay releases a removed shadow DOM host as soon as it leaves the page, instead of keeping it and its detached subtree in memory until the next full snapshot.
  (2026-10-28)

## 1.441.1

### Patch Changes

- [#5222](https://github.com/PostHog/posthog-js/pull/5222) [`6d12d24`](https://github.com/PostHog/posthog-js/commit/6d12d24ed24b2846415dbd95fc5d7ccf57779a99) Thanks [@posthog](https://github.com/apps/posthog)! - Fall back to `Math.random` when `crypto.getRandomValues` throws, so UUID generation no longer breaks capture.
  (2026-10-28)
- Updated dependencies [[`6d12d24`](https://github.com/PostHog/posthog-js/commit/6d12d24ed24b2846415dbd95fc5d7ccf57779a99)]:
  - @posthog/browser-common@0.10.1

## 1.441.0

### Minor Changes

- [#5269](https://github.com/PostHog/posthog-js/pull/5269) [`950d034`](https://github.com/PostHog/posthog-js/commit/950d03423605d1567c90a3f27f50d4603a89ae45) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add `$input_value` to autocapture `change` events for fields marked `data-ph-capture-value`, or matched by the new `autocapture.capture_value_css_selector_allowlist` option (CSS selectors or an `(element) => boolean` predicate).
  (2026-10-28)

### Patch Changes

- Updated dependencies [[`950d034`](https://github.com/PostHog/posthog-js/commit/950d03423605d1567c90a3f27f50d4603a89ae45)]:
  - @posthog/browser-common@0.10.0
  - @posthog/types@1.418.0

## 1.440.0

### Minor Changes

- [#5406](https://github.com/PostHog/posthog-js/pull/5406) [`285d874`](https://github.com/PostHog/posthog-js/commit/285d874b7bc5914f3d7b0caa7006a3ba1a480b64) Thanks [@marandaneto](https://github.com/marandaneto)! - Add a single-tag browser SDK loader with URL or attribute tokens and optional deferred initialization.
  (2026-10-27)

### Patch Changes

- Updated dependencies [[`96d7ff2`](https://github.com/PostHog/posthog-js/commit/96d7ff2e394126e2bd03a2422f60b5892a85d87f)]:
  - @posthog/core@1.61.1

## 1.439.2

### Patch Changes

- [#5427](https://github.com/PostHog/posthog-js/pull/5427) [`8a9a066`](https://github.com/PostHog/posthog-js/commit/8a9a0661c6ccc21f1397a495855031e44fe7de49) Thanks [@posthog](https://github.com/apps/posthog)! - Fix stale identity when restoring a page from the back-forward cache
  (2026-10-27)

## 1.439.1

### Patch Changes

- [#5244](https://github.com/PostHog/posthog-js/pull/5244) [`52c84e2`](https://github.com/PostHog/posthog-js/commit/52c84e28c35fc4041b55dbc3aa8b0b5a97e33026) Thanks [@61465](https://github.com/61465)! - Port upstream rrweb [#1652](https://github.com/rrweb-io/rrweb/pull/1652) into the vendored MutationBuffer to fix a 9–10 s session-replay main-thread freeze when a single render mounts many sibling nodes (e.g. a 50 × 35 table at ~13 000 nodes). The pre-fix `addList`-based drain tail-rescanned every pass and ran in O(n²); the new drain iterates `addedSet` in topological order using `dom.previousSibling` / `dom.lastChild` / `dom.nextSibling` and runs in O(n). Fixes [#5227](https://github.com/PostHog/posthog-js/issues/5227).

  The walk-up loop treats a `ShadowRoot` parent as its shadow host for ancestry checks so shadow children of a moved host are never serialized before the host itself. `@posthog/rrweb-utils` picks up three new untainted-prototype accessors (`previousSibling`, `nextSibling`, `lastChild`) that the drain depends on. Nodes that still can't resolve a parent at emission time are counted and reported in one summary `console.warn` per emission, so a dropped subtree doesn't cascade through the replay via the console-record plugin. (2026-10-27)

## 1.439.0

### Minor Changes

- [#5405](https://github.com/PostHog/posthog-js/pull/5405) [`3150079`](https://github.com/PostHog/posthog-js/commit/31500798797e35187ca0a61bcf2af24d6ba45a96) Thanks [@marandaneto](https://github.com/marandaneto)! - Add `defaults: 'latest'` to follow the newest defaults and report the applied date in events.
  (2026-10-27)

### Patch Changes

- Updated dependencies [[`3150079`](https://github.com/PostHog/posthog-js/commit/31500798797e35187ca0a61bcf2af24d6ba45a96)]:
  - @posthog/types@1.417.0

## 1.438.24

### Patch Changes

- [#5279](https://github.com/PostHog/posthog-js/pull/5279) [`d47c184`](https://github.com/PostHog/posthog-js/commit/d47c184b03040d6034bb15e7f7a0dcbd9b9a909f) Thanks [@github-actions](https://github.com/apps/github-actions)! - Fix optional rating surveys with response-based branching when skipped.
  (2026-10-26)
- Updated dependencies [[`d47c184`](https://github.com/PostHog/posthog-js/commit/d47c184b03040d6034bb15e7f7a0dcbd9b9a909f)]:
  - @posthog/browser-common@0.9.12

## 1.438.23

### Patch Changes

- [#5335](https://github.com/PostHog/posthog-js/pull/5335) [`cb34fe0`](https://github.com/PostHog/posthog-js/commit/cb34fe03c49feb636ea4537f6f6b05144d163dac) Thanks [@hpouillot](https://github.com/hpouillot)! - Enable synchronous session replay fetch capture by default for new SDK versions.
  (2026-10-26)
- Updated dependencies [[`cb34fe0`](https://github.com/PostHog/posthog-js/commit/cb34fe03c49feb636ea4537f6f6b05144d163dac)]:
  - @posthog/types@1.416.1

## 1.438.22

### Patch Changes

- [#5429](https://github.com/PostHog/posthog-js/pull/5429) [`1034948`](https://github.com/PostHog/posthog-js/commit/103494838c69ebb9457bcaa6567a437118d7f1ec) Thanks [@pauldambra](https://github.com/pauldambra)! - fix(browser): stop parsing the whole persistence entry on every capture() to refresh Meta identifiers. This made Interaction to Next Paint slower since 1.426.0, most of all on mobile and for projects with many feature flags.
  (2026-10-26)

## 1.438.21

### Patch Changes

- [#5346](https://github.com/PostHog/posthog-js/pull/5346) [`f91145d`](https://github.com/PostHog/posthog-js/commit/f91145de49347be34de2a0dcd0f5741f1f6ec428) Thanks [@sebxt](https://github.com/sebxt)! - Reject a prefilled survey rating of 0 on rating scales that start at 1.
  (2026-10-23)

- [#5399](https://github.com/PostHog/posthog-js/pull/5399) [`02616e1`](https://github.com/PostHog/posthog-js/commit/02616e1ffb93c71dde2804f691e2c10d5016755b) Thanks [@ARXHHHH](https://github.com/ARXHHHH)! - Ship the IE11 `Math.trunc` and `Number.isInteger` polyfills only in `array.full.es5.js`, so the modern bundles no longer trigger Lighthouse's "Legacy JavaScript" audit.
  (2026-10-23)
- Updated dependencies [[`f827137`](https://github.com/PostHog/posthog-js/commit/f82713756db5bc351f6e2ac4e3653b4ba23e904d), [`f91145d`](https://github.com/PostHog/posthog-js/commit/f91145de49347be34de2a0dcd0f5741f1f6ec428), [`02616e1`](https://github.com/PostHog/posthog-js/commit/02616e1ffb93c71dde2804f691e2c10d5016755b)]:
  - @posthog/core@1.60.1
  - @posthog/browser-common@0.9.11

## 1.438.20

### Patch Changes

- [#5292](https://github.com/PostHog/posthog-js/pull/5292) [`d73e6c7`](https://github.com/PostHog/posthog-js/commit/d73e6c7169319105780bef7b07a93247f6126968) Thanks [@sarmah-rup](https://github.com/sarmah-rup)! - Read query params with form-encoding rules: an encoded plus (`%2B`) is kept as `+` instead of becoming a space, and values that contain `=` are no longer cut off. This fixes UTM, click ID and search keyword properties such as `utm_term=c%2B%2B`.
  (2026-10-23)
- Updated dependencies [[`d73e6c7`](https://github.com/PostHog/posthog-js/commit/d73e6c7169319105780bef7b07a93247f6126968)]:
  - @posthog/browser-common@0.9.10

## 1.438.19

### Patch Changes

- [#4994](https://github.com/PostHog/posthog-js/pull/4994) [`bcd33ce`](https://github.com/PostHog/posthog-js/commit/bcd33ce0f8c9658e0e37c336ced7968960228fbd) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Share autocapture across browser SDKs while preserving existing event capture behavior.
  (2026-10-22)
- Updated dependencies [[`bcd33ce`](https://github.com/PostHog/posthog-js/commit/bcd33ce0f8c9658e0e37c336ced7968960228fbd)]:
  - @posthog/browser-common@0.9.9

## 1.438.18

### Patch Changes

- [#5189](https://github.com/PostHog/posthog-js/pull/5189) [`2aacdcb`](https://github.com/PostHog/posthog-js/commit/2aacdcbe891446873859d308502b6be13f345e2a) Thanks [@posthog](https://github.com/apps/posthog)! - Log why `capture()` dropped an event (capturing disabled or a bot user agent) when `debug: true` is set
  (2026-10-22)

- [#5383](https://github.com/PostHog/posthog-js/pull/5383) [`0faf643`](https://github.com/PostHog/posthog-js/commit/0faf6430d9117f843fc1d0bb72d737cb9d15a5d0) Thanks [@sarankumar1325](https://github.com/sarankumar1325)! - Conversations: the widget now comes back after `reset()`, and after a cookieless (`on_reject`) visitor calls `opt_in_capturing()`, instead of staying unavailable until the next page load.
  (2026-10-22)

## 1.438.17

### Patch Changes

- [#5367](https://github.com/PostHog/posthog-js/pull/5367) [`23b287f`](https://github.com/PostHog/posthog-js/commit/23b287fb1b4fa7ecbeb9e3184292a9730718d5b9) Thanks [@sarankumar1325](https://github.com/sarankumar1325)! - Session replay records mouse movement inside same-origin iframes as mouse movement instead of touch movement, so the replay cursor stays visible.
  (2026-10-22)

- [#5348](https://github.com/PostHog/posthog-js/pull/5348) [`45f6cd6`](https://github.com/PostHog/posthog-js/commit/45f6cd6b65bc4319a0887bfd83074e1a065c0962) Thanks [@ayushjhanwar-png](https://github.com/ayushjhanwar-png)! - Keep session replay data URI filtering output valid JSON and match svg+xml and parameterised data URIs.
  (2026-10-22)

- [#5325](https://github.com/PostHog/posthog-js/pull/5325) [`21a2559`](https://github.com/PostHog/posthog-js/commit/21a2559271cde904a35311f4adc43fd924cbc025) Thanks [@Majny](https://github.com/Majny)! - Session replay no longer installs the network plugin when the client sets `session_recording.recordHeaders` and `recordBody` to `false` and turns network timing off, even if the project enables network payload capture. Previously request URLs and timings were still recorded.
  (2026-10-22)

## 1.438.16

### Patch Changes

- [#5370](https://github.com/PostHog/posthog-js/pull/5370) [`a50fa7a`](https://github.com/PostHog/posthog-js/commit/a50fa7aa180c9693f0efe111ead60ad82c021620) Thanks [@sarankumar1325](https://github.com/sarankumar1325)! - Conversations: a `reset()` or opt-out that happens while the widget is still loading its tickets (or a restore link) no longer brings the widget back, restarts polling, or writes the old ticket id back to storage.
  (2026-10-22)

- [#5365](https://github.com/PostHog/posthog-js/pull/5365) [`964e736`](https://github.com/PostHog/posthog-js/commit/964e736e0bf1649c7207b30e880828ecb8af897c) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - Feature flags read before the user opts in to capturing now send `$feature_flag_called` the next time they are read after opt in.
  (2026-10-22)

- [#5256](https://github.com/PostHog/posthog-js/pull/5256) [`e7c87fa`](https://github.com/PostHog/posthog-js/commit/e7c87fac7b9093cabe1fc39bf085c5a5786fe9a1) Thanks [@jakesciotto](https://github.com/jakesciotto)! - Session replay: a scroll on a `scroll-snap-type` container now lands instantly during real-time playback, so a sheet or carousel that a scroll reveals shows the same content in Safari as in Chrome. Scrolls on other elements still animate.
  (2026-10-22)
- Updated dependencies [[`964e736`](https://github.com/PostHog/posthog-js/commit/964e736e0bf1649c7207b30e880828ecb8af897c)]:
  - @posthog/browser-common@0.9.8
  - @posthog/core@1.59.4

## 1.438.15

### Patch Changes

- [#5273](https://github.com/PostHog/posthog-js/pull/5273) [`d9148bb`](https://github.com/PostHog/posthog-js/commit/d9148bbf9a92807464402515aed5d628810087eb) Thanks [@posthog](https://github.com/apps/posthog)! - Warn in debug mode when `reloadFeatureFlags()` runs inside an `onFeatureFlags` callback, because cross-tab flag changes can turn it into a request loop
  (2026-10-22)
- Updated dependencies [[`d9148bb`](https://github.com/PostHog/posthog-js/commit/d9148bbf9a92807464402515aed5d628810087eb)]:
  - @posthog/browser-common@0.9.7

## 1.438.14

### Patch Changes

- [#4992](https://github.com/PostHog/posthog-js/pull/4992) [`3b7ffc6`](https://github.com/PostHog/posthog-js/commit/3b7ffc6fe4990ff26d661f48612166e31850ef31) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Share surveys across browser SDKs; calls to `getSurveys` before survey setup now invoke the callback immediately with an unavailable error. Notify all survey subscribers when survey loading fails.
  (2026-10-22)
- Updated dependencies [[`3b7ffc6`](https://github.com/PostHog/posthog-js/commit/3b7ffc6fe4990ff26d661f48612166e31850ef31)]:
  - @posthog/browser-common@0.9.6

## 1.438.13

### Patch Changes

- [#5322](https://github.com/PostHog/posthog-js/pull/5322) [`5beb414`](https://github.com/PostHog/posthog-js/commit/5beb4146c7cd05b7b00908459d1151fd723abe4f) Thanks [@AyobamiH](https://github.com/AyobamiH)! - Flush buffered web vitals immediately using a beacon when the page is hidden or unloaded.
  (2026-10-20)

## 1.438.12

### Patch Changes

- [#5298](https://github.com/PostHog/posthog-js/pull/5298) [`e940c92`](https://github.com/PostHog/posthog-js/commit/e940c92b9471e718375a40c5f2fdda952ce16663) Thanks [@github-actions](https://github.com/apps/github-actions)! - Prevent backward device clock changes from subtracting client rate-limit tokens.
  (2026-10-15)

## 1.438.11

### Patch Changes

- [#5260](https://github.com/PostHog/posthog-js/pull/5260) [`845bf99`](https://github.com/PostHog/posthog-js/commit/845bf99fe65302169e8b2b50cbcb38eacb4b122f) Thanks [@gesh](https://github.com/gesh)! - Capture WebMCP failures in Error Tracking when exception autocapture is enabled. With `posthog-js/slim`, add `ErrorTrackingExtensions` next to `WebMCPExtensions` to get these events.
  (2026-10-15)

## 1.438.10

### Patch Changes

- [#5300](https://github.com/PostHog/posthog-js/pull/5300) [`09d4ba2`](https://github.com/PostHog/posthog-js/commit/09d4ba28c41b7183c49e74376ea25b5e9219c2c3) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Capture the Freebuff click identifier (`bfcid`) as a campaign parameter, so it is set on events and as `$initial_bfcid` like every other ad click ID.
  (2026-10-14)
- Updated dependencies [[`09d4ba2`](https://github.com/PostHog/posthog-js/commit/09d4ba28c41b7183c49e74376ea25b5e9219c2c3)]:
  - @posthog/browser-common@0.9.5
  - @posthog/core@1.59.1

## 1.438.9

### Patch Changes

- [#5281](https://github.com/PostHog/posthog-js/pull/5281) [`8f2d581`](https://github.com/PostHog/posthog-js/commit/8f2d5818a160040444807a7fc640aabd1ed324f5) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix `before_send` callback types to accept non-null events while still allowing `null` returns to drop events.
  (2026-10-12)
- Updated dependencies [[`8f2d581`](https://github.com/PostHog/posthog-js/commit/8f2d5818a160040444807a7fc640aabd1ed324f5)]:
  - @posthog/types@1.415.3
  - @posthog/core@1.58.1

## 1.438.8

### Patch Changes

- [#5259](https://github.com/PostHog/posthog-js/pull/5259) [`ba4cc49`](https://github.com/PostHog/posthog-js/commit/ba4cc49d9471ac1eaec88023d7a2cc5d5b6f06a8) Thanks [@gesh](https://github.com/gesh)! - Capture WebMCP error types and sanitized messages.
  (2026-10-12)

## 1.438.7

### Patch Changes

- [#4990](https://github.com/PostHog/posthog-js/pull/4990) [`a66cada`](https://github.com/PostHog/posthog-js/commit/a66cadac23bc13b7aa6cfbe32a467b531591982a) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Share browser logging across SDKs with consistent initialization and cleanup; `captureLog` and `logger` calls before logging setup are now dropped instead of buffered.
  (2026-10-09)
- Updated dependencies [[`a66cada`](https://github.com/PostHog/posthog-js/commit/a66cadac23bc13b7aa6cfbe32a467b531591982a)]:
  - @posthog/browser-common@0.9.4

## 1.438.6

### Patch Changes

- [#5218](https://github.com/PostHog/posthog-js/pull/5218) [`8bc2df6`](https://github.com/PostHog/posthog-js/commit/8bc2df61511bf21f3abaf9edf0b6d489ddc43a9f) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Skip WebMCP intent and model injection for schemas with constraints that the extra fields could break.
  (2026-10-09)

- [#5217](https://github.com/PostHog/posthog-js/pull/5217) [`6af3aa8`](https://github.com/PostHog/posthog-js/commit/6af3aa8ebff7f1ebc178f0c5bc5bf2d094fc1e53) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Export `WebMCPExtensions` from the slim `extension-bundles` entry point.
  (2026-10-09)

## 1.438.5

### Patch Changes

- [#5258](https://github.com/PostHog/posthog-js/pull/5258) [`429b5b2`](https://github.com/PostHog/posthog-js/commit/429b5b20770ae5b28b54db2ba52fa3443d4047a0) Thanks [@hpouillot](https://github.com/hpouillot)! - Recognize native bundler debug IDs and build-time error tracking release IDs.
  (2026-10-09)
- Updated dependencies [[`429b5b2`](https://github.com/PostHog/posthog-js/commit/429b5b20770ae5b28b54db2ba52fa3443d4047a0)]:
  - @posthog/core@1.57.4

## 1.438.4

### Patch Changes

- [#5245](https://github.com/PostHog/posthog-js/pull/5245) [`76b4402`](https://github.com/PostHog/posthog-js/commit/76b4402d91a5e1b7b2d7530e14af8191d3779c4e) Thanks [@abrahamguo](https://github.com/abrahamguo)! - Fix type checking in posthog-js 1.438.2 by publishing the feature flag types it imports from @posthog/browser-common.
  (2026-10-09)
- Updated dependencies [[`76b4402`](https://github.com/PostHog/posthog-js/commit/76b4402d91a5e1b7b2d7530e14af8191d3779c4e)]:
  - @posthog/browser-common@0.9.3

## 1.438.3

### Patch Changes

- [#5200](https://github.com/PostHog/posthog-js/pull/5200) [`34cdfa6`](https://github.com/PostHog/posthog-js/commit/34cdfa6534dcf16e33ff7379076911bcaa12d7c8) Thanks [@hpouillot](https://github.com/hpouillot)! - fix(replay): add a private opt-in to preserve application stacks for failed fetch requests
  (2026-10-08)
- Updated dependencies [[`34cdfa6`](https://github.com/PostHog/posthog-js/commit/34cdfa6534dcf16e33ff7379076911bcaa12d7c8)]:
  - @posthog/types@1.415.2

## 1.438.2

### Patch Changes

- [#4988](https://github.com/PostHog/posthog-js/pull/4988) [`22dfa4a`](https://github.com/PostHog/posthog-js/commit/22dfa4a4d8c678053c466c5e96f5b46f5743f35c) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Share feature flag functionality across browser SDKs while preserving existing behavior.
  (2026-10-07)
- Updated dependencies [[`ff7582a`](https://github.com/PostHog/posthog-js/commit/ff7582aa771c0e0388b2f7ef79ef1a775fe4db15)]:
  - @posthog/core@1.57.1

## 1.438.1

### Patch Changes

- [#5004](https://github.com/PostHog/posthog-js/pull/5004) [`730d92b`](https://github.com/PostHog/posthog-js/commit/730d92baaf7cca48acf9ac9efb02b8cdf851879e) Thanks [@posthog](https://github.com/apps/posthog)! - Stop carousel and pager arrow controls from capturing false `$rageclick` events. The rageclick content ignorelist, active from the `2025-11-30` config defaults, now also covers arrow glyphs (`→`, `←`, `›`, `‹`, `»`, `«`, `▶`, `◀`, `❯`, `❮`). The built-in word keywords match whole words wherever they appear, including inside a list you pass yourself, so "Preview" keeps capturing; other word keywords you add still match as substrings. Keywords now match against the clicked control (the nearest button, link, ARIA control or `cursor: pointer` wrapper), reading its label from the control's whole subtree instead of every ancestor up to the body, so a region labelled "Featured carousel" no longer suppresses the buttons inside it. A control's own text or `aria-label` wins over an icon's `aria-label` inside it, so clicking the icon and clicking the text agree. Set `rageclick: { content_ignorelist: false }` to keep capturing these events.
  (2026-10-06)
- Updated dependencies [[`730d92b`](https://github.com/PostHog/posthog-js/commit/730d92baaf7cca48acf9ac9efb02b8cdf851879e)]:
  - @posthog/browser-common@0.9.2
  - @posthog/types@1.415.1

## 1.438.0

### Minor Changes

- [#5191](https://github.com/PostHog/posthog-js/pull/5191) [`6cd5496`](https://github.com/PostHog/posthog-js/commit/6cd54960354ec66c2dd7932fadac9c9cf308d938) Thanks [@gesh](https://github.com/gesh)! - Capture WebMCP tool intent and model metadata by default.
  (2026-10-06)

### Patch Changes

- Updated dependencies [[`6cd5496`](https://github.com/PostHog/posthog-js/commit/6cd54960354ec66c2dd7932fadac9c9cf308d938)]:
  - @posthog/types@1.415.0
  - @posthog/core@1.57.0

## 1.437.0

### Minor Changes

- [#5190](https://github.com/PostHog/posthog-js/pull/5190) [`6af4c59`](https://github.com/PostHog/posthog-js/commit/6af4c594acee1ae6b5dc93227f48d07f8bdd1b6d) Thanks [@gesh](https://github.com/gesh)! - Add opt-in WebMCP tool call capture for MCP Analytics.
  (2026-10-06)

### Patch Changes

- Updated dependencies [[`6af4c59`](https://github.com/PostHog/posthog-js/commit/6af4c594acee1ae6b5dc93227f48d07f8bdd1b6d)]:
  - @posthog/types@1.414.0

## 1.436.1

### Patch Changes

- [#5203](https://github.com/PostHog/posthog-js/pull/5203) [`633f5b2`](https://github.com/PostHog/posthog-js/commit/633f5b2249c7e1fe73b448912c937c9857dfd789) Thanks [@marandaneto](https://github.com/marandaneto)! - Restore batching for events carrying pending Meta `$fbc` or `$fbp` identifiers to reduce races with preceding `identify()` calls.
  (2026-10-05)

## 1.436.0

### Minor Changes

- [#5083](https://github.com/PostHog/posthog-js/pull/5083) [`d576bec`](https://github.com/PostHog/posthog-js/commit/d576bec7660dd6dd7ec11089fc40c5974c12cebb) Thanks [@61465](https://github.com/61465)! - Opt-in WebView bot heuristic for #2921.
  - `posthog-js/customizations` exports a new `isLikelyWebViewBot(ua)` helper that flags the UA pattern described in #2921 (a `Chrome/...` token without the usual `AppleWebKit/*` + `Safari/*` co-markers that real Chrome always sends). Wire it into `before_send` to tag or drop the matching events — see `isLikelyWebViewBot` JSDoc for a usage example. Default SDK behaviour is unchanged; the helper is tree-shaken out unless you import it.
  - `@posthog/core` keeps `isBlockedUA` and `DEFAULT_BLOCKED_UA_STRS` byte-for-byte compatible, and gains session-level memoisation of `isBlockedUA` results keyed on `(ua, customBlockedUserAgents)`, so repeat calls within the same session are O(1). (2026-10-05)

### Patch Changes

- Updated dependencies [[`d576bec`](https://github.com/PostHog/posthog-js/commit/d576bec7660dd6dd7ec11089fc40c5974c12cebb)]:
  - @posthog/core@1.56.0

## 1.435.9

### Patch Changes

- [#5150](https://github.com/PostHog/posthog-js/pull/5150) [`abe2924`](https://github.com/PostHog/posthog-js/commit/abe2924c96a1ddb1d32362dc97bdd9ce121672ce) Thanks [@DeepanshuPal](https://github.com/DeepanshuPal)! - Stop a SecurityError escaping the recorder when an iframe becomes cross-origin while shadow DOM observation starts.
  (2026-10-05)

## 1.435.8

### Patch Changes

- [#5152](https://github.com/PostHog/posthog-js/pull/5152) [`2bdc8eb`](https://github.com/PostHog/posthog-js/commit/2bdc8eb28bdc2131dc8c7271d7628b247404143c) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Use the new PostHog logo in the survey footer branding
  (2026-10-02)

## 1.435.7

### Patch Changes

- [#5188](https://github.com/PostHog/posthog-js/pull/5188) [`8a005ca`](https://github.com/PostHog/posthog-js/commit/8a005ca4938c28b3a015fb71083024023aaf4164) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Preserve shared identity while consent is pending and clear it after shared rejection in cookieless mode.
  (2026-10-02)

## 1.435.6

### Patch Changes

- [#5046](https://github.com/PostHog/posthog-js/pull/5046) [`c360da1`](https://github.com/PostHog/posthog-js/commit/c360da1e93ba7fc04eea7cc4f96dd9782dd931a7) Thanks [@luke-belton](https://github.com/luke-belton)! - Capture the OpenAI Ads click identifier (`oppref`) as a campaign parameter, so it is set on events and as `$initial_oppref` like every other ad click ID.
  (2026-10-01)

- [#5175](https://github.com/PostHog/posthog-js/pull/5175) [`c21f14d`](https://github.com/PostHog/posthog-js/commit/c21f14da8332d0d23ed5620bbf5249927accab83) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix cross-subdomain identity continuity when opting in after cookie consent.
  (2026-10-01)
- Updated dependencies [[`c360da1`](https://github.com/PostHog/posthog-js/commit/c360da1e93ba7fc04eea7cc4f96dd9782dd931a7)]:
  - @posthog/browser-common@0.9.1
  - @posthog/core@1.55.3

## 1.435.5

### Patch Changes

- [#5167](https://github.com/PostHog/posthog-js/pull/5167) [`59b93a3`](https://github.com/PostHog/posthog-js/commit/59b93a30a05f2cc181c0868b7158b4c153f1dc3f) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Preserve session attribution and registered properties across initialization and configuration updates when persistence writes are debounced.
  (2026-09-30)

## 1.435.4

### Patch Changes

- [#5158](https://github.com/PostHog/posthog-js/pull/5158) [`5c92e83`](https://github.com/PostHog/posthog-js/commit/5c92e83619a18c32ccf374125623599cbc04a517) Thanks [@posthog](https://github.com/apps/posthog)! - Fix a `DataCloneError` when session replay records network timing inside a cross-origin iframe.
  (2026-09-30)

## 1.435.3

### Patch Changes

- [#4976](https://github.com/PostHog/posthog-js/pull/4976) [`47db7ce`](https://github.com/PostHog/posthog-js/commit/47db7ce9005dc4d11647ab3aa217f0e38bb38f74) Thanks [@posthog](https://github.com/apps/posthog)! - Start session recording at `DOMContentLoaded`, so a page whose `load` event is late or never fires still records, and report `$sdk_debug_rrweb_attached` from rrweb's own recording state
  (2026-09-30)

## 1.435.2

### Patch Changes

- [#5144](https://github.com/PostHog/posthog-js/pull/5144) [`bd66cee`](https://github.com/PostHog/posthog-js/commit/bd66ceef9ed5308f63e64a3f3058ae6e2298dbdf) Thanks [@marandaneto](https://github.com/marandaneto)! - Reduce replay debug properties on captured events while preserving recording status and capture diagnostics. Report cumulative mutation-drop counts and dropped bytes on `$snapshot` events only when greater than zero.
  (2026-09-30)

## 1.435.1

### Patch Changes

- [#5120](https://github.com/PostHog/posthog-js/pull/5120) [`5929eab`](https://github.com/PostHog/posthog-js/commit/5929eab802d910c15edd1fa322fb7c29614151af) Thanks [@breken-ai](https://github.com/breken-ai)! - PostHogFeature without `match` shows the fallback when the flag evaluates to false.
  (2026-09-29)

## 1.435.0

### Minor Changes

- [#4794](https://github.com/PostHog/posthog-js/pull/4794) [`e89d224`](https://github.com/PostHog/posthog-js/commit/e89d224c07b296e6a16ff9bdb0d9bce5876fc202) Thanks [@AyobamiH](https://github.com/AyobamiH)! - Add `onActiveMatchingSurveysChanged` to subscribe to survey eligibility updates with safe unsubscribe and recoverable load-error reporting.
  (2026-09-29)

### Patch Changes

- Updated dependencies [[`e89d224`](https://github.com/PostHog/posthog-js/commit/e89d224c07b296e6a16ff9bdb0d9bce5876fc202)]:
  - @posthog/types@1.413.0

## 1.434.18

### Patch Changes

- [#5125](https://github.com/PostHog/posthog-js/pull/5125) [`69a55c0`](https://github.com/PostHog/posthog-js/commit/69a55c06c85f83e7b6008446530a1b728812c427) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent analytics persistence writes during initialization when persistence is disabled or opted out.
  (2026-09-29)

- [#5133](https://github.com/PostHog/posthog-js/pull/5133) [`fbf3990`](https://github.com/PostHog/posthog-js/commit/fbf3990e2e0b4d072cab83477ec8bcca20cd8135) Thanks [@marandaneto](https://github.com/marandaneto)! - Isolate replay network masking callback errors so unrelated network records continue to be captured.
  (2026-09-29)

- [#5126](https://github.com/PostHog/posthog-js/pull/5126) [`5775575`](https://github.com/PostHog/posthog-js/commit/577557503c53f99ccd15e31ec6463069eaaa1cff) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve equals signs in survey URL prefill values and ignore malformed URL parameters without blocking surveys.
  (2026-09-29)

## 1.434.17

### Patch Changes

- [#5063](https://github.com/PostHog/posthog-js/pull/5063) [`799e84c`](https://github.com/PostHog/posthog-js/commit/799e84ccd9fc830db733033093d0382aec023025) Thanks [@arnohillen](https://github.com/arnohillen)! - fix(replay): keep a held recording epoch's buffered data when it hits the size cap
  (2026-09-28)

- [#5118](https://github.com/PostHog/posthog-js/pull/5118) [`3212630`](https://github.com/PostHog/posthog-js/commit/3212630d9fea54dad35c31b9eba8c66175f517ad) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix(replay): keep CSS-in-JS styles after a large DOM change in the page head
  (2026-09-28)

## 1.434.16

### Patch Changes

- [#5127](https://github.com/PostHog/posthog-js/pull/5127) [`d48c783`](https://github.com/PostHog/posthog-js/commit/d48c7838fde1fb5fc7d3c1b96b8c02c003c3db76) Thanks [@marandaneto](https://github.com/marandaneto)! - Honor the modern replay network masking callback when both modern and deprecated hooks are configured.
  (2026-09-28)

## 1.434.15

### Patch Changes

- [#5115](https://github.com/PostHog/posthog-js/pull/5115) [`8531e40`](https://github.com/PostHog/posthog-js/commit/8531e4029d04f4f1ddf2ca02b129534c3ddd9dae) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix SPA `$pageview` events from `pushState`/`replaceState` navigations carrying the previous page's `title`
  (2026-09-26)

## 1.434.14

### Patch Changes

- [#5097](https://github.com/PostHog/posthog-js/pull/5097) [`ae954ab`](https://github.com/PostHog/posthog-js/commit/ae954ab07cd3d1a872c2634c0fe104552eff1d09) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix `useThumbSurvey` from `@posthog/react/surveys` and `posthog-js/react/surveys` ignoring the client passed to `PostHogProvider`, which left it capturing no survey events.
  (2026-09-25)

## 1.434.13

### Patch Changes

- [#5098](https://github.com/PostHog/posthog-js/pull/5098) [`a7250f0`](https://github.com/PostHog/posthog-js/commit/a7250f07f10fa0d52860f3c21351051e3c2a0b63) Thanks [@Piccirello](https://github.com/Piccirello)! - Replay loads a recorded font under the replay iframe's content security policy, not the embedding page's.
  (2026-09-24)

## 1.434.12

### Patch Changes

- [#5073](https://github.com/PostHog/posthog-js/pull/5073) [`60bd968`](https://github.com/PostHog/posthog-js/commit/60bd9685c199c0cd0b9134682053fffac41edb1f) Thanks [@ksvat](https://github.com/ksvat)! - The replayer no longer freezes the tab on a mutation that adds tens of thousands of nodes at once. It now applies a batch of 1,000 or more adds against a detached subtree, so the document updates style and layout once instead of per insert. A recorded batch of 25,746 style elements went from 92 seconds of blocked main thread to 1.5 seconds.
  (2026-09-23)

## 1.434.11

### Patch Changes

- [#5051](https://github.com/PostHog/posthog-js/pull/5051) [`1549919`](https://github.com/PostHog/posthog-js/commit/1549919965d909ce58e5804e70fc7c28a66a2da5) Thanks [@DeepanshuPal](https://github.com/DeepanshuPal)! - Avoid cross-domain cookie probes when cross-subdomain cookies are disabled.
  (2026-09-23)

## 1.434.10

### Patch Changes

- [#5060](https://github.com/PostHog/posthog-js/pull/5060) [`a9c40ec`](https://github.com/PostHog/posthog-js/commit/a9c40ec93ce38b11b17a69ff01d3e7b8677f7121) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix SDK initialization when a script loader pre-creates window.posthog as a placeholder object.
  (2026-09-23)

## 1.434.9

### Patch Changes

- [#4970](https://github.com/PostHog/posthog-js/pull/4970) [`708a5f7`](https://github.com/PostHog/posthog-js/commit/708a5f757d9da9dad2a3b0a892708a1fbfcb9de9) Thanks [@Christian2702](https://github.com/Christian2702)! - Session replay no longer defers its input setter hooks on zone.js's patched `setTimeout`. In Angular apps each of those timers ended a zone task and triggered another change detection, so any component writing an input property on every cycle drove the tab into an endless loop at 100% CPU.
  (2026-09-22)

## 1.434.8

### Patch Changes

- [#5054](https://github.com/PostHog/posthog-js/pull/5054) [`36f356d`](https://github.com/PostHog/posthog-js/commit/36f356dac9ff06131ece2c45ec22e0a991fb3ff8) Thanks [@posthog](https://github.com/apps/posthog)! - fix(dead-clicks): survive a denied property access in Firefox

  Firefox denies property access on a DOM node from another origin or from a realm that was torn down. The detector reads `isConnected` and `nodeType` on mutation records and on composed paths, and reads `getRootNode` on selection endpoints, so the denial escaped the MutationObserver callback and stopped the rest of the batch from refreshing the liveness timestamp. A node that cannot be read is now treated as a node that cannot be inspected. (2026-09-22)

## 1.434.7

### Patch Changes

- [#5001](https://github.com/PostHog/posthog-js/pull/5001) [`c551218`](https://github.com/PostHog/posthog-js/commit/c5512189b915c6ee2543258455fa3a025a1442d6) Thanks [@posthog](https://github.com/apps/posthog)! - Session replay network capture no longer fails to start in frames without `PerformanceObserver` or its `supportedEntryTypes`; those frames record without live network timing.
  (2026-09-22)

## 1.434.6

### Patch Changes

- [#5016](https://github.com/PostHog/posthog-js/pull/5016) [`4770179`](https://github.com/PostHog/posthog-js/commit/47701797d420bf48b5e002cfe265d373d51647bb) Thanks [@posthog](https://github.com/apps/posthog)! - Keep session recording active when a cross-origin image or video taints a canvas.
  (2026-09-22)

## 1.434.5

### Patch Changes

- [#5021](https://github.com/PostHog/posthog-js/pull/5021) [`9cd834c`](https://github.com/PostHog/posthog-js/commit/9cd834c429a3562d9e4cc428dd0d9604987487e7) Thanks [@posthog](https://github.com/apps/posthog)! - Stop reporting dead clicks on controls inside open shadow roots (such as web components or micro-frontends) when the click updates content inside the shadow root.
  (2026-09-21)

## 1.434.4

### Patch Changes

- [#5042](https://github.com/PostHog/posthog-js/pull/5042) [`ed9fc04`](https://github.com/PostHog/posthog-js/commit/ed9fc0422a028942101e560dda2d28ef43e381a2) Thanks [@ioannisj](https://github.com/ioannisj)! - Fix `$session_id` being sent as `null` when a sibling tab resets the session before this tab captures its first event (#5036)
  (2026-09-21)

## 1.434.3

### Patch Changes

- [#5008](https://github.com/PostHog/posthog-js/pull/5008) [`3a8035f`](https://github.com/PostHog/posthog-js/commit/3a8035f3c52699fe07773536b1c3bc32f4fbea2c) Thanks [@nachogarcia](https://github.com/nachogarcia)! - Retry `/flags` in the browser SDK on HTTP 502/504 and on request timeouts, bounded by the new `feature_flag_request_max_retries` config (default 1, set 0 to disable). Plain transport failures are deliberately left to the existing status-zero circuit breaker.
  (2026-09-21)
- Updated dependencies [[`3a8035f`](https://github.com/PostHog/posthog-js/commit/3a8035f3c52699fe07773536b1c3bc32f4fbea2c)]:
  - @posthog/types@1.412.4

## 1.434.2

### Patch Changes

- [#4904](https://github.com/PostHog/posthog-js/pull/4904) [`5cfec8b`](https://github.com/PostHog/posthog-js/commit/5cfec8bdc3f1311fab0c1fa8a5b248f4f8b0fba9) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Share survey answer snapshots and response event properties with React Native for consistent partial response reporting.
  (2026-09-18)
- Updated dependencies [[`5cfec8b`](https://github.com/PostHog/posthog-js/commit/5cfec8bdc3f1311fab0c1fa8a5b248f4f8b0fba9)]:
  - @posthog/core@1.55.0

## 1.434.1

### Patch Changes

- [#4980](https://github.com/PostHog/posthog-js/pull/4980) [`7e07338`](https://github.com/PostHog/posthog-js/commit/7e0733809584c9d02aa0b50067c3f4c7fc6b8c1a) Thanks [@posthog](https://github.com/apps/posthog)! - Capture the document navigation timing in the replay network waterfall when recording starts after the page has loaded, and stop recording a partial duplicate of that entry when recording starts while the page is still loading
  (2026-09-18)

## 1.434.0

### Minor Changes

- [#5014](https://github.com/PostHog/posthog-js/pull/5014) [`5e86154`](https://github.com/PostHog/posthog-js/commit/5e86154bba02eac9c7817997eb4368d954a5fd00) Thanks [@pauldambra](https://github.com/pauldambra)! - Rename the `metrics.network` default attributes to the OTel HTTP client semantic conventions: `http.request.method`, `server.address`, `server.port`, `url.scheme`, `url.template`, `http.response.status_code` and `error.type` replace `method`, `host`, `path` and `status_class`.
  (2026-09-17)

### Patch Changes

- Updated dependencies [[`5e86154`](https://github.com/PostHog/posthog-js/commit/5e86154bba02eac9c7817997eb4368d954a5fd00)]:
  - @posthog/types@1.412.2

## 1.433.10

### Patch Changes

- [#4960](https://github.com/PostHog/posthog-js/pull/4960) [`c8e53fa`](https://github.com/PostHog/posthog-js/commit/c8e53faa796b9dfb255286656155036e3cecad31) Thanks [@posthog](https://github.com/apps/posthog)! - Log a console warning when session replay stops capturing canvas frames (browser without `OffscreenCanvas`, a CSP that blocks `blob:` workers, or a failing `canvasCapture.maskRegionsFn`), and stop changing WebGL and WebGPU canvas settings when canvas capture fails to start
  (2026-09-17)

- [#4977](https://github.com/PostHog/posthog-js/pull/4977) [`0257a29`](https://github.com/PostHog/posthog-js/commit/0257a295e552b1b68ef9f92f05ba853a188e38d0) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Share survey choice and question shuffling between web and React Native through surveys core. Use Fisher-Yates for web questions, preserve Other-last choice ordering, and avoid mutating configured choices.
  (2026-09-17)
- Updated dependencies [[`0257a29`](https://github.com/PostHog/posthog-js/commit/0257a295e552b1b68ef9f92f05ba853a188e38d0)]:
  - @posthog/core@1.54.4

## 1.433.9

### Patch Changes

- [#5007](https://github.com/PostHog/posthog-js/pull/5007) [`c3043f4`](https://github.com/PostHog/posthog-js/commit/c3043f45c088cbd80398648c8ae75bcce3e075f5) Thanks [@marandaneto](https://github.com/marandaneto)! - Add a session diagnostic when stale replay configuration cannot be refreshed, without changing recording behavior.
  (2026-09-17)

## 1.433.8

### Patch Changes

- [#4709](https://github.com/PostHog/posthog-js/pull/4709) [`c1d1faf`](https://github.com/PostHog/posthog-js/commit/c1d1faf3b4ef2bda304e20fc8ed139bff40a9e7d) Thanks [@posthog](https://github.com/apps/posthog)! - Prefer synchronous compression for events captured with `send_instantly`, including the initial `$pageview`, to avoid delaying request dispatch on asynchronous compression.
  (2026-09-17)

## 1.433.7

### Patch Changes

- [#4979](https://github.com/PostHog/posthog-js/pull/4979) [`c767b98`](https://github.com/PostHog/posthog-js/commit/c767b980dc0b888994ddc0bed3c43f651860d40b) Thanks [@darkopia](https://github.com/darkopia)! - fix(surveys): keep URL prefill working when localStorage is unavailable, such as on a page with an opaque origin or in private browsing
  (2026-09-16)
- Updated dependencies [[`2828b6b`](https://github.com/PostHog/posthog-js/commit/2828b6bdbd33faddf77226c3e04c296823833315)]:
  - @posthog/browser-common@0.9.0

## 1.433.6

### Patch Changes

- [#4926](https://github.com/PostHog/posthog-js/pull/4926) [`ec4062b`](https://github.com/PostHog/posthog-js/commit/ec4062bf42667a86f9daf84e744e253471a98a96) Thanks [@posthog](https://github.com/apps/posthog)! - Stop treating a `<link rel=preload as=style>` resource hint as a stylesheet when recording. Because it carries the URL of the sheet it preloads, the recorder matched it to the loaded stylesheet and inlined the whole sheet onto it, putting the CSS in every full snapshot twice and reporting a failed stylesheet deferral on every snapshot.
  (2026-09-16)

## 1.433.5

### Patch Changes

- [#4962](https://github.com/PostHog/posthog-js/pull/4962) [`85b775a`](https://github.com/PostHog/posthog-js/commit/85b775a340c5a7bed3746f76f6cd7e6965e05010) Thanks [@posthog](https://github.com/apps/posthog)! - Docstrings for `identity_hash` and `setIdentity()` now say the hash is signed with the Secret API key from Support settings, not a project secret API key or a personal API key.
  (2026-09-15)
- Updated dependencies [[`85b775a`](https://github.com/PostHog/posthog-js/commit/85b775a340c5a7bed3746f76f6cd7e6965e05010)]:
  - @posthog/types@1.412.1

## 1.433.4

### Patch Changes

- [#4941](https://github.com/PostHog/posthog-js/pull/4941) [`07c1045`](https://github.com/PostHog/posthog-js/commit/07c10451f3068abb164d8036b0731a391574455f) Thanks [@marandaneto](https://github.com/marandaneto)! - Capture causes and AggregateError members with relationship metadata and individual stacks, limiting output to 50 entries and 1,000 member inspections.
  (2026-09-15)

- [#4898](https://github.com/PostHog/posthog-js/pull/4898) [`372afba`](https://github.com/PostHog/posthog-js/commit/372afba7ae39f219fe91a85a23b940f87af7a57b) Thanks [@posthog](https://github.com/apps/posthog)! - Contain a throw from a third-party patched `AbortController.abort()` when our own fetch timeout fires, so it is retried instead of escaping as an uncaught error, and report a single outcome per request.
  (2026-09-15)

- [#4910](https://github.com/PostHog/posthog-js/pull/4910) [`38b61f9`](https://github.com/PostHog/posthog-js/commit/38b61f9fd5a2b89cfd2cbaf6821b7fce763d1587) Thanks [@posthog](https://github.com/apps/posthog)! - Keep the end of a session recording when one replay event is too large to stringify: that event is dropped and the rest of the buffer still ships, instead of the size estimate throwing and stopping the unload flush.
  (2026-09-15)

- [#4909](https://github.com/PostHog/posthog-js/pull/4909) [`5d4f1f7`](https://github.com/PostHog/posthog-js/commit/5d4f1f758593dba7fb930dca813ecc76197fe5d7) Thanks [@posthog](https://github.com/apps/posthog)! - Keep the session recording observers that started when one of them fails to initialize, and report the failed observers in the recorder debug properties.
  (2026-09-15)
- Updated dependencies [[`07c1045`](https://github.com/PostHog/posthog-js/commit/07c10451f3068abb164d8036b0731a391574455f)]:
  - @posthog/core@1.54.1

## 1.433.3

### Patch Changes

- [#4945](https://github.com/PostHog/posthog-js/pull/4945) [`79f02e7`](https://github.com/PostHog/posthog-js/commit/79f02e75ad6d566841e67c86a95e1a245a904d05) Thanks [@marandaneto](https://github.com/marandaneto)! - Default Fetch requests to strict-origin so referrers omit page paths and query strings.
  (2026-09-14)

## 1.433.2

### Patch Changes

- [#4846](https://github.com/PostHog/posthog-js/pull/4846) [`bd4543e`](https://github.com/PostHog/posthog-js/commit/bd4543e1f941b1f0792d6644a1f862e0ccd05b83) Thanks [@posthog](https://github.com/apps/posthog)! - Keep session recording snapshots from different windows of the same session in separate uploads to preserve their window attribution.
  (2026-09-14)

- [#4954](https://github.com/PostHog/posthog-js/pull/4954) [`3c68c08`](https://github.com/PostHog/posthog-js/commit/3c68c083dea604ee440db4c5a4f193f0947159bb) Thanks [@marandaneto](https://github.com/marandaneto)! - Respect Retry-After, including repeated headers, up to 30 seconds on retryable browser responses without shortening exponential backoff.
  (2026-09-14)
- Updated dependencies [[`3c68c08`](https://github.com/PostHog/posthog-js/commit/3c68c083dea604ee440db4c5a4f193f0947159bb)]:
  - @posthog/core@1.54.0

## 1.433.1

### Patch Changes

- [#4949](https://github.com/PostHog/posthog-js/pull/4949) [`8f11f5f`](https://github.com/PostHog/posthog-js/commit/8f11f5f099a75889e1dd61a7ff7ef7240b2770b0) Thanks [@marandaneto](https://github.com/marandaneto)! - Respect autocapture attribute masks for link URLs and legacy class properties.
  (2026-09-14)

## 1.433.0

### Minor Changes

- [#4916](https://github.com/PostHog/posthog-js/pull/4916) [`d037ea1`](https://github.com/PostHog/posthog-js/commit/d037ea11c9aca97e93aa2364636f0c1cc72a57c7) Thanks [@mayteio](https://github.com/mayteio)! - Read Meta's `_fbc` and `_fbp` cookies for the Conversions API. When the Meta pixel is on the page, its `_fbc` cookie holds the true ad click time, so that value now wins over the time PostHog stamps on the pageview that follows the click, and a click that landed before the SDK loaded is no longer lost. The `_fbp` browser ID is captured as the `$fbp` person property, which makes it available to a conversion sent later from a backend. Both cookies are read under the same switches as the URL click ID: `save_campaign_params: false` turns the reads off, and cookieless mode skips them.
  (2026-09-14)

## 1.432.0

### Minor Changes

- [#4958](https://github.com/PostHog/posthog-js/pull/4958) [`4a46fab`](https://github.com/PostHog/posthog-js/commit/4a46fabe04b9caf6e040a43dcc3294ee95fd08c1) Thanks [@marandaneto](https://github.com/marandaneto)! - Add a resetError callback to React error-boundary fallbacks so applications can retry rendering without remounting the boundary.
  (2026-09-14)

### Patch Changes

- [#4927](https://github.com/PostHog/posthog-js/pull/4927) [`62fc60b`](https://github.com/PostHog/posthog-js/commit/62fc60b642170cce4a50a78c8e3a02f9f98f30e6) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix lost event retries after restoring a page from the back-forward cache.
  (2026-09-14)

## 1.431.8

### Patch Changes

- [#4935](https://github.com/PostHog/posthog-js/pull/4935) [`6a78625`](https://github.com/PostHog/posthog-js/commit/6a78625c8d05de3404116ea9a1e4339bc89b60db) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix false dead clicks after synchronous DOM updates. Clicks stopped from bubbling are now evaluated too, which may increase dead-click counts for inert controls.
  (2026-09-14)

## 1.431.7

### Patch Changes

- [#4937](https://github.com/PostHog/posthog-js/pull/4937) [`a5d094f`](https://github.com/PostHog/posthog-js/commit/a5d094f44f722935b539c346a92ae98a797e8762) Thanks [@marandaneto](https://github.com/marandaneto)! - Avoid fetch keepalive quota failures when multiple event requests are in flight.
  (2026-09-14)

## 1.431.6

### Patch Changes

- [#4936](https://github.com/PostHog/posthog-js/pull/4936) [`ee6fd02`](https://github.com/PostHog/posthog-js/commit/ee6fd0270539a16a75ebcb421431b84a51e1718e) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent buffered session replay data from crossing projects that share a persistence name during page navigation.
  (2026-09-14)

## 1.431.5

### Patch Changes

- [#4940](https://github.com/PostHog/posthog-js/pull/4940) [`3e12f1d`](https://github.com/PostHog/posthog-js/commit/3e12f1de6d9a40e09bf930bd3834af296ba80161) Thanks [@marandaneto](https://github.com/marandaneto)! - Discard pending replay network captures after recording stops or restarts.
  (2026-09-14)

## 1.431.4

### Patch Changes

- [#4952](https://github.com/PostHog/posthog-js/pull/4952) [`4f8076b`](https://github.com/PostHog/posthog-js/commit/4f8076b01a5d2bff228b67e2d00bb71c6848aebf) Thanks [@marandaneto](https://github.com/marandaneto)! - Support clickable `[label](url)` links in Conversations widget greetings.
  (2026-09-14)

- [#4835](https://github.com/PostHog/posthog-js/pull/4835) [`03e45b6`](https://github.com/PostHog/posthog-js/commit/03e45b6246a28909c2c7f1754203bc99a54e2c23) Thanks [@posthog](https://github.com/apps/posthog)! - Fix identical person property retries being dropped after the original capture was rejected.
  (2026-09-14)

## 1.431.3

### Patch Changes

- [#4948](https://github.com/PostHog/posthog-js/pull/4948) [`3acf287`](https://github.com/PostHog/posthog-js/commit/3acf2875215094163d5d3f0cf58e50d90a3e1126) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix replay cleanup when the host's children are removed before destroying the player.
  (2026-09-14)

## 1.431.2

### Patch Changes

- [#4938](https://github.com/PostHog/posthog-js/pull/4938) [`fea443a`](https://github.com/PostHog/posthog-js/commit/fea443a4f19bc363ad1d152c1daf05ef527e0bd5) Thanks [@marandaneto](https://github.com/marandaneto)! - Mark console-captured exceptions as handled and identify their console origin.
  (2026-09-14)

## 1.431.1

### Patch Changes

- [#4934](https://github.com/PostHog/posthog-js/pull/4934) [`b15ae1f`](https://github.com/PostHog/posthog-js/commit/b15ae1f8e998ae9c9100dc1f137c145d9ee402e7) Thanks [@marandaneto](https://github.com/marandaneto)! - Exclude internal SDK console diagnostics from exception autocapture and report recoverable recorder diagnostics as warnings.
  (2026-09-14)

## 1.431.0

### Minor Changes

- [#4918](https://github.com/PostHog/posthog-js/pull/4918) [`c666606`](https://github.com/PostHog/posthog-js/commit/c666606dede10251d4335d406eae063f1cd38278) Thanks [@pauldambra](https://github.com/pauldambra)! - Add `metrics.network` config to record HTTP and HTTPS `fetch` and `XMLHttpRequest` durations as histograms, with an optional custom metric name and attributes.
  (2026-09-14)

### Patch Changes

- [#4894](https://github.com/PostHog/posthog-js/pull/4894) [`d81541b`](https://github.com/PostHog/posthog-js/commit/d81541b4f02b7cecd4751529f5c10b6bbbc600ca) Thanks [@posthog](https://github.com/apps/posthog)! - Contain replay errors during playback and seeking so a failed event does not stall the remaining events.
  (2026-09-14)
- Updated dependencies [[`c666606`](https://github.com/PostHog/posthog-js/commit/c666606dede10251d4335d406eae063f1cd38278)]:
  - @posthog/types@1.412.0

## 1.430.4

### Patch Changes

- [#4946](https://github.com/PostHog/posthog-js/pull/4946) [`aeaea15`](https://github.com/PostHog/posthog-js/commit/aeaea15010ad25ed4c04d4a1dff74e008a1ada83) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix console capture continuing after stop or duplicating after restart when another library wraps the console.
  (2026-09-14)

## 1.430.3

### Patch Changes

- [#4923](https://github.com/PostHog/posthog-js/pull/4923) [`2ae0f26`](https://github.com/PostHog/posthog-js/commit/2ae0f26a513d2da87aded38bca6c81c8f04baa6c) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix session recording failing to restart after capturing events while stopped with expired config.
  (2026-09-12)

## 1.430.2

### Patch Changes

- [#4897](https://github.com/PostHog/posthog-js/pull/4897) [`a140fa7`](https://github.com/PostHog/posthog-js/commit/a140fa77bf74eac3d58aa93dc7d1b97eca7de5d1) Thanks [@fasyy612](https://github.com/fasyy612)! - Send each replay session's snapshots in their own request so a session rotation no longer files the new session's first snapshot under the old session.
  (2026-09-11)

## 1.430.1

### Patch Changes

- [#4913](https://github.com/PostHog/posthog-js/pull/4913) [`0224a83`](https://github.com/PostHog/posthog-js/commit/0224a83ee0720348285551aac8408365b3990a93) Thanks [@github-actions](https://github.com/apps/github-actions)! - Fix scroll depth metrics carrying over between pages after client-side navigation.
  (2026-09-11)

## 1.430.0

### Minor Changes

- [#4834](https://github.com/PostHog/posthog-js/pull/4834) [`5f2b0fe`](https://github.com/PostHog/posthog-js/commit/5f2b0fe2b42bad764327457949030dff396b7ac0) Thanks [@posthog](https://github.com/apps/posthog)! - Add `posthog-js/full`, `posthog-js/no-external` and `posthog-js/full/no-external` entry points, so desktop apps and other CSP-restricted builds can `require` a bundle instead of deep-importing an ES module from `dist/`
  (2026-09-11)

### Patch Changes

- [#4860](https://github.com/PostHog/posthog-js/pull/4860) [`8207df8`](https://github.com/PostHog/posthog-js/commit/8207df8564d01977e3f9ffdcae4585d11e620ca3) Thanks [@posthog](https://github.com/apps/posthog)! - Back off automatic feature flag refreshes on idle visible pages only when `remote_config_refresh_interval_ms` is omitted, preserving explicitly configured intervals.
  (2026-09-11)

- [#4901](https://github.com/PostHog/posthog-js/pull/4901) [`65aafcc`](https://github.com/PostHog/posthog-js/commit/65aafcc52304e1ad3166430da0f1b9aaacbf95b0) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve batched event timestamps so delayed retries do not shift event times and prevent deduplication.
  (2026-09-11)
- Updated dependencies [[`8207df8`](https://github.com/PostHog/posthog-js/commit/8207df8564d01977e3f9ffdcae4585d11e620ca3)]:
  - @posthog/types@1.411.1

## 1.429.5

### Patch Changes

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Cap the retry delay for log exports at 30 seconds, the ceiling the logs contract states. It previously doubled to 64 times the flush interval — 192s on web, 640s on React Native — so a log export now resumes within 30 seconds of a failing endpoint recovering, at the cost of more retry requests while that endpoint is down.
  (2026-09-10)

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Keep backing off a failing log flush while new records arrive, instead of the next record resetting the retry to the flush interval.
  (2026-09-10)

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Logs and metrics now always send `service.name` and `telemetry.sdk.*`, even when a `resourceAttributes` value is too large to encode in full. Previously that value could crowd them out, and the records reached PostHog with no service attribution.
  (2026-09-10)
- Updated dependencies [[`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c), [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c), [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c), [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c), [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c), [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c), [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c)]:
  - @posthog/core@1.53.0
  - @posthog/types@1.411.0

## 1.429.4

### Patch Changes

- [#4862](https://github.com/PostHog/posthog-js/pull/4862) [`3278cd0`](https://github.com/PostHog/posthog-js/commit/3278cd01bfb35ce5eed79420818f42f823c71370) Thanks [@pauldambra](https://github.com/pauldambra)! - Call the original console method with the console as its receiver when recording console logs. The wrapper passed `undefined` instead, and passed no receiver at all when reporting its own failures, which a console implementation is free to reject.
  (2026-09-10)

- [#4887](https://github.com/PostHog/posthog-js/pull/4887) [`0da006c`](https://github.com/PostHog/posthog-js/commit/0da006c5eb53630c7fc7d63151fc6632d6dd49e0) Thanks [@posthog](https://github.com/apps/posthog)! - Error tracking no longer counts an injected script as your own code. A stack frame is `in_app` only when its filename names a script your app was served — `http(s)`, `file`, `blob`, `app`, `capacitor`, `ionic`, a bundler scheme, or a bare path. A frame served over any other scheme, such as an in-app browser bridge on `iabjs://` or an extension content script on `chrome-extension://`, is kept for context but no longer groups the issue under your code.
  (2026-09-10)

- [#4837](https://github.com/PostHog/posthog-js/pull/4837) [`99b4fc7`](https://github.com/PostHog/posthog-js/commit/99b4fc7d16245b419e0e7f4bf746144d091e5217) Thanks [@pauldambra](https://github.com/pauldambra)! - Stop recording `autoplay` attribute mutations on `<video>` and `<audio>` during session replay. The check compared a lowercase tag name against `Element.tagName`, which is uppercase for HTML elements, so a looping background video emitted a mutation for every `autoplay` toggle.
  (2026-09-10)
- Updated dependencies [[`0da006c`](https://github.com/PostHog/posthog-js/commit/0da006c5eb53630c7fc7d63151fc6632d6dd49e0)]:
  - @posthog/core@1.52.2

## 1.429.3

### Patch Changes

- [#4878](https://github.com/PostHog/posthog-js/pull/4878) [`14ba783`](https://github.com/PostHog/posthog-js/commit/14ba783ff8b469a8bd2fe40782c985326d89e672) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Allow null bootstrap values and treat null or empty distinct IDs as missing.
  (2026-09-10)

- [#4831](https://github.com/PostHog/posthog-js/pull/4831) [`9498567`](https://github.com/PostHog/posthog-js/commit/9498567cd71f13ed8e618185075d8c5628b93cc1) Thanks [@posthog](https://github.com/apps/posthog)! - Log a console message when advanced_disable_feature_flags stops surveys from displaying
  (2026-09-10)
- Updated dependencies [[`14ba783`](https://github.com/PostHog/posthog-js/commit/14ba783ff8b469a8bd2fe40782c985326d89e672), [`9498567`](https://github.com/PostHog/posthog-js/commit/9498567cd71f13ed8e618185075d8c5628b93cc1)]:
  - @posthog/types@1.410.1

## 1.429.2

### Patch Changes

- [#4880](https://github.com/PostHog/posthog-js/pull/4880) [`412c97c`](https://github.com/PostHog/posthog-js/commit/412c97ccf43b525e5a12606ba049eab14c440ed0) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix recording package exports, native ESM loading, and strict TypeScript 4.7 consumer compatibility.
  (2026-09-10)
- Updated dependencies [[`412c97c`](https://github.com/PostHog/posthog-js/commit/412c97ccf43b525e5a12606ba049eab14c440ed0)]:
  - @posthog/core@1.52.1

## 1.429.1

### Patch Changes

- [#4861](https://github.com/PostHog/posthog-js/pull/4861) [`61b92f9`](https://github.com/PostHog/posthog-js/commit/61b92f9f0c6ab739fb4e196127afa89f0f9c683d) Thanks [@pauldambra](https://github.com/pauldambra)! - Disable browser autofill on input and textarea fields during session replay.
  (2026-09-09)

## 1.429.0

### Minor Changes

- [#4707](https://github.com/PostHog/posthog-js/pull/4707) [`b441eb2`](https://github.com/PostHog/posthog-js/commit/b441eb20dad495c414efd9bfe89b7b2e31d21b9d) Thanks [@posthog](https://github.com/apps/posthog)! - Segment integration: allow `segment` to accept an integration config with `filterProperties`, so customers can filter PostHog-generated enrichment properties before Segment sends an event to its destinations. Returning `null` or throwing leaves the original Segment event unenriched.
  (2026-09-09)

### Patch Changes

- [#4876](https://github.com/PostHog/posthog-js/pull/4876) [`0c2a15f`](https://github.com/PostHog/posthog-js/commit/0c2a15f85ed04f91bc5337346752b9b2ed9703b3) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Fix dead-click detection for text selection and editable caret gestures when mouse release is delayed, while continuing to report inert text clicks.
  (2026-09-09)

- [#4733](https://github.com/PostHog/posthog-js/pull/4733) [`24fa541`](https://github.com/PostHog/posthog-js/commit/24fa541d9e9c2313a2e38383a83076e1473c9fe6) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix(web): avoid reporting clicks that select or unselect text as dead clicks
  (2026-09-09)

- [#4882](https://github.com/PostHog/posthog-js/pull/4882) [`4bd37b7`](https://github.com/PostHog/posthog-js/commit/4bd37b77f265898f288f88d11374d99c3149e630) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Fix TypeScript compatibility between public replay events and the replay player.
  (2026-09-09)

- [#4833](https://github.com/PostHog/posthog-js/pull/4833) [`f1395b6`](https://github.com/PostHog/posthog-js/commit/f1395b6ce91af909ae0fdf095886f251f569a891) Thanks [@posthog](https://github.com/apps/posthog)! - Keep surveys hidden while capture is disabled and preserve answers if capture stops before submission.
  (2026-09-09)
- Updated dependencies [[`0c2a15f`](https://github.com/PostHog/posthog-js/commit/0c2a15f85ed04f91bc5337346752b9b2ed9703b3), [`24fa541`](https://github.com/PostHog/posthog-js/commit/24fa541d9e9c2313a2e38383a83076e1473c9fe6), [`b441eb2`](https://github.com/PostHog/posthog-js/commit/b441eb20dad495c414efd9bfe89b7b2e31d21b9d)]:
  - @posthog/types@1.410.0

## 1.428.11

### Patch Changes

- [#4725](https://github.com/PostHog/posthog-js/pull/4725) [`d5abece`](https://github.com/PostHog/posthog-js/commit/d5abece39d72e079a3233f26a1c54dbd569d53ee) Thanks [@bs1180](https://github.com/bs1180)! - fix(surveys): don't show the default "Start typing..." placeholder when the survey's placeholder text is empty
  (2026-09-09)

## 1.428.10

### Patch Changes

- [#4869](https://github.com/PostHog/posthog-js/pull/4869) [`891eefa`](https://github.com/PostHog/posthog-js/commit/891eefa06b73e2259845e625769161ae4a762fd7) Thanks [@robbie-c](https://github.com/robbie-c)! - Apply replay URL privacy settings to URL values in captured JSON-LD payloads.
  (2026-09-09)
- Updated dependencies [[`891eefa`](https://github.com/PostHog/posthog-js/commit/891eefa06b73e2259845e625769161ae4a762fd7), [`891eefa`](https://github.com/PostHog/posthog-js/commit/891eefa06b73e2259845e625769161ae4a762fd7)]:
  - @posthog/types@1.409.4
  - @posthog/core@1.52.0

## 1.428.9

### Patch Changes

- [#4864](https://github.com/PostHog/posthog-js/pull/4864) [`e8b2be1`](https://github.com/PostHog/posthog-js/commit/e8b2be1940539a3bf66fdffee978e9ee40a21d2d) Thanks [@robbie-c](https://github.com/robbie-c)! - Include the masked page URL with JSON-LD replay events.
  (2026-09-09)
- Updated dependencies [[`e8b2be1`](https://github.com/PostHog/posthog-js/commit/e8b2be1940539a3bf66fdffee978e9ee40a21d2d)]:
  - @posthog/types@1.409.3

## 1.428.8

### Patch Changes

- [#4798](https://github.com/PostHog/posthog-js/pull/4798) [`4358915`](https://github.com/PostHog/posthog-js/commit/4358915f3c5dbad364cb9752a3b0b9473b19a3dd) Thanks [@posthog](https://github.com/apps/posthog)! - fix(error-tracking): collapse repeated frame cycles in parsed stack traces to reduce grouping differences caused by recursion depth, while preserving distinct throw locations
  (2026-09-09)
- Updated dependencies [[`4358915`](https://github.com/PostHog/posthog-js/commit/4358915f3c5dbad364cb9752a3b0b9473b19a3dd)]:
  - @posthog/core@1.51.1

## 1.428.7

### Patch Changes

- [#4842](https://github.com/PostHog/posthog-js/pull/4842) [`f93160d`](https://github.com/PostHog/posthog-js/commit/f93160db5518834b4b04f00cb25da97416742bde) Thanks [@marandaneto](https://github.com/marandaneto)! - Restore retry queue connectivity tracking when a page returns from the back-forward cache, without reactivating it after an explicit `shutdown()`.
  (2026-09-08)

## 1.428.6

### Patch Changes

- [#4791](https://github.com/PostHog/posthog-js/pull/4791) [`b2affdc`](https://github.com/PostHog/posthog-js/commit/b2affdcd8e29a14b0f155489ac79672af8b1e97d) Thanks [@posthog](https://github.com/apps/posthog)! - Prefer `sendBeacon` for unbatched events, such as `{ send_instantly: true }` captures, once PostHog's own `pagehide` handler (or `unload` fallback) marks the page as unloading. Captures from `beforeunload` or earlier `pagehide` listeners retain their normal transport. Preserve response-capable transports on active pages so failed requests can be retried, including when `fetch` is unavailable.
  (2026-09-08)
- Updated dependencies [[`b2affdc`](https://github.com/PostHog/posthog-js/commit/b2affdcd8e29a14b0f155489ac79672af8b1e97d)]:
  - @posthog/types@1.409.2

## 1.428.5

### Patch Changes

- [#4703](https://github.com/PostHog/posthog-js/pull/4703) [`5c34aee`](https://github.com/PostHog/posthog-js/commit/5c34aeecb2061368ebf3fdd2e0b23c5a1f58bd30) Thanks [@posthog](https://github.com/apps/posthog)! - Stop the internal `SCRIPT_PLACEHOLDER` from rendering during replay. A recorded `<script>` is rebuilt as `<noscript>`, whose text shows when scripting is off in the replay iframe. The document-scoped hide style never reaches shadow roots, so the placeholder leaked over third-party widgets recorded in a shadow root. Rebuild now emits an empty text node for the placeholder, so it cannot render in any context.
  (2026-09-08)

- [#4801](https://github.com/PostHog/posthog-js/pull/4801) [`7ae27fe`](https://github.com/PostHog/posthog-js/commit/7ae27feb0c2a0a0fc6fa818dce65b8508706c348) Thanks [@marandaneto](https://github.com/marandaneto)! - Reduce session replay DOM traversal overhead by reusing native-accessor cache keys instead of constructing a new string for every node access.
  (2026-09-08)

- [#4808](https://github.com/PostHog/posthog-js/pull/4808) [`60644f7`](https://github.com/PostHog/posthog-js/commit/60644f71aca84173d00067bf7cb1d9b6d6770176) Thanks [@marandaneto](https://github.com/marandaneto)! - Avoid repeatedly traversing the same subtree during session replay mirror cleanup when it moves multiple times in one mutation batch.
  (2026-09-08)

- [#4816](https://github.com/PostHog/posthog-js/pull/4816) [`c80df37`](https://github.com/PostHog/posthog-js/commit/c80df37dca234479fb642298bb0dd7e48d54bea9) Thanks [@marandaneto](https://github.com/marandaneto)! - Reduce shadow DOM connectivity checks during session recording.
  (2026-09-08)

- [#4812](https://github.com/PostHog/posthog-js/pull/4812) [`4163648`](https://github.com/PostHog/posthog-js/commit/4163648004266ef41fdb053f0dad57602e70a22e) Thanks [@marandaneto](https://github.com/marandaneto)! - Reduce session recording overhead by avoiding empty child-list reads for text nodes during mutation processing.
  (2026-09-08)

- [#4811](https://github.com/PostHog/posthog-js/pull/4811) [`44b0a6c`](https://github.com/PostHog/posthog-js/commit/44b0a6c1d029f001f2d8f4df53cf2c27627b8972) Thanks [@marandaneto](https://github.com/marandaneto)! - Reduce session recording overhead when DOM subtrees are moved repeatedly by avoiding per-node traversal callbacks.
  (2026-09-08)

- [#4819](https://github.com/PostHog/posthog-js/pull/4819) [`fe828ff`](https://github.com/PostHog/posthog-js/commit/fe828ff56857f8fbfb7d0d3b7e36999df2c50c05) Thanks [@posthog](https://github.com/apps/posthog)! - Fix two silent session replay failures. Recorder teardown no longer stops when a cleanup handler throws, so recording restarts after an idle reset and `isRecording()` stops reporting a stopped recorder as started. Playback no longer ends or stalls when a recording holds a malformed mouse-move `positions` value; the player skips that one event and falls back to the event's own timestamp instead of scheduling it at a time the timer can never reach.
  (2026-09-08)

- [#4756](https://github.com/PostHog/posthog-js/pull/4756) [`54be921`](https://github.com/PostHog/posthog-js/commit/54be9215d32e2e67ed8127eaaa283abe54d769ec) Thanks [@posthog](https://github.com/apps/posthog)! - Session replay no longer loses the start of a recording when a page unloads while a timing gate holds the buffer. The minimum-duration gate and the markers-only gate both hold the buffer for a retry that an unloading page never runs, so the buffered snapshots died with the page. They are now parked in `sessionStorage` and picked up by the next page in the same tab, which keeps the configured minimum duration intact: a session that really ended on that page still ships nothing
  (2026-09-08)

- [#4813](https://github.com/PostHog/posthog-js/pull/4813) [`8e58a12`](https://github.com/PostHog/posthog-js/commit/8e58a12e8b5405a89304a14880430e070c59643a) Thanks [@posthog](https://github.com/apps/posthog)! - fix(browser): drop Safari extension exceptions that report a WebKit messaging failure
  (2026-09-08)

- [#4807](https://github.com/PostHog/posthog-js/pull/4807) [`7222acc`](https://github.com/PostHog/posthog-js/commit/7222accf674b6e005a92d6987174db61d39c9540) Thanks [@marandaneto](https://github.com/marandaneto)! - Reduce per-node allocations when serializing session replay mutations by reusing serialization options within each emission.
  (2026-09-08)

## 1.428.4

### Patch Changes

- [#4828](https://github.com/PostHog/posthog-js/pull/4828) [`4ae6405`](https://github.com/PostHog/posthog-js/commit/4ae6405e0c807b0e03bfa5092d7e209eb4671b1c) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent waking an idle tab from extending the previous session recording across the entire idle gap.
  (2026-09-08)

## 1.428.3

### Patch Changes

- [#4805](https://github.com/PostHog/posthog-js/pull/4805) [`4cd5717`](https://github.com/PostHog/posthog-js/commit/4cd571766ba341fe64aab058f1132ab5dc0223f5) Thanks [@marandaneto](https://github.com/marandaneto)! - Wait for the initial remote config outcome before using cached autocapture enablement, so a newly disabled project does not capture events while its settings load. Disabled remote requests retain local startup behavior, and failed or incomplete responses retain the cached fallback.
  (2026-09-07)

## 1.428.2

### Patch Changes

- [#4803](https://github.com/PostHog/posthog-js/pull/4803) [`87b34af`](https://github.com/PostHog/posthog-js/commit/87b34af44e46427eba97eaf63aafb82255896a42) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve Error details, causes, aggregate errors, and custom enumerable properties in event properties, including cross-realm Errors. Apply string truncation to ordinary capture properties and retain custom toJSON serialization for exception additional properties.
  (2026-09-07)
- Updated dependencies [[`87b34af`](https://github.com/PostHog/posthog-js/commit/87b34af44e46427eba97eaf63aafb82255896a42)]:
  - @posthog/browser-common@0.8.2

## 1.428.1

### Patch Changes

- [#4804](https://github.com/PostHog/posthog-js/pull/4804) [`988f03a`](https://github.com/PostHog/posthog-js/commit/988f03a75c544eb928904085286446ad39281478) Thanks [@marandaneto](https://github.com/marandaneto)! - Recover autocapture targets for dropdown clicks retargeted to the page root, and attribute nested SVG icon clicks to their enclosing button or link while preserving privacy checks.
  (2026-09-07)
- Updated dependencies [[`988f03a`](https://github.com/PostHog/posthog-js/commit/988f03a75c544eb928904085286446ad39281478)]:
  - @posthog/browser-common@0.8.1

## 1.428.0

### Minor Changes

- [#4809](https://github.com/PostHog/posthog-js/pull/4809) [`3a5b322`](https://github.com/PostHog/posthog-js/commit/3a5b32229a135af56d43a17350a222784d94c88d) Thanks [@marandaneto](https://github.com/marandaneto)! - Add best-effort in-app browser attribution using `$webview_app` and `$webview_app_version`, without changing existing `$browser` or `$browser_version` values. Detect explicit user-agent markers for Facebook, Facebook Lite, Messenger, Instagram, Threads, LinkedIn, Twitter, TikTok, WhatsApp, Snapchat, WeChat, LINE, Google, Bing, Pinterest, Naver, and KakaoTalk. Unknown apps and versions are omitted; missing markers do not imply a standalone browser.
  (2026-09-07)

### Patch Changes

- Updated dependencies [[`3a5b322`](https://github.com/PostHog/posthog-js/commit/3a5b32229a135af56d43a17350a222784d94c88d)]:
  - @posthog/core@1.51.0
  - @posthog/browser-common@0.8.0

## 1.427.3

### Patch Changes

- [#4815](https://github.com/PostHog/posthog-js/pull/4815) [`c207020`](https://github.com/PostHog/posthog-js/commit/c20702023ed05de61799e4d186b7dd1d040ce251) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent queued session recording mutations from capturing content beneath DOM or shadow ancestors that have become blocked.
  (2026-09-07)

- [#4785](https://github.com/PostHog/posthog-js/pull/4785) [`74ca945`](https://github.com/PostHog/posthog-js/commit/74ca9458a166b0a5a9f707e74b1a2e6e2852c829) Thanks [@marandaneto](https://github.com/marandaneto)! - Clarify feature flag return-value terminology across SDK APIs. A `false` value is a conclusive off evaluation, while `undefined` means no evaluation is available. Remote evaluation omits globally inactive flags, whereas backend local evaluation can resolve cached inactive definitions to `false`.
  (2026-09-07)

- [#4797](https://github.com/PostHog/posthog-js/pull/4797) [`fd4ece8`](https://github.com/PostHog/posthog-js/commit/fd4ece8db1aa313f09724a747e4d450ecdc77da2) Thanks [@posthog](https://github.com/apps/posthog)! - Prevent exception autocapture from throwing when the handler it wraps belongs to another compartment or a destroyed document.
  (2026-09-07)

- [#4754](https://github.com/PostHog/posthog-js/pull/4754) [`d73455e`](https://github.com/PostHog/posthog-js/commit/d73455e470822483abbf0e0a20bb3c8fa1bc6e2e) Thanks [@posthog](https://github.com/apps/posthog)! - Session replay now reports why a recording holds its buffer. An epoch that starts without user interaction keeps its snapshots and uploads nothing, while `$recording_status` still reads `active`. Captured events now carry `$sdk_debug_replay_flush_hold_reason` (`no_interaction_since_recording_started` or `no_interaction_since_session_rotated`), and the SDK logs the reason once per held epoch in debug mode. Discarding a recording (for example when the server turns replay off) also no longer uploads the stylesheet mutations the recorder emits as it stops.
  (2026-09-07)

- [#4788](https://github.com/PostHog/posthog-js/pull/4788) [`95b159a`](https://github.com/PostHog/posthog-js/commit/95b159a6491c29de87ca0aaf5ea40c787cf0518d) Thanks [@fasyy612](https://github.com/fasyy612)! - fix(replay): reset the idle clock on a session-id rotation so the new session's first snapshot is not dropped as idle and its recording does not start hours early
  (2026-09-07)

- [#4770](https://github.com/PostHog/posthog-js/pull/4770) [`24f1937`](https://github.com/PostHog/posthog-js/commit/24f193719a7d87a2b66591c3ab903031bbea62a6) Thanks [@fasyy612](https://github.com/fasyy612)! - fix(replay): drain the compression queue synchronously on a session-id rotation so the old session's unflushed tail ships under the old session id instead of being discarded
  (2026-09-07)

- [#4666](https://github.com/PostHog/posthog-js/pull/4666) [`5e74132`](https://github.com/PostHog/posthog-js/commit/5e74132a76a32d5df9c6706dddf1597c748061d2) Thanks [@robbie-c](https://github.com/robbie-c)! - Preserve universally safe JSON-LD properties and allowlisted tree structure when replay redacts other fields. Keep only DOM-backed ID fragments. Keep only `@type` values shaped like a Schema.org term, and limit types and payloads. Publish a reusable sanitization contract fixture.
  (2026-09-07)

- [#4814](https://github.com/PostHog/posthog-js/pull/4814) [`21dcebd`](https://github.com/PostHog/posthog-js/commit/21dcebd3361a2fe24b022601b8131ae85a3f077d) Thanks [@posthog](https://github.com/apps/posthog)! - Prevent invalid clock values from breaking UUID generation and continue capturing replay chunks after a chunk fails.
  (2026-09-07)
- Updated dependencies [[`74ca945`](https://github.com/PostHog/posthog-js/commit/74ca9458a166b0a5a9f707e74b1a2e6e2852c829), [`5e74132`](https://github.com/PostHog/posthog-js/commit/5e74132a76a32d5df9c6706dddf1597c748061d2), [`21dcebd`](https://github.com/PostHog/posthog-js/commit/21dcebd3361a2fe24b022601b8131ae85a3f077d)]:
  - @posthog/core@1.50.6
  - @posthog/types@1.409.1
  - @posthog/browser-common@0.7.3

## 1.427.2

### Patch Changes

- [#4787](https://github.com/PostHog/posthog-js/pull/4787) [`fd87caf`](https://github.com/PostHog/posthog-js/commit/fd87caf0da81f49c1d204cfb464081c6af140c84) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent failures in automatic and manual exception processing from escaping into customer code.
  (2026-09-04)

## 1.427.1

### Patch Changes

- [#4786](https://github.com/PostHog/posthog-js/pull/4786) [`a04c333`](https://github.com/PostHog/posthog-js/commit/a04c33378dede5060dcdf645e7d2d58952670061) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent automatic and manual exception capture from recursively recapturing stack overflows raised while sending an exception.
  (2026-09-04)

## 1.427.0

### Minor Changes

- [#4774](https://github.com/PostHog/posthog-js/pull/4774) [`426e1fd`](https://github.com/PostHog/posthog-js/commit/426e1fd6c001c030e5753d0d25a0bdb9adc99448) Thanks [@Fhatu12](https://github.com/Fhatu12)! - Add `reuseAnonymousId` support to browser identify calls.
  (2026-09-04)

### Patch Changes

- [#4782](https://github.com/PostHog/posthog-js/pull/4782) [`b64b113`](https://github.com/PostHog/posthog-js/commit/b64b1135ce377360075cfdbaf8e0a74b46330116) Thanks [@posthog](https://github.com/apps/posthog)! - Stop counting stack frames that have no filename (in-app browser bridge scripts and other code the runtime reports without a script URL) as in-app code.
  (2026-09-04)

- [#4758](https://github.com/PostHog/posthog-js/pull/4758) [`dd74222`](https://github.com/PostHog/posthog-js/commit/dd742227d86a764d0017374ecc3709b6468dea17) Thanks [@marandaneto](https://github.com/marandaneto)! - Keep relaying session recording events when a cross-origin iframe redirects through the parent page's origin.
  (2026-09-04)
- Updated dependencies [[`b64b113`](https://github.com/PostHog/posthog-js/commit/b64b1135ce377360075cfdbaf8e0a74b46330116), [`426e1fd`](https://github.com/PostHog/posthog-js/commit/426e1fd6c001c030e5753d0d25a0bdb9adc99448)]:
  - @posthog/core@1.50.5
  - @posthog/types@1.409.0

## 1.426.4

### Patch Changes

- [#4764](https://github.com/PostHog/posthog-js/pull/4764) [`fa2924d`](https://github.com/PostHog/posthog-js/commit/fa2924dae4d1fd2a6ee5c979edbcce1cbd5cb5a9) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve previously persisted feature flags as an offline fallback when bootstrap flags are provided.
  (2026-09-04)

## 1.426.3

### Patch Changes

- [#4761](https://github.com/PostHog/posthog-js/pull/4761) [`ebf7318`](https://github.com/PostHog/posthog-js/commit/ebf7318bef6775f3cd7aa4ce4c0813ce69a8a9ca) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent session replay network capture from replacing a downstream fetch wrapper's response with an instrumentation error when the response has no headers.
  (2026-09-04)

## 1.426.2

### Patch Changes

- [#4763](https://github.com/PostHog/posthog-js/pull/4763) [`7b30da7`](https://github.com/PostHog/posthog-js/commit/7b30da7009fdb7608b8edfb569ae5a949ba7c5be) Thanks [@marandaneto](https://github.com/marandaneto)! - Ship the package ESM entrypoint with an `.mjs` extension so Node recognizes its module format, while retaining the existing `.js` bundle for backwards compatibility.
  (2026-09-03)

- [#4759](https://github.com/PostHog/posthog-js/pull/4759) [`c475070`](https://github.com/PostHog/posthog-js/commit/c47507068cd8156334afb3c48758a1b92d590f99) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve explicitly false feature flag values supplied through bootstrap configuration.
  (2026-09-03)

- [#4767](https://github.com/PostHog/posthog-js/pull/4767) [`9d683ca`](https://github.com/PostHog/posthog-js/commit/9d683ca1764c1ecb01fe15a5bacac3d8982f4273) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve the anonymous distinct ID used for feature flag persistence when `identify()` queues a reload behind an in-flight flags request.
  (2026-09-03)

- [#4766](https://github.com/PostHog/posthog-js/pull/4766) [`ed4ba23`](https://github.com/PostHog/posthog-js/commit/ed4ba23f74edd8a1600756b9a70fc9ebe9b49f9f) Thanks [@marandaneto](https://github.com/marandaneto)! - Limit persisted initial URLs by their encoded cookie size to prevent long URLs and referrers from exceeding browser cookie limits.
  (2026-09-03)

- [#4762](https://github.com/PostHog/posthog-js/pull/4762) [`fbf10d4`](https://github.com/PostHog/posthog-js/commit/fbf10d43ca97e29eab060af00aed30dce876c2e5) Thanks [@marandaneto](https://github.com/marandaneto)! - Merge event-specific `$groups` with groups registered on the browser client.
  (2026-09-03)

- [#4732](https://github.com/PostHog/posthog-js/pull/4732) [`f00e24d`](https://github.com/PostHog/posthog-js/commit/f00e24d0109c88f667b6e477edae31a04dd18ac6) Thanks [@posthog](https://github.com/apps/posthog)! - Polyfill `Array.prototype.findLast` in the web vitals attribution bundles so they keep capturing on browsers older than Chrome 97 and Safari 15.4
  (2026-09-03)
- Updated dependencies [[`c475070`](https://github.com/PostHog/posthog-js/commit/c47507068cd8156334afb3c48758a1b92d590f99), [`f00e24d`](https://github.com/PostHog/posthog-js/commit/f00e24d0109c88f667b6e477edae31a04dd18ac6)]:
  - @posthog/core@1.50.4
  - @posthog/browser-common@0.7.2

## 1.426.1

### Patch Changes

- [#4765](https://github.com/PostHog/posthog-js/pull/4765) [`d8508b6`](https://github.com/PostHog/posthog-js/commit/d8508b6416105e7197f98617a8345b14a1c67634) Thanks [@marandaneto](https://github.com/marandaneto)! - Initialize the Segment enrichment integration when Segment is configured through `set_config`, so Segment events include PostHog properties such as active feature flags.
  (2026-09-03)

## 1.426.0

### Minor Changes

- [#4740](https://github.com/PostHog/posthog-js/pull/4740) [`6325953`](https://github.com/PostHog/posthog-js/commit/6325953c32555407ad043cd41d8976cf90839bd5) Thanks [@mayteio](https://github.com/mayteio)! - Capture Meta's `$fbc` person property when a new `fbclid` is observed.
  (2026-09-03)

### Patch Changes

- [#4760](https://github.com/PostHog/posthog-js/pull/4760) [`41ed3af`](https://github.com/PostHog/posthog-js/commit/41ed3af41c1a98776d1686caf4e58875f95b0847) Thanks [@marandaneto](https://github.com/marandaneto)! - Require a distinct ID when calling `identify` and correct its API documentation to match the existing runtime validation.
  (2026-09-03)

- [#4713](https://github.com/PostHog/posthog-js/pull/4713) [`7a027ad`](https://github.com/PostHog/posthog-js/commit/7a027ad1a5d3539f2381293b8ca886d1fff509b8) Thanks [@posthog](https://github.com/apps/posthog)! - Gate `$groupidentify` on person processing. Under `identified_only`, a `group()` call promotes the user to identified so the event is kept instead of dropped. Under `never`, the local group association is retained for subsequent events and feature flags, but `$groupidentify` is not sent because the server always drops it.
  (2026-09-03)
- Updated dependencies [[`41ed3af`](https://github.com/PostHog/posthog-js/commit/41ed3af41c1a98776d1686caf4e58875f95b0847), [`dbbb58e`](https://github.com/PostHog/posthog-js/commit/dbbb58e286db3762673f71995a8aeea89aa44123)]:
  - @posthog/types@1.408.1
  - @posthog/core@1.50.3

## 1.425.1

### Patch Changes

- [#4731](https://github.com/PostHog/posthog-js/pull/4731) [`9b4008a`](https://github.com/PostHog/posthog-js/commit/9b4008a03ef12e3150d906ca638f24403bc67a41) Thanks [@fasyy612](https://github.com/fasyy612)! - fix(replay): re-adopt constructed stylesheets when a shadow host is removed and re-added mid-replay. An SPA navigation can detach and reattach the same web component element; the browser keeps its shadow root and adopted sheets, so the recorder (which already tracks that shadow root) emits no new AdoptedStyleSheet event. The replayer rebuilds the element with a fresh shadow root and previously dropped the adopted styles for the rest of playback, rendering the component unstyled. The replayer now remembers the last adopted styleIds per host and re-adopts them when the shadow root is rebuilt, in both live playback and fast-forward. Fixes playback of existing recordings.
  (2026-09-02)

- [#4744](https://github.com/PostHog/posthog-js/pull/4744) [`77797c9`](https://github.com/PostHog/posthog-js/commit/77797c9e983f053ee362e98ee880e79b17512ac9) Thanks [@fasyy612](https://github.com/fasyy612)! - fix(replay): keep recording through a session-id rotation when the persisted remote config is past its TTL. A rotation restart transits through stop() before start(), which made the config TTL check treat it as a cold boot: the stale config was discarded, start() bailed silently, and the recorder died with session attribution stuck on the old session id. The rotated session then shipped events with no initial full snapshot, producing recordings whose prefix cannot be played until something else restarted recording. Affects any rotation on a session older than one hour, most visibly posthog.reset() on logout. Cold-boot TTL behavior is unchanged.
  (2026-09-02)

## 1.425.0

### Minor Changes

- [#4741](https://github.com/PostHog/posthog-js/pull/4741) [`61a26e5`](https://github.com/PostHog/posthog-js/commit/61a26e5227bcb79c3b5b512e7a9829449e7d49eb) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Forward generic server-signed identity claims with conversations widget requests.
  (2026-09-02)

### Patch Changes

- Updated dependencies [[`61a26e5`](https://github.com/PostHog/posthog-js/commit/61a26e5227bcb79c3b5b512e7a9829449e7d49eb)]:
  - @posthog/types@1.408.0

## 1.424.1

### Patch Changes

- [#4711](https://github.com/PostHog/posthog-js/pull/4711) [`d90b3c5`](https://github.com/PostHog/posthog-js/commit/d90b3c5548a2c4be81e6a13a22e86e554d81e1f0) Thanks [@posthog](https://github.com/apps/posthog)! - Prevent failed replay network body reads from escaping into the host page's own `fetch()` call
  (2026-09-01)

## 1.424.0

### Minor Changes

- [#4710](https://github.com/PostHog/posthog-js/pull/4710) [`e87820a`](https://github.com/PostHog/posthog-js/commit/e87820a84d9a402b7db9b1c31c966e8028d0d65a) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add `os.name` and `os.version` resource attributes to logs from the browser SDK, overridable via `logs.resourceAttributes`
  (2026-09-01)

### Patch Changes

- Updated dependencies [[`e87820a`](https://github.com/PostHog/posthog-js/commit/e87820a84d9a402b7db9b1c31c966e8028d0d65a)]:
  - @posthog/core@1.50.1

## 1.423.2

### Patch Changes

- [#4716](https://github.com/PostHog/posthog-js/pull/4716) [`6ebd765`](https://github.com/PostHog/posthog-js/commit/6ebd76538292a64203fa8bfc4afd12341d718c5f) Thanks [@adboio](https://github.com/adboio)! - Sanitize legacy product tour HTML before rendering
  (2026-09-01)

## 1.423.1

### Patch Changes

- [#4560](https://github.com/PostHog/posthog-js/pull/4560) [`5931638`](https://github.com/PostHog/posthog-js/commit/5931638f0cb01348ed23f9755d5412a359cce80a) Thanks [@skvark](https://github.com/skvark)! - Prevent stale session recorders from initializing after consent or session teardown, and dispose of recorders when switching to cookieless mode.
  (2026-09-01)

## 1.423.0

### Minor Changes

- [#4663](https://github.com/PostHog/posthog-js/pull/4663) [`6ae173f`](https://github.com/PostHog/posthog-js/commit/6ae173fdae206b54614184e804c6cdf78c8fcdf3) Thanks [@pauldambra](https://github.com/pauldambra)! - Detect the Claude, Codex, and ChatGPT apps from their user agent markers: `$browser` now reports the app name instead of `Chrome`.

  ChatGPT versions its apps differently per platform, so its `$browser_version` is not comparable across platforms. (2026-09-01)

- [#4659](https://github.com/PostHog/posthog-js/pull/4659) [`1406e04`](https://github.com/PostHog/posthog-js/commit/1406e04745d3828528a3709377810015927ba036) Thanks [@marandaneto](https://github.com/marandaneto)! - Synchronize feature flag and early access enrollment persistence across browser tabs. Keep successful partial evaluations authoritative for payload updates and removals, including falsy payload values, while retaining cached state for failed evaluations.
  (2026-09-01)

### Patch Changes

- [#4696](https://github.com/PostHog/posthog-js/pull/4696) [`aa72a36`](https://github.com/PostHog/posthog-js/commit/aa72a36930f09f8db0971e9077e852d1c76f3879) Thanks [@github-actions](https://github.com/apps/github-actions)! - Prefer `data-ph-capture-attribute-*` values from the closest element when the same property is defined on multiple ancestors.
  (2026-09-01)

- [#4683](https://github.com/PostHog/posthog-js/pull/4683) [`6309cb2`](https://github.com/PostHog/posthog-js/commit/6309cb22e3f1b419d232f7bfbd1656917d4e24dc) Thanks [@posthog](https://github.com/apps/posthog)! - Harden the directly importable `getElementsChainString` utility against runtime JavaScript callers that pass a non-array value. It now returns an empty string instead of calling `.map` on malformed input.
  (2026-09-01)

- [#4708](https://github.com/PostHog/posthog-js/pull/4708) [`6723395`](https://github.com/PostHog/posthog-js/commit/67233955a77840e35ce62067e4f5a4c5106a6e5a) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Change `bigint` attributes on logs, metrics and spans to send as an int64 rather than as a string.
  (2026-09-01)

- [#4692](https://github.com/PostHog/posthog-js/pull/4692) [`ec550b8`](https://github.com/PostHog/posthog-js/commit/ec550b82797caafb79cdd87bde1a59c7991f37f6) Thanks [@mhornbacher](https://github.com/mhornbacher)! - Respect `navigator.globalPrivacyControl` when `respect_dnt` is enabled
  (2026-09-01)

- [#4697](https://github.com/PostHog/posthog-js/pull/4697) [`6d6091e`](https://github.com/PostHog/posthog-js/commit/6d6091e0b335d27b1aa94ea725fec0842aaa9463) Thanks [@yfwmaniish](https://github.com/yfwmaniish)! - Fix a memory leak in Session Replay recording: `MutationBuffer` skipped its own cleanup whenever a mutation batch normalized to an empty payload (e.g. a node added and removed within the same task), leaving the buffer holding strong references to DOM nodes indefinitely.
  (2026-09-01)

- [#4672](https://github.com/PostHog/posthog-js/pull/4672) [`0cddefe`](https://github.com/PostHog/posthog-js/commit/0cddefe2e84d0bd8c85cf53f5d65b5fd4318d9cf) Thanks [@posthog](https://github.com/apps/posthog)! - Error tracking now drops a known uBlock Origin Lite exception thrown by its Safari extension. Safari masks extension content-script URLs as `webkit-masked-url://hidden/`, but also uses that URL for application code, so the filter requires the extension's error signature before dropping an all-masked stack. A remaining unmasked `in_app` frame still preserves the exception as first-party.
  (2026-09-01)

- [#4704](https://github.com/PostHog/posthog-js/pull/4704) [`cee2280`](https://github.com/PostHog/posthog-js/commit/cee22804dfbedae447808d1615b5b27315d08f45) Thanks [@veryayskiy](https://github.com/veryayskiy)! - back off support widget polling to stop starving sends
  (2026-09-01)

- [#4684](https://github.com/PostHog/posthog-js/pull/4684) [`5874d1c`](https://github.com/PostHog/posthog-js/commit/5874d1c9f1e8cb9bf70600698a102498f876c24a) Thanks [@yfwmaniish](https://github.com/yfwmaniish)! - Fall back to in-memory storage when neither web storage nor cookies are available, instead of selecting a backend that cannot store anything. In contexts like a `data:` URL — a Figma plugin, for example — Chrome disables localStorage and cookies alike, and both the persistence and consent paths previously committed to an unusable store, logging a SecurityError on every capture. `cookieStore._is_supported()` now round-trips a probe cookie rather than only checking that `document` exists, and `memoryStore` no longer reports a stored falsy value (such as the `0` consent writes for "opted out") as absent.
  (2026-09-01)

- [#4662](https://github.com/PostHog/posthog-js/pull/4662) [`e7f5733`](https://github.com/PostHog/posthog-js/commit/e7f5733c368f83795e88572ba16e736176460e67) Thanks [@posthog](https://github.com/apps/posthog)! - Warn at init when `persistence` is `'memory'` or `'sessionStorage'` and no `bootstrap.distinctID` is set. In this setup the SDK mints a fresh distinct ID on every page load, so each `identify()` call merges another ID onto the same person. A person can then pass the distinct-ID limit, after which person pages and the session tab load only a truncated slice and the rest of the events look missing even though ingestion is fine. The warning points at the two fixes: switch to `localStorage+cookie`, or keep this persistence and pass a stable ID through `bootstrap.distinctID`.
  (2026-09-01)

- [#4682](https://github.com/PostHog/posthog-js/pull/4682) [`5c6ab6f`](https://github.com/PostHog/posthog-js/commit/5c6ab6f8372edacb1500d3d459b713f622b6a993) Thanks [@posthog](https://github.com/apps/posthog)! - Fix an uncaught `TypeError` in the web vitals attribution bundle. The attributed INP observer read `startTime` from the first entry without a guard, so a report with no entries (for example after a bfcache restore or soft navigation) threw and stopped the metric capture. Bump `web-vitals` to 6.2.1, which guards the empty-entry case: instead of throwing, it reports the metric with fallback attribution that carries no interaction details (zeroed input and processing delays).
  (2026-09-01)
- Updated dependencies [[`444bf35`](https://github.com/PostHog/posthog-js/commit/444bf350ea2334d207f1b2a26ccaff2e04c4a03b), [`6ae173f`](https://github.com/PostHog/posthog-js/commit/6ae173fdae206b54614184e804c6cdf78c8fcdf3), [`6309cb2`](https://github.com/PostHog/posthog-js/commit/6309cb22e3f1b419d232f7bfbd1656917d4e24dc), [`6723395`](https://github.com/PostHog/posthog-js/commit/67233955a77840e35ce62067e4f5a4c5106a6e5a)]:
  - @posthog/core@1.50.0
  - @posthog/browser-common@0.7.1

## 1.422.5

### Patch Changes

- Updated dependencies [[`a895e7e`](https://github.com/PostHog/posthog-js/commit/a895e7ecf78e434e43958052096ac03aa4670e9d)]:
  - @posthog/browser-common@0.7.0

## 1.422.4

### Patch Changes

- [#4626](https://github.com/PostHog/posthog-js/pull/4626) [`3c650a1`](https://github.com/PostHog/posthog-js/commit/3c650a15f1d3eaf5add26b7e4c33cf4286af75f4) Thanks [@nandinitiw](https://github.com/nandinitiw)! - Re-translate popover surveys when the display language changes while the survey is on screen, either from a browser `languagechange` event or from `identify()` updating the `language` person property. In-progress answers are preserved. `$survey_questions[].question` and `$survey_language` on `survey sent` / `survey dismissed` now report the text and language the user saw when they answered, not the language active when the event fired. Feedback-button (widget) surveys are unchanged.
  (2026-08-28)
- Updated dependencies [[`3c650a1`](https://github.com/PostHog/posthog-js/commit/3c650a15f1d3eaf5add26b7e4c33cf4286af75f4)]:
  - @posthog/core@1.49.2

## 1.422.3

### Patch Changes

- [#4669](https://github.com/PostHog/posthog-js/pull/4669) [`d0279e5`](https://github.com/PostHog/posthog-js/commit/d0279e5bc8758d12825927f4565d981f21085288) Thanks [@posthog](https://github.com/apps/posthog)! - Autocapture no longer throws a `RangeError` into the host page when it sorts element attributes. It now sorts attribute keys with a plain lexical comparator instead of `localeCompare`, which can throw on browsers with faulty ICU data.
  (2026-08-28)
- Updated dependencies [[`d0279e5`](https://github.com/PostHog/posthog-js/commit/d0279e5bc8758d12825927f4565d981f21085288)]:
  - @posthog/browser-common@0.6.2

## 1.422.2

### Patch Changes

- [#4665](https://github.com/PostHog/posthog-js/pull/4665) [`d5ef459`](https://github.com/PostHog/posthog-js/commit/d5ef4590f1fc38b1944d9c0263a3bc015e2ea27d) Thanks [@fasyy612](https://github.com/fasyy612)! - Session replay can now bound DOM mutation bytes with an opt-in budget. Set `__mutationBytesBucketSize` (e.g. 1MB) to enable: mutations beyond the sustained budget (`__mutationBytesRefillRate`, default 25KB/s) are dropped and the recording resyncs with a full snapshot, keeping recordings from apps with very high DOM churn playable. Off by default.
  (2026-08-28)
- Updated dependencies [[`d5ef459`](https://github.com/PostHog/posthog-js/commit/d5ef4590f1fc38b1944d9c0263a3bc015e2ea27d)]:
  - @posthog/types@1.407.1

## 1.422.1

### Patch Changes

- [#4636](https://github.com/PostHog/posthog-js/pull/4636) [`74ff567`](https://github.com/PostHog/posthog-js/commit/74ff567fa5c065f3e30c007c7a5155d2c7f1cee7) Thanks [@yfwmaniish](https://github.com/yfwmaniish)! - Narrow the `pinterest` entry in the bot-detection blocklist to `pinterestbot`, so real users on Pinterest's in-app browser (whose UA also contains the substring `pinterest`) are no longer misclassified as bots and silently excluded from analytics. The crawler's other UA variant remains covered by the existing generic `bot.htm` entry, so no bot-detection coverage is lost.
  (2026-08-27)
- Updated dependencies [[`74ff567`](https://github.com/PostHog/posthog-js/commit/74ff567fa5c065f3e30c007c7a5155d2c7f1cee7)]:
  - @posthog/core@1.49.1
  - @posthog/browser-common@0.6.1

## 1.422.0

### Minor Changes

- [#4658](https://github.com/PostHog/posthog-js/pull/4658) [`db8687c`](https://github.com/PostHog/posthog-js/commit/db8687c46bc34d1364c092a030adaef7c67c6c67) Thanks [@posthog](https://github.com/apps/posthog)! - Report `$sdk_debug_replay_throttled_mutations_dropped` on captured events, counting the attribute changes the session recorder discarded during that session. The recorder throttles elements that change hundreds of times a second, and a discarded `class` or `style` change never reaches the player — so a recording can keep showing an element the live page had already hidden. Query this property to see whether your app is affected.
  (2026-08-27)

## 1.421.2

### Patch Changes

- [#4653](https://github.com/PostHog/posthog-js/pull/4653) [`712223a`](https://github.com/PostHog/posthog-js/commit/712223a8ffb43dd28cc78059301ff607021bc6be) Thanks [@posthog](https://github.com/apps/posthog)! - Fix request timeouts never firing on pages where a browser extension makes `Error.prototype.name` non-writable
  (2026-08-27)

- [#4036](https://github.com/PostHog/posthog-js/pull/4036) [`718beee`](https://github.com/PostHog/posthog-js/commit/718beee86aa31026beef9af2c13b049e9b847721) Thanks [@emmayusufu](https://github.com/emmayusufu)! - Fix `logs.captureConsoleLogs` set in `init()` not enabling console autocapture, capture `console` calls made before the logs script loads, and drop captured console records when the user opts out
  (2026-08-27)

- [#4036](https://github.com/PostHog/posthog-js/pull/4036) [`718beee`](https://github.com/PostHog/posthog-js/commit/718beee86aa31026beef9af2c13b049e9b847721) Thanks [@emmayusufu](https://github.com/emmayusufu)! - Fix session replay and posthog-js leaving each other's `console` wrapper in the call path when either one stops
  (2026-08-27)
- Updated dependencies [[`718beee`](https://github.com/PostHog/posthog-js/commit/718beee86aa31026beef9af2c13b049e9b847721), [`712223a`](https://github.com/PostHog/posthog-js/commit/712223a8ffb43dd28cc78059301ff607021bc6be)]:
  - @posthog/core@1.49.0

## 1.421.1

### Patch Changes

- [#4657](https://github.com/PostHog/posthog-js/pull/4657) [`9c09bd4`](https://github.com/PostHog/posthog-js/commit/9c09bd4758c2b05734c07086aec7ca3c4f128476) Thanks [@marandaneto](https://github.com/marandaneto)! - Use the best available compression for browser feature flag requests, preferring gzip when supported.
  (2026-08-27)

- [#4520](https://github.com/PostHog/posthog-js/pull/4520) [`362d081`](https://github.com/PostHog/posthog-js/commit/362d0812d713b6ecb7e686db8f484f3416ab6584) Thanks [@veksa](https://github.com/veksa)! - Drop `sourcesContent` from the source maps published to npm. The maps themselves still ship, so downstream source-map chaining and the `//# sourceMappingURL` references are unaffected — only the copy of our TypeScript sources embedded in each map is gone, taking the package from 40.8 MB to 17.4 MB unpacked. CDN artifacts are built separately and keep their inlined sources.
  (2026-08-27)
- Updated dependencies [[`7902e44`](https://github.com/PostHog/posthog-js/commit/7902e445d0a66b93bd4c7febce04cdf8836ea86b), [`e899b1c`](https://github.com/PostHog/posthog-js/commit/e899b1cdc6fbe748b8adc59e3b6bebe24f3b0524)]:
  - @posthog/core@1.48.12

## 1.421.0

### Minor Changes

- [#4655](https://github.com/PostHog/posthog-js/pull/4655) [`4f80973`](https://github.com/PostHog/posthog-js/commit/4f80973b5fe6aa0e34f84d751e0511abac4f9d33) Thanks [@robbie-c](https://github.com/robbie-c)! - Add the `2026-08-30` config defaults. These defaults enable sanitized JSON-LD replay events.
  (2026-08-26)

### Patch Changes

- Updated dependencies [[`4f80973`](https://github.com/PostHog/posthog-js/commit/4f80973b5fe6aa0e34f84d751e0511abac4f9d33)]:
  - @posthog/types@1.407.0

## 1.420.0

### Minor Changes

- [#4640](https://github.com/PostHog/posthog-js/pull/4640) [`0d2cf49`](https://github.com/PostHog/posthog-js/commit/0d2cf4941d0e6306f51666305fbdaa8669a631d2) Thanks [@robbie-c](https://github.com/robbie-c)! - Add opt-in Schema.org JSON-LD capture to session replay through `session_recording.captureJsonLd`. When enabled, the recorder emits sanitized JSON-LD as custom replay events and excludes all script elements from replay snapshots.
  (2026-08-26)

### Patch Changes

- [#4635](https://github.com/PostHog/posthog-js/pull/4635) [`ab1383a`](https://github.com/PostHog/posthog-js/commit/ab1383a8471b003124161c5839c15debacbc1e28) Thanks [@robbie-c](https://github.com/robbie-c)! - Capture paste interactions with clipboard autocapture without collecting pasted text.
  (2026-08-26)

- [#4594](https://github.com/PostHog/posthog-js/pull/4594) [`1d88b4e`](https://github.com/PostHog/posthog-js/commit/1d88b4ec30637833bbd0b851843f33913b94b169) Thanks [@posthog](https://github.com/apps/posthog)! - Fix session replay playback ending when a recording contains a shadow host the browser refuses. The player now skips that one subtree instead of aborting the rebuild.
  (2026-08-26)
- Updated dependencies [[`ab1383a`](https://github.com/PostHog/posthog-js/commit/ab1383a8471b003124161c5839c15debacbc1e28), [`0d2cf49`](https://github.com/PostHog/posthog-js/commit/0d2cf4941d0e6306f51666305fbdaa8669a631d2)]:
  - @posthog/types@1.406.2

## 1.419.4

### Patch Changes

- [#4592](https://github.com/PostHog/posthog-js/pull/4592) [`ca540f9`](https://github.com/PostHog/posthog-js/commit/ca540f94f2c301f4ea8f5273a250ac2516292613) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add typed stable-name lookup for installed browser extensions and use it when independently loaded survey code resolves feature flags.
  (2026-08-25)

- [#4533](https://github.com/PostHog/posthog-js/pull/4533) [`53fcb2d`](https://github.com/PostHog/posthog-js/commit/53fcb2d34eac1e83afbfa810ab7b9e9f691d6ce6) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Fix console log autocapture silently failing when an older `posthog-js` core loads a newer logs bundle.
  (2026-08-25)

- [#4476](https://github.com/PostHog/posthog-js/pull/4476) [`ed4dd97`](https://github.com/PostHog/posthog-js/commit/ed4dd97d461f9dd871507c8b929ab38cae376181) Thanks [@posthog](https://github.com/apps/posthog)! - fix(browser): refresh configured feature flags when a hidden tab becomes visible

  Feature flags now own their automatic refresh timer and visibility listener.
  Hidden tabs reload due flags when they become visible. The existing five-minute
  default and `remote_config_refresh_interval_ms` behavior remain unchanged. (2026-08-25)

- Updated dependencies [[`53fcb2d`](https://github.com/PostHog/posthog-js/commit/53fcb2d34eac1e83afbfa810ab7b9e9f691d6ce6), [`ca540f9`](https://github.com/PostHog/posthog-js/commit/ca540f94f2c301f4ea8f5273a250ac2516292613), [`ed4dd97`](https://github.com/PostHog/posthog-js/commit/ed4dd97d461f9dd871507c8b929ab38cae376181)]:
  - @posthog/browser-common@0.6.0
  - @posthog/types@1.406.1

## 1.419.3

### Patch Changes

- [#4548](https://github.com/PostHog/posthog-js/pull/4548) [`fe933d8`](https://github.com/PostHog/posthog-js/commit/fe933d87f345d435d0e959f57163fe18eaa23794) Thanks [@posthog](https://github.com/apps/posthog)! - Fix surveys recording a response before the respondent finishes, and reordering questions for surveys that use branching, are prefilled, or are resumed

  An `initialResponses` prefill passed to `posthog.displaySurvey()` that neither completes the survey nor auto-advances a question no longer sends `survey sent`, and a partial event carries only the auto-advanced answers. (2026-08-25)

## 1.419.2

### Patch Changes

- [#4645](https://github.com/PostHog/posthog-js/pull/4645) [`cb7cc12`](https://github.com/PostHog/posthog-js/commit/cb7cc128d06913552bccd08c0b32f21df97537da) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Type declarations no longer import the `JSX` namespace from `react`, so they typecheck against `@types/react` back to the declared 16.8.0 floor. Component return types are now spelled `ReactElement<any, any>`, which is the definition of `JSX.Element` — the same type, so consuming code is unaffected.

  `JSX` only became an exported member of the `react` types module in `@types/react@18.2.6`, so projects on older React types previously saw `TS2305: Module '"react"' has no exported member 'JSX'` when checking these declarations with `skipLibCheck: false`. (2026-08-25)

## 1.419.1

### Patch Changes

- [#4638](https://github.com/PostHog/posthog-js/pull/4638) [`d166e54`](https://github.com/PostHog/posthog-js/commit/d166e54914a79f2e1b9c769aad8a2d26c8d0e329) Thanks [@github-actions](https://github.com/apps/github-actions)! - Declare `react` and `@types/react` as **optional** peer dependencies so the `posthog-js/react` entry point can resolve React on strict `node_modules` layouts — pnpm and bun isolated linkers backed by a global store, where the package is installed outside the project tree and Node's directory walk never reaches the app's React.

  Projects that do not import `posthog-js/react` are unaffected: the peers are optional, so npm, pnpm, yarn, and bun install them only when React is already present and emit no unmet-peer warnings. (2026-08-25)

## 1.419.0

### Minor Changes

- [#4598](https://github.com/PostHog/posthog-js/pull/4598) [`334159b`](https://github.com/PostHog/posthog-js/commit/334159bfd70cf78412d902b27bf27ae4107ecf91) Thanks [@posthog](https://github.com/apps/posthog)! - Web vitals now capture attribution by default for INP and LCP, so a slow interaction or paint arrives with the target element and phase breakdown that make it diagnosable. CLS stays without attribution by default, because its attribution holds detached DOM nodes and can leak memory in single-page apps. Set `capture_performance.web_vitals_attribution` to `false` to opt out, `true` for every metric, or an array to name the metrics. The captured metric also drops the empty `entries` array and bounds attribution to a small set of useful fields, and the attributed INP observer no longer collects the `processedEventEntries` we never read.
  (2026-08-25)

### Patch Changes

- Updated dependencies [[`334159b`](https://github.com/PostHog/posthog-js/commit/334159bfd70cf78412d902b27bf27ae4107ecf91)]:
  - @posthog/types@1.406.0

## 1.418.17

### Patch Changes

- [#4612](https://github.com/PostHog/posthog-js/pull/4612) [`e8a2c2a`](https://github.com/PostHog/posthog-js/commit/e8a2c2af92d8c6f74744e4ec11a1d7f13a35188e) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent session recordings from emitting failed CSSOM changes and fix shadow DOM, cross-origin iframe, blocked and unsupported canvas, and deep DOM serialization edge cases.
  (2026-08-25)

- [#4611](https://github.com/PostHog/posthog-js/pull/4611) [`d4eee8f`](https://github.com/PostHog/posthog-js/commit/d4eee8fe12de2caab4e91d6a0ada25ee6b822e12) Thanks [@marandaneto](https://github.com/marandaneto)! - Share survey property matching between the browser and React Native SDKs while preserving their existing missing-value behavior.
  (2026-08-25)
- Updated dependencies [[`930de19`](https://github.com/PostHog/posthog-js/commit/930de1960872cb73d85bbeb71d8d5159d1740c74), [`d4eee8f`](https://github.com/PostHog/posthog-js/commit/d4eee8fe12de2caab4e91d6a0ada25ee6b822e12)]:
  - @posthog/core@1.48.11
  - @posthog/browser-common@0.5.2

## 1.418.16

### Patch Changes

- [#4607](https://github.com/PostHog/posthog-js/pull/4607) [`7ec4f0d`](https://github.com/PostHog/posthog-js/commit/7ec4f0dd2575aee0a5b664ccad0c59e9fac9c89e) Thanks [@posthog](https://github.com/apps/posthog)! - Drop exceptions thrown by user scripts the browser injects into every page (Firefox for iOS, Chrome for iOS) instead of reporting them as the page's own errors. Set `error_tracking.captureExtensionExceptions: true` to keep capturing them.
  (2026-08-24)
- Updated dependencies [[`7ec4f0d`](https://github.com/PostHog/posthog-js/commit/7ec4f0dd2575aee0a5b664ccad0c59e9fac9c89e)]:
  - @posthog/types@1.405.3

## 1.418.15

### Patch Changes

- [#4532](https://github.com/PostHog/posthog-js/pull/4532) [`60ee0ac`](https://github.com/PostHog/posthog-js/commit/60ee0ac04c3c08a467717464b4936d74e7d1532e) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Migrate surveys to the shared browser extension lifecycle.
  (2026-08-24)
- Updated dependencies [[`60ee0ac`](https://github.com/PostHog/posthog-js/commit/60ee0ac04c3c08a467717464b4936d74e7d1532e)]:
  - @posthog/browser-common@0.5.1

## 1.418.14

### Patch Changes

- [#4513](https://github.com/PostHog/posthog-js/pull/4513) [`cb7e4a6`](https://github.com/PostHog/posthog-js/commit/cb7e4a6750f0abffe02f2e89db3ec7ef5538b4fa) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Migrate browser autocapture to the shared extension lifecycle.
  (2026-08-24)

- [#4623](https://github.com/PostHog/posthog-js/pull/4623) [`be299df`](https://github.com/PostHog/posthog-js/commit/be299dff71d2cf0c955efff1ca0b9cadc3b64713) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix logs and metrics batches being dropped instead of retried after HTTP 408
  (2026-08-24)
- Updated dependencies [[`be299df`](https://github.com/PostHog/posthog-js/commit/be299dff71d2cf0c955efff1ca0b9cadc3b64713)]:
  - @posthog/core@1.48.10

## 1.418.13

### Patch Changes

- [#4418](https://github.com/PostHog/posthog-js/pull/4418) [`be2161d`](https://github.com/PostHog/posthog-js/commit/be2161d68946b30d27d7a0a5c2cb5671b04d5ac0) Thanks [@posthog](https://github.com/apps/posthog)! - feat: add granular automatic pageview options for SPA navigation

  `capture_pageview` now accepts an object with `path`, `search`, and `hash` options. Each selected URL component triggers a `$pageview` when it changes, including direct hash changes used by hash-based routers. The existing `'history_change'` option continues to capture pathname changes. (2026-08-24)

- Updated dependencies [[`be2161d`](https://github.com/PostHog/posthog-js/commit/be2161d68946b30d27d7a0a5c2cb5671b04d5ac0)]:
  - @posthog/types@1.405.2

## 1.418.12

### Patch Changes

- [#4501](https://github.com/PostHog/posthog-js/pull/4501) [`9e853c1`](https://github.com/PostHog/posthog-js/commit/9e853c11f6a97197667caeeb11849dff776c986c) Thanks [@posthog](https://github.com/apps/posthog)! - Session replay: fixed a stale element left rendered in the player when a mutation re-added a node id with changed attributes. Affects both `useVirtualDom` modes.
  (2026-08-24)

## 1.418.11

### Patch Changes

- [#4603](https://github.com/PostHog/posthog-js/pull/4603) [`ca030a6`](https://github.com/PostHog/posthog-js/commit/ca030a66bacd0f084845838e19c0f0b18d54e468) Thanks [@martinfrancois](https://github.com/martinfrancois)! - Stop adding PostHog's optional feature scripts, such as the session replay recorder and exception autocapture, to the page more than once. Sites that proxy PostHog through their own domain, by setting `api_host` to a path like `/ingest` rather than a full URL, ended up with the same `<script>` tag three or four times: the check meant to spot the duplicate compared the browser's resolved absolute URL against the relative one, so it never matched. The network tab showed a single request either way, because the browser served the repeats from its cache, which is why this was easy to miss. Nothing measurable got slower as a result, so this is a correctness fix rather than a speed one.
  (2026-08-24)

- [#4453](https://github.com/PostHog/posthog-js/pull/4453) [`325870a`](https://github.com/PostHog/posthog-js/commit/325870a3b6473b1dd302fa66b9a98a02287eb825) Thanks [@posthog](https://github.com/apps/posthog)! - When session replay is waiting on a trigger, debug mode now names the conditions that haven't matched yet (for example `buffering: URL condition not matched`, or the named trigger group whose condition is pending) instead of only reporting `buffering`. Enable it with `posthog.debug()`. Logged once per change, not once per flush.
  (2026-08-24)

## 1.418.10

### Patch Changes

- [#4451](https://github.com/PostHog/posthog-js/pull/4451) [`e1d993c`](https://github.com/PostHog/posthog-js/commit/e1d993c6ffa38b7fc8d622148ae0479fbdf1e210) Thanks [@posthog](https://github.com/apps/posthog)! - Guard the replayer's hover handling against non-element and detached hover targets, which previously threw an unhandled `TypeError` (`querySelectorAll` on a node without that method) and stopped session recording playback mid-stream.
  (2026-08-21)

- [#4557](https://github.com/PostHog/posthog-js/pull/4557) [`4451274`](https://github.com/PostHog/posthog-js/commit/4451274d10bfac8236a6e2f7d846ff71030513e4) Thanks [@posthog](https://github.com/apps/posthog)! - Keep replay playback running when a recording adopts constructed stylesheets across a document swap. A constructed stylesheet can only be adopted by the document that created it, so a sheet held over a swap is rejected and the error previously stopped the player. Adoption now falls back to whatever is already applied.
  (2026-08-21)

## 1.418.9

### Patch Changes

- [#4588](https://github.com/PostHog/posthog-js/pull/4588) [`c8df61c`](https://github.com/PostHog/posthog-js/commit/c8df61cf792d0835db57822fcd4a3efe1ea21c50) Thanks [@clr182](https://github.com/clr182)! - fix(replay): attribute the backdated sessionIdle marker to the session that went idle, so a rotation-born session's recording no longer starts hours before its first snapshot
  (2026-08-21)

## 1.418.8

### Patch Changes

- [#4583](https://github.com/PostHog/posthog-js/pull/4583) [`6322f09`](https://github.com/PostHog/posthog-js/commit/6322f09922270e9d1562bacf0e602e76d238d395) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix logs and metrics being silently dropped when an attribute holds a very large integer, a function, a symbol, a sparse array, or a truncated emoji.
  Cap log and metric attributes at 20 levels of nesting, 1,000 entries per object and 10,000 values in total, marking anything beyond as `[Truncated]`.
  Type `OtlpAnyValue.intValue` as `string | number` — code reading that field must handle both. (2026-08-21)
- Updated dependencies [[`6322f09`](https://github.com/PostHog/posthog-js/commit/6322f09922270e9d1562bacf0e602e76d238d395)]:
  - @posthog/core@1.48.7
  - @posthog/types@1.405.1

## 1.418.7

### Patch Changes

- [#4459](https://github.com/PostHog/posthog-js/pull/4459) [`caed377`](https://github.com/PostHog/posthog-js/commit/caed377b3827c365fcb4bc9a093ec811030a7356) Thanks [@posthog](https://github.com/apps/posthog)! - fix(browser): stop the `$posthog_cookieless` sentinel from leaking into `identify()` and real events. A tab that missed a cross-tab consent flip could emit the sentinel as a durable distinct_id — merging distinct real users into a single person. It now adopts the identity persisted by the tab that handled consent, falling back to a fresh anonymous device id when persistence is not shared.
  (2026-08-21)

- [#4567](https://github.com/PostHog/posthog-js/pull/4567) [`5bd2c8d`](https://github.com/PostHog/posthog-js/commit/5bd2c8d0f30ecdd2fa14f0f05b3d43ef4e6b8d41) Thanks [@github-actions](https://github.com/apps/github-actions)! - Render React component stacks as linked exception causes so error tracking identifies the crashing component.
  (2026-08-21)

## 1.418.6

### Patch Changes

- [#4578](https://github.com/PostHog/posthog-js/pull/4578) [`bae46bf`](https://github.com/PostHog/posthog-js/commit/bae46bfd11f73d3e62a6d0733144c180df354916) Thanks [@marandaneto](https://github.com/marandaneto)! - Drop events when a before-send hook throws instead of sending the unmodified event.
  (2026-08-20)

- [#4582](https://github.com/PostHog/posthog-js/pull/4582) [`aef2f49`](https://github.com/PostHog/posthog-js/commit/aef2f493cc8d834780f6b670e15e909e6363c259) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Stop building a stack frame for a `window.onerror` report that carries no code position, such as the `ResizeObserver` loop warning. The frame named the document URL rather than a script, so no source map could resolve it. These exceptions now arrive with no stack trace.
  (2026-08-20)
- Updated dependencies [[`bae46bf`](https://github.com/PostHog/posthog-js/commit/bae46bfd11f73d3e62a6d0733144c180df354916), [`aef2f49`](https://github.com/PostHog/posthog-js/commit/aef2f493cc8d834780f6b670e15e909e6363c259)]:
  - @posthog/core@1.48.6

## 1.418.5

### Patch Changes

- [#4572](https://github.com/PostHog/posthog-js/pull/4572) [`9701637`](https://github.com/PostHog/posthog-js/commit/9701637b359859f69d8c876838241ed90ccbfa99) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Stop counting Chromium `<anonymous>` stack frames (extension-injected, devtools or string-evaluated code) as in-app code.
  (2026-08-19)
- Updated dependencies [[`9701637`](https://github.com/PostHog/posthog-js/commit/9701637b359859f69d8c876838241ed90ccbfa99)]:
  - @posthog/core@1.48.5

## 1.418.4

### Patch Changes

- [#4309](https://github.com/PostHog/posthog-js/pull/4309) [`b564d61`](https://github.com/PostHog/posthog-js/commit/b564d619fe97682413edfded287c2c2ffe446dbd) Thanks [@posthog](https://github.com/apps/posthog)! - Fix session recording in the full browser bundles. `array.full.js` and `module.full.es.js` only inlined rrweb, so they still fetched the recorder script at runtime - the request the full bundles exist to avoid. They now inline the whole recorder. Also flags the session with `$sdk_debug_recording_script_not_loaded` when the recorder script fails to load, so a blocked recorder is visible in analytics rather than only in the console.
  (2026-08-19)

## 1.418.3

### Patch Changes

- [#4558](https://github.com/PostHog/posthog-js/pull/4558) [`3f9ba71`](https://github.com/PostHog/posthog-js/commit/3f9ba71c50aa106e82d54f2e8f176fde9a4d54a2) Thanks [@posthog](https://github.com/apps/posthog)! - Fall back to the synthetic exception stack when a captured `Error` has no stack, so frameless failures (such as a Firefox network `fetch` `TypeError`) keep their call-site frames and group per call site instead of merging into one issue.
  (2026-08-19)
- Updated dependencies [[`3f9ba71`](https://github.com/PostHog/posthog-js/commit/3f9ba71c50aa106e82d54f2e8f176fde9a4d54a2)]:
  - @posthog/core@1.48.4

## 1.418.2

### Patch Changes

- [#4555](https://github.com/PostHog/posthog-js/pull/4555) [`3e0edff`](https://github.com/PostHog/posthog-js/commit/3e0edff32a6a6285876026fae35a402d7faef004) Thanks [@HaynesPostHog](https://github.com/HaynesPostHog)! - Fix a Chrome renderer crash (grey "Aw, Snap" tab, "Error code: 5") that could still occur when closing an in-app survey on a heavy page such as a large dashboard.

  Closing a survey animated the fade-out with `document.startViewTransition`, which snapshots the entire page viewport. The survey applied no `view-transition-name` scoping, so on a heavy host page capturing that whole-page snapshot could exhaust renderer memory and crash the tab. A previous fix addressed a related crash (a snapshot pointing at a removed node) but left the document-level transition — and its whole-page snapshot cost — in place.

  The survey renders in an isolated shadow root, so it never needed a document-level transition. The close now fades the popup out with a plain CSS opacity transition scoped to the survey's own container, then unmounts it once the fade has run. No whole-page snapshot, no crash, same fade-out UX. (2026-08-19)

## 1.418.1

### Patch Changes

- [#4549](https://github.com/PostHog/posthog-js/pull/4549) [`0599fe0`](https://github.com/PostHog/posthog-js/commit/0599fe051e86a1df76f34952a650fb004ade0479) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Recognise Firefox and Safari extension frames when filtering extension exceptions, and stop counting Safari's masked `webkit-masked-url://` frames as in-app code.
  (2026-08-18)
- Updated dependencies [[`0599fe0`](https://github.com/PostHog/posthog-js/commit/0599fe051e86a1df76f34952a650fb004ade0479)]:
  - @posthog/core@1.48.3

## 1.418.0

### Minor Changes

- [#4496](https://github.com/PostHog/posthog-js/pull/4496) [`1ade666`](https://github.com/PostHog/posthog-js/commit/1ade6663991eeff176b3127181195f1e0012241b) Thanks [@marandaneto](https://github.com/marandaneto)! - Add `cookieWinsOnConflict` to keep shared cross-subdomain identity and session state ahead of stale per-origin localStorage, deprecate `__preview_cookie_wins_on_conflict`, and enable the new behavior for the `2026-08-29` defaults.
  (2026-08-18)

### Patch Changes

- Updated dependencies [[`1ade666`](https://github.com/PostHog/posthog-js/commit/1ade6663991eeff176b3127181195f1e0012241b)]:
  - @posthog/types@1.405.0

## 1.417.4

### Patch Changes

- [#4509](https://github.com/PostHog/posthog-js/pull/4509) [`8d74821`](https://github.com/PostHog/posthog-js/commit/8d74821112fae5e23fb86e4f457cfda03aac10df) Thanks [@ksvat](https://github.com/ksvat)! - Take a full snapshot when session recording wakes from idle if DOM mutations were dropped while idle, so replay no longer shows duplicated or overlapping DOM after an idle period.
  (2026-08-17)

## 1.417.3

### Patch Changes

- [#4540](https://github.com/PostHog/posthog-js/pull/4540) [`ce8fc13`](https://github.com/PostHog/posthog-js/commit/ce8fc133346d373927a68e7e20073d947699358b) Thanks [@marandaneto](https://github.com/marandaneto)! - Restore exception autocapture compatibility for posthog-js clients through version 1.141.0.
  (2026-08-17)

## 1.417.2

### Patch Changes

- [#4413](https://github.com/PostHog/posthog-js/pull/4413) [`7b61aa4`](https://github.com/PostHog/posthog-js/commit/7b61aa45cda28e3a4facfa179d7d3146ff3a81a4) Thanks [@posthog](https://github.com/apps/posthog)! - Fix error tracking coercion reporting the wrong exception type for non-`Error` objects (e.g. `TypeError`, `ReferenceError`) that are thrown by browser extensions or other cross-realm code. Previously these always reported as type `Error`, burying the real type in the message string. Also fixed a local `isError` helper shadowing the more robust cross-realm-aware implementation, which caused some errors thrown from iframes or extension isolated worlds to be misclassified.
  (2026-08-17)
- Updated dependencies [[`7b61aa4`](https://github.com/PostHog/posthog-js/commit/7b61aa45cda28e3a4facfa179d7d3146ff3a81a4)]:
  - @posthog/core@1.48.2

## 1.417.1

### Patch Changes

- [#4521](https://github.com/PostHog/posthog-js/pull/4521) [`0a0206f`](https://github.com/PostHog/posthog-js/commit/0a0206f907f4b58dc28f36aa1fc441b55c489faf) Thanks [@marandaneto](https://github.com/marandaneto)! - Normalize capture timestamp overrides to equivalent UTC ISO strings in the browser and Node.js SDKs and shared core.
  (2026-08-14)

- [#4523](https://github.com/PostHog/posthog-js/pull/4523) [`6230b5b`](https://github.com/PostHog/posthog-js/commit/6230b5b0774f6f4da0e586f13f589ac3bc7579b8) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent swallowed rrweb observer initialization errors from breaking session replay teardown and subsequent recorder restarts.
  (2026-08-14)

- [#4503](https://github.com/PostHog/posthog-js/pull/4503) [`eb05237`](https://github.com/PostHog/posthog-js/commit/eb0523729c4f989663a38d3ce9d0e61d4f262ee1) Thanks [@pauldambra](https://github.com/pauldambra)! - fix(dead-clicks): treat visibility and focus changes as liveness signals, not dead-click evidence

  The dead-click detector treated a `visibilitychange` as evidence a click was dead: it measured `Math.abs(clickTimestamp - lastVisibilityChange)` and, once that exceeded the threshold, timed the click out as dead. Because it only recorded the tab becoming visible, any click in a session where the tab had ever been backgrounded (median gap ~1 minute) was flagged.

  A visibility or focus change near a click is the opposite — a sign the click did something (it woke/focused the tab, opened a new tab, or opened a new window/popup) — so these signals now only ever _suppress_ a dead click, never cause one:
  - Visibility changes are recorded in both directions (a click that opens a new tab sends the current tab to `hidden`), and a window `focus`/`blur` observer is added, since a click that opens a new window/popup may leave the tab visible and only surface as the current window losing focus.
  - A click within a wake-up/interaction window (1s, wide enough for a real "tab back, then click" gesture) of any such change is suppressed.
  - The visibility signal no longer feeds the dead-marking path at all. `$dead_click_visibility_changed_timeout` stays in the payload (always false) for shape compatibility, and a new `$dead_click_focus_changed_delay_ms` is emitted for observability.
  - Visibility/focus changes are now recorded onto each queued candidate the instant they fire (like scroll), instead of being read from a single shared timestamp when the click is checked ~1s later. A click that hides or blurs the tab (opening a new tab/window) suspends that check while the tab is backgrounded; by the time it resumes the tab has usually returned, and the shared timestamp would have been overwritten by that later transition — losing the click-correlated one and wrongly flagging the click dead. Stamping the candidate as the event fires makes delayed hide→show and blur→focus sequences suppress correctly. (2026-08-14)

- Updated dependencies [[`0a0206f`](https://github.com/PostHog/posthog-js/commit/0a0206f907f4b58dc28f36aa1fc441b55c489faf), [`eb05237`](https://github.com/PostHog/posthog-js/commit/eb0523729c4f989663a38d3ce9d0e61d4f262ee1)]:
  - @posthog/core@1.48.1
  - @posthog/types@1.404.1

## 1.417.0

### Minor Changes

- [#4485](https://github.com/PostHog/posthog-js/pull/4485) [`8bc63c3`](https://github.com/PostHog/posthog-js/commit/8bc63c368e46d0f392a45712d2a72f9f97fcbd3e) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Default external dependency loading to versioned asset paths with automatic fallback to legacy paths, and add a `strict_script_versioning: 'fallback'` mode.
  (2026-08-13)

### Patch Changes

- Updated dependencies [[`8bc63c3`](https://github.com/PostHog/posthog-js/commit/8bc63c368e46d0f392a45712d2a72f9f97fcbd3e)]:
  - @posthog/types@1.404.0

## 1.416.1

### Patch Changes

- [#4443](https://github.com/PostHog/posthog-js/pull/4443) [`b2c6830`](https://github.com/PostHog/posthog-js/commit/b2c683051fae7da40be872666a3e8cadf958f804) Thanks [@arnohillen](https://github.com/arnohillen)! - Harden the session replay stylesheet inlining budget (`inlineStylesheetBudgetRules`):
  - The default budget (10,000 rules) moves from the recorder chunk into posthog-js session recording options, so npm-pinned or cached bundles keep their configured override (including `0` to disable) and direct `rrweb.record()` consumers keep unbounded inlining unless they opt in.
  - Deferred inlining is bounded inside a sheet: a resumable cursor stringifies 200 rules per idle slice and emits a sheet's `_cssText` atomically, so monolithic sheets no longer produce one long task and partial CSS never reaches the wire.
  - Deferred sheets are flushed synchronously when recording stops and on `pagehide`; residual failure modes are counted via `$sdk_debug_replay_deferred_stylesheets_failed` / `_abandoned`.
  - CSSOM-only styles (`insertRule` output, `adoptedStyleSheets`) no longer charge the budget, since deferring `<link>` sheets buys those pages nothing.
  - Telemetry fixes: full-snapshot duration wraps the whole synchronous task, deferred counts are cumulative per session, new gauges cover non-deferrable rules and idle stringification cost, and duration samples straddling tab suspension are discarded (`$sdk_debug_replay_discarded_duration_samples`). (2026-08-13)

- Updated dependencies [[`c9086de`](https://github.com/PostHog/posthog-js/commit/c9086de42e1c7f102b6cca318c875bdf030d630f), [`b2c6830`](https://github.com/PostHog/posthog-js/commit/b2c683051fae7da40be872666a3e8cadf958f804)]:
  - @posthog/core@1.48.0
  - @posthog/types@1.403.1

## 1.416.0

### Minor Changes

- [#4495](https://github.com/PostHog/posthog-js/pull/4495) [`e4b9947`](https://github.com/PostHog/posthog-js/commit/e4b9947c5fa197624133832ba13eba223ce6ab06) Thanks [@marandaneto](https://github.com/marandaneto)! - feat(browser): add `rewriteRequestPath` to customize API, feature flag, and asset paths for reverse proxies
  (2026-08-12)

- [#4493](https://github.com/PostHog/posthog-js/pull/4493) [`e34ebf9`](https://github.com/PostHog/posthog-js/commit/e34ebf996bf1f19857335df20de249955e9d3466) Thanks [@marandaneto](https://github.com/marandaneto)! - Add reset options for applying bootstrapped identity, feature flag, and session values after `posthog.reset()` while preserving the legacy boolean argument.
  (2026-08-12)

### Patch Changes

- Updated dependencies [[`e4b9947`](https://github.com/PostHog/posthog-js/commit/e4b9947c5fa197624133832ba13eba223ce6ab06), [`e34ebf9`](https://github.com/PostHog/posthog-js/commit/e34ebf996bf1f19857335df20de249955e9d3466)]:
  - @posthog/types@1.403.0

## 1.415.7

### Patch Changes

- [#4318](https://github.com/PostHog/posthog-js/pull/4318) [`847d963`](https://github.com/PostHog/posthog-js/commit/847d9639de3191baec3c52f5e33179a2fcbd5139) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Migrate browser feature flags to the shared extension lifecycle while preserving the public feature flag facade, persistence compatibility, request behavior, and event enrichment.
  (2026-08-12)

## 1.415.6

### Patch Changes

- [#4500](https://github.com/PostHog/posthog-js/pull/4500) [`d773405`](https://github.com/PostHog/posthog-js/commit/d77340520e3ef4d3f105cf4af248aafd50e2e536) Thanks [@ksvat](https://github.com/ksvat)! - Fix session recording starting from arbitrarily old persisted configs.

  Recording configs persisted by SDK versions before 1.347.2 carry no `cache_timestamp`. The core freshness check treated these undated configs as always fresh, so the recorder started immediately under their settings. A device whose stored config predated a customer's config change kept recording under the old triggers, sample rate, and masking settings indefinitely.

  The core now treats undated persisted configs as stale. Recording waits for a fresh remote config before it starts, the same path every dated config older than one hour already takes. The lazy recorder bundle is unchanged: it still accepts undated configs, because old cores that load the latest bundle cannot recover from a rejected config (INC-749). (2026-08-11)

## 1.415.5

### Patch Changes

- [#4497](https://github.com/PostHog/posthog-js/pull/4497) [`d62e42e`](https://github.com/PostHog/posthog-js/commit/d62e42e64330788191558511adc7dae97a038813) Thanks [@hpouillot](https://github.com/hpouillot)! - Fix a Chrome renderer crash (grey "Aw, Snap" tab) that could occur when closing an in-app survey.

  The survey close path wrapped the survey container's DOM removal in `document.startViewTransition`. Removing the element inside the transition callback left the captured snapshot pointing at a removed node, which on heavy SPAs triggered a Chromium renderer crash and took down the whole tab.

  The close path now only animates a fade-out inside the transition and lets React tear the container down once the transition settles. It also guards against overlapping transitions (a second close while one is animating) and always settles the popup state if the transition is skipped or interrupted, so the survey can never be left visible with a stale reference. (2026-08-11)

## 1.415.4

### Patch Changes

- [#4494](https://github.com/PostHog/posthog-js/pull/4494) [`deb6bb0`](https://github.com/PostHog/posthog-js/commit/deb6bb0cb7c8984262707addbb4bdc8cb4ee5825) Thanks [@marandaneto](https://github.com/marandaneto)! - fix(types): accept current and legacy Segment Analytics SDK types in the Segment integration config
  (2026-08-11)
- Updated dependencies [[`deb6bb0`](https://github.com/PostHog/posthog-js/commit/deb6bb0cb7c8984262707addbb4bdc8cb4ee5825)]:
  - @posthog/types@1.402.3

## 1.415.3

### Patch Changes

- [#4488](https://github.com/PostHog/posthog-js/pull/4488) [`23db844`](https://github.com/PostHog/posthog-js/commit/23db8444c94d3424739b6ff5439c6068c2e68088) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix(replay): never ship a buffer swapped in by a re-entrant session rotation mid-flush
  (2026-08-11)

- [#4474](https://github.com/PostHog/posthog-js/pull/4474) [`e06bf52`](https://github.com/PostHog/posthog-js/commit/e06bf52590664882b27dc2d7bbad613f4ccd6422) Thanks [@dependabot](https://github.com/apps/dependabot)! - dependencies updates: - Updated dependency [`dompurify@^3.4.13` ↗︎](https://www.npmjs.com/package/dompurify/v/3.4.13) (from `^3.4.12`, in `dependencies`) (2026-08-11)

- [#4435](https://github.com/PostHog/posthog-js/pull/4435) [`1cbbe6a`](https://github.com/PostHog/posthog-js/commit/1cbbe6aabe13e4dca32aea6eb567a00f05ca7d7b) Thanks [@arnohillen](https://github.com/arnohillen)! - fix(replay): stop dropping adopted stylesheets that arrive before the host's shadow root is attached. When the recorder's full snapshot races a web component's hydration, the AdoptedStyleSheet event can be recorded before the mutation that attaches the host's shadow root. The replayer silently dropped those styles for the rest of the page view, so components styled via `shadowRoot.adoptedStyleSheets` (Stencil, Lit) rendered completely unstyled. The replayer now constructs the stylesheet even when the shadow root does not exist yet and keeps retrying adoption until it is attached.
  (2026-08-11)

## 1.415.2

### Patch Changes

- [#4316](https://github.com/PostHog/posthog-js/pull/4316) [`f999394`](https://github.com/PostHog/posthog-js/commit/f9993947c7436672f5daf2a2a284fa1c9771f602) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Support removing multiple persisted properties in one operation.
  (2026-08-11)
- Updated dependencies [[`f999394`](https://github.com/PostHog/posthog-js/commit/f9993947c7436672f5daf2a2a284fa1c9771f602)]:
  - @posthog/browser-common@0.5.0

## 1.415.1

### Patch Changes

- [#4477](https://github.com/PostHog/posthog-js/pull/4477) [`6f9adf8`](https://github.com/PostHog/posthog-js/commit/6f9adf80fc6ce83ec88d1285707a078710355d2a) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix(replay): don't open a recording that holds only idle lifecycle markers
  (2026-08-10)

## 1.415.0

### Minor Changes

- [#4436](https://github.com/PostHog/posthog-js/pull/4436) [`80f15a3`](https://github.com/PostHog/posthog-js/commit/80f15a386621514c43f19e99ee4e3f702e4d369d) Thanks [@jakesciotto](https://github.com/jakesciotto)! - feat(surveys): optional intro screen shown before the first question

  Surveys can now display an intro screen before question 1, configured via the new
  `displayIntroScreen`, `introScreenHeader`, `introScreenDescription`,
  `introScreenDescriptionContentType`, and `introScreenButtonText` appearance fields.
  The intro is dismissed with a button and records no response, does not affect
  completion or partial-response metrics, does not re-fire "survey shown", and is
  skipped when a survey is resumed with answers in progress. Intro copy is
  translatable like the thank-you message. `renderSurveysPreview` accepts
  `previewPageIndex: -1` (exported as `INTRO_SCREEN_PREVIEW_INDEX`) to preview the
  intro screen. (2026-08-10)

### Patch Changes

- Updated dependencies [[`80f15a3`](https://github.com/PostHog/posthog-js/commit/80f15a386621514c43f19e99ee4e3f702e4d369d)]:
  - @posthog/core@1.47.0

## 1.414.0

### Minor Changes

- [#4330](https://github.com/PostHog/posthog-js/pull/4330) [`5bd8b83`](https://github.com/PostHog/posthog-js/commit/5bd8b83fcffcdeccd3f029afd03a7fa5854591d7) Thanks [@darkopia](https://github.com/darkopia)! - Add `posthog.conversations.getUnavailableReason()` to expose why the conversations API is unavailable (bundle blocked/failed to load, disabled in project, remote config pending/failed, still initializing, …) instead of collapsing every case into `isAvailable() === false`. Lets callers that fall back to another channel record the specific cause. `ConversationsUnavailableReason` is exported from the package entry points, so consumers can name the type.
  (2026-08-07)

## 1.413.3

### Patch Changes

- [#4414](https://github.com/PostHog/posthog-js/pull/4414) [`1b88c2f`](https://github.com/PostHog/posthog-js/commit/1b88c2fed8f5e634eb86041b96d8b97e2802b9d8) Thanks [@marandaneto](https://github.com/marandaneto)! - Clear properties registered for a session when the PostHog session rotates.
  (2026-08-06)

- [#4374](https://github.com/PostHog/posthog-js/pull/4374) [`b39b577`](https://github.com/PostHog/posthog-js/commit/b39b577071beb09cfaba21a3e1477f218d75bb1a) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Persist in-place object and array mutations when properties are re-registered.
  (2026-08-06)

- [#4434](https://github.com/PostHog/posthog-js/pull/4434) [`75fb719`](https://github.com/PostHog/posthog-js/commit/75fb719bafd4eeb22ed41e10958d32a388c9883e) Thanks [@arnohillen](https://github.com/arnohillen)! - Make the session replay attribute masking options mutually exclusive: when both `maskAllElementAttributes` and `maskAttributeFn` are set, the coarse option wins and the callback is ignored (with a console warning), so a callback can no longer accidentally unmask what `maskAllElementAttributes` hides.
  (2026-08-06)
- Updated dependencies [[`64ba193`](https://github.com/PostHog/posthog-js/commit/64ba19370e4a974596712296c8a7f80ddbcc13b1), [`75fb719`](https://github.com/PostHog/posthog-js/commit/75fb719bafd4eeb22ed41e10958d32a388c9883e)]:
  - @posthog/core@1.46.9
  - @posthog/types@1.402.2

## 1.413.2

### Patch Changes

- [#4425](https://github.com/PostHog/posthog-js/pull/4425) [`ee7fab0`](https://github.com/PostHog/posthog-js/commit/ee7fab03198fd6b2c21303e9e0274c92452903ab) Thanks [@posthog](https://github.com/apps/posthog)! - Fix a benign network failure (e.g. `TypeError: Failed to fetch`) in the async native-gzip request path surfacing as an unhandled promise rejection, which exception autocapture would otherwise pick up
  (2026-08-05)

## 1.413.1

### Patch Changes

- [#4390](https://github.com/PostHog/posthog-js/pull/4390) [`1160403`](https://github.com/PostHog/posthog-js/commit/11604031ef1ed3f816ab4bc59cb72b6e09f046d8) Thanks [@posthog](https://github.com/apps/posthog)! - Contain and log recorder-owned callback failures while preserving exceptions from patched native host APIs. Keep recording mutations from adopted cross-realm nodes.
  (2026-08-05)

- [#4286](https://github.com/PostHog/posthog-js/pull/4286) [`d108d66`](https://github.com/PostHog/posthog-js/commit/d108d668d1fcae8fdc5834dd50230e5814f8023f) Thanks [@posthog](https://github.com/apps/posthog)! - fix(replay): preserve privacy masking for initial network metadata

  Initial navigation and performance-timing entries are now passed through `maskCapturedNetworkRequestFn`, including when they have no method. URL rewrites are respected. When the callback returns nullish for an initial entry, replay-required timing metadata is retained without its URL, headers, or body so method-gated callbacks do not drop the metadata or expose deliberately filtered customer data. Derived server-timing entries are also suppressed when this strict fallback is used. Enforced PostHog filtering and payload cleaning still run first. (2026-08-05)

- Updated dependencies [[`d108d66`](https://github.com/PostHog/posthog-js/commit/d108d668d1fcae8fdc5834dd50230e5814f8023f)]:
  - @posthog/types@1.402.1

## 1.413.0

### Minor Changes

- [#4376](https://github.com/PostHog/posthog-js/pull/4376) [`2da12b8`](https://github.com/PostHog/posthog-js/commit/2da12b8cbe7c3fa2354bfc157a4db927ef5a3ac1) Thanks [@posthog](https://github.com/apps/posthog)! - Add attribute-level masking to session replay: `maskAttributeFn` provides per-attribute control over the final serialized value, while `maskAllElementAttributes` masks all source DOM string attributes (including rendering attributes and synthesized form values) at the cost of replay fidelity.
  (2026-08-05)

### Patch Changes

- [#4376](https://github.com/PostHog/posthog-js/pull/4376) [`2da12b8`](https://github.com/PostHog/posthog-js/commit/2da12b8cbe7c3fa2354bfc157a4db927ef5a3ac1) Thanks [@posthog](https://github.com/apps/posthog)! - fix(replay): discard held interaction-less recordings when a background document unloads without ever becoming visible
  (2026-08-05)
- Updated dependencies [[`2da12b8`](https://github.com/PostHog/posthog-js/commit/2da12b8cbe7c3fa2354bfc157a4db927ef5a3ac1)]:
  - @posthog/types@1.402.0
  - @posthog/browser-common@0.4.0

## 1.412.2

### Patch Changes

- [#4417](https://github.com/PostHog/posthog-js/pull/4417) [`3acadfe`](https://github.com/PostHog/posthog-js/commit/3acadfeb7ea238b92241eca11b437086fd184c4f) Thanks [@marandaneto](https://github.com/marandaneto)! - fix(replay): discard held interaction-less recordings when a background document unloads without ever becoming visible
  (2026-08-05)

## 1.412.1

### Patch Changes

- [#4404](https://github.com/PostHog/posthog-js/pull/4404) [`a348fb3`](https://github.com/PostHog/posthog-js/commit/a348fb3c3fb53f104b5f50d6c7f3e32258451958) Thanks [@dependabot](https://github.com/apps/dependabot)! - Update PostCSS to include upstream security fixes.
  (2026-08-05)

## 1.412.0

### Minor Changes

- [#4320](https://github.com/PostHog/posthog-js/pull/4320) [`837363e`](https://github.com/PostHog/posthog-js/commit/837363e16909663444fd41d8cd0bac846ed8f727) Thanks [@posthog](https://github.com/apps/posthog)! - Bound the main-thread cost of the recorder's initial full snapshot, and start measuring it.

  `stringifyStylesheet` reads `cssText` for every CSSRule of every stylesheet, all inside the one uninterruptible task that takes the full snapshot. On CSS-heavy pages that is the dominant cost, and it has been observed freezing the UI (no rendering, scrolling, or cursor movement) for seconds. The existing `maxDepth` guard doesn't help, since it only bounds deep DOMs, not wide ones or heavy CSS.

  Stylesheet inlining now stops after a budget of CSSRules per snapshot (`session_recording.inlineStylesheetBudgetRules`, default 10,000; set `0` for the previous unbounded behaviour). Sheets past the budget are serialized without `_cssText`, keeping `rel`/`href` so replay can load them remotely, and are then inlined one per idle callback and delivered as attribute mutations. Replay fidelity is preserved; the work is just no longer one long blocking task.

  The snapshot's cost is also now measured and reported on captured events, so slow snapshots are visible without a browser profile: `$sdk_debug_replay_slowest_full_snapshot_ms`, `$sdk_debug_replay_slowest_full_snapshot_stylesheet_ms`, `$sdk_debug_replay_slowest_full_snapshot_nodes`, `$sdk_debug_replay_slowest_full_snapshot_css_rules`, `$sdk_debug_replay_deferred_stylesheets`, and, for the incremental path, `$sdk_debug_replay_slowest_mutation_batch_ms`. (2026-08-05)

## 1.411.0

### Minor Changes

- [#4266](https://github.com/PostHog/posthog-js/pull/4266) [`43d1850`](https://github.com/PostHog/posthog-js/commit/43d18506565b491c4a1013f9237aa732ae3d6f4e) Thanks [@posthog](https://github.com/apps/posthog)! - feat: add opt-in `capture_performance.__preview_web_vitals_soft_navs` to fix inflated web vitals on single-page apps

  Client-side route changes in SPAs previously left web vitals (LCP especially) accumulating against the original hard-navigation timestamp, inflating the top tail of Core Web Vitals. Setting `capture_performance: { __preview_web_vitals_soft_navs: true }` now scopes metrics to the browser's Soft Navigation entries so each route change starts a fresh measurement window. It's a preview option because it relies on Chrome's experimental Soft Navigation Detection API and loads pinned stable web-vitals 6.x callbacks; when disabled (the default), the existing web-vitals 5.x behavior remains unchanged. (2026-08-04)

### Patch Changes

- [#4287](https://github.com/PostHog/posthog-js/pull/4287) [`d3c4538`](https://github.com/PostHog/posthog-js/commit/d3c4538b7c22aa468aa0ab9e0edb63d2966618e7) Thanks [@posthog](https://github.com/apps/posthog)! - Keep `$referring_domain` and canonical `utm_*`/campaign parameters on minimal `$feature_flag_called` events. Previously the minimal allowlist stripped every campaign parameter, so a flag-called event landing first in a session could set the session's UTM attribution and channel type to NULL in web analytics.
  (2026-08-04)
- Updated dependencies [[`d3c4538`](https://github.com/PostHog/posthog-js/commit/d3c4538b7c22aa468aa0ab9e0edb63d2966618e7), [`43d1850`](https://github.com/PostHog/posthog-js/commit/43d18506565b491c4a1013f9237aa732ae3d6f4e)]:
  - @posthog/core@1.46.7
  - @posthog/types@1.401.0

## 1.410.10

### Patch Changes

- [#4271](https://github.com/PostHog/posthog-js/pull/4271) [`3d4e2fd`](https://github.com/PostHog/posthog-js/commit/3d4e2fd566df1ac630a40bc8d0acc615e6bf3bba) Thanks [@felipeatom](https://github.com/felipeatom)! - Fix inline surveys rendering an empty container when a stale persisted question index (left over from a prior completion) points past the last question. When the persisted index is out of range the whole in-progress record is now discarded and the survey starts fresh, instead of clamping the index while keeping the equally-stale responses and visited indices. Restored visited indices are also filtered to valid questions so the Back button can never navigate to a non-existent question and re-empty the container.
  (2026-08-04)

- [#4412](https://github.com/PostHog/posthog-js/pull/4412) [`5f2b78a`](https://github.com/PostHog/posthog-js/commit/5f2b78af317266502754f91bff0192ab5ef36ba6) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix(replay): hold fresh interaction-less session recordings until there is evidence someone cares

  A tab that loads but never sees any user interaction (prefetched pages, background tabs, in-app browser preloads) no longer ships a billable recording while it sits untouched. Like rotation-born sessions, a fresh recording epoch is held until there is evidence someone cares about it: a user interaction, an event trigger match, or an explicit override (`posthog.startSessionRecording(...)`) releases the hold and ships the buffer on the normal flush cadence, so released recordings are playable from the session's start. A clean unload also ships a fresh-start hold, so passive visits (reading, watching a video) are still captured exactly as before; rotation-born holds are discarded on unload as before. A held buffer that reaches the size cap is dropped to bound memory, and a later release takes a fresh full snapshot so the recording resumes playable. (2026-08-04)

- [#4410](https://github.com/PostHog/posthog-js/pull/4410) [`064874a`](https://github.com/PostHog/posthog-js/commit/064874a62ea23d200ef2b7741820998638474576) Thanks [@ioannisj](https://github.com/ioannisj)! - Fix held rotation-born session replay buffers not flushing when a V2 event trigger matches
  (2026-08-04)

- [#4343](https://github.com/PostHog/posthog-js/pull/4343) [`83a9b67`](https://github.com/PostHog/posthog-js/commit/83a9b67b1985d76eb6b780cf550bfb3b223a01d8) Thanks [@arnohillen](https://github.com/arnohillen)! - Session replay no longer freezes the page re-encoding base64 images that are already small. When canvas recording is enabled, every `<img>` with a `data:` URL was synchronously redrawn and re-encoded through `canvas.toDataURL` during full snapshots and attribute mutations. The encode cost scales with pixel dimensions, not payload size, so a page of base64 lazy-load placeholders (measured: 18 images of 4096x3072 at ~33KB each) blocked the main thread for 7+ seconds to produce outputs that were larger than the inputs. Recompression now skips data URLs under 100KB (where it cannot save meaningful payload), keeps the original when the re-encoded output is not smaller, and memoizes by input so repeated snapshots and src-swapping mutations never pay for the same image twice. Genuinely large base64 images are still recompressed as before.
  (2026-08-04)

- [#4339](https://github.com/PostHog/posthog-js/pull/4339) [`f865818`](https://github.com/PostHog/posthog-js/commit/f8658186617a922ffd633428b20da330fd856138) Thanks [@posthog](https://github.com/apps/posthog)! - Report privacy-aware dropped-event count, page and session context in the client rate limit warning
  (2026-08-04)
- Updated dependencies [[`f865818`](https://github.com/PostHog/posthog-js/commit/f8658186617a922ffd633428b20da330fd856138)]:
  - @posthog/types@1.400.2

## 1.410.9

### Patch Changes

- [#4314](https://github.com/PostHog/posthog-js/pull/4314) [`feb9e2a`](https://github.com/PostHog/posthog-js/commit/feb9e2a101c234ebacbe920d03a317e61dcf2a18) Thanks [@posthog](https://github.com/apps/posthog)! - fix: warn when `reset()` silently opts the user back out

  `reset()` clears stored consent along with the rest of the user's state. With `opt_out_capturing_by_default`, this returns the instance to the opted-out default, so calling `reset()` after `opt_in_capturing()` would stop capturing without warning. It now logs a warning when that happens and documents the required ordering. (2026-08-04)

- [#4288](https://github.com/PostHog/posthog-js/pull/4288) [`877418e`](https://github.com/PostHog/posthog-js/commit/877418e199e133c6de8b3afdf567ee43afd00cbe) Thanks [@posthog](https://github.com/apps/posthog)! - Fix event-triggered survey popup delays resetting on every page navigation. The popup delay now resumes from when the trigger fired (persisted for the session) instead of restarting a fresh countdown on each page load, so a survey configured with an event/action trigger and a popup delay no longer gets lost when the user navigates before the delay elapses.
  (2026-08-04)
- Updated dependencies [[`feb9e2a`](https://github.com/PostHog/posthog-js/commit/feb9e2a101c234ebacbe920d03a317e61dcf2a18)]:
  - @posthog/types@1.400.1

## 1.410.8

### Patch Changes

- [#4402](https://github.com/PostHog/posthog-js/pull/4402) [`a31bd1e`](https://github.com/PostHog/posthog-js/commit/a31bd1e006d6a6f7e5d6ba37019bb00fb180c4f3) Thanks [@NVolcz](https://github.com/NVolcz)! - Publish TypeScript declarations for browser extension entrypoints under their public `dist` paths.
  (2026-08-04)

## 1.410.7

### Patch Changes

- [#4400](https://github.com/PostHog/posthog-js/pull/4400) [`9811a43`](https://github.com/PostHog/posthog-js/commit/9811a43d11a1e994f4ab394bd1699daa1ee082d2) Thanks [@marandaneto](https://github.com/marandaneto)! - Avoid promoting handled transport failures to error logs in surveys, product tours, remote config, conversations, and logs while preserving error severity for HTTP and unexpected failures.
  (2026-08-04)

## 1.410.6

### Patch Changes

- [#4407](https://github.com/PostHog/posthog-js/pull/4407) [`6d5e314`](https://github.com/PostHog/posthog-js/commit/6d5e314c1e1b2ee493edb1f96a7e3779d75852e4) Thanks [@ioannisj](https://github.com/ioannisj)! - Fix session replay shipping one billable recording per session rotation for tabs the user never interacts with. A session born from an idle rotation now holds its buffer until the first user interaction, then ships a recording playable from the session's start; without interaction nothing is sent — a further rotation, stop, opt-out, or page unload discards the held data instead of shipping it. An event trigger match (for example record-on-exception) also releases the hold, since it is explicit intent to record the session.
  (2026-08-03)

## 1.410.5

### Patch Changes

- [#4273](https://github.com/PostHog/posthog-js/pull/4273) [`8ec3499`](https://github.com/PostHog/posthog-js/commit/8ec349949fdf0b8ea667219ce4ad021c9493e0eb) Thanks [@felipeatom](https://github.com/felipeatom)! - Fix selector-widget surveys being abruptly removed while open when their trigger element is unmounted from the DOM (e.g. a dropdown or menu that hosts the trigger closes). The survey is now kept in place while open and only torn down once the user has closed it. Also fixes a related leak where, if the selector resolved to a different element while the survey was open, the old element's click listener was never removed and kept dispatching the show-widget event for the lifetime of the page.
  (2026-08-03)

## 1.410.4

### Patch Changes

- [#4235](https://github.com/PostHog/posthog-js/pull/4235) [`7db0e8c`](https://github.com/PostHog/posthog-js/commit/7db0e8c2a46edfc180b1d13d3b23fbcac867e552) Thanks [@hpouillot](https://github.com/hpouillot)! - Preserve messages, source locations, and existing stacks from browser errors that do not provide a same-realm `Error` object.
  (2026-08-03)
- Updated dependencies [[`7db0e8c`](https://github.com/PostHog/posthog-js/commit/7db0e8c2a46edfc180b1d13d3b23fbcac867e552)]:
  - @posthog/core@1.46.5

## 1.410.3

### Patch Changes

- [#4399](https://github.com/PostHog/posthog-js/pull/4399) [`662fb4c`](https://github.com/PostHog/posthog-js/commit/662fb4c62d6cd653c51455f79ae90dc0faed8fde) Thanks [@christiaan-ph](https://github.com/christiaan-ph)! - Conversations widget: bullet and numbered lists in a support reply now keep their markers on host pages with an aggressive CSS reset (for example Tailwind preflight's `ol, ul { list-style: none }`). The widget renders into the host page's DOM, so the list style is now set inline on `<ul>`, `<ol>`, and `<li>` rather than left to the page's own styles.
  (2026-08-03)

## 1.410.2

### Patch Changes

- [#4334](https://github.com/PostHog/posthog-js/pull/4334) [`bd93230`](https://github.com/PostHog/posthog-js/commit/bd932302f493924f1607429194918da23f2d67c9) Thanks [@posthog](https://github.com/apps/posthog)! - Conversations widget: treat a network-level message send failure (ad blocker, offline, CORS, page teardown) as transient — the widget now shows a "check your connection" message and logs at `warn` instead of `error`, so these benign failures no longer show up as captured exceptions in error tracking.
  (2026-08-03)

- [#4341](https://github.com/PostHog/posthog-js/pull/4341) [`d68e607`](https://github.com/PostHog/posthog-js/commit/d68e607b14cc5defd1e56f92fc598cd2872d00d2) Thanks [@posthog](https://github.com/apps/posthog)! - Prevent duplicate snippet loaders from replacing an initialized instance or replaying queued calls more than once, and warn with actionable guidance when `init()` is called again with a different project token
  (2026-08-03)

## 1.410.1

### Patch Changes

- [#4386](https://github.com/PostHog/posthog-js/pull/4386) [`0854095`](https://github.com/PostHog/posthog-js/commit/0854095ac62aa3a9b8c88514634e29f7bbbe2b16) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent the inline canvas recording worker from requesting an unusable source map from its blob URL.
  (2026-08-03)
- Updated dependencies [[`eb0a793`](https://github.com/PostHog/posthog-js/commit/eb0a7930eebf2474dc03846b36891dc33df112f7)]:
  - @posthog/core@1.46.3

## 1.410.0

### Minor Changes

- [#4125](https://github.com/PostHog/posthog-js/pull/4125) [`fde7145`](https://github.com/PostHog/posthog-js/commit/fde7145e59b497a76b083d9bd173648e83de0400) Thanks [@DerGeraetK](https://github.com/DerGeraetK)! - Add `session_recording.sampling` to disable or throttle mousemove capture (and optionally mouseInteraction) in session replay. Canvas recording now merges its canvas sampling with user-provided sampling instead of overwriting it.
  (2026-08-03)

### Patch Changes

- [#4387](https://github.com/PostHog/posthog-js/pull/4387) [`10ef759`](https://github.com/PostHog/posthog-js/commit/10ef7594d11f805742f4dbff5e7a87f88b6352c7) Thanks [@NVolcz](https://github.com/NVolcz)! - Share extension bundle types between the slim and slim no-external entrypoints.
  (2026-08-03)
- Updated dependencies [[`fde7145`](https://github.com/PostHog/posthog-js/commit/fde7145e59b497a76b083d9bd173648e83de0400)]:
  - @posthog/types@1.400.0

## 1.409.6

### Patch Changes

- [#4299](https://github.com/PostHog/posthog-js/pull/4299) [`8a7bb3f`](https://github.com/PostHog/posthog-js/commit/8a7bb3f93412604273698149a90bbef1faff4cec) Thanks [@posthog](https://github.com/apps/posthog)! - Mark our bundles as third-party code in the source maps we publish (the `x_google_ignoreList` extension). Browser devtools now attribute `console.*` messages to the code that called them instead of to posthog-js's console wrapper, which previously showed every message as coming from `logs.ts` when `captureConsoleLogs` or session replay's `enable_recording_console_log` was enabled.
  (2026-08-03)
- Updated dependencies [[`7c3a9af`](https://github.com/PostHog/posthog-js/commit/7c3a9af42be80051705f7fe820623dd7e1b879d5)]:
  - @posthog/core@1.46.2

## 1.409.5

### Patch Changes

- [#4354](https://github.com/PostHog/posthog-js/pull/4354) [`6c500f1`](https://github.com/PostHog/posthog-js/commit/6c500f1c3165834f71e524eb500fc64eb792ec0c) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Fail open when an error tracking suppression rule cannot be evaluated, so an unknown operator or a key outside `$exception_types` / `$exception_values` no longer drops the exception.
  (2026-07-31)

## 1.409.4

### Patch Changes

- [#4338](https://github.com/PostHog/posthog-js/pull/4338) [`c458807`](https://github.com/PostHog/posthog-js/commit/c458807d30fae5b3adcf6be95f03b16629b0161f) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix canvases staying blank after seeking in session replay by re-sending one frame per canvas after each full snapshot
  (2026-07-31)

## 1.409.3

### Patch Changes

- [#4312](https://github.com/PostHog/posthog-js/pull/4312) [`4729871`](https://github.com/PostHog/posthog-js/commit/4729871f833c1f83c28e13994a97889802999708) Thanks [@darkopia](https://github.com/darkopia)! - Fix hosted (external) surveys with URL prefill: the auto-submitted response now includes caller-provided event properties (extra URL query params), and a later manual submit no longer clears the prefilled answer from the partial-response merge.
  (2026-07-31)

## 1.409.2

### Patch Changes

- [#4340](https://github.com/PostHog/posthog-js/pull/4340) [`4b8867c`](https://github.com/PostHog/posthog-js/commit/4b8867c1e3f752b29ae17339870bd7175d5117c5) Thanks [@marandaneto](https://github.com/marandaneto)! - Avoid redacting session replay network bodies when timestamps or UUID fragments resemble social security or credit card numbers.
  (2026-07-31)
- Updated dependencies [[`4b8867c`](https://github.com/PostHog/posthog-js/commit/4b8867c1e3f752b29ae17339870bd7175d5117c5)]:
  - @posthog/browser-common@0.3.1

## 1.409.1

### Patch Changes

- [#4301](https://github.com/PostHog/posthog-js/pull/4301) [`4b36c44`](https://github.com/PostHog/posthog-js/commit/4b36c445efec6f26849e358a43ee84ff2b8304aa) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add the browser-v1 client adapter for shared extensions, including analytics, request, persistence, replayed remote-config outcomes, and synchronous best-effort cleanup.
  (2026-07-31)
- Updated dependencies [[`6b48a59`](https://github.com/PostHog/posthog-js/commit/6b48a59ed096a52f720a608ce59cc81c54c2ef4d)]:
  - @posthog/browser-common@0.3.0

## 1.409.0

### Minor Changes

- [#4308](https://github.com/PostHog/posthog-js/pull/4308) [`6e7f3ae`](https://github.com/PostHog/posthog-js/commit/6e7f3aeaf65d66d015508aec0618c0d7fe505db5) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Emit the release id that posthog-cli injects into your bundle as `$release_id` on `$exception` events, so PostHog can attach exceptions to a release without joining through symbol sets. Adds `getInjectedReleaseId()` to `@posthog/core`. The property is only attached when an injected release id can be read.
  (2026-07-30)

### Patch Changes

- Updated dependencies [[`6e7f3ae`](https://github.com/PostHog/posthog-js/commit/6e7f3aeaf65d66d015508aec0618c0d7fe505db5)]:
  - @posthog/core@1.46.0

## 1.408.3

### Patch Changes

- [#4327](https://github.com/PostHog/posthog-js/pull/4327) [`232b06a`](https://github.com/PostHog/posthog-js/commit/232b06ab1287dd8d4f1f5b650b9a74568d7bc81a) Thanks [@github-actions](https://github.com/apps/github-actions)! - Refresh campaign parameters after SPA URL changes.
  (2026-07-30)

- [#4328](https://github.com/PostHog/posthog-js/pull/4328) [`95a3d02`](https://github.com/PostHog/posthog-js/commit/95a3d0262712731d154ad86d792a3e05df027264) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix `identify()` creating a person profile when the supplied ID already matches an anonymously persisted distinct ID.
  (2026-07-30)

## 1.408.2

### Patch Changes

- [#4325](https://github.com/PostHog/posthog-js/pull/4325) [`3bd8a2d`](https://github.com/PostHog/posthog-js/commit/3bd8a2d7599c0ee089594e27be39f3af171e5371) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix dead-click false positives on WebKit when the SDK uses an iframe-sourced MutationObserver fallback.
  (2026-07-30)
- Updated dependencies [[`3bd8a2d`](https://github.com/PostHog/posthog-js/commit/3bd8a2d7599c0ee089594e27be39f3af171e5371)]:
  - @posthog/browser-common@0.2.5
  - @posthog/core@1.45.3

## 1.408.1

### Patch Changes

- [#4226](https://github.com/PostHog/posthog-js/pull/4226) [`3b02a78`](https://github.com/PostHog/posthog-js/commit/3b02a78418685afe6c160dbc7cb5a880e1720f38) Thanks [@ksvat](https://github.com/ksvat)! - The replayer can now yield to the event loop while fast-forwarding to a seek target, via the new opt-in `seekYieldBudgetMs` player config. Seeking in a long, event-dense recording rebuilds the target frame by re-applying every event since the last full snapshot in one uninterrupted main-thread pass, which can block the page for many seconds and trigger the browser's "Page Unresponsive" dialog; when a yield budget is set, the rebuild runs in time-budgeted chunks instead, and a newer seek cancels any rebuild still in flight so rapid scrubbing only pays for the last seek. A superseded rebuild also resets the machine's `lastPlayedEvent` so the next seek performs a full rebuild rather than trusting a partially-applied history. The default (0) keeps the previous fully-synchronous behavior.
  (2026-07-30)

## 1.408.0

### Minor Changes

- [#4270](https://github.com/PostHog/posthog-js/pull/4270) [`92427a1`](https://github.com/PostHog/posthog-js/commit/92427a12ace70dd6ab2a1e62c88d84465edbc856) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add canvas mask regions to session replay canvas capture: `session_recording.canvasCapture.maskRegionsFn` is called once per canvas per captured frame, and the returned regions (CSS pixels, relative to the canvas) are painted black in the captured frame before it is encoded — letting apps that render into canvas (e.g. Flutter web via CanvasKit) mask content that DOM-based masking cannot see.

  The return value decides what happens to that canvas's frame:
  - `[]` — nothing to mask; the frame is recorded as is.
  - `null` — regions could not be computed; the frame is skipped rather than recorded unmasked.
  - `maskRegionsFn` not set — canvases are recorded unmasked and canvas capture behavior is unchanged.

  Configuring `maskRegionsFn` also disables canvas pixel serialization in DOM full snapshots (`rr_dataURL`) — that path never sees the mask regions, so skipping it closes the route that could otherwise embed unmasked canvas stills in a snapshot; the canvas repaints from the masked frame stream instead. Every canvas the provider answers — with regions or `[]` — re-sends an unchanged frame as a keyframe every 30s, so after a full snapshot or a seek an idle canvas repaints within at most 30s.

  An app whose real provider only exists once its runtime has booted chooses what happens in between by what it declares in `posthog.init`: a function covering the whole canvas blacks those frames out, `() => null` skips them, and declaring nothing records them. Client-side only, cannot be set via remote configuration. (2026-07-29)

### Patch Changes

- Updated dependencies [[`92427a1`](https://github.com/PostHog/posthog-js/commit/92427a12ace70dd6ab2a1e62c88d84465edbc856)]:
  - @posthog/types@1.399.0

## 1.407.8

### Patch Changes

- [#4311](https://github.com/PostHog/posthog-js/pull/4311) [`c1818e2`](https://github.com/PostHog/posthog-js/commit/c1818e2e54a3dafcdacf0c93fa20bc1b20958972) Thanks [@marandaneto](https://github.com/marandaneto)! - fix(react): restore CommonJS default import interop in UMD bundles

  React hooks used without a `PostHogProvider` now receive the default PostHog instance again when the UMD build is loaded through CommonJS. (2026-07-29)

## 1.407.7

### Patch Changes

- [#4304](https://github.com/PostHog/posthog-js/pull/4304) [`c7099e9`](https://github.com/PostHog/posthog-js/commit/c7099e9dbe58455efb0bfb47e1f211effb914a61) Thanks [@lucasheriques](https://github.com/lucasheriques)! - fix(surveys): only wait for feature flags on surveys that repeat

  Surveys stopped being shown while feature flags were still loading, even when a cached
  enabled value for their internal targeting flag was already available. Popover and widget
  surveys recovered on the next evaluation, but a survey your own code renders (type `api`)
  is evaluated once, so it was dropped for that page load and never reappeared.

  That wait is only needed for surveys that repeat, where stored per-survey state is keyed by
  iteration and cannot be relied on to record that someone already answered. Other surveys
  keep one stable key that already prevents a repeat display, so they are now evaluated
  against the cached flag right away. (2026-07-29)

- Updated dependencies [[`c7099e9`](https://github.com/PostHog/posthog-js/commit/c7099e9dbe58455efb0bfb47e1f211effb914a61)]:
  - @posthog/core@1.45.2

## 1.407.6

### Patch Changes

- [#4305](https://github.com/PostHog/posthog-js/pull/4305) [`b4250a7`](https://github.com/PostHog/posthog-js/commit/b4250a7bacbb8494df0f383dcd6dda7f3cdb39fc) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix extension bundles when used with the slim no-external browser build.
  (2026-07-29)

## 1.407.5

### Patch Changes

- [#4278](https://github.com/PostHog/posthog-js/pull/4278) [`a19ba65`](https://github.com/PostHog/posthog-js/commit/a19ba65da8f2c121d54db72ab4bc42f4a027fddb) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix paused replay seeks at an exact full snapshot timestamp so the snapshot frame is rebuilt before playback pauses.
  (2026-07-28)

## 1.407.4

### Patch Changes

- [#4290](https://github.com/PostHog/posthog-js/pull/4290) [`a08c226`](https://github.com/PostHog/posthog-js/commit/a08c22659d52c0c58b9713e67ef0e0741e427c4e) Thanks [@marandaneto](https://github.com/marandaneto)! - Send session recording request timestamps in request bodies instead of query strings.
  (2026-07-28)

## 1.407.3

### Patch Changes

- [#4214](https://github.com/PostHog/posthog-js/pull/4214) [`f7399a0`](https://github.com/PostHog/posthog-js/commit/f7399a0b3ec27ea3337143b714fceaba3420371f) Thanks [@felipeatom](https://github.com/felipeatom)! - Fix `canRenderSurvey` / `canRenderSurveyAsync` reporting a survey as renderable before its event/action activation trigger has fired. Surveys gated on a "User sends events" filter are now only eligible once the trigger event is received.
  (2026-07-27)

- [#4231](https://github.com/PostHog/posthog-js/pull/4231) [`eabe2ef`](https://github.com/PostHog/posthog-js/commit/eabe2efd5efb90924dde7afe54e328d929931851) Thanks [@marandaneto](https://github.com/marandaneto)! - Send analytics request timestamps in capture bodies while retaining query timestamps for session recordings.
  (2026-07-27)

- [#4102](https://github.com/PostHog/posthog-js/pull/4102) [`fa4844b`](https://github.com/PostHog/posthog-js/commit/fa4844b5fbd2311b7bfc99e0841dffcfb0406b84) Thanks [@marandaneto](https://github.com/marandaneto)! - Send SDK library identity in feature flag person properties instead of URL query parameters.
  (2026-07-27)

- [#4220](https://github.com/PostHog/posthog-js/pull/4220) [`11330b3`](https://github.com/PostHog/posthog-js/commit/11330b3526c8193b76fc5bf47970f82ee5f40971) Thanks [@SegFaultZero](https://github.com/SegFaultZero)! - fix(replay): prevent server timings from dropped ingestion requests causing an endless capture loop
  (2026-07-27)
- Updated dependencies [[`7210789`](https://github.com/PostHog/posthog-js/commit/7210789efa46a6e2a1aa51b2faba4f67187f6cf6)]:
  - @posthog/browser-common@0.2.2

## 1.407.2

### Patch Changes

- [#4224](https://github.com/PostHog/posthog-js/pull/4224) [`ba7042b`](https://github.com/PostHog/posthog-js/commit/ba7042bd38051e1d1190341fb7071ec2ed13e639) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix session replay recordings being unplayable after the session rotated in a tab with no user interaction. When a session expired and rotated (for example in a long-lived background tab), a recorder that had not yet seen user interaction kept attributing snapshots — including full snapshots — to the previous session, so the new session never received a playable full snapshot. The recorder now restarts on rotation in this state, re-syncs its session id from the session manager if they ever diverge, and flushes its buffer on the normal cadence before the first user interaction instead of holding data until the next rotation or page unload.
  (2026-07-23)

## 1.407.1

### Patch Changes

- [#4218](https://github.com/PostHog/posthog-js/pull/4218) [`33f0bd7`](https://github.com/PostHog/posthog-js/commit/33f0bd7b7510ee05ea7927580a24f68936f77b9a) Thanks [@marandaneto](https://github.com/marandaneto)! - Send ISO feature flag timestamps in request bodies, use numeric `sent_at` query timestamps for capture POSTs, and preserve `_` cache busting for dynamic GET requests.
  (2026-07-23)

## 1.407.0

### Minor Changes

- [#4222](https://github.com/PostHog/posthog-js/pull/4222) [`0f2407b`](https://github.com/PostHog/posthog-js/commit/0f2407bbd98cab7d38a23f0466bbdccf3e0bdbf3) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - feat: add a default-value option to `isFeatureEnabled`

  `isFeatureEnabled(key, { defaultValue: false })` now returns the given default when the flag has no value — flags not loaded yet, or no flag with that key — and the return type narrows to `boolean`. The option name is the same in posthog-js, posthog-js-lite, and posthog-react-native. Without `defaultValue`, behavior is unchanged: `boolean | undefined`. (2026-07-22)

### Patch Changes

- [#4203](https://github.com/PostHog/posthog-js/pull/4203) [`90e7483`](https://github.com/PostHog/posthog-js/commit/90e7483435757b6e650210e7d9d2f2ed2acb92e7) Thanks [@posthog](https://github.com/apps/posthog)! - fix(conversations): let users start a new conversation while a ticket is still open

  The support widget now surfaces the ticket list navigation (and its "New conversation"
  button) whenever the user has any ticket, instead of only when they have multiple tickets
  or a single resolved one. Previously a user sitting on one open, unresolved ticket was
  locked into that conversation with no way to raise a second issue. (2026-07-22)

- [#4221](https://github.com/PostHog/posthog-js/pull/4221) [`da6e082`](https://github.com/PostHog/posthog-js/commit/da6e082daeb6f03d3982a101d74ac4efae990f8a) Thanks [@posthog](https://github.com/apps/posthog)! - fix(exception-autocapture): don't throw when the page's onerror handler is non-callable

  The wrapped `window.onerror`, `window.onunhandledrejection`, and `console.error` handlers
  chained to the page's original handler using optional chaining, which only guards against
  `null`/`undefined`. When a page had one of these set to a truthy non-callable value (e.g.
  via `Object.defineProperty`, or clobbered by another script/extension), our wrapper threw a
  `TypeError` from inside its own handler. We now check the original handler is actually
  callable before invoking it and fall back to `false` otherwise. (2026-07-22)

- [#4209](https://github.com/PostHog/posthog-js/pull/4209) [`569fc62`](https://github.com/PostHog/posthog-js/commit/569fc62f418b3c5b7daed27e8fed38b208e9061c) Thanks [@posthog](https://github.com/apps/posthog)! - Session recording no longer emits an uncaught `TypeError: Illegal invocation` from the input observer's _synchronous_ native-setter call. The previous fix only guarded the deferred hooked setter; the synchronous `original.set.call(this, value)` still ran with a non-native `this` (a proxy, custom element, or cross-realm object) and threw inside the host page's own assignment. The recorder now probes the native getter — which fails the same internal-slot brand check as the setter — before forwarding: a non-native `this` is skipped, so the recorder no longer re-throws from its own frame, while genuine elements (including file inputs that legitimately throw on a programmatic value) keep their native behavior. The input event handler and `getInputType` are similarly guarded against reading native accessors on a non-native `this`.
  (2026-07-22)

- [#4068](https://github.com/PostHog/posthog-js/pull/4068) [`d5e1188`](https://github.com/PostHog/posthog-js/commit/d5e1188c380832bae0980d82ac6a35069908b7df) Thanks [@posthog](https://github.com/apps/posthog)! - Fix event-triggered surveys re-displaying in a fresh session without their trigger firing. A non-repeatable event/action-triggered survey that was shown but never dismissed or answered had its activation persisted indefinitely, so it kept being treated as "triggered" on later page loads. The persisted activation is now scoped to the triggering session: it still survives a reload within that session, but a brand-new session drops it until the trigger fires again. Repeatable surveys are unaffected.
  (2026-07-22)

- [#4205](https://github.com/PostHog/posthog-js/pull/4205) [`de3ad61`](https://github.com/PostHog/posthog-js/commit/de3ad612aebbd9bad6b6f63bbe5bc8c1a3ea076c) Thanks [@posthog](https://github.com/apps/posthog)! - Warn when session recording masking options in `posthog.init` shadow the project-level "Privacy and masking" setting. Client-side masking still intentionally takes precedence, but previously the override was silent — a developer could set masking in the dashboard and see it quietly ignored because their SDK config diverged. The recorder now logs a console warning (in debug mode) naming the diverging fields so the precedence is self-explaining.
  (2026-07-22)
- Updated dependencies [[`0f2407b`](https://github.com/PostHog/posthog-js/commit/0f2407bbd98cab7d38a23f0466bbdccf3e0bdbf3)]:
  - @posthog/core@1.45.0
  - @posthog/types@1.398.0

## 1.406.2

### Patch Changes

- [#4206](https://github.com/PostHog/posthog-js/pull/4206) [`a3112d9`](https://github.com/PostHog/posthog-js/commit/a3112d9f3328e0dee30505b6f2c242f2b5baa9ec) Thanks [@posthog](https://github.com/apps/posthog)! - fix(surveys): stop recurring surveys re-showing off a stale internal targeting flag

  Recurring surveys could re-display and record a duplicate response when the eligibility
  check ran against a cached internal targeting flag before fresh flags had loaded. The
  display loop now waits for feature flags to actually load before trusting the internal
  targeting flag, and forces a flag reload after a survey is completed so the flag recomputes
  promptly. (2026-07-21)

## 1.406.1

### Patch Changes

- [#4127](https://github.com/PostHog/posthog-js/pull/4127) [`220fa2c`](https://github.com/PostHog/posthog-js/commit/220fa2ce1c5cbb65d9f52dad05e3c8070f616e4a) Thanks [@sarmah-rup](https://github.com/sarmah-rup)! - Don't let save_referrer overwrite a $referrer / $referring_domain that was explicitly set via posthog.register(), so registered attribution values survive pageviews in SPA and iframe contexts
  (2026-07-21)

## 1.406.0

### Minor Changes

- [#4194](https://github.com/PostHog/posthog-js/pull/4194) [`d39b903`](https://github.com/PostHog/posthog-js/commit/d39b903f8f77e32f729703156fa5a9430d778104) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Move shared browser utility implementations into `@posthog/browser-common` and consume them directly from `posthog-js`.
  (2026-07-21)

### Patch Changes

- [#4204](https://github.com/PostHog/posthog-js/pull/4204) [`ba977d0`](https://github.com/PostHog/posthog-js/commit/ba977d0b36ec4fbf0b514008ba0643dcfcca26bf) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Keep autocapture off when a remote config response omits `autocapture_opt_out`. The SDK now retains the last known server value for the missing-field case, the same as when the config fetch fails, instead of enabling autocapture. Values persisted by earlier SDK versions are still trusted; a browser holding a stale value corrects itself on the first config response that includes the field.
  (2026-07-21)
- Updated dependencies [[`d39b903`](https://github.com/PostHog/posthog-js/commit/d39b903f8f77e32f729703156fa5a9430d778104)]:
  - @posthog/browser-common@0.2.0

## 1.405.3

### Patch Changes

- [#4200](https://github.com/PostHog/posthog-js/pull/4200) [`91505ba`](https://github.com/PostHog/posthog-js/commit/91505baaeb22c8fb90568c7c53087a490e92ef49) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: apply the active full snapshot interval as soon as a recording trigger matches
  (2026-07-21)

## 1.405.2

### Patch Changes

- [#4198](https://github.com/PostHog/posthog-js/pull/4198) [`fbfc84f`](https://github.com/PostHog/posthog-js/commit/fbfc84f56dda3cc4332cb8cecffe3da6ddfd5b32) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: make the pending session recording trigger buffer interval configurable
  (2026-07-20)
- Updated dependencies [[`fbfc84f`](https://github.com/PostHog/posthog-js/commit/fbfc84f56dda3cc4332cb8cecffe3da6ddfd5b32)]:
  - @posthog/types@1.397.1

## 1.405.1

### Patch Changes

- [#4193](https://github.com/PostHog/posthog-js/pull/4193) [`dec8fe7`](https://github.com/PostHog/posthog-js/commit/dec8fe7ec1a64da0caa7a49f92b255e1701a2ec7) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Internal restructuring of remote config failure handling across SDK extensions; no behavior change.
  (2026-07-20)

## 1.405.0

### Minor Changes

- [#4172](https://github.com/PostHog/posthog-js/pull/4172) [`9621830`](https://github.com/PostHog/posthog-js/commit/9621830c359a9955ffec0db61164e5fc450e5443) Thanks [@haacked](https://github.com/haacked)! - send minimal `$feature_flag_called` events when the server enables it

  When the v2 `/flags` response carries `minimalFlagCalledEvents: true` (or, for posthog-node local evaluation, the flag-definitions payload carries `minimal_flag_called_events: true`) and the evaluated flag is not linked to an experiment (`$feature_flag_has_experiment === false`), `$feature_flag_called` events are rebuilt from a strict allowlist of flag-evaluation, processing-control, and SDK-identity properties. Super properties, `$set`/`$set_once`, the `$feature/<key>` enumeration, `$active_feature_flags`, and the context envelope are stripped. Any missing signal (no gate on the response, bootstrapped or locally injected flags, `has_experiment` unknown) falls back to the full event, and experiment-linked flags always send the full envelope. The gate is stored alongside the cached flags (posthog-js persistence, posthog-node poller state) and is server-controlled, with no SDK-side configuration. `before_send` runs after the filter and may re-add stripped properties. (2026-07-20)

### Patch Changes

- Updated dependencies [[`9621830`](https://github.com/PostHog/posthog-js/commit/9621830c359a9955ffec0db61164e5fc450e5443)]:
  - @posthog/core@1.44.0

## 1.404.1

### Patch Changes

- [#4191](https://github.com/PostHog/posthog-js/pull/4191) [`66c1666`](https://github.com/PostHog/posthog-js/commit/66c1666465c5aa36bedca81b31f025c83f229569) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Honour the project-level autocapture opt-out when the remote config request fails. Previously a failed config fetch (network error, timeout, blocked request) enabled autocapture on opted-out projects and persisted that state for later page loads. Autocapture now keeps the last successfully received server value, and stays off until the first successful config response.
  (2026-07-17)

## 1.404.0

### Minor Changes

- [#4149](https://github.com/PostHog/posthog-js/pull/4149) [`607bf54`](https://github.com/PostHog/posthog-js/commit/607bf543b63dd8f9c9a2ad891048194601a942e8) Thanks [@pauldambra](https://github.com/pauldambra)! - Add dead swipe detection to dead clicks autocapture. When dead clicks autocapture is enabled, touch swipe gestures that produce no observable screen change (no scroll, mutation, selection or visibility change) are now captured as `$dead_swipe` events, surfacing failed navigations on touch devices. Configurable via `capture_dead_swipes` (default `true`) and `swipe_threshold_px` (default `30`) on the `capture_dead_clicks` config. Swipes over surfaces whose response cannot be observed (canvas, video and other media elements under the finger) are skipped, and captures are limited per page load via `max_dead_swipes_per_page_load` (default `10`).
  (2026-07-16)

### Patch Changes

- [#4171](https://github.com/PostHog/posthog-js/pull/4171) [`df17ddc`](https://github.com/PostHog/posthog-js/commit/df17ddc02108114dece09801ad67007274490a9e) Thanks [@posthog](https://github.com/apps/posthog)! - Catch synchronous throws from a monkey-patched `window.fetch` so they no longer escape as unhandled exceptions. A synchronous throw is now routed through the same handling as an async rejection, so the request queue retries instead of the error leaking into error tracking.
  (2026-07-16)
- Updated dependencies [[`607bf54`](https://github.com/PostHog/posthog-js/commit/607bf543b63dd8f9c9a2ad891048194601a942e8)]:
  - @posthog/types@1.397.0

## 1.403.0

### Minor Changes

- [#4159](https://github.com/PostHog/posthog-js/pull/4159) [`fad6d9a`](https://github.com/PostHog/posthog-js/commit/fad6d9adae4163cd63859766916cdcbae629a110) Thanks [@haacked](https://github.com/haacked)! - add `$feature_flag_has_experiment` to `$feature_flag_called` events

  `$feature_flag_called` events now carry a `$feature_flag_has_experiment` boolean sourced from the server's `has_experiment` flag metadata (the `/flags?v=2` response for remote evaluation, the `/api/feature_flag/local_evaluation` definitions for posthog-node local evaluation). The property is only sent when the server explicitly reports `has_experiment`; it is omitted entirely when the value is unknown (older servers, missing metadata, bootstrapped or locally injected flags). (2026-07-16)

### Patch Changes

- Updated dependencies [[`fad6d9a`](https://github.com/PostHog/posthog-js/commit/fad6d9adae4163cd63859766916cdcbae629a110)]:
  - @posthog/core@1.43.0
  - @posthog/types@1.396.0

## 1.402.3

### Patch Changes

- [#4157](https://github.com/PostHog/posthog-js/pull/4157) [`4a2ecf5`](https://github.com/PostHog/posthog-js/commit/4a2ecf5ccdc3ed2567a5d59dcdcf88c6541d9b1b) Thanks [@posthog](https://github.com/apps/posthog)! - Session recording no longer emits an uncaught `NotAllowedError` ("Sharing constructed stylesheets in multiple documents is not allowed") when a page assigns a `CSSStyleSheet` constructed in a different document to `adoptedStyleSheets`. That assignment is the host page's own invalid operation, but the recorder's patched setter sat on the call stack, so the exception was attributed to rrweb and churned fingerprints in error tracking. The recorder now contains this specific rejection (matched by its standardized `NotAllowedError` name, so it works even when the setter throws from an iframe realm) and skips recording those sheets, while still re-throwing any other native-setter error so host-page behaviour is preserved.
  (2026-07-15)

- [#4158](https://github.com/PostHog/posthog-js/pull/4158) [`0dc389e`](https://github.com/PostHog/posthog-js/commit/0dc389e656ab07056ae5ea77e22c74518a4271d3) Thanks [@posthog](https://github.com/apps/posthog)! - fix(replay): session recording no longer throws `TypeError: Converting circular structure to JSON` when replay event data contains a circular reference. The circular-reference guard now also detects cycles that pass through an array, and affected events are captured with `[Circular]` markers instead of surfacing an unhandled error and being dropped.
  (2026-07-15)
- Updated dependencies [[`fc2cb2e`](https://github.com/PostHog/posthog-js/commit/fc2cb2e6e7accf23ed1f075f6da996f6ba575276)]:
  - @posthog/core@1.42.1

## 1.402.2

### Patch Changes

- [#4151](https://github.com/PostHog/posthog-js/pull/4151) [`81adbfd`](https://github.com/PostHog/posthog-js/commit/81adbfde4cb7932435804cc55c8e9d975b94f3f5) Thanks [@posthog](https://github.com/apps/posthog)! - Session recording no longer emits an uncaught `TypeError: Illegal invocation` when a programmatic input-value change happens on an object that is not a genuine native input element (for example a proxy on the element prototype chain). The recorder drops that one replay update instead of throwing.
  (2026-07-15)

## 1.402.1

### Patch Changes

- [#4117](https://github.com/PostHog/posthog-js/pull/4117) [`1eddff7`](https://github.com/PostHog/posthog-js/commit/1eddff74e63ff539eb3144f075b14ab5ffec84cc) Thanks [@DanielVisca](https://github.com/DanielVisca)! - add the posthog.metrics API (count, gauge, histogram) to posthog-node — alpha

  Backend services can now record metrics through the same statsd-style pre-aggregating client the browser SDK ships, with no OpenTelemetry setup:

  ```ts
  const client = new PostHog("phc_...", {
    metrics: { serviceName: "billing-worker" },
  });
  client.metrics.count("invoices.processed", 1, {
    attributes: { plan: "pro" },
  });
  client.metrics.gauge("queue.depth", 42);
  client.metrics.histogram("job.duration", 187, { unit: "ms" });
  ```

  Samples aggregate in memory and flush as OTLP/JSON to `/i/v1/metrics` (one data point per series per window). Pending metrics are flushed on `shutdown()`. Core gains `_sendMetricsBatch` on `PostHogCoreStateless` (same outcome contract as `_sendLogsBatch`) and a shared `resolveMetricsConfig`, so any core-based SDK can host `PostHogMetrics`. (2026-07-15)

- Updated dependencies [[`1eddff7`](https://github.com/PostHog/posthog-js/commit/1eddff74e63ff539eb3144f075b14ab5ffec84cc)]:
  - @posthog/core@1.42.0

## 1.402.0

### Minor Changes

- [#4143](https://github.com/PostHog/posthog-js/pull/4143) [`0e8ad14`](https://github.com/PostHog/posthog-js/commit/0e8ad14fdadd7984da985df4936c9a3b128bb772) Thanks [@robbie-c](https://github.com/robbie-c)! - Stamp the current hostname as `$snapshot_host` on every `$snapshot` event the session recorder sends. The value is derived from the page URL after it passes through the existing replay URL masking pipeline (`maskCapturedNetworkRequestFn` / deprecated `maskNetworkRequestFn`, hash stripping, personal-data query-param masking), so it cannot bypass a customer's masking config. When masking removes the URL or the masked result doesn't parse as a URL, the property is omitted entirely. This gives ingestion consumers a per-message host signal even for mid-session snapshot batches that contain no URL-bearing events.
  (2026-07-15)

## 1.401.0

### Minor Changes

- [#4129](https://github.com/PostHog/posthog-js/pull/4129) [`800af7c`](https://github.com/PostHog/posthog-js/commit/800af7cae4e2cf103d0089918e778a97dccee35f) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: add `session_recording.attributeFilter` option that passes an attribute allowlist through to the native MutationObserver, so mutations to unlisted attributes (e.g. animation-driven inline `style` churn) never cost recording CPU (port of upstream rrweb #1873)
  (2026-07-15)

### Patch Changes

- Updated dependencies [[`800af7c`](https://github.com/PostHog/posthog-js/commit/800af7cae4e2cf103d0089918e778a97dccee35f)]:
  - @posthog/types@1.395.0

## 1.400.1

### Patch Changes

- [#4090](https://github.com/PostHog/posthog-js/pull/4090) [`6dd8827`](https://github.com/PostHog/posthog-js/commit/6dd88274193e07a5f9f4bcb816dfca49cfe072d7) Thanks [@lucasheriques](https://github.com/lucasheriques)! - chore: survey seen-key and repeat-activation helpers now live in @posthog/core, shared by the web and React Native SDKs. Core's survey enums are now const-object literal unions (matching the web SDK's existing pattern), so the same values type-check across both SDKs. No behavior change. Type-level note: enum members no longer work as standalone type annotations (e.g. `SurveyType.Popover` as a type); use the exported union types instead. Runtime values are unchanged.
  (2026-07-14)
- Updated dependencies [[`6dd8827`](https://github.com/PostHog/posthog-js/commit/6dd88274193e07a5f9f4bcb816dfca49cfe072d7)]:
  - @posthog/core@1.41.1

## 1.400.0

### Minor Changes

- [#4101](https://github.com/PostHog/posthog-js/pull/4101) [`dc2aa5b`](https://github.com/PostHog/posthog-js/commit/dc2aa5b3175dd4112347c16d16725045d63387f9) Thanks [@posthog](https://github.com/apps/posthog)! - Normalize the error tracking rate-limiter config to first-class options. The browser SDK now reads `exceptionRateLimiterRefillRate` / `exceptionRateLimiterBucketSize` on `error_tracking`, with the previous double-underscore `__exceptionRateLimiterRefillRate` / `__exceptionRateLimiterBucketSize` options deprecated but still honoured as a fallback. The option shape (`ExceptionRateLimiterConfig`) and default-resolution logic (`resolveExceptionRateLimiterConfig`) now live in `@posthog/core` and are shared between the browser and Node SDKs.
  (2026-07-14)

### Patch Changes

- [#4140](https://github.com/PostHog/posthog-js/pull/4140) [`1eabd30`](https://github.com/PostHog/posthog-js/commit/1eabd30ea17977a300405c3889c18ff4c3544485) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Handle `sendBeacon` quota rejections instead of silently dropping events. A beacon rejected by the browser (over the page's shared ~64KiB in-flight keepalive quota) is now split in half and re-sent recursively so the batch delivers as far as the quota allows; a rejected payload that cannot be split falls back to a non-keepalive fetch and logs a warning. Previously the boolean return of `sendBeacon` was ignored and an over-quota unload batch was lost with no signal.
  (2026-07-14)
- Updated dependencies [[`dc2aa5b`](https://github.com/PostHog/posthog-js/commit/dc2aa5b3175dd4112347c16d16725045d63387f9)]:
  - @posthog/core@1.41.0
  - @posthog/types@1.394.0

## 1.399.5

### Patch Changes

- [#4134](https://github.com/PostHog/posthog-js/pull/4134) [`ab10064`](https://github.com/PostHog/posthog-js/commit/ab100642da425590b9dcb78a9e8573eeeb29f52a) Thanks [@posthog](https://github.com/apps/posthog)! - Bound autocapture's DOM ancestor walks against abnormal host-page DOM trees. `autocapturePropertiesForElement` and `shouldCaptureElement` now stop climbing the `parentNode` chain after 1000 ancestors or if they revisit a node (only possible when a page patches `parentNode`, since native DOMs cannot contain cycles), instead of walking indefinitely. When `shouldCaptureElement` cannot finish checking ancestors for `ph-no-capture`/`ph-sensitive`, it fails closed and reports the element as not capturable. Behavior on normal DOM trees is unchanged.
  (2026-07-14)

- [#4141](https://github.com/PostHog/posthog-js/pull/4141) [`17d956c`](https://github.com/PostHog/posthog-js/commit/17d956c6639e83396aa19a5974d7550b46928c68) Thanks [@posthog](https://github.com/apps/posthog)! - Log network-level fetch failures from posthog-js's own request layer (ad blocker, dropped connection, CORS, page teardown) at `warn` instead of `error`. The browser rejects these with a generic `TypeError` (`Failed to fetch`, Firefox's `NetworkError...`, or Safari's `Load failed`); they are already caught and retried by the request queue, so they are expected noise rather than SDK errors — `_fetch` now gives them the same `warn` treatment as our own timeout aborts. Genuine, unexpected errors still log at `error`.
  (2026-07-14)

## 1.399.4

### Patch Changes

- [#4139](https://github.com/PostHog/posthog-js/pull/4139) [`7c339be`](https://github.com/PostHog/posthog-js/commit/7c339bed0655c3e00b1860ba2da9f41c4f9013e1) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Encode uncompressed `sendBeacon` bodies as base64 form data so the beacon keeps a CORS-simple content type. Previously an uncompressed unload beacon was sent as `application/json`, which forces a CORS preflight — a preflight cannot complete while the page unloads, so on cross-origin hosts the browser silently dropped the POST and the final batch of events was lost. Compression is inactive whenever the remote config request fails (flaky network, blocked endpoint), when the config response omits `supportedCompression`, or with `disable_compression: true`.
  (2026-07-13)

## 1.399.3

### Patch Changes

- [#4133](https://github.com/PostHog/posthog-js/pull/4133) [`4ebb618`](https://github.com/PostHog/posthog-js/commit/4ebb61837adaed8960abbe3f8e0e28781e6bf905) Thanks [@mikenicholls88](https://github.com/mikenicholls88)! - Make `jsonStringify` circular-safe so event serialization never throws. Previously a captured property holding a circular value — most commonly a DOM node that retains a React fiber pointing back at the element — made `JSON.stringify` throw `Converting circular structure to JSON`; with `capture_exceptions` enabled that throw was recaptured as a new `$exception`, at times in a loop. On a throw we now fall back to `safeJsonStringify` from `@posthog/core`. The fast (non-circular) path is unchanged, and only true cycles become `"[Circular]"`, so shared-but-acyclic references keep their real values.
  (2026-07-13)

## 1.399.2

### Patch Changes

- [#4118](https://github.com/PostHog/posthog-js/pull/4118) [`f630394`](https://github.com/PostHog/posthog-js/commit/f6303946729b2882e495a06d75b8458433a74646) Thanks [@posthog](https://github.com/apps/posthog)! - Fix a `RangeError: Maximum call stack size exceeded` originating from the shared rrweb `patch()` helper. It patches shared globals such as `Element.prototype.attachShadow` (shadow-dom-manager) and the DOM/canvas observers, so multiple recorder instances or repeated start/stop cycles wrap the same global more than once. Previously an out-of-order restore silently no-op'd, leaving the wrapper in the call path; repeated cycles grew the wrapper chain without bound until a real call walked a chain deep enough to overflow the stack. Wrappers now delegate through a mutable per-layer link so any layer can be torn down even when newer wrappers sit on top of it, keeping the chain bounded. Recording behavior is unchanged. This applies the same fix as #4063 (fetch/XHR) to the shared helper so every rrweb-record caller inherits the bounded-chain behavior.
  (2026-07-10)

## 1.399.1

### Patch Changes

- [#4122](https://github.com/PostHog/posthog-js/pull/4122) [`c915581`](https://github.com/PostHog/posthog-js/commit/c91558173dc5fdde3fca1e2f4cd0812049057818) Thanks [@github-actions](https://github.com/apps/github-actions)! - Fix `TypeError: handlePageUnload is not a function` thrown on page unload when a version-skewed lazy-loaded surveys chunk produces a survey manager whose prototype lacks `handlePageUnload`. The delegated call in `PostHogSurveys.handlePageUnload()` now guards the method as well as the receiver.
  (2026-07-09)

- [#4124](https://github.com/PostHog/posthog-js/pull/4124) [`562ceeb`](https://github.com/PostHog/posthog-js/commit/562ceeb802e8a5adc26e3a5edcd9f1dfd52c20ed) Thanks [@posthog](https://github.com/apps/posthog)! - Session recording no longer crashes on startup when a CDN-loaded recorder chunk runs against an older bundled core. Calls into `SessionIdManager.on`/`onSessionId` are now guarded so a core without those methods degrades gracefully instead of throwing a `TypeError` during `start()`.
  (2026-07-09)

## 1.399.0

### Minor Changes

- [#4115](https://github.com/PostHog/posthog-js/pull/4115) [`86bb3a5`](https://github.com/PostHog/posthog-js/commit/86bb3a50c122852b47b7ced16bec239b801d05f2) Thanks [@DanielVisca](https://github.com/DanielVisca)! - add the posthog.metrics API (count, gauge, histogram) — alpha

  A statsd-style pre-aggregating metrics client for the PostHog Metrics product (alpha). Samples are folded into per-series aggregates in memory (counts sum, gauges keep the last value, histograms accumulate buckets) and flushed periodically as OTLP/JSON to `/i/v1/metrics` — one data point per series per flush window, no matter how many calls. No OpenTelemetry SDK setup required:

  ```ts
  posthog.metrics.count("orders_created", 1);
  posthog.metrics.gauge("active_connections", 42);
  posthog.metrics.histogram("api_latency", 187, { unit: "ms" });
  ```

  Configure via `metrics: { serviceName, environment, flushIntervalMs, maxSeriesPerFlush, beforeSend, ... }`. (2026-07-08)

### Patch Changes

- Updated dependencies [[`86bb3a5`](https://github.com/PostHog/posthog-js/commit/86bb3a50c122852b47b7ced16bec239b801d05f2)]:
  - @posthog/core@1.40.0
  - @posthog/types@1.393.0

## 1.398.7

### Patch Changes

- [#4113](https://github.com/PostHog/posthog-js/pull/4113) [`45f17ee`](https://github.com/PostHog/posthog-js/commit/45f17eeb14a5fefd160309e50b29ddad4d044c53) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix session replay leaking a shadow-root observer when a same-origin iframe is removed

  Follow-up to the shadow-observer iframe-teardown fix: `takeFullSnapshot`'s `onSerialize` registers every shadow root with the top-level document, so a root nested in a same-origin iframe was keyed to the wrong document and its observer/buffer were not disconnected when that iframe was removed (they lingered until the next full snapshot). `addShadowRoot` now derives the owning document from the host element, so per-document teardown matches iframe-nested roots too. (2026-07-08)

## 1.398.6

### Patch Changes

- [#4114](https://github.com/PostHog/posthog-js/pull/4114) [`c75c0ba`](https://github.com/PostHog/posthog-js/commit/c75c0baaaf107844de57a5ce496790cac6adcf8b) Thanks [@hpouillot](https://github.com/hpouillot)! - fix: avoid throwing when rrweb recorder cleanup cannot remove a listener
  (2026-07-08)

## 1.398.5

### Patch Changes

- [#4103](https://github.com/PostHog/posthog-js/pull/4103) [`be8242a`](https://github.com/PostHog/posthog-js/commit/be8242a209cdccfc7a2ec9869067af7045fbedb7) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Publish the code-split ESM toolbar bundle when the build emits one. The release tooling now recursively includes `dist/toolbar/` (with explicit JS content types for the strict-MIME ESM chunks) across the immutable, major-alias, and compatibility upload prefixes, and the workflow accepts the canonical `toolbar.js`/`toolbar.css` layout. This is a no-op against today's single-file build.
  (2026-07-08)

## 1.398.4

### Patch Changes

- [#4104](https://github.com/PostHog/posthog-js/pull/4104) [`ec5e401`](https://github.com/PostHog/posthog-js/commit/ec5e4010f49295d200bf714573e61e55e7296e58) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix session recordings missing their initial full snapshot after an idle session-id rotation

  When the session id rotated while the recorder was idle, the restarted recorder's Meta and FullSnapshot were appended to the previous session's buffer and shipped under the old session id, leaving the new recording unplayable until the next periodic snapshot. The buffer now rebinds on any session-id change regardless of idle state, and as a safety net the recorder requests a full snapshot whenever an incremental is about to ship for a session that has not produced one. (2026-07-08)

## 1.398.3

### Patch Changes

- [#4112](https://github.com/PostHog/posthog-js/pull/4112) [`38bb185`](https://github.com/PostHog/posthog-js/commit/38bb185fac9d0e20250620932e2dcbcf44dd1da9) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix session replay silently dropping shadow DOM mutations after an iframe teardown

  The single shared ShadowDomManager observes every shadow root on the page, but MutationBuffer.reset() disconnected it. That reset fires whenever any one buffer is torn down, so an iframe being removed or navigating away disconnected every shadow-root observer page-wide. Shadow DOM content (for example a widget mounted in an open shadow root) then stopped recording until the next periodic full snapshot re-registered it. Buffer teardown now releases only its own resources; global shadow observation is reset by takeFullSnapshot and on recording stop. (2026-07-08)

## 1.398.2

### Patch Changes

- [#4063](https://github.com/PostHog/posthog-js/pull/4063) [`24aadd5`](https://github.com/PostHog/posthog-js/commit/24aadd5b645766a64f72315a08ef7fc35cffb23e) Thanks [@posthog](https://github.com/apps/posthog)! - Fix a `RangeError: Maximum call stack size exceeded` that could originate from the shared `patch()` fetch/XHR wrapper. posthog-js wraps `window.fetch` in two independent places (tracing headers and session-recording network capture), so their restores routinely ran out of order. Previously an out-of-order restore silently no-op'd, leaving the wrapper in the call path; repeated start/stop cycles grew the wrapper chain without bound until a real `fetch` walked a chain deep enough to overflow the stack. Wrappers now delegate through a mutable link so any layer can be torn down even when newer wrappers sit on top of it, keeping the chain bounded. Header-injection and network-capture behavior is unchanged.
  (2026-07-07)

- [#4100](https://github.com/PostHog/posthog-js/pull/4100) [`e250a24`](https://github.com/PostHog/posthog-js/commit/e250a2409566a46592f1eb71f9c40b652385d13f) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop adding the gzip compression query parameter to browser SDK requests.
  (2026-07-07)

- [#4083](https://github.com/PostHog/posthog-js/pull/4083) [`f07e241`](https://github.com/PostHog/posthog-js/commit/f07e241bed4201978045cd7c86826c7feff3aebb) Thanks [@posthog](https://github.com/apps/posthog)! - fix(replay): harden session-replay network capture so instrumentation that throws (e.g. `new Request()` rejecting a URL/method) degrades gracefully and never breaks or misattributes the host application's own `xhr.open()` / `fetch()` calls
  (2026-07-07)

## 1.398.1

### Patch Changes

- [#4096](https://github.com/PostHog/posthog-js/pull/4096) [`5013ab6`](https://github.com/PostHog/posthog-js/commit/5013ab6acd64b4200304cdf9464805c06c07a05f) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop sending the deprecated `ver` query parameter to capture and session recording endpoints.
  (2026-07-07)

## 1.398.0

### Minor Changes

- [#4070](https://github.com/PostHog/posthog-js/pull/4070) [`ef119bf`](https://github.com/PostHog/posthog-js/commit/ef119bfbc4d39a9b10a6a774ca987c3fbac12519) Thanks [@posthog](https://github.com/apps/posthog)! - Add a `disableAutofocus` survey appearance option. When set, open-text survey questions no longer steal focus when they render, which is useful for embedded (inline) surveys that shouldn't grab the caret or scroll the page on load. Defaults to `false`, preserving the existing autofocus behavior.
  (2026-07-06)

## 1.397.0

### Minor Changes

- [#4089](https://github.com/PostHog/posthog-js/pull/4089) [`cc340db`](https://github.com/PostHog/posthog-js/commit/cc340dbc62b18d6f4fb8bb7b96c3944956b9b435) Thanks [@bs1180](https://github.com/bs1180)! - feat(web): add a `posthog-js/customizations` subpath entry point exposing the optional customizations (`setAllPersonProfilePropertiesAsPersonPropertiesForFlags`, the `before-send` sampling helpers, and the redux/kea loggers) as a proper ES module with bundled types, replacing the internal `posthog-js/lib/src/customizations` deep import. Also fixes the TypeScript definitions so `setAllPersonProfilePropertiesAsPersonPropertiesForFlags` accepts the instance passed to the `loaded` callback (the documented usage), and the `loaded` callback's instance type now includes `config`.
  (2026-07-06)

## 1.396.9

### Patch Changes

- [#4077](https://github.com/PostHog/posthog-js/pull/4077) [`2595440`](https://github.com/PostHog/posthog-js/commit/2595440b0e8771a59388a119ab56857de42b53ee) Thanks [@pauldambra](https://github.com/pauldambra)! - fix(web): stop retrying log batches forever when requests die before an HTTP response (status 0, e.g. an ad blocker) — after 3 consecutive such failures while the browser reports itself online, the logs pipeline stops sending and drops batches instead of buffering and retrying for the life of the page; the `online` event reopens it, and genuine offline periods still queue for the reconnect flush
  (2026-07-06)

## 1.396.8

### Patch Changes

- [#4062](https://github.com/PostHog/posthog-js/pull/4062) [`2af0026`](https://github.com/PostHog/posthog-js/commit/2af002652afd87401e299a18295da08443753e89) Thanks [@posthog](https://github.com/apps/posthog)! - fix(web): prevent an infinite-recursion stack overflow in the logs console capture. The console wrapper's own capture path can emit internal debug lines through PostHog's logger, which wrote back to the wrapped console and re-entered capture until the stack blew (`RangeError: Maximum call stack size exceeded`). The wrapper now exposes the original console method via `__rrweb_original__` (so the internal logger bypasses it) and guards against re-entrancy from any code that logs mid-capture.
  (2026-07-06)

## 1.396.7

### Patch Changes

- [#4080](https://github.com/PostHog/posthog-js/pull/4080) [`08cd27b`](https://github.com/PostHog/posthog-js/commit/08cd27bfd602ab378b2e48833ddf837abffbd8c2) Thanks [@marandaneto](https://github.com/marandaneto)! - fix(web): stop repeatedly hitting blocked feature flag and conversations polling endpoints after consecutive status-0 failures
  (2026-07-06)

## 1.396.6

### Patch Changes

- [#4053](https://github.com/PostHog/posthog-js/pull/4053) [`45d1b36`](https://github.com/PostHog/posthog-js/commit/45d1b36e517d9eeb3d68b0398d80599b88293386) Thanks [@posthog](https://github.com/apps/posthog)! - feat(web): add a graceful `shutdown()` to the browser client for parity with posthog-node, so isomorphic teardown code (e.g. the Nuxt module) that calls `posthog.shutdown()` on the client no longer throws `TypeError: shutdown is not a function`. It best-effort flushes the queued events and always resolves.
  (2026-07-03)

- [#4054](https://github.com/PostHog/posthog-js/pull/4054) [`f0657eb`](https://github.com/PostHog/posthog-js/commit/f0657eb867604175ed44f9f2f43762c93db7ebf6) Thanks [@posthog](https://github.com/apps/posthog)! - fix(web): detect our own feature-flag request timeouts via a `timedOut` flag instead of the abort reason, so they are logged at `warn` (not `error`) on browsers that don't propagate `controller.abort(reason)` — keeping benign timeouts out of error tracking's console-error capture
  (2026-07-03)

- [#4031](https://github.com/PostHog/posthog-js/pull/4031) [`94a0530`](https://github.com/PostHog/posthog-js/commit/94a053043847293a4427e315e67c798b58894107) Thanks [@posthog](https://github.com/apps/posthog)! - Improve survey display reliability:
  - **posthog-js**: refresh the cached `$surveys` definitions after a short TTL (stale-while-revalidate) so server-side changes such as switching a survey from popover to API propagate to long-lived tabs without a page reload.
  - **posthog-js**: add `posthog.surveys.markSurveyAsSeen(surveyId, { iteration })` so custom integrators that render surveys through their own backend can honour the "already seen" and wait-period checks.
  - **posthog-react-native**: guarantee the survey `Modal` notifies its parent on close even when iOS `Modal.onDismiss` fails to fire, so the transparent full-screen modal can no longer stay mounted intercepting touches and freezing the app. (2026-07-03)

- Updated dependencies [[`45d1b36`](https://github.com/PostHog/posthog-js/commit/45d1b36e517d9eeb3d68b0398d80599b88293386)]:
  - @posthog/types@1.392.1

## 1.396.5

### Patch Changes

- [#4050](https://github.com/PostHog/posthog-js/pull/4050) [`d7cf13b`](https://github.com/PostHog/posthog-js/commit/d7cf13bf13a0c3c57f3f25a15ef69679f0456f0d) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Prevent uncaught `getComputedStyle` crashes in heatmaps and autocapture when the event target is a cross-realm element (e.g. from an iframe or synthetic event)
  (2026-07-02)
- Updated dependencies [[`5e7e132`](https://github.com/PostHog/posthog-js/commit/5e7e132757682e4f91d40601506b635f346c7b67)]:
  - @posthog/core@1.39.5

## 1.396.4

### Patch Changes

- [#4035](https://github.com/PostHog/posthog-js/pull/4035) [`18e543b`](https://github.com/PostHog/posthog-js/commit/18e543b301705048b2eef0d864088541a09a3150) Thanks [@posthog](https://github.com/apps/posthog)! - fix(web): isolate `onFeatureFlags` callbacks so a throwing user handler no longer breaks the remaining callback chain or gets misattributed as an SDK error
  (2026-07-01)

- [#4039](https://github.com/PostHog/posthog-js/pull/4039) [`15bcb42`](https://github.com/PostHog/posthog-js/commit/15bcb42e3fa97bfec8de87a4118ee870b960d41f) Thanks [@github-actions](https://github.com/apps/github-actions)! - fix(replay): measure `$snapshot_bytes` as UTF-8 byte length instead of UTF-16 string length, so non-ASCII session replay payloads are counted accurately against the message size limit
  (2026-07-01)

## 1.396.3

### Patch Changes

- [#4020](https://github.com/PostHog/posthog-js/pull/4020) [`e0ad8ef`](https://github.com/PostHog/posthog-js/commit/e0ad8ef9f53f2113122681b74c7436a8df060699) Thanks [@posthog](https://github.com/apps/posthog)! - Fix `TypeError: ....at is not a function` thrown by the bundled `web-vitals` dependency on browsers that predate `Array.prototype.at()` (Chrome <92, iOS Safari <15.4). The web-vitals entrypoints now install a tiny `Array.prototype.at` polyfill before web-vitals runs, so web vitals capture works again on older browsers instead of crashing with an unhandled error.
  (2026-06-30)

## 1.396.2

### Patch Changes

- [#4003](https://github.com/PostHog/posthog-js/pull/4003) [`b6261e7`](https://github.com/PostHog/posthog-js/commit/b6261e7ede71a2d92215eab365b43f33cb5c4863) Thanks [@marandaneto](https://github.com/marandaneto)! - Include a Promise polyfill in the IE11 bundle and avoid Promise-dependent async compression paths when Promise support is unavailable.
  (2026-06-29)

## 1.396.1

### Patch Changes

- [#3999](https://github.com/PostHog/posthog-js/pull/3999) [`cdeae17`](https://github.com/PostHog/posthog-js/commit/cdeae17236f08f1950a04a2478fbd3ef550ca292) Thanks [@marandaneto](https://github.com/marandaneto)! - Fall back to uncompressed browser requests when gzip encoding fails.
  (2026-06-29)

## 1.396.0

### Minor Changes

- [#3987](https://github.com/PostHog/posthog-js/pull/3987) [`74cc6bb`](https://github.com/PostHog/posthog-js/commit/74cc6bb6f255b944846567406dfac449be17095c) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Add a `get_current_url` config option that overrides the URL used for client-side URL targeting — session replay URL triggers, the session replay URL blocklist, survey URL display conditions, product tour URL conditions, web experiment URL conditions, and autocapture URL allow/ignore lists. These match against `window.location.href` directly, which does not reflect a `$current_url` rewritten in `before_send`. Apps where the browser URL is not meaningful for targeting (e.g. Electron/desktop builds served from a generated host) can now return the logical URL to match against. Defaults to `window.location.href` when not set.
  (2026-06-29)

### Patch Changes

- Updated dependencies [[`74cc6bb`](https://github.com/PostHog/posthog-js/commit/74cc6bb6f255b944846567406dfac449be17095c)]:
  - @posthog/types@1.392.0

## 1.395.0

### Minor Changes

- [#3977](https://github.com/PostHog/posthog-js/pull/3977) [`6200888`](https://github.com/PostHog/posthog-js/commit/6200888e5741dea2e6e11a5da1c98b6c79e62a3f) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add `getAllFeatureFlags()`, which returns all currently loaded feature flags as structured `FeatureFlagResult`s (`key`, `enabled`, `variant`, `payload`). It is a synchronous read of the cached flags and does not send a `$feature_flag_called` event.
  (2026-06-26)

### Patch Changes

- Updated dependencies [[`6200888`](https://github.com/PostHog/posthog-js/commit/6200888e5741dea2e6e11a5da1c98b6c79e62a3f)]:
  - @posthog/core@1.38.0

## 1.394.0

### Minor Changes

- [#3986](https://github.com/PostHog/posthog-js/pull/3986) [`919abca`](https://github.com/PostHog/posthog-js/commit/919abcaea82513bc0422d398bf26ff03810e69ad) Thanks [@ioannisj](https://github.com/ioannisj)! - Capture the `$device_model` super-property on Android Chromium via `navigator.userAgentData.getHighEntropyValues(['model'])`. Resolved once during init and sent on subsequent events; opt out with `disableDeviceModel: true`.
  (2026-06-26)

## 1.393.6

### Patch Changes

- [#3965](https://github.com/PostHog/posthog-js/pull/3965) [`6ef9179`](https://github.com/PostHog/posthog-js/commit/6ef91798097d59950e3787cbb20fe95d5cde9401) Thanks [@marandaneto](https://github.com/marandaneto)! - Handle request serialization errors without throwing or blocking queued requests.
  (2026-06-26)

## 1.393.5

### Patch Changes

- [#3960](https://github.com/PostHog/posthog-js/pull/3960) [`619d318`](https://github.com/PostHog/posthog-js/commit/619d31827e780fecd4d644fb99063d878764fb8e) Thanks [@marandaneto](https://github.com/marandaneto)! - Improve console log capture performance for truncated large objects.
  (2026-06-25)

## 1.393.4

### Patch Changes

- [#3942](https://github.com/PostHog/posthog-js/pull/3942) [`c9c8925`](https://github.com/PostHog/posthog-js/commit/c9c8925b1c63d2f02c3caeef5dc962ad31866459) Thanks [@hpouillot](https://github.com/hpouillot)! - Fix browser console log capture when session activity timestamps are missing and refresh session attributes for each log.
  (2026-06-24)
- Updated dependencies [[`c9c8925`](https://github.com/PostHog/posthog-js/commit/c9c8925b1c63d2f02c3caeef5dc962ad31866459)]:
  - @posthog/core@1.37.2

## 1.393.3

### Patch Changes

- [#3945](https://github.com/PostHog/posthog-js/pull/3945) [`f94deaf`](https://github.com/PostHog/posthog-js/commit/f94deaf3eee16e2ff96505d44f0fbcd055dff057) Thanks [@ioannisj](https://github.com/ioannisj)! - fix(surveys): guard handlePageUnload against version-skewed surveys instance missing the method
  (2026-06-24)

## 1.393.2

### Patch Changes

- [#3944](https://github.com/PostHog/posthog-js/pull/3944) [`1c9a811`](https://github.com/PostHog/posthog-js/commit/1c9a811d36e390562b6b2d30e0270696e6c05ffe) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop logging a misleading "upgrade your PostHog server" warning for valid v2 flags responses that have no flags.
  (2026-06-24)

## 1.393.1

### Patch Changes

- [#3919](https://github.com/PostHog/posthog-js/pull/3919) [`99bad9c`](https://github.com/PostHog/posthog-js/commit/99bad9c8332f5511b1b8caf33dd6f0fd9489c742) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay network capture: add an opt-in streaming reader for request/response bodies that stops at the payload size limit instead of buffering the whole body and then discarding it — bounding memory and pre-request latency when a body is very large. It reads only a clone of the body, so it never consumes the stream the page itself reads, and always resolves (never rejects) into the page's `fetch`. Off by default; enabled for `defaults: '2026-06-25'` and settable directly via `session_recording.streamNetworkBody`.
  (2026-06-24)
- Updated dependencies [[`99bad9c`](https://github.com/PostHog/posthog-js/commit/99bad9c8332f5511b1b8caf33dd6f0fd9489c742)]:
  - @posthog/types@1.391.1

## 1.393.0

### Minor Changes

- [#3921](https://github.com/PostHog/posthog-js/pull/3921) [`c28b161`](https://github.com/PostHog/posthog-js/commit/c28b16143d04caade1d024819017b89cef3162ad) Thanks [@marandaneto](https://github.com/marandaneto)! - Add `disable_capture_url_hashes` to strip URL fragments from automatically captured URLs. It is disabled by default for backwards compatibility, and enabled automatically when `config.defaults` is `'2026-06-25'` or later. Enabling it (either explicitly or via the `'2026-06-25'` defaults) is a breaking behavior change for SPAs that rely on URL hashes for routing or analytics, because hash-based routes will be collapsed to the same URL without the fragment in fields such as `$current_url`, `$initial_current_url`, `$session_entry_url`, autocapture `$elements[*].attr__href`, `$external_click_url`, replay `href` URLs, heatmaps, web vitals `$current_url`, logs `url.full`, conversations `current_url`/`request_url`, or Next.js Pages Router `$pageview` `$current_url`.

  If you only want to capture some hashes, leave hash capture enabled and use `before_send` to remove or redact sensitive hash values before events are sent. (2026-06-23)

### Patch Changes

- Updated dependencies [[`c28b161`](https://github.com/PostHog/posthog-js/commit/c28b16143d04caade1d024819017b89cef3162ad)]:
  - @posthog/core@1.36.0
  - @posthog/types@1.391.0

## 1.392.0

### Minor Changes

- [#3895](https://github.com/PostHog/posthog-js/pull/3895) [`ce528ed`](https://github.com/PostHog/posthog-js/commit/ce528ed73936bbefa47f52e90cce8e11bb4205cc) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Console log auto-capture (`logs: { captureConsoleLogs: true }`) now flows through the same pipeline as `posthog.captureLog()`, `posthog.logger.*`, and PostHog's other SDKs, instead of OpenTelemetry. As a result:
  - the bundled OpenTelemetry dependencies are removed, shrinking the lazily-loaded logs chunk
  - auto-captured console logs now run through `logs.beforeSend` (the same hook as `captureLog`/`logger.*`), so you can redact or drop sensitive console output before it's sent. To treat console logs differently from manual logs, branch on the record's `log.source` attribute: auto-captured console logs set it to `console.<method>` (e.g. `console.error`), while manual `captureLog`/`logger.*` logs leave it unset
  - console logs now link to the person's profile: they carry the person id as `posthogDistinctId`, the attribute PostHog uses to associate logs with a person ([docs](https://posthog.com/docs/logs/link-person)). The old path used `distinct_id`, which isn't used for person linking by default, so console logs previously didn't appear on person profiles unless you'd configured a custom key.

  Console logs keep their `posthog-browser-logs` `service.name`, their `console` instrumentation scope, and their `log.source: console.<level>` attribute.

  As part of moving onto the shared pipeline, console records now use PostHog's standard log field names — the same ones programmatic web logs and other SDKs use, and the ones the Logs UI surfaces. For the fields below the **values are unchanged** — only the attribute names/locations differ:
  - `distinct_id` → `posthogDistinctId` (record attribute)
  - `location.href` → `url.full` (record attribute; same value — the page URL)
  - `session.id` (resource attribute) → `sessionId` (record attribute) — renamed and moved
  - `host` and `window.id` move from resource attributes to record attributes (names unchanged)
  - records also now carry the standard SDK context shared by other logs, including `feature_flags`

  For most projects this needs no action — these are already the canonical log fields. The only thing to update is a saved Logs query or dashboard built specifically on an **old** console attribute name, for example:
  - `attributes.distinct_id` → `attributes.posthogDistinctId`
  - `attributes.location.href` → `attributes.url.full`
  - `resource.attributes.session.id` → `attributes.sessionId`
  - `resource.attributes.host` / `resource.attributes.window.id` → `attributes.host` / `attributes.window.id` (2026-06-22)

### Patch Changes

- Updated dependencies [[`ce528ed`](https://github.com/PostHog/posthog-js/commit/ce528ed73936bbefa47f52e90cce8e11bb4205cc)]:
  - @posthog/core@1.35.4

## 1.391.9

### Patch Changes

- [#3922](https://github.com/PostHog/posthog-js/pull/3922) [`26aa9ba`](https://github.com/PostHog/posthog-js/commit/26aa9ba470313835ec81eebaa156b7620b287274) Thanks [@posthog](https://github.com/apps/posthog)! - Exception autocapture: posthog-js's own fetch timeout now aborts with an explicit, descriptive reason (`PostHog request timed out after <n>ms`) instead of a reason-less `DOMException: AbortError: signal is aborted without reason`. This keeps `name === 'AbortError'` so existing timeout handling (e.g. feature flag timeout detection) is unchanged, but makes our own timeouts identifiable and stops them being re-captured as noise by console-error exception autocapture.
  (2026-06-22)

## 1.391.8

### Patch Changes

- [#3908](https://github.com/PostHog/posthog-js/pull/3908) [`1fce04f`](https://github.com/PostHog/posthog-js/commit/1fce04f79240971dc2776e4d9381dadeb0aff1c3) Thanks [@marandaneto](https://github.com/marandaneto)! - Apply CSP stylesheet preparation hook to Product Tours styles.
  (2026-06-22)

## 1.391.7

### Patch Changes

- [#3914](https://github.com/PostHog/posthog-js/pull/3914) [`dac4edb`](https://github.com/PostHog/posthog-js/commit/dac4edb389d0c5b6d146206a37c3a2123c7a8710) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay network capture: redact credential-bearing headers on both request and response (previously only request), and match credential-shaped custom header names by substring (e.g. `x-gist-encoded-user-token`) in addition to the exact deny list - avoiding accidental capture of tokens/cookies in recordings.
  (2026-06-22)

## 1.391.6

### Patch Changes

- [#3901](https://github.com/PostHog/posthog-js/pull/3901) [`049eeb6`](https://github.com/PostHog/posthog-js/commit/049eeb654138ba3e3345665b94046e29e8f8c899) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop adding the unused `beacon` query parameter to browser SDK sendBeacon requests.
  (2026-06-22)

- [#3900](https://github.com/PostHog/posthog-js/pull/3900) [`3ee8667`](https://github.com/PostHog/posthog-js/commit/3ee8667652fbd77b4e2b764bc4c19d748ef90c06) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop adding the unused `ip` query parameter to browser SDK requests.
  (2026-06-22)

## 1.391.5

### Patch Changes

- [#3915](https://github.com/PostHog/posthog-js/pull/3915) [`beaccc3`](https://github.com/PostHog/posthog-js/commit/beaccc392d840a201412e28bebda157004f88adb) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay: apply the existing base64 image size cap (`maxBase64ImageLength`) to SVG `<image>` elements with `data:` URIs on both `href` and `xlink:href`. Previously the cap only covered `<img>` elements, so large inline data URIs inside SVGs were recorded in full - this also covers them in mutations, replacing oversized ones with the striped placeholder.
  (2026-06-22)

## 1.391.4

### Patch Changes

- [#3913](https://github.com/PostHog/posthog-js/pull/3913) [`ee9f2a8`](https://github.com/PostHog/posthog-js/commit/ee9f2a839e0e05f27a612f2be29c0a4eda6bcdca) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay network capture: expand the default payload host deny list to skip third-party analytics, RUM, and session-replay telemetry whose payloads have no replay value - Datadog, Segment, RudderStack, Amplitude, Mixpanel, Hotjar (both `.com` and `.io`), and FullStory. Also covers both Google Analytics beacon hosts (`google-analytics.com`, plus `analytics.google.com` which gtag uses when Google Signals is enabled) and widens New Relic to `nr-data.net`.
  (2026-06-22)

## 1.391.3

### Patch Changes

- [#3909](https://github.com/PostHog/posthog-js/pull/3909) [`ab4a220`](https://github.com/PostHog/posthog-js/commit/ab4a2203392af6e63225fcfc93483bc8577c16ae) Thanks [@marandaneto](https://github.com/marandaneto)! - Avoid `style-src-attr` CSP violations when diffing rrweb style mutations.
  (2026-06-22)

- [#3912](https://github.com/PostHog/posthog-js/pull/3912) [`78ac40c`](https://github.com/PostHog/posthog-js/commit/78ac40c5e69a016455abe0fbb2ef94f6f4302e8a) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay network capture: never record binary/asset response or request bodies (image, video, audio, font, octet-stream, pdf, zip, wasm) even when `recordBody` is enabled - they bloat recordings, duplicate what the replay already shows, and the body is no longer read.
  (2026-06-22)

## 1.391.2

### Patch Changes

- [#3903](https://github.com/PostHog/posthog-js/pull/3903) [`6b21f77`](https://github.com/PostHog/posthog-js/commit/6b21f77291aeea64ce8229eb28196d1acacc20ce) Thanks [@marandaneto](https://github.com/marandaneto)! - Validate custom event UUID overrides and generate new UUIDs when invalid.
  (2026-06-19)
- Updated dependencies [[`6b21f77`](https://github.com/PostHog/posthog-js/commit/6b21f77291aeea64ce8229eb28196d1acacc20ce)]:
  - @posthog/core@1.35.3
  - @posthog/types@1.390.2

## 1.391.1

### Patch Changes

- [#3899](https://github.com/PostHog/posthog-js/pull/3899) [`d090a7c`](https://github.com/PostHog/posthog-js/commit/d090a7c295b2a9990cd83c2be5f051a21e27fc2e) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Surveys: re-check eligibility when a popover's display delay elapses, instead of only re-checking the URL.

  A survey with a display delay could be queued while a visitor was still anonymous (the targeting flag passed for the anonymous profile), and then displayed after the delay even though `identify()` had reloaded feature flags and the survey's internal targeting flag was now false for the identified profile (e.g. a "show once per user" survey the person had already dismissed). The delayed display now re-runs the full display predicate (eligibility, URL/device/selector conditions, event/action trigger, and feature flags) before rendering, so a survey that became ineligible during the delay is no longer shown. Pending delayed surveys are also cancelled promptly when a later evaluation cycle finds them ineligible. (2026-06-19)

## 1.391.0

### Minor Changes

- [#3885](https://github.com/PostHog/posthog-js/pull/3885) [`5392a55`](https://github.com/PostHog/posthog-js/commit/5392a55f75ac94e98bb49a04db9453e62e188927) Thanks [@pauldambra](https://github.com/pauldambra)! - feat(replay): capture canvas at reduced resolution

  Adds `session_recording.canvasCapture.resolutionScale` - a `(0, 1]` fraction of the canvas display size to capture replay frames at. The captured bitmap is downscaled (pixel-area savings are quadratic) while the canvas's true display size is still recorded, so playback stretches the smaller frame back to the correct dimensions and aspect ratio - only sharpness drops, never layout. It defaults to `1` (full resolution, matching today's behaviour), and the latest `defaults` bundle (`2026-05-30`) opts new installs into `0.6`.

  The canvas's true display size travels with each frame through the encode worker (as required message fields), so the encoded reply is always drawn back to the correct dimensions — no per-canvas state is retained on the main thread, and downscaling can never mislabel a canvas's dimensions. At full resolution the captured pixels are unchanged (the quality resampling hint is only applied when actually downscaling); the emitted `drawImage` now always uses the explicit destination-size form, which is pixel-equivalent on replay.

  Mechanically, `@posthog/rrweb`'s canvas FPS-snapshot observer takes an optional `canvasResolutionScale` record option and downscales each captured frame accordingly. (2026-06-19)

### Patch Changes

- Updated dependencies [[`5392a55`](https://github.com/PostHog/posthog-js/commit/5392a55f75ac94e98bb49a04db9453e62e188927)]:
  - @posthog/types@1.390.1

## 1.390.2

### Patch Changes

- [#3868](https://github.com/PostHog/posthog-js/pull/3868) [`a5dd54a`](https://github.com/PostHog/posthog-js/commit/a5dd54afbc10dc2df32f401a68e57e2887b0f35e) Thanks [@pauldambra](https://github.com/pauldambra)! - fix(replay): scope the session-recording flushed-size tracker to the session

  `$sdk_debug_replay_flushed_size` was stored as a single device-global value in persistence and only reset on an in-page session rotation, so it leaked across page loads and tabs and over-counted on returning visitors. The tracker now keys the running total to the current session id, so a new session starts from zero and a fresh load reading an ongoing session sees the correct total.

  The internal persistence key backing this counter (`$sess_rec_flush_size`) was also unintentionally attached to every captured event as a super-property; it is now marked hidden so it no longer ships on events. The value remains available on session-replay debug events as `$sdk_debug_replay_flushed_size`. (2026-06-17)

## 1.390.1

### Patch Changes

- [#3784](https://github.com/PostHog/posthog-js/pull/3784) [`e25e629`](https://github.com/PostHog/posthog-js/commit/e25e629a8bb11a0f467a5c69241130bcaba600bd) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Surveys: event-triggered surveys are now scoped to the page load the event fired in, and only persist across a page reload once they have actually been shown.

  Previously an event armed a survey by writing it to localStorage, where it stayed until shown. Because the activation survived reloads and the URL condition was only checked at display time, a survey armed by an exit-intent event (which fires as the user is leaving or reloading) could surface on a later page load with no event behind it. Activations now live in memory until the survey is shown, so an armed-but-unshown survey no longer reappears after a reload.

  Once a survey is shown it is promoted to persistence, so a non-repeatable survey survives a reload and re-displays until the user dismisses or answers it (instead of vanishing if they reload before interacting). Repeatable surveys (`schedule: 'always'` or "Show every time the event is captured") are still consumed when shown, so each captured trigger shows them once. Product tours follow the same model. Cross-page deferral (arm on one full page load, display on a later one) is no longer supported via event triggers; use audience targeting for that. (2026-06-17)

## 1.390.0

### Minor Changes

- [#3869](https://github.com/PostHog/posthog-js/pull/3869) [`81b79fb`](https://github.com/PostHog/posthog-js/commit/81b79fb9bcab3f4619e8fc7f1022f2ab24936b4e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add a `beforeSend` option to the logs config, so you can inspect, redact, or drop log records before they're sent:

  ```js
  posthog.init("<token>", {
    logs: {
      beforeSend: (log) => {
        // return null to drop the log, or return the (optionally modified) log to keep it
        if (log.body.includes("password")) {
          return null;
        }
        return log;
      },
    },
  });
  ```

  `beforeSend` accepts a single function or an array of functions (applied left to right); returning `null` from any of them drops the record. It runs for logs sent via both `posthog.captureLog()` and `posthog.logger.*`. (2026-06-17)

### Patch Changes

- Updated dependencies [[`81b79fb`](https://github.com/PostHog/posthog-js/commit/81b79fb9bcab3f4619e8fc7f1022f2ab24936b4e)]:
  - @posthog/types@1.390.0

## 1.389.1

### Patch Changes

- [#3875](https://github.com/PostHog/posthog-js/pull/3875) [`43b4137`](https://github.com/PostHog/posthog-js/commit/43b413713440e7d62739d56ee7ffa01a6cf45678) Thanks [@marandaneto](https://github.com/marandaneto)! - Limit retries for transport failures without an HTTP response.
  (2026-06-17)

## 1.389.0

### Minor Changes

- [#3865](https://github.com/PostHog/posthog-js/pull/3865) [`b469830`](https://github.com/PostHog/posthog-js/commit/b469830a308761005c963872c349de5fa4b35f39) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - The browser's programmatic logs API (`posthog.captureLog()` / `posthog.logger.*`) now runs through the shared `@posthog/core` logs pipeline that React Native already uses — no change to the public API or existing behavior. Log delivery is more resilient as a result: oversized batches are split automatically, failed sends retry with exponential backoff, and delivery resumes when the browser comes back online.
  (2026-06-17)

### Patch Changes

- Updated dependencies [[`b469830`](https://github.com/PostHog/posthog-js/commit/b469830a308761005c963872c349de5fa4b35f39)]:
  - @posthog/core@1.35.0
  - @posthog/types@1.389.0

## 1.388.2

### Patch Changes

- [#3870](https://github.com/PostHog/posthog-js/pull/3870) [`5edfee1`](https://github.com/PostHog/posthog-js/commit/5edfee1575860dda0a5bb099bc0e621ba6668bbb) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix `updateFlags(flags, payloads, { merge: true })` baking an active feature flag override into the stored flags. The merge now seeds from the raw stored flags rather than the override-applied values, so clearing the override afterwards correctly restores the original flag.
  (2026-06-17)

## 1.388.1

### Patch Changes

- [#3851](https://github.com/PostHog/posthog-js/pull/3851) [`5c453cd`](https://github.com/PostHog/posthog-js/commit/5c453cd240788e45459dd08be6248d60a1cf1a73) Thanks [@marandaneto](https://github.com/marandaneto)! - Apply CSP nonce preparation hooks to style and script elements appended by site apps.
  (2026-06-17)

## 1.388.0

### Minor Changes

- [#3863](https://github.com/PostHog/posthog-js/pull/3863) [`b6bc9be`](https://github.com/PostHog/posthog-js/commit/b6bc9be241d6af91cae9d63b3fbb5b1d7ac8f343) Thanks [@marandaneto](https://github.com/marandaneto)! - Add autocapture-only CSS selector opt-outs for web interactions.
  (2026-06-17)

### Patch Changes

- Updated dependencies [[`b6bc9be`](https://github.com/PostHog/posthog-js/commit/b6bc9be241d6af91cae9d63b3fbb5b1d7ac8f343)]:
  - @posthog/types@1.388.0

## 1.387.0

### Minor Changes

- [#3709](https://github.com/PostHog/posthog-js/pull/3709) [`c6c163a`](https://github.com/PostHog/posthog-js/commit/c6c163aefb093d5609977ae243b056f96a2d3b4e) Thanks [@posthog](https://github.com/apps/posthog)! - Add `unsetPersonProperties()` to remove person properties, the counterpart to `setPersonProperties()`. Previously the only way to unset a person property was to hand-pass a `$unset` array inside a `capture()` call.
  (2026-06-16)

### Patch Changes

- [#3756](https://github.com/PostHog/posthog-js/pull/3756) [`b3ec845`](https://github.com/PostHog/posthog-js/commit/b3ec8453d3678bd7ab6737b25bae003e61117ef9) Thanks [@archievi](https://github.com/archievi)! - Drop the event and log a warning when a `before_send` hook removes the `token` property, instead of silently sending an event that ingest rejects with a 401.
  (2026-06-16)

- [#3860](https://github.com/PostHog/posthog-js/pull/3860) [`c9c7df1`](https://github.com/PostHog/posthog-js/commit/c9c7df1e7f3ae6152aa80f98b49be206fdff1b23) Thanks [@marandaneto](https://github.com/marandaneto)! - Add `$unset` to capture options and pass it through in browser capture payloads.
  (2026-06-16)

- [#3855](https://github.com/PostHog/posthog-js/pull/3855) [`fadaa4f`](https://github.com/PostHog/posthog-js/commit/fadaa4f38e9216cd5c8b43127202dbb4e8f5629a) Thanks [@haacked](https://github.com/haacked)! - Stop sending the `ip` query parameter on feature flag requests. The flags endpoint ignores it, and some ad blockers match `/flags…ip=` to block flag evaluation on any domain. Dropping it from flag requests avoids the block with no functional change. Event and session recording requests are unchanged.
  (2026-06-16)

- [#3830](https://github.com/PostHog/posthog-js/pull/3830) [`0d837f5`](https://github.com/PostHog/posthog-js/commit/0d837f5aed4c7360b815a35866aba8f1a9a11852) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Avoid reloading exception and dead-click autocapture external scripts when they are already present.
  (2026-06-16)

- [#3853](https://github.com/PostHog/posthog-js/pull/3853) [`f95a0ec`](https://github.com/PostHog/posthog-js/commit/f95a0ec68270bf9116d29875733c1a43e9b91331) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Capture native Fullscreen API transitions in session replay. Entering native fullscreen (`element.requestFullscreen()`) is rendered by the browser via the UA `:fullscreen` pseudo-class with no DOM mutation, so the recorder previously captured nothing and replays showed the element at its pre-fullscreen size with drifted click coordinates. The recorder now emits a reserved custom event on `fullscreenchange` (standard plus `webkit`/`moz`/`MS` prefixes), and the replayer re-applies fullscreen layout to the element on playback (including when scrubbing into a fullscreen region) via a reserved `rr_fullscreen` attribute, consistent with rrweb's existing `rr_*` attribute namespace.

  Known limitation: fullscreen of an element inside a same-origin iframe is recorded against the `<iframe>` element rather than the inner element, so replay pins the iframe. (2026-06-16)

- Updated dependencies [[`b3ec845`](https://github.com/PostHog/posthog-js/commit/b3ec8453d3678bd7ab6737b25bae003e61117ef9), [`c9c7df1`](https://github.com/PostHog/posthog-js/commit/c9c7df1e7f3ae6152aa80f98b49be206fdff1b23), [`c6c163a`](https://github.com/PostHog/posthog-js/commit/c6c163aefb093d5609977ae243b056f96a2d3b4e)]:
  - @posthog/core@1.33.0
  - @posthog/types@1.387.0

## 1.386.8

### Patch Changes

- [#3838](https://github.com/PostHog/posthog-js/pull/3838) [`3094f73`](https://github.com/PostHog/posthog-js/commit/3094f733bfda34b09b5bc14ad919898b95a189f3) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix(replay): discard the prior session's buffer when start() bails out a pending stop(). On a stopSessionRecording() → reset() → identify(newUser) → startSessionRecording() sequence, stopSessionRecording() takes the async compression-drain path, deferring its buffer flush and teardown. start() correctly invalidates that pending cleanup so the new recorder survives, but it left the stopped session's snapshot buffer in place. The re-entrant session-id restart then flushed those previous-user snapshots under the OLD session id, producing a mixed-distinct_id session that server-side `any(distinct_id)` attribution resolves to the wrong person — recordings showing the previous user's identity. start() now clears that stale buffer alongside invalidating the compression queue, matching the drop-trailing-data trade-off the bailed-out stop() path already accepts.
  (2026-06-15)

## 1.386.7

### Patch Changes

- [#3837](https://github.com/PostHog/posthog-js/pull/3837) [`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad) Thanks [@marandaneto](https://github.com/marandaneto)! - Add missing bugs metadata to package manifests.
  (2026-06-15)

- [#3832](https://github.com/PostHog/posthog-js/pull/3832) [`d3a9462`](https://github.com/PostHog/posthog-js/commit/d3a9462b8b21994764bdd2802973d82ffe472294) Thanks [@archievi](https://github.com/archievi)! - Surveys: guard the remaining unprotected `localStorage` accesses (`reset()` and the `lastSeenSurveyDate` write) so a `SecurityError` in cross-origin iframes is swallowed instead of bubbling up to user monitoring.
  (2026-06-15)
- Updated dependencies [[`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad)]:
  - @posthog/core@1.32.4
  - @posthog/types@1.386.4

## 1.386.6

### Patch Changes

- [#3804](https://github.com/PostHog/posthog-js/pull/3804) [`a27b163`](https://github.com/PostHog/posthog-js/commit/a27b16305eaef7fa8b4b36e6d2ffff1dbec7ba6b) Thanks [@pauldambra](https://github.com/pauldambra)! - fix(product-tours): drop the cached tours blob when product tours is not enabled

  Tours fetched while product tours was enabled are cached under `ph_product_tours` in the main persistence blob. Once product tours is disabled (remote config or the `disable_product_tours` option) that cache was never cleaned up, so a potentially large stale blob kept riding on every persistence write — and on every cross-tab `storage` event those writes broadcast. `onRemoteConfig` now clears the cached tours whenever product tours resolves to disabled; they are re-fetched if it is ever re-enabled. (2026-06-11)

## 1.386.5

### Patch Changes

- [#3801](https://github.com/PostHog/posthog-js/pull/3801) [`bd06ac7`](https://github.com/PostHog/posthog-js/commit/bd06ac7c09f48dc31b3019525561536452297b8d) Thanks [@ksvat](https://github.com/ksvat)! - fix(replay): prevent silent recorder teardown on session-id rotation. When the session id rotates during active rrweb capture, `_updateWindowAndSessionIds` calls `stop()` then synchronously `start('session_id_changed')`. If `stop()` took the `_stopAfterCompressionQueueDrains` path (which fires whenever the compression queue is non-empty — common during steady recording), its async cleanup would later resolve and call `_teardown()` against the freshly-started recorder, stopping rrweb, removing event listeners, and emptying the V2 trigger-group matchers. From that point on, the recorder's `status` getter kept reporting `active`/`sampled` (the `_strategy` reference was still set), but rrweb was no longer producing events, no listeners were registered, and no `$snapshot` data reached the server — the session looked recording-eligible from event metadata yet produced no replay. `start()` now invalidates the compression-queue state (generation bump plus reset of the stop-in-progress flag and queued-event count), so any pending cleanup from a prior `stop()` bails at its existing generation check and a later `stop()` of the new recorder is not mistaken for the old in-progress one. Affects long-running tabs that rotate session id mid-use (idle timeout, session-past-max-length, or `posthog.reset()`).
  (2026-06-11)

## 1.386.4

### Patch Changes

- [#3767](https://github.com/PostHog/posthog-js/pull/3767) [`fdc07f3`](https://github.com/PostHog/posthog-js/commit/fdc07f32f886602504d7c1132adfbcccdb4112ec) Thanks [@arnohillen](https://github.com/arnohillen)! - replay: jump scrolls instantly when seeking past pages that use `scroll-behavior: smooth`. During fast-forward the replayer applied scrolls with `behavior: 'auto'`, which inherits the page's CSS `scroll-behavior` — so on sites that set `scroll-behavior: smooth` (e.g. Silk bottom sheets/modals) a seeked scroll animated from 0 instead of jumping, leaving scroll-revealed content (the open sheet) out of view and showing only the backdrop until the animation caught up. Sync scrolls now use `behavior: 'instant'`, matching the method's stated intent that smooth scrolling be disabled while fast-forwarding. Full snapshot rebuilds apply their initial offset with `behavior: 'instant'` too, so the document-level scroll doesn't animate either.
  (2026-06-11)

## 1.386.3

### Patch Changes

- [#3760](https://github.com/PostHog/posthog-js/pull/3760) [`5ddfd44`](https://github.com/PostHog/posthog-js/commit/5ddfd44d21ebcc17df65466dd03226e278e4a89d) Thanks [@benben](https://github.com/benben)! - fix(conversations): re-attach the support widget after SPA navigations that replace `document.body` (e.g. Turbo Drive), so the widget no longer disappears until a full page reload
  (2026-06-11)

- [#3690](https://github.com/PostHog/posthog-js/pull/3690) [`dbf2377`](https://github.com/PostHog/posthog-js/commit/dbf23777e1c14a811c67697684d56145518ebe16) Thanks [@pauldambra](https://github.com/pauldambra)! - fix(sessionid): keep the session id stable across tabs

  A session now rotates only when every tab has been idle past the timeout, rather than whenever a single background tab decides it is idle. On the active event path an idle tab re-reads the session id from storage before rotating: if a sibling tab kept the session alive it does not rotate, and if a sibling already rotated it adopts that id instead of minting a new one. This removes spurious cross-tab session fragmentation (inflated session counts, truncated session durations, split replays). When a sibling session is adopted, `onSessionId` handlers fire with `changeReason.crossTabAdoption: true` so session recording, pageview state, and session-scoped properties follow the new session. When `persistence_save_debounce_ms > 0` (the `2026-05-30` default) the refresh reads only the session-id key so it cannot clobber a sibling's write.

  Note: projects with significant multi-tab usage will see fewer but longer sessions after upgrading — this is a correction of previously over-counted sessions, not a traffic change. (2026-06-11)

- [#3795](https://github.com/PostHog/posthog-js/pull/3795) [`21441a8`](https://github.com/PostHog/posthog-js/commit/21441a8203006ca878d89cdd60cd21beec1bb537) Thanks [@pauldambra](https://github.com/pauldambra)! - fix(persistence): stop per-request metadata rewriting the split-storage entries on every load

  `$feature_flag_evaluated_at`, `$feature_flag_request_id`, and `$surveys_loaded_at` change on every `/flags` (or `/surveys`) load even when the flag and survey content is unchanged. With `split_storage` enabled that made the multi-hundred-KB `__flags` / `__surveys` localStorage entries dirty on every SPA navigation, re-broadcasting the full payload to every open same-origin tab via cross-tab `storage` events — the exact pressure the split exists to remove. These keys are now marked volatile: a value-only change neither dirties the group nor alters its fingerprint, so the write is skipped and the freshest value rides along on the next real content write. Adding or deleting a volatile key still writes through (presence is fingerprinted, the moving value is not), and the in-memory value is always current — only the on-disk copy may lag until the next content change. (2026-06-11)

- Updated dependencies [[`dbf2377`](https://github.com/PostHog/posthog-js/commit/dbf23777e1c14a811c67697684d56145518ebe16)]:
  - @posthog/types@1.386.3
  - @posthog/core@1.32.3

## 1.386.2

### Patch Changes

- Updated dependencies [[`25822ac`](https://github.com/PostHog/posthog-js/commit/25822acc0d16f9f1d6fbbd65da57b3e060c6c558)]:
  - @posthog/core@1.32.2
  - @posthog/types@1.386.2

## 1.386.1

### Patch Changes

- [#3780](https://github.com/PostHog/posthog-js/pull/3780) [`93e0461`](https://github.com/PostHog/posthog-js/commit/93e046108d889a9b5b322f7083d81e29f88bc8a3) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Fix stale sampled-in session replay decisions after the configured replay sample rate changes.
  (2026-06-10)

- [#3788](https://github.com/PostHog/posthog-js/pull/3788) [`6da86d0`](https://github.com/PostHog/posthog-js/commit/6da86d047414029c91b9b6f9b24dd4ebc36709ad) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix(replay): never record or flush snapshots while the sampling decision is missing

  When the stored sampling decision was wiped while the recorder was running (e.g. by `posthog.reset()`), the undecided session reported an `active` status and could leak short junk recordings from sessions that then decided not to record. Sampling decisions are now persisted tagged with the session id they were made for (`'!' + sessionId` when sampled out), are re-made on every session id change regardless of config availability, and a buffer is never flushed without a decision when sampling is configured. Because the decision is a deterministic hash of the session id, re-deciding never flips the outcome for the same session. This also stops a stale `false` decision from a previous session being inherited by a new session, which chronically under-recorded returning visitors. (2026-06-10)

- Updated dependencies []:
  - @posthog/types@1.386.1
  - @posthog/core@1.32.1

## 1.386.0

### Minor Changes

- [#3634](https://github.com/PostHog/posthog-js/pull/3634) [`612f97a`](https://github.com/PostHog/posthog-js/commit/612f97adebd3d863602533180ac4bee3f3ed731d) Thanks [@lucasheriques](https://github.com/lucasheriques)! - feat(surveys): add opt-in `appearance.allowGoBack` for multi-question surveys, and make button labels translatable

  Renders a "Back" button on web surveys after the first question. Default is off — existing surveys are unchanged. Uses a visited-index history stack so back-navigation respects branching paths (`response_based`, `specific_question`), and abandoned-branch responses are pruned before submission so analytics aren't polluted. Returning to a question pre-fills the prior answer. `appearance.backButtonText` overrides the default label. The button uses the survey's text color so it stays readable on any background, and it also shows in survey previews.

  Also adds `submitButtonText` and `backButtonText` to survey-level translations, so both the submit and back button labels can be localized via `appearance` translations (previously only the per-question button text was translatable). (2026-06-10)

### Patch Changes

- Updated dependencies [[`612f97a`](https://github.com/PostHog/posthog-js/commit/612f97adebd3d863602533180ac4bee3f3ed731d)]:
  - @posthog/core@1.32.0
  - @posthog/types@1.386.0

## 1.385.0

### Minor Changes

- [#3777](https://github.com/PostHog/posthog-js/pull/3777) [`f601c49`](https://github.com/PostHog/posthog-js/commit/f601c496338ed0be8853f94160ee3edca542ac7d) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Promote external dependency script versioning to supported `strict_script_versioning` and `asset_host` config options.
  (2026-06-10)

### Patch Changes

- [#3753](https://github.com/PostHog/posthog-js/pull/3753) [`c11794d`](https://github.com/PostHog/posthog-js/commit/c11794dd5fbb73d99bb88600ae487f8f08f625be) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Reload feature flags by default when resetting person properties for flags.
  (2026-06-10)

- [#3742](https://github.com/PostHog/posthog-js/pull/3742) [`23b2af1`](https://github.com/PostHog/posthog-js/commit/23b2af19031527c8a9934535915db5d15b6abd94) Thanks [@arnohillen](https://github.com/arnohillen)! - record: capture resting scroll offset on `scrollend` when a reveal scroll clamps to 0 before its target is scrollable (e.g. Silk sheets). Deduped against `scroll` so normal gestures don't double event volume.
  (2026-06-10)
- Updated dependencies [[`c11794d`](https://github.com/PostHog/posthog-js/commit/c11794dd5fbb73d99bb88600ae487f8f08f625be), [`f601c49`](https://github.com/PostHog/posthog-js/commit/f601c496338ed0be8853f94160ee3edca542ac7d)]:
  - @posthog/types@1.385.0
  - @posthog/core@1.31.4

## 1.384.3

### Patch Changes

- [#3791](https://github.com/PostHog/posthog-js/pull/3791) [`2d21ada`](https://github.com/PostHog/posthog-js/commit/2d21ada24479c0d4f561dd3b6f5922ce3f8e4afd) Thanks [@marandaneto](https://github.com/marandaneto)! - Deprecate `__preview_disable_beacon` in favor of `disable_beacon` and mark `__preview_disable_xhr_credentials` as a no-op.
  (2026-06-10)
- Updated dependencies [[`2d21ada`](https://github.com/PostHog/posthog-js/commit/2d21ada24479c0d4f561dd3b6f5922ce3f8e4afd)]:
  - @posthog/types@1.384.3
  - @posthog/core@1.31.3

## 1.384.2

### Patch Changes

- [#3789](https://github.com/PostHog/posthog-js/pull/3789) [`d9462b3`](https://github.com/PostHog/posthog-js/commit/d9462b3567a0b7c9b755552c303814b6fcbe3a97) Thanks [@marandaneto](https://github.com/marandaneto)! - Deprecate `__preview_eager_load_replay` as a no-op now that session replay lazy loading is the default.
  (2026-06-10)
- Updated dependencies [[`d9462b3`](https://github.com/PostHog/posthog-js/commit/d9462b3567a0b7c9b755552c303814b6fcbe3a97)]:
  - @posthog/types@1.384.2
  - @posthog/core@1.31.2

## 1.384.1

### Patch Changes

- [#3787](https://github.com/PostHog/posthog-js/pull/3787) [`0e22d77`](https://github.com/PostHog/posthog-js/commit/0e22d778a439188f32294b5932194efe86ad1e6a) Thanks [@TueHaulund](https://github.com/TueHaulund)! - replayer: stop corrupting recordings when events are added behind the playhead. `addEvent()` used to apply any event older than the playback baseline synchronously onto the current DOM — correct for live-mode catch-up, but wrong for on-demand playback where snapshot chunks can finish loading after the user has seeked ahead. Applying those past mutations onto a DOM at a different position made their `removes` fail mirror lookups, and `applyMutation` then deleted the failed entries from the event objects themselves, so every later seek rebuilt from corrupted data (DOM nodes accumulating, e.g. duplicated text) and exports serialized the stripped events. Past events are now only applied synchronously in live mode (otherwise they are just inserted for the next seek to pick up), and `applyMutation` filters removes into a local copy instead of mutating the event data.
  (2026-06-10)
- Updated dependencies []:
  - @posthog/types@1.384.1
  - @posthog/core@1.31.1

## 1.384.0

### Minor Changes

- [#3782](https://github.com/PostHog/posthog-js/pull/3782) [`0c2acb9`](https://github.com/PostHog/posthog-js/commit/0c2acb9f30d545bb89d1f950ba8f840c76e47dc2) Thanks [@pauldambra](https://github.com/pauldambra)! - Detect the Google Search App (GSA) as its own `$browser` value (`Google Search App`) via the cross-platform `GSA/` UA marker, instead of reporting the embedded webview as Mobile Safari (iOS) or Chrome (Android). Gated behind the new `detect_google_search_app` config option, which the `2026-05-30` config defaults opt into automatically — left off otherwise to keep existing browser attribution backwards-compatible.

  Note: `$browser_version` for `Google Search App` is not comparable across platforms — iOS yields a version like `284.0` (from `GSA/284.0.564099828`) while Android yields a version like `14.21` (from `GSA/14.21.20.28.arm64`), since Google maintains separate versioning schemes for the two apps. Avoid building cross-platform version dashboards on `$browser_version` for this browser. (2026-06-10)

### Patch Changes

- Updated dependencies [[`0c2acb9`](https://github.com/PostHog/posthog-js/commit/0c2acb9f30d545bb89d1f950ba8f840c76e47dc2)]:
  - @posthog/core@1.31.0
  - @posthog/types@1.384.0

## 1.383.3

### Patch Changes

- [#3776](https://github.com/PostHog/posthog-js/pull/3776) [`783ba46`](https://github.com/PostHog/posthog-js/commit/783ba461b0916c3f379c227d08470687d38d0768) Thanks [@marandaneto](https://github.com/marandaneto)! - Deprecate the no-op `__preview_flags_v2` browser SDK config option. The SDK already uses the `/flags/?v=2` endpoint by default.
  (2026-06-09)
- Updated dependencies [[`783ba46`](https://github.com/PostHog/posthog-js/commit/783ba461b0916c3f379c227d08470687d38d0768)]:
  - @posthog/types@1.383.3
  - @posthog/core@1.30.14

## 1.383.2

### Patch Changes

- [#3748](https://github.com/PostHog/posthog-js/pull/3748) [`7820929`](https://github.com/PostHog/posthog-js/commit/78209299874f932e55b0050d3b891f5c8dbd66a6) Thanks [@marandaneto](https://github.com/marandaneto)! - Reduce duplicate internal code found by dry4ts.
  (2026-06-09)
- Updated dependencies []:
  - @posthog/types@1.383.2
  - @posthog/core@1.30.13

## 1.383.1

### Patch Changes

- [#3770](https://github.com/PostHog/posthog-js/pull/3770) [`e481b0c`](https://github.com/PostHog/posthog-js/commit/e481b0c9c52b5f67dba351f7f140958f99da9854) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Respect `capture_pageview: false` when opting out in cookieless `on_reject` mode.
  (2026-06-08)
- Updated dependencies []:
  - @posthog/types@1.383.1
  - @posthog/core@1.30.12

## 1.383.0

### Minor Changes

- [#3771](https://github.com/PostHog/posthog-js/pull/3771) [`227c9b0`](https://github.com/PostHog/posthog-js/commit/227c9b03c19dcb93d9a15abb1ee6b9523d366767) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat(persistence): add `split_storage` config option to store the feature-flag config cluster in its own localStorage entry (`<name>__flags`) instead of the single main persistence blob. This payload is large and changes rarely, so keeping it out of the main blob stops it riding on every high-frequency main-blob write and broadcasting on cross-tab `storage` events. Reads are unchanged: on load the entry is merged back into the in-memory props, and the old main-blob location is read once and migrated forward so upgrades never miss a cached flag. The split only applies when persistence resolves to `localStorage` / `localStorage+cookie` (it is pointless for `memory` / `sessionStorage` and impossible for `cookie`), and `reset()` / opt-out wipe every entry. Defaults to `false` for backwards compatibility; the new `2026-05-30` config default opts in automatically.
  (2026-06-08)

- [#3727](https://github.com/PostHog/posthog-js/pull/3727) [`393f9e2`](https://github.com/PostHog/posthog-js/commit/393f9e2a4697c6ffe52402cad6fb8550b48b5e00) Thanks [@pauldambra](https://github.com/pauldambra)! - feat(surveys): extend `split_storage` to also move the survey config (`$surveys`) out of the main persistence blob into its own `<name>__surveys` localStorage entry, on top of the feature-flag split. Surveys now stamp a `$surveys_loaded_at` freshness timestamp on every `/surveys` load — the survey analogue of `$feature_flag_evaluated_at` — so a stale `__surveys` entry can no longer win over a fresher survey payload written back into the main blob by a gate-off / older-SDK tab. With no timestamp on either side (migration leftover) the group entry still wins, so the migration path is unchanged. Same backend and `reset()` / opt-out semantics as the flag split.
  (2026-06-08)

### Patch Changes

- Updated dependencies [[`227c9b0`](https://github.com/PostHog/posthog-js/commit/227c9b03c19dcb93d9a15abb1ee6b9523d366767), [`393f9e2`](https://github.com/PostHog/posthog-js/commit/393f9e2a4697c6ffe52402cad6fb8550b48b5e00)]:
  - @posthog/types@1.383.0
  - @posthog/core@1.30.11

## 1.382.0

### Minor Changes

- [#3749](https://github.com/PostHog/posthog-js/pull/3749) [`9877710`](https://github.com/PostHog/posthog-js/commit/98777104a586651f27c0838c7377209e556d5511) Thanks [@pauldambra](https://github.com/pauldambra)! - Stop classifying intentional repeated clicks as rageclicks. From the `2026-05-30` config defaults, rageclick detection now ignores:
  - text-editing surfaces (`textarea`, text-like `input`s, and `contenteditable` elements), where rapid clicks are double/triple-click text selection rather than rage (`rageclick.ignore_text_selection`)
  - `+`/`-` stepper buttons, added to the default `content_ignorelist`

  Symbol-only keywords in `content_ignorelist` (e.g. `+`, `-`, `>`, `<`) now match the element's text exactly instead of as a substring, so labels like `sign-up`, `5 > 3`, or `C++` are no longer treated as repeatedly-clicked controls. The heatmaps rageclick marker now applies the same suppression as the `$rageclick` event.

  A partial `rageclick` config object is now merged with the date-gated defaults instead of replacing them, so e.g. `rageclick: { threshold_px: 50 }` keeps the default `content_ignorelist` / `ignore_text_selection`. Pass an explicit value (e.g. `content_ignorelist: false`) to override a specific default, or a boolean to opt out entirely.

  **Behaviour change for existing `content_ignorelist: true` users (available since `2025-11-30`):** the default list already includes `>` and `<`. After this release, buttons whose text _contains_ `>` or `<` but is not exactly that symbol (e.g. `Learn more >`, `< Back`, `home > settings`) will no longer be suppressed. Bare `>` and `<` buttons remain suppressed. This is the intended fix, but if you rely on the old substring behaviour for those keywords, replace `content_ignorelist: true` with an explicit array listing the exact terms you want to suppress. (2026-06-06)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.382.0
  - @posthog/core@1.30.10

## 1.381.0

### Minor Changes

- [#3719](https://github.com/PostHog/posthog-js/pull/3719) [`a7bd828`](https://github.com/PostHog/posthog-js/commit/a7bd828050d070e1b88eb69c3f9db71c5d08f446) Thanks [@lricoy](https://github.com/lricoy)! - Add `__preview_cookie_wins_on_conflict` opt-in config to prefer cookie values over localStorage when merging persistence state in `localStorage+cookie` mode, fixing cross-subdomain identify and session disconnects.
  (2026-06-05)

### Patch Changes

- Updated dependencies [[`a7bd828`](https://github.com/PostHog/posthog-js/commit/a7bd828050d070e1b88eb69c3f9db71c5d08f446)]:
  - @posthog/types@1.381.0
  - @posthog/core@1.30.9

## 1.380.1

### Patch Changes

- [#3743](https://github.com/PostHog/posthog-js/pull/3743) [`ced0039`](https://github.com/PostHog/posthog-js/commit/ced00399ed5f44018412d4b4bb214b8252e48bdb) Thanks [@robbie-c](https://github.com/robbie-c)! - fix(surveys): stop the survey CSS from using `:has(.survey-question:empty)`, which crashes some WebKit builds during text-node style invalidation while a survey renders. The empty-header margin tweak now keys off a JS-set `question-header--empty` class and a sibling selector instead.
  (2026-06-05)
- Updated dependencies []:
  - @posthog/types@1.380.1
  - @posthog/core@1.30.8

## 1.380.0

### Minor Changes

- [#3715](https://github.com/PostHog/posthog-js/pull/3715) [`2387084`](https://github.com/PostHog/posthog-js/commit/2387084d4d7e28c606a0b0ab23ac0762dcf904d7) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Promote browser tracing header configuration to the public `tracing_headers` option while keeping `addTracingHeaders` and `__add_tracing_headers` as deprecated aliases.
  (2026-06-04)

### Patch Changes

- [#3715](https://github.com/PostHog/posthog-js/pull/3715) [`2387084`](https://github.com/PostHog/posthog-js/commit/2387084d4d7e28c606a0b0ab23ac0762dcf904d7) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - When using tracing headers, `X-POSTHOG-DISTINCT-ID` is read at request time instead of when fetch/XHR is patched, ensuring it reflects bootstrap, identify, reset, and other identity changes.
  (2026-06-04)
- Updated dependencies [[`2387084`](https://github.com/PostHog/posthog-js/commit/2387084d4d7e28c606a0b0ab23ac0762dcf904d7)]:
  - @posthog/types@1.380.0
  - @posthog/core@1.30.7

## 1.379.3

### Patch Changes

- [#3741](https://github.com/PostHog/posthog-js/pull/3741) [`32de5d2`](https://github.com/PostHog/posthog-js/commit/32de5d2a061f04dc852b1cf31f63af5b86121f46) Thanks [@clr182](https://github.com/clr182)! - logs: the console-log integration now respects `opt_out_capturing()` — it checks `is_capturing()` before emitting, so log events stop on opt-out (and resume on opt-in).
  (2026-06-04)
- Updated dependencies []:
  - @posthog/types@1.379.3
  - @posthog/core@1.30.6

## 1.379.2

### Patch Changes

- [#3736](https://github.com/PostHog/posthog-js/pull/3736) [`374962a`](https://github.com/PostHog/posthog-js/commit/374962a01267a37e9dedf44e0848ece4b3562749) Thanks [@arnohillen](https://github.com/arnohillen)! - replay: re-apply scroll positions after fast-forward/seek. Scrolls applied mid-catch-up could clamp to 0 when the target wasn't scrollable yet (e.g. scroll-revealed sheets/modals whose content sits below the fold), leaving the content scrolled out of view on replay. The last scroll per node is now re-applied in the flush stage once layout has settled. `posthog-js` is bumped too so the rebuilt bundle containing the fix is published.
  (2026-06-03)
- Updated dependencies []:
  - @posthog/types@1.379.2
  - @posthog/core@1.30.5

## 1.379.1

### Patch Changes

- [#3570](https://github.com/PostHog/posthog-js/pull/3570) [`4a27ced`](https://github.com/PostHog/posthog-js/commit/4a27ced9567cf6aa6d5044fe3a0378f730661cfe) Thanks [@gruessi](https://github.com/gruessi)! - fix(record): release iframe documents and observers on iframe removal — same-origin iframes mounted and unmounted while session recording is active no longer leak their `Document`, every node serialized into the mirror, or one `MutationObserver` per mount. Closes eight retainer chains: load-listener disposers, named pagehide handlers, the `recordCrossOriginIframes` cleanup gate (now applied to same-origin too), captured `Document` / `Window` sets that survive `iframe.src` swap-to-`about:blank` before removal, and the global `mutationBuffers[]` / `handlers[]` arrays which previously accumulated forever. Validated end-to-end: a host page that mounts/unmounts 5 blob-URL iframes every 2s for 110s went from +118 MB / +390 leaked `HTMLDocument`s to ~0 MB / 0.
  (2026-06-03)

- [#3717](https://github.com/PostHog/posthog-js/pull/3717) [`1688b38`](https://github.com/PostHog/posthog-js/commit/1688b380a27a57d6439d0bca936019a3fd6d63e2) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Move the OpenTelemetry logs dependencies to `devDependencies`. They are only used to build the CDN-served `logs` extension chunk, which inlines them, so consumers no longer install the transitive `protobufjs` (whose `eval("require")` tripped `unsafe-eval` Content Security Policies).

  If you imported `@opentelemetry/*` directly while relying on it being hoisted from `posthog-js`, add it to your own dependencies. (2026-06-03)

- Updated dependencies []:
  - @posthog/types@1.379.1
  - @posthog/core@1.30.4

## 1.379.0

### Minor Changes

- [#3722](https://github.com/PostHog/posthog-js/pull/3722) [`c487070`](https://github.com/PostHog/posthog-js/commit/c48707071586135de3357bf94e4165605c93e321) Thanks [@marandaneto](https://github.com/marandaneto)! - Add `$sdk_dist_channel` event property for browser SDK `npm` and `cdn` distribution channels.
  (2026-06-02)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.379.0
  - @posthog/core@1.30.3

## 1.378.1

### Patch Changes

- [#3706](https://github.com/PostHog/posthog-js/pull/3706) [`8fcf40d`](https://github.com/PostHog/posthog-js/commit/8fcf40d3798a107f446dd75b13b81088eac1ab2c) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix(browser): avoid exposing internally-created Request bodies to downstream fetch wrappers in Safari.
  (2026-06-01)
- Updated dependencies []:
  - @posthog/types@1.378.1
  - @posthog/core@1.30.2

## 1.378.0

### Minor Changes

- [#3688](https://github.com/PostHog/posthog-js/pull/3688) [`8181354`](https://github.com/PostHog/posthog-js/commit/8181354cae602f3f2b5e8c5b5bcd2e090e25edcc) Thanks [@pauldambra](https://github.com/pauldambra)! - feat(persistence): add `persistence_save_debounce_ms` config option to coalesce rapid storage saves into a single write. Setting a positive value debounces writes to localStorage/cookie by that window; the in-memory `props` object still updates synchronously so within-tab reads see the latest values immediately, and pending writes flush on `beforeunload` and `pagehide` so no state is lost on tab close. Cross-tab `storage` events are reduced proportionally to the debounce window. Defaults to `0` (no debouncing) for backwards compatibility. On pages that capture many events per second, `250` is a reasonable starting point. The new `2026-05-30` config default opts into `persistence_save_debounce_ms: 250` automatically.
  (2026-06-01)

### Patch Changes

- Updated dependencies [[`8181354`](https://github.com/PostHog/posthog-js/commit/8181354cae602f3f2b5e8c5b5bcd2e090e25edcc)]:
  - @posthog/types@1.378.0
  - @posthog/core@1.30.1

## 1.377.0

### Minor Changes

- [#3708](https://github.com/PostHog/posthog-js/pull/3708) [`3d4a76f`](https://github.com/PostHog/posthog-js/commit/3d4a76f323ac789df91448fdb05d356dc91bb87f) Thanks [@pauldambra](https://github.com/pauldambra)! - Detect Brave (desktop, Android, iOS), Vivaldi, Yandex, Naver Whale, DuckDuckGo, Pale Moon, and Waterfox so users on these browsers no longer get bucketed as Chrome or Firefox.

  `detectBrowser` / `detectBrowserVersion` now accept an optional third argument, `BrowserDetectionHints`, with a `brave` flag (set when `navigator.brave` exists). The browser SDK populates this automatically to catch desktop / Android Brave, which is Chromium-based and carries no UA marker. Brave on iOS is picked up purely from the `Brave/` UA marker — WebKit doesn't ship `navigator.brave`. The original two-argument signature still works for non-DOM callers. (2026-06-01)

### Patch Changes

- [#3703](https://github.com/PostHog/posthog-js/pull/3703) [`f3cc6fa`](https://github.com/PostHog/posthog-js/commit/f3cc6fa8278547e8ea75c0b87d79cffa10158e45) Thanks [@marandaneto](https://github.com/marandaneto)! - Disable/no-op initialization paths instead of throwing or sending requests when PostHog project tokens are missing or blank.
  (2026-06-01)
- Updated dependencies [[`3d4a76f`](https://github.com/PostHog/posthog-js/commit/3d4a76f323ac789df91448fdb05d356dc91bb87f)]:
  - @posthog/core@1.30.0
  - @posthog/types@1.377.0

## 1.376.6

### Patch Changes

- [#3687](https://github.com/PostHog/posthog-js/pull/3687) [`663e250`](https://github.com/PostHog/posthog-js/commit/663e250b10df6bcadf42b7938fa3a77fb91f427b) Thanks [@pauldambra](https://github.com/pauldambra)! - fix(persistence): skip the storage write when the serialized props are unchanged. Callers spam `save()` after every property change, and many of those changes leave the serialized payload identical (e.g. resetting a value to its current value). Writing identical bytes to localStorage still fires a cross-tab `storage` event in every same-origin tab, where Chrome allocates the payload buffer in mojo IPC even though no listener reacts. Now `save()` compares the serialized payload against the last successful write and bails out when nothing changed.
  (2026-05-31)
- Updated dependencies []:
  - @posthog/types@1.376.6
  - @posthog/core@1.29.15

## 1.376.5

### Patch Changes

- [#3686](https://github.com/PostHog/posthog-js/pull/3686) [`66cbc59`](https://github.com/PostHog/posthog-js/commit/66cbc5987427d539999834a2db3f0110ba6bd8c5) Thanks [@pauldambra](https://github.com/pauldambra)! - fix(persistence): throttle session-activity timestamp writes to a 5s granularity. The in-memory value still moves at full resolution; only writes to localStorage/cookie are coalesced. Activity-timestamp-only updates within the granularity window are skipped, dropping localStorage write pressure and cross-tab `storage` event broadcasts on pages that capture many events per second. The pending in-memory value is flushed on `destroy` and `beforeunload` so a tab close inside the window does not leave the persisted value up to 5s stale for sibling tabs. The flush re-reads storage first and bails out if a sibling tab has rotated the session, so the flush cannot clobber the new session with the old id/start.
  (2026-05-31)
- Updated dependencies [[`d9ad199`](https://github.com/PostHog/posthog-js/commit/d9ad1993d320ffc899dd57ce2f1cf1787e9c6635)]:
  - @posthog/core@1.29.14
  - @posthog/types@1.376.5

## 1.376.4

### Patch Changes

- [#3685](https://github.com/PostHog/posthog-js/pull/3685) [`f59f35a`](https://github.com/PostHog/posthog-js/commit/f59f35ac5a6a0aa98be5f3ea3b88370df8d398aa) Thanks [@ioannisj](https://github.com/ioannisj)! - fix(cookieless): enable request queue when opting out in `on_reject` mode. When using `cookieless_mode: "on_reject"`, calling `opt_out_capturing()` correctly switched the SDK into cookieless capturing but never enabled the `RequestQueue` — so batched events were enqueued but never flushed over the network. At init time the queue was not started because consent was `PENDING` and `is_capturing()` returned `false`; `opt_out_capturing()` is the first moment capturing becomes active but was missing the `_start_queue_if_opted_in()` call that `opt_in_capturing()` already had.
  (2026-05-28)

- [#3692](https://github.com/PostHog/posthog-js/pull/3692) [`f01cd93`](https://github.com/PostHog/posthog-js/commit/f01cd939e096820b84666a463a61775ef69ce4c4) Thanks [@ksvat](https://github.com/ksvat)! - fix(replay): take a fresh full snapshot after session ID rotates via `forcedIdleReset`. Previously, when the session manager's idle enforcement timer rotated the session id, the recorder tore down rrweb and set `_isIdle = 'unknown'` before the new session id was observed. Neither restart path then fired (the `_onSessionIdCallback` guard only restarted when `_isIdle === true`, and `_updateWindowAndSessionIds` could not run with rrweb stopped), so the new session received only incremental mutations until a later snapshot — leaving the player stuck on "Buffering". The restart guard now also fires when rrweb isn't running.
  (2026-05-28)

- [#3691](https://github.com/PostHog/posthog-js/pull/3691) [`cc71f3f`](https://github.com/PostHog/posthog-js/commit/cc71f3fa1f87838c28a68e593cd3f274f63db397) Thanks [@ksvat](https://github.com/ksvat)! - fix(replay): ship `ph-no-capture` absolute-position fix from #3678 to `posthog-js`. The original changeset only bumped `@posthog/rrweb` and `@posthog/rrweb-snapshot`; because `posthog-js` depends on `@posthog/rrweb` via `workspace:*`, the cascade did not bump `posthog-js`, so the rebuilt bundle containing the fix was not published. This changeset re-publishes `posthog-js` with the fix.
  (2026-05-28)

- [#3695](https://github.com/PostHog/posthog-js/pull/3695) [`e1ff722`](https://github.com/PostHog/posthog-js/commit/e1ff722bf0bd333ffdf5d077f8f60893aaf7ef5e) Thanks [@ksvat](https://github.com/ksvat)! - chore(replay): expose `$sdk_debug_rrweb_attached` and `$sdk_debug_rrweb_start_attempted` debug properties on captured events. Today the SDK already stamps several `$sdk_debug_*` properties (start reason, linked-flag trigger status, recording status) that report the SDK's _intent_ to record — they all flip to "active" as soon as the state machine evaluates the configured triggers. None of them observe whether rrweb actually attached and is producing events. The new booleans close that gap: `$sdk_debug_rrweb_start_attempted` is set when `_startRecorder()` is first entered, and `$sdk_debug_rrweb_attached` reflects whether `_stopRrweb` is currently a non-falsy stop handle (i.e. `rrwebRecord({...})` returned successfully and the recorder has not been torn down). No behavior change — this only adds two booleans to the existing `sdkDebugProperties` channel, used to diagnose cases where a session reports `trigger_activated` / `recording_status: active` but no `$snapshot` data is ever uploaded.
  (2026-05-28)
- Updated dependencies [[`7b84b75`](https://github.com/PostHog/posthog-js/commit/7b84b7599d076c9c3c86f923f7d56cf937ad9874)]:
  - @posthog/core@1.29.13
  - @posthog/types@1.376.4

## 1.376.3

### Patch Changes

- [#3649](https://github.com/PostHog/posthog-js/pull/3649) [`9cac1f6`](https://github.com/PostHog/posthog-js/commit/9cac1f650ed994a067bbffc5ec16b6d4dc65254f) Thanks [@marandaneto](https://github.com/marandaneto)! - Improve console log serialization performance for large objects.
  (2026-05-27)
- Updated dependencies []:
  - @posthog/types@1.376.3
  - @posthog/core@1.29.12

## 1.376.2

### Patch Changes

- [#3667](https://github.com/PostHog/posthog-js/pull/3667) [`cafa9cc`](https://github.com/PostHog/posthog-js/commit/cafa9cc786a07613677ec16f2fc9f0c4e833a12c) Thanks [@pauldambra](https://github.com/pauldambra)! - fix(replay): stop polling preload-as-style `<link>` elements forever. Session recorder treated `<link rel="preload" as="style" href="*.css">` as if it were a stylesheet and waited for `link.sheet` to populate. Per spec preload links never instantiate a `CSSStyleSheet`, so the wait timed out, re-serialized the link, scheduled another wait, and leaked a `load` listener on every cycle — multiplying further on every real `load` event. Pages with Next.js-style CSS preloads accumulated thousands of active polling chains, saturating the main thread and freezing the tab on refocus
  (2026-05-26)
- Updated dependencies []:
  - @posthog/types@1.376.2
  - @posthog/core@1.29.11

## 1.376.1

### Patch Changes

- Updated dependencies [[`5568f12`](https://github.com/PostHog/posthog-js/commit/5568f12f46b4ebb7539f261edddda2f695ba03a2)]:
  - @posthog/core@1.29.10
  - @posthog/types@1.376.1

## 1.376.0

### Minor Changes

- [#3655](https://github.com/PostHog/posthog-js/pull/3655) [`6e8d349`](https://github.com/PostHog/posthog-js/commit/6e8d3495d0a29076aeea5220e19e646aeb7f063f) Thanks [@arnaudhillen](https://github.com/arnaudhillen)! - Expose the in-repo `@posthog/rrweb`, `@posthog/rrweb-types`, and `@posthog/rrweb-plugin-console-record` packages as subpath entry points on `posthog-js`. Consumers can now `import { Replayer } from 'posthog-js/rrweb'`, `import type { eventWithTime } from 'posthog-js/rrweb-types'`, and `import { LogLevel } from 'posthog-js/rrweb-plugin-console-record'` instead of installing the underlying rrweb packages directly. The rrweb worker sourcemap (`image-bitmap-data-url-worker-*.js.map`) is also shipped from `posthog-js/dist/` so downstream bundlers no longer need to reach into `node_modules/@posthog/rrweb`.
  (2026-05-22)

### Patch Changes

- [#3639](https://github.com/PostHog/posthog-js/pull/3639) [`c806cca`](https://github.com/PostHog/posthog-js/commit/c806ccafdcc39b38e9554f8a17a8c2fbd3361dda) Thanks [@marandaneto](https://github.com/marandaneto)! - Use native async gzip compression for session recording events when CompressionStream is available.
  (2026-05-22)
- Updated dependencies [[`c806cca`](https://github.com/PostHog/posthog-js/commit/c806ccafdcc39b38e9554f8a17a8c2fbd3361dda)]:
  - @posthog/core@1.29.9
  - @posthog/types@1.376.0

## 1.375.0

### Minor Changes

- [#3641](https://github.com/PostHog/posthog-js/pull/3641) [`2e1d5f4`](https://github.com/PostHog/posthog-js/commit/2e1d5f4081c98a04e6a16f57e42491911453994d) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add `flag_keys` config to restrict browser feature flag remote evaluation to specific flag keys.
  (2026-05-21)

### Patch Changes

- Updated dependencies [[`2e1d5f4`](https://github.com/PostHog/posthog-js/commit/2e1d5f4081c98a04e6a16f57e42491911453994d)]:
  - @posthog/types@1.375.0
  - @posthog/core@1.29.8

## 1.374.4

### Patch Changes

- [#3638](https://github.com/PostHog/posthog-js/pull/3638) [`87e2145`](https://github.com/PostHog/posthog-js/commit/87e2145b5d09ed8a24df1fc337dad5c3c90c1b8a) Thanks [@marandaneto](https://github.com/marandaneto)! - Apply tracing headers to matching XMLHttpRequest requests
  (2026-05-21)

- [#3646](https://github.com/PostHog/posthog-js/pull/3646) [`4f87827`](https://github.com/PostHog/posthog-js/commit/4f87827dda9c102a6deded986f2afd9fdddfb2e5) Thanks [@marandaneto](https://github.com/marandaneto)! - Avoid throwing or initializing PostHogProvider when no API key or client is provided
  (2026-05-21)

- [#3645](https://github.com/PostHog/posthog-js/pull/3645) [`280832b`](https://github.com/PostHog/posthog-js/commit/280832b50b4c058e010436c4aab861cb143577c1) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Capture `<link rel="stylesheet">` URLs from `link.sheet.href` and try `link.sheet` directly for inlining, so recordings survive SPA `history.pushState` navigations between routes of different path depths (where `link.href` re-resolves against a new baseURI but `link.sheet.href` preserves the URL the browser actually fetched).

  Ships the fix landed in #3635, which only bumped the internal `@posthog/rrweb-snapshot` package — that package is bundled into `posthog-js` at build time but is not published to npm on its own, so a `posthog-js` bump is needed to actually deliver the change. (2026-05-21)

- Updated dependencies []:
  - @posthog/types@1.374.4
  - @posthog/core@1.29.7

## 1.374.3

### Patch Changes

- [#3607](https://github.com/PostHog/posthog-js/pull/3607) [`557b893`](https://github.com/PostHog/posthog-js/commit/557b8934aa0b990184e0376fb1fc28433ad336c6) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Enable $web_vitals reporting when cookieless mode is enabled
  (2026-05-20)
- Updated dependencies [[`557b893`](https://github.com/PostHog/posthog-js/commit/557b8934aa0b990184e0376fb1fc28433ad336c6), [`a880dbc`](https://github.com/PostHog/posthog-js/commit/a880dbcbbfd01bbef939c627f3b541744e3c3587)]:
  - @posthog/types@1.374.3
  - @posthog/core@1.29.6

## 1.374.2

### Patch Changes

- [#3550](https://github.com/PostHog/posthog-js/pull/3550) [`df91995`](https://github.com/PostHog/posthog-js/commit/df919950f298741980ed302828736cbf6785b1eb) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Preserve session-recording remote config across `posthog.reset()`.

  `posthog.reset()` was clearing the entire persistence store, which wiped
  `$session_recording_remote_config` along with user state. On the next session
  rotation triggered by the reset, `start('session_id_changed')` would early-return
  because the remote config was missing — leaving rrweb torn down and the new
  session opening with no Meta + FullSnapshot until the next periodic 5-minute
  checkout.

  This affected any flow where an app calls `posthog.reset()` mid-session
  (e.g. on sign-out / sign-in) and was particularly visible on Flutter Web
  recordings that depend on a fresh FullSnapshot to anchor the CanvasKit DOM. (2026-05-18)

- Updated dependencies []:
  - @posthog/types@1.374.2
  - @posthog/core@1.29.5

## 1.374.1

### Patch Changes

- [#3627](https://github.com/PostHog/posthog-js/pull/3627) [`07a0f5f`](https://github.com/PostHog/posthog-js/commit/07a0f5f7a25f9867047dd6c633b881f45caef72c) Thanks [@marandaneto](https://github.com/marandaneto)! - Respect transport overrides passed to posthog.capture.
  (2026-05-18)
- Updated dependencies []:
  - @posthog/types@1.374.1
  - @posthog/core@1.29.4

## 1.374.0

### Minor Changes

- [#3620](https://github.com/PostHog/posthog-js/pull/3620) [`594ea11`](https://github.com/PostHog/posthog-js/commit/594ea1146045d49080f6dfd951b037c13278e975) Thanks [@pauldambra](https://github.com/pauldambra)! - Dead clicks: add a `.ph-no-deadclick` CSS class (and `capture_dead_clicks.css_selector_ignorelist` config option) to exclude specific elements from dead-click detection without affecting autocapture, session replay, or heatmaps. Mirrors the existing `.ph-no-rageclick` pattern.
  (2026-05-18)

### Patch Changes

- [#3621](https://github.com/PostHog/posthog-js/pull/3621) [`3c0a09f`](https://github.com/PostHog/posthog-js/commit/3c0a09f05ab768b94b5518a3109e44a5c9f33c70) Thanks [@pauldambra](https://github.com/pauldambra)! - Dead clicks: a click on an `<a>` (or any element inside an `<a>`, including across shadow DOM) is no longer flagged as a dead click — the browser navigates / downloads / opens a new window and we can't observe that. Reuses autocapture's existing DOM walker for the ancestor walk. Direct clicks on `<button>`, `<input>`, `<select>`, `<textarea>`, `<label>`, and `<form>` (previously all skipped) are now eligible for dead-click detection: if their JS handler ran, the existing mutation / scroll / selection observers see the effect; if it didn't, dead-click correctly surfaces the bug. A broken `<button>` with no handler, or an `<svg>` icon inside one, will now flag — which is exactly the dead-click case we want to catch.
  (2026-05-18)
- Updated dependencies [[`594ea11`](https://github.com/PostHog/posthog-js/commit/594ea1146045d49080f6dfd951b037c13278e975)]:
  - @posthog/types@1.374.0
  - @posthog/core@1.29.3

## 1.373.5

### Patch Changes

- [#3613](https://github.com/PostHog/posthog-js/pull/3613) [`221973e`](https://github.com/PostHog/posthog-js/commit/221973e4a2a50196ffb5c45c468f3de812ed82cf) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Surveys: submit open text questions with Cmd/Ctrl+Enter. The textarea still inserts a newline on plain Enter (native behaviour), matching the convention used by Slack, GitHub, Discord, and ChatGPT for multi-line inputs. Single-line "Other:" inputs continue to submit on plain Enter as before.
  (2026-05-15)
- Updated dependencies []:
  - @posthog/types@1.373.5
  - @posthog/core@1.29.2

## 1.373.4

### Patch Changes

- [#3602](https://github.com/PostHog/posthog-js/pull/3602) [`4b895bf`](https://github.com/PostHog/posthog-js/commit/4b895bf0151f24c0b72e8ce4cae47906795b29b8) Thanks [@marandaneto](https://github.com/marandaneto)! - Validate gzip request bodies at the browser send boundary and fall back to JSON if the outgoing body is not gzip data.
  (2026-05-12)
- Updated dependencies [[`4b895bf`](https://github.com/PostHog/posthog-js/commit/4b895bf0151f24c0b72e8ce4cae47906795b29b8)]:
  - @posthog/core@1.29.1
  - @posthog/types@1.373.4

## 1.373.3

### Patch Changes

- Updated dependencies [[`ad60818`](https://github.com/PostHog/posthog-js/commit/ad60818222252f1b65bb8778b12862c287168422)]:
  - @posthog/core@1.29.0
  - @posthog/types@1.373.3

## 1.373.2

### Patch Changes

- [#3568](https://github.com/PostHog/posthog-js/pull/3568) [`223d925`](https://github.com/PostHog/posthog-js/commit/223d9255e3dfb02af099b7529292cb56854daa77) Thanks [@marandaneto](https://github.com/marandaneto)! - Validate native gzip output before sending requests and fall back when CompressionStream returns malformed data.
  (2026-05-11)
- Updated dependencies [[`223d925`](https://github.com/PostHog/posthog-js/commit/223d9255e3dfb02af099b7529292cb56854daa77)]:
  - @posthog/core@1.28.7
  - @posthog/types@1.373.2

## 1.373.1

### Patch Changes

- [#3566](https://github.com/PostHog/posthog-js/pull/3566) [`7d027bc`](https://github.com/PostHog/posthog-js/commit/7d027bcfef3f0ffa47bdb31cd41f07784c2f2e7c) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Prevent browser log capture from throwing when console arguments contain unreadable properties.
  (2026-05-11)
- Updated dependencies []:
  - @posthog/types@1.373.1
  - @posthog/core@1.28.6

## 1.373.0

### Minor Changes

- [#3547](https://github.com/PostHog/posthog-js/pull/3547) [`4c0c7d9`](https://github.com/PostHog/posthog-js/commit/4c0c7d9f48e6f4f5301f8208285191f62dc8407a) Thanks [@williamchong](https://github.com/williamchong)! - `capture()` now accepts an optional `uuid` on `CaptureOptions`.
  (2026-05-11)

### Patch Changes

- [#3561](https://github.com/PostHog/posthog-js/pull/3561) [`3511848`](https://github.com/PostHog/posthog-js/commit/3511848fd03bd77b117dccc6f06237a06d38d618) Thanks [@marandaneto](https://github.com/marandaneto)! - Handle invalid persisted session replay config JSON gracefully
  (2026-05-11)

- [#3559](https://github.com/PostHog/posthog-js/pull/3559) [`0a835fa`](https://github.com/PostHog/posthog-js/commit/0a835fa1d5db988d508aa023240ab5b4b50f0969) Thanks [@marandaneto](https://github.com/marandaneto)! - Skip remote config background refreshes when no document is available.
  (2026-05-11)
- Updated dependencies [[`4c0c7d9`](https://github.com/PostHog/posthog-js/commit/4c0c7d9f48e6f4f5301f8208285191f62dc8407a), [`0a835fa`](https://github.com/PostHog/posthog-js/commit/0a835fa1d5db988d508aa023240ab5b4b50f0969)]:
  - @posthog/types@1.373.0
  - @posthog/core@1.28.5

## 1.372.10

### Patch Changes

- [#3544](https://github.com/PostHog/posthog-js/pull/3544) [`d120042`](https://github.com/PostHog/posthog-js/commit/d12004237985bc552423e31e75bb0fa42d0921ca) Thanks [@ksvat](https://github.com/ksvat)! - fix: stop session recording before destroying sessionManager in `opt_out_capturing()` with `cookieless_mode: "on_reject"`. Previously, queued/throttled rrweb events (e.g. mousemove) could fire after the sessionManager was set to `undefined` and throw `[SessionRecording] must be started with a valid sessionManager`. Also adds a defensive early-return in `onRRwebEmit` so any remaining late events bail out instead of throwing.
  (2026-05-07)

- [#3542](https://github.com/PostHog/posthog-js/pull/3542) [`94a5ba0`](https://github.com/PostHog/posthog-js/commit/94a5ba0cf6d3a0f943517a126a59f52baa77f2fe) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Preserve `<style>` textContent when the browser's CSSOM serialization would
  emit empty longhands from `var()` inside a shorthand. When a stylesheet has
  e.g. `padding: var(--p); padding-bottom: var(--pb);`, browsers store the
  shorthand's longhands with empty token lists per the CSS Custom Properties
  spec, and `CSSStyleRule.cssText` re-emits them as `padding-top: ;
padding-right: ; padding-left: ;`. The previous behavior replaced the
  `<style>` text with that corrupted output, silently dropping layout rules
  on replay. We now detect the empty-longhand pattern and keep the original
  textContent in that case. Affects users of any CSS-in-JS framework that
  combines `var()` with shorthands (Chakra UI v3, Panda CSS, Emotion, etc.).
  Same class of bug as rrweb-io/rrweb#1667. (2026-05-07)
- Updated dependencies []:
  - @posthog/types@1.372.10
  - @posthog/core@1.28.4

## 1.372.9

### Patch Changes

- [#3537](https://github.com/PostHog/posthog-js/pull/3537) [`026e09d`](https://github.com/PostHog/posthog-js/commit/026e09d3d540ce39c06e88cd39db6c08403e855d) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Pull in the canvas-manager fix from `@posthog/rrweb` 0.0.61: skip canvas
  snapshots while the WebGL context is lost so transparent bitmaps don't
  poison the worker's fingerprint dedup map and silently kill canvas
  recording for the rest of the session. Also wraps `getCanvas()` in
  try/catch so DOM/shadow-root traversal errors can't cancel the rAF
  loop. See PR #3527 for context. (2026-05-05)
- Updated dependencies []:
  - @posthog/types@1.372.9
  - @posthog/core@1.28.3

## 1.372.8

### Patch Changes

- [#3515](https://github.com/PostHog/posthog-js/pull/3515) [`255b273`](https://github.com/PostHog/posthog-js/commit/255b27380658b450d1427d4a478e4d7a4bf773f1) Thanks [@marandaneto](https://github.com/marandaneto)! - Gate survey translation logs behind SDK debug logging to avoid production console spam.
  (2026-05-04)
- Updated dependencies [[`220cd61`](https://github.com/PostHog/posthog-js/commit/220cd61e332ca4982c7bc3b6f740d797ef9e4e7f), [`255b273`](https://github.com/PostHog/posthog-js/commit/255b27380658b450d1427d4a478e4d7a4bf773f1)]:
  - @posthog/core@1.28.2
  - @posthog/types@1.372.8

## 1.372.7

### Patch Changes

- Updated dependencies [[`8aee3d5`](https://github.com/PostHog/posthog-js/commit/8aee3d55f8e2bf7a14a534c940327d8e08ba64f6)]:
  - @posthog/core@1.28.1
  - @posthog/types@1.372.7

## 1.372.6

### Patch Changes

- [#3492](https://github.com/PostHog/posthog-js/pull/3492) [`cf56753`](https://github.com/PostHog/posthog-js/commit/cf56753d775225df2751dee2de7987d4a47fef8c) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Add translated survey rendering support in React Native and share survey translation logic through `@posthog/core`.
  (2026-05-01)
- Updated dependencies [[`cf56753`](https://github.com/PostHog/posthog-js/commit/cf56753d775225df2751dee2de7987d4a47fef8c), [`04db756`](https://github.com/PostHog/posthog-js/commit/04db75663208251d1b09c80b09e5d00188e897fd)]:
  - @posthog/core@1.28.0
  - @posthog/types@1.372.6

## 1.372.5

### Patch Changes

- [#3448](https://github.com/PostHog/posthog-js/pull/3448) [`c726aae`](https://github.com/PostHog/posthog-js/commit/c726aaea62483509469317870e6c3a3bedee3f18) Thanks [@posthog](https://github.com/apps/posthog)! - fix(exceptions): avoid cross-origin property access when calling the previous `window.onunhandledrejection` handler
  (2026-04-29)
- Updated dependencies []:
  - @posthog/types@1.372.5
  - @posthog/core@1.27.9

## 1.372.4

### Patch Changes

- [#3495](https://github.com/PostHog/posthog-js/pull/3495) [`5a6b2a5`](https://github.com/PostHog/posthog-js/commit/5a6b2a55c015345909f93f744ebddd618e1fc85d) Thanks [@posthog](https://github.com/apps/posthog)! - Fix copy autocapture when copying or cutting text from Shadow DOM or document fragment contexts.
  (2026-04-29)
- Updated dependencies []:
  - @posthog/types@1.372.4
  - @posthog/core@1.27.8

## 1.372.3

### Patch Changes

- [#3488](https://github.com/PostHog/posthog-js/pull/3488) [`5b8efc3`](https://github.com/PostHog/posthog-js/commit/5b8efc35d9acf77db2d6979ffa4b655b5f279721) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Add browser survey translation rendering and language tracking.
  (2026-04-27)
- Updated dependencies []:
  - @posthog/types@1.372.3
  - @posthog/core@1.27.7

## 1.372.2

### Patch Changes

- [#3484](https://github.com/PostHog/posthog-js/pull/3484) [`cba2570`](https://github.com/PostHog/posthog-js/commit/cba25700dca2e8d8e138ea6034bd42dc9d002596) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Fix autofocus
  (2026-04-27)
- Updated dependencies []:
  - @posthog/types@1.372.2
  - @posthog/core@1.27.6

## 1.372.1

### Patch Changes

- [#3464](https://github.com/PostHog/posthog-js/pull/3464) [`70508df`](https://github.com/PostHog/posthog-js/commit/70508dfd7dd1201dd9c61c126a3c27ad39311c6a) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Avoid using `Blob.stream()` for native async gzip compression to prevent Safari `NotReadableError` stream failures.
  (2026-04-24)
- Updated dependencies [[`70508df`](https://github.com/PostHog/posthog-js/commit/70508dfd7dd1201dd9c61c126a3c27ad39311c6a)]:
  - @posthog/core@1.27.5
  - @posthog/types@1.372.1

## 1.372.0

### Minor Changes

- [#3470](https://github.com/PostHog/posthog-js/pull/3470) [`eaa1322`](https://github.com/PostHog/posthog-js/commit/eaa1322bcbf6606bb188f84ac64246a8cfb22256) Thanks [@veryayskiy](https://github.com/veryayskiy)! - You cannot write to a resolve ticket. Start a new one.
  (2026-04-24)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.372.0
  - @posthog/core@1.27.4

## 1.371.4

### Patch Changes

- [#3469](https://github.com/PostHog/posthog-js/pull/3469) [`3c4fc1e`](https://github.com/PostHog/posthog-js/commit/3c4fc1e70f3f2394fbdd141efda44bdbddbb9062) Thanks [@fasyy612](https://github.com/fasyy612)! - bump rrweb to 0.0.60
  (2026-04-24)
- Updated dependencies []:
  - @posthog/types@1.371.4
  - @posthog/core@1.27.3

## 1.371.3

### Patch Changes

- [#3445](https://github.com/PostHog/posthog-js/pull/3445) [`61cf83e`](https://github.com/PostHog/posthog-js/commit/61cf83efbd0dd846ace9281b001daa0d633fcd8c) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Fix session recording in the full no-external browser bundles
  (2026-04-24)
- Updated dependencies [[`daf028d`](https://github.com/PostHog/posthog-js/commit/daf028d553f756b9f58c01b848ad2d431239458b)]:
  - @posthog/core@1.27.2
  - @posthog/types@1.371.3

## 1.371.2

### Patch Changes

- [#3453](https://github.com/PostHog/posthog-js/pull/3453) [`96f19b7`](https://github.com/PostHog/posthog-js/commit/96f19b79d563937ed8f98e12796eee541a2dae7f) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Lift OTLP log serialization helpers from posthog-js into @posthog/core so the
  upcoming React Native logs feature consumes the same builders. Browser gains
  two fixes as a side effect: NaN and ±Infinity attribute values no longer get
  silently dropped during JSON encoding, and the scope.version OTLP field is
  now populated with the SDK version (changes the server's instrumentation_scope
  column from "posthog-js@" to "posthog-js@<semver>"). (2026-04-23)
- Updated dependencies [[`96f19b7`](https://github.com/PostHog/posthog-js/commit/96f19b79d563937ed8f98e12796eee541a2dae7f)]:
  - @posthog/types@1.371.2
  - @posthog/core@1.27.1

## 1.371.1

### Patch Changes

- [#3425](https://github.com/PostHog/posthog-js/pull/3425) [`2da17e8`](https://github.com/PostHog/posthog-js/commit/2da17e8c94b2705cb5852a9fe993925bf1e24b55) Thanks [@marandaneto](https://github.com/marandaneto)! - Classify SDK-owned persistence keys with an explicit event exposure policy so new internal persistence state must be intentionally marked as event-visible, hidden, or derived.
  (2026-04-23)
- Updated dependencies []:
  - @posthog/types@1.371.1

## 1.371.0

### Patch Changes

- [#3432](https://github.com/PostHog/posthog-js/pull/3432) [`1a8b727`](https://github.com/PostHog/posthog-js/commit/1a8b7277c50a42bbb3f736afd530ff1c3389a7de) Thanks [@richardsolomou](https://github.com/richardsolomou)! - refactor: rename `__add_tracing_headers` to `addTracingHeaders`. The `__` prefix signalled an internal/experimental option, but the config is a public API (documented for linking LLM traces to session replays). `__add_tracing_headers` continues to work as a deprecated alias on the browser SDK.

  Also exposes `patchFetchForTracingHeaders` from `@posthog/core` so non-browser SDKs can reuse the implementation. (2026-04-23)

- Updated dependencies [[`1a8b727`](https://github.com/PostHog/posthog-js/commit/1a8b7277c50a42bbb3f736afd530ff1c3389a7de)]:
  - @posthog/core@1.27.0
  - @posthog/types@1.371.0

## 1.370.1

### Patch Changes

- [#3442](https://github.com/PostHog/posthog-js/pull/3442) [`6f19ce8`](https://github.com/PostHog/posthog-js/commit/6f19ce8fed80f81e75552c5725b648e5f2e53634) Thanks [@marandaneto](https://github.com/marandaneto)! - fix(surveys): guard survey seen localStorage access
  (2026-04-22)
- Updated dependencies []:
  - @posthog/types@1.370.1

## 1.370.0

### Minor Changes

- [#3389](https://github.com/PostHog/posthog-js/pull/3389) [`922a1c1`](https://github.com/PostHog/posthog-js/commit/922a1c1838a5ed2ad37f59dade5fc3cc81bb4246) Thanks [@hpouillot](https://github.com/hpouillot)! - Add exception steps to error tracking (aka breadcrumbs)
  (2026-04-22)

### Patch Changes

- Updated dependencies [[`922a1c1`](https://github.com/PostHog/posthog-js/commit/922a1c1838a5ed2ad37f59dade5fc3cc81bb4246)]:
  - @posthog/types@1.370.0
  - @posthog/core@1.26.0

## 1.369.5

### Patch Changes

- Updated dependencies [[`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65)]:
  - @posthog/core@1.25.3
  - @posthog/types@1.369.5

## 1.369.4

### Patch Changes

- [#3362](https://github.com/PostHog/posthog-js/pull/3362) [`d61bce1`](https://github.com/PostHog/posthog-js/commit/d61bce11b4bd3abe95bcc76960bde585945a7edc) Thanks [@sampennington](https://github.com/sampennington)! - fix(cookieless): start in cookieless mode when opt_out_capturing_by_default is set
  (2026-04-21)
- Updated dependencies []:
  - @posthog/types@1.369.4

## 1.369.3

### Patch Changes

- [#3419](https://github.com/PostHog/posthog-js/pull/3419) [`ea08727`](https://github.com/PostHog/posthog-js/commit/ea087272bbe210e5610c9271aa1194776e927353) Thanks [@haacked](https://github.com/haacked)! - Reinstate `$feature_flag_payloads` and `$surveys_activated` in captured event properties.
  (2026-04-18)

- [#3416](https://github.com/PostHog/posthog-js/pull/3416) [`3d8b2e2`](https://github.com/PostHog/posthog-js/commit/3d8b2e282927d0c09670b3f112c7dc159cebf059) Thanks [@feliperalmeida](https://github.com/feliperalmeida)! - Updated dependencies: - protobufjs@7.5.5
  (2026-04-18)
- Updated dependencies []:
  - @posthog/types@1.369.3

## 1.369.2

### Patch Changes

- [#3386](https://github.com/PostHog/posthog-js/pull/3386) [`4a65604`](https://github.com/PostHog/posthog-js/commit/4a65604775fe87c47e5fbdb5f03673f2481c26ea) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add a preview flag for versioned browser lazy bundle asset paths.
  (2026-04-16)
- Updated dependencies [[`4a65604`](https://github.com/PostHog/posthog-js/commit/4a65604775fe87c47e5fbdb5f03673f2481c26ea)]:
  - @posthog/types@1.369.2

## 1.369.1

### Patch Changes

- [#3393](https://github.com/PostHog/posthog-js/pull/3393) [`85ae4d9`](https://github.com/PostHog/posthog-js/commit/85ae4d9e2bb4e3f487c9b27fc581ed38c1a82c99) Thanks [@haacked](https://github.com/haacked)! - Exclude active feature flag payloads from event properties
  (2026-04-16)

- [#3392](https://github.com/PostHog/posthog-js/pull/3392) [`00cd1ce`](https://github.com/PostHog/posthog-js/commit/00cd1cef1d2d8a02339997bd3156aa1e395bea40) Thanks [@haacked](https://github.com/haacked)! - Fix unnecessary persisted config and activation properties (including product tours, surveys, and session recording config) added to captured events
  (2026-04-16)
- Updated dependencies []:
  - @posthog/types@1.369.1

## 1.369.0

### Minor Changes

- [#3342](https://github.com/PostHog/posthog-js/pull/3342) [`eea5260`](https://github.com/PostHog/posthog-js/commit/eea5260bbd58fb8b2d7f0550bb03d741aaab376a) Thanks [@ksvat](https://github.com/ksvat)! - Account for property filters on events in recording triggers for v2 triggers
  (2026-04-14)

- [#3281](https://github.com/PostHog/posthog-js/pull/3281) [`b1fd228`](https://github.com/PostHog/posthog-js/commit/b1fd228eab45dc688b769378afa96a0f74167fab) Thanks [@ksvat](https://github.com/ksvat)! - Add session replay trigger groups handling (V2)
  (2026-04-14)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.369.0

## 1.368.2

### Patch Changes

- [#3378](https://github.com/PostHog/posthog-js/pull/3378) [`f1bea33`](https://github.com/PostHog/posthog-js/commit/f1bea33f64800c187f09a0989426ea0e73f43128) Thanks [@marandaneto](https://github.com/marandaneto)! - Disable native gzip compression after a NotReadableError in the browser SDK
  (2026-04-14)
- Updated dependencies []:
  - @posthog/types@1.368.2

## 1.368.1

### Patch Changes

- [#3379](https://github.com/PostHog/posthog-js/pull/3379) [`d7c71b1`](https://github.com/PostHog/posthog-js/commit/d7c71b1316720d972e41b63987ef57512d615ea7) Thanks [@dmarticus](https://github.com/dmarticus)! - Fix bootstrapped feature flags being overwritten by partial /flags response when `advanced_only_evaluate_survey_feature_flags` is enabled
  (2026-04-14)
- Updated dependencies []:
  - @posthog/types@1.368.1

## 1.368.0

### Minor Changes

- [#3345](https://github.com/PostHog/posthog-js/pull/3345) [`3fcf5c4`](https://github.com/PostHog/posthog-js/commit/3fcf5c449b3fe10ce187d40ea03425de9f94e85f) Thanks [@jonmcwest](https://github.com/jonmcwest)! - Add posthog.captureLog() API for sending structured log entries to PostHog logs
  (2026-04-13)

### Patch Changes

- [#3373](https://github.com/PostHog/posthog-js/pull/3373) [`f5fe0a8`](https://github.com/PostHog/posthog-js/commit/f5fe0a8b11457a33c02029162a43e4eb2d3cb2d9) Thanks [@ksvat](https://github.com/ksvat)! - bump rrweb version
  (2026-04-13)
- Updated dependencies [[`3fcf5c4`](https://github.com/PostHog/posthog-js/commit/3fcf5c449b3fe10ce187d40ea03425de9f94e85f)]:
  - @posthog/types@1.368.0

## 1.367.0

### Minor Changes

- [#3242](https://github.com/PostHog/posthog-js/pull/3242) [`353be9a`](https://github.com/PostHog/posthog-js/commit/353be9a878fe209a032f2d70376ece78ee67303c) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: Add support for pre-loaded remote-config
  (2026-04-09)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.367.0

## 1.366.2

### Patch Changes

- [#3364](https://github.com/PostHog/posthog-js/pull/3364) [`575e354`](https://github.com/PostHog/posthog-js/commit/575e354d0040bd83ac698495a4f0a07dece83eb3) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Add a hover state to numeric survey rating options so they provide clearer pointer feedback before selection.
  (2026-04-09)
- Updated dependencies []:
  - @posthog/types@1.366.2

## 1.366.1

### Patch Changes

- [#3360](https://github.com/PostHog/posthog-js/pull/3360) [`802bf39`](https://github.com/PostHog/posthog-js/commit/802bf3919304f66694788bf0cb93e457326ab44b) Thanks [@jabahamondes](https://github.com/jabahamondes)! - Re-evaluate consent persistent store when config changes to support cross-subdomain consent sharing
  (2026-04-09)
- Updated dependencies []:
  - @posthog/types@1.366.1

## 1.366.0

### Minor Changes

- [#3305](https://github.com/PostHog/posthog-js/pull/3305) [`b599672`](https://github.com/PostHog/posthog-js/commit/b5996729b1d30fb99429c509e6a85ef8d7aca955) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Add customer side identification
  (2026-04-09)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.366.0

## 1.365.5

### Patch Changes

- Updated dependencies [[`c735b08`](https://github.com/PostHog/posthog-js/commit/c735b08577f8fa85935dcec5bc5814870ac4ed56)]:
  - @posthog/core@1.25.2
  - @posthog/types@1.365.5

## 1.365.4

### Patch Changes

- [#3353](https://github.com/PostHog/posthog-js/pull/3353) [`3939856`](https://github.com/PostHog/posthog-js/commit/3939856b917a3bad696cb7e5da73d4d50c3e0c53) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Expose the current question index on `.survey-box` via a `data-question-index` attribute. This gives consumers rendering surveys via the API a reliable way to know which question is currently displayed without parsing input ids or class names — works for every question type, including link questions which render no input or rating element.
  (2026-04-08)
- Updated dependencies []:
  - @posthog/types@1.365.4

## 1.365.3

### Patch Changes

- [#3357](https://github.com/PostHog/posthog-js/pull/3357) [`dbdddca`](https://github.com/PostHog/posthog-js/commit/dbdddcad578adf282f620d2afcd5808600a9c287) Thanks [@pauldambra](https://github.com/pauldambra)! - Bump @posthog/rrweb packages to 0.0.56, which includes:
  - PostHog/posthog-rrweb#157: fix: clear mutation buffer on iframe pagehide to prevent recording corruption
  - PostHog/posthog-rrweb#158: fix: skip unchanged setAttribute calls to prevent replay flicker
  - PostHog/posthog-rrweb#159: fix: prevent iframe leak in untainted prototype and avoid unnecessary iframe creation
  - PostHog/posthog-rrweb#163: fix: handle SecurityError in IframeManager destroy and removeIframeById
  - PostHog/posthog-rrweb#166: fix: remove postcss from @posthog/rrweb-record bundle (420KB → 170KB) (2026-04-08)
- Updated dependencies []:
  - @posthog/types@1.365.3

## 1.365.2

### Patch Changes

- [#3323](https://github.com/PostHog/posthog-js/pull/3323) [`c387f6d`](https://github.com/PostHog/posthog-js/commit/c387f6dc146c9c09640e471e66043ad832b0476e) Thanks [@pauldambra](https://github.com/pauldambra)! - perf(replay): reduce memory and CPU cost of event compression by caching gzipped empty arrays and eliminating redundant JSON.stringify for size estimation
  (2026-04-08)
- Updated dependencies [[`c387f6d`](https://github.com/PostHog/posthog-js/commit/c387f6dc146c9c09640e471e66043ad832b0476e)]:
  - @posthog/types@1.365.2

## 1.365.1

### Patch Changes

- Updated dependencies [[`57ee5b2`](https://github.com/PostHog/posthog-js/commit/57ee5b25fd2c97f334f52b4eba28ea925033d6ed)]:
  - @posthog/core@1.25.1
  - @posthog/types@1.365.1

## 1.365.0

### Minor Changes

- [#3302](https://github.com/PostHog/posthog-js/pull/3302) [`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11) Thanks [@dmarticus](https://github.com/dmarticus)! - preserve $set_once semantics in local flag evaluation cache
  (2026-04-07)

### Patch Changes

- Updated dependencies [[`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11)]:
  - @posthog/core@1.25.0
  - @posthog/types@1.365.0

## 1.364.7

### Patch Changes

- [#3319](https://github.com/PostHog/posthog-js/pull/3319) [`b25b689`](https://github.com/PostHog/posthog-js/commit/b25b68967f7e85317e2aacb8ecc4dc66a95095eb) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: send $groupidentify for new groups even when no properties are provided
  (2026-04-03)
- Updated dependencies []:
  - @posthog/types@1.364.7

## 1.364.6

### Patch Changes

- [#3316](https://github.com/PostHog/posthog-js/pull/3316) [`68cd4e5`](https://github.com/PostHog/posthog-js/commit/68cd4e5f1133b95bcb87c382a0ae5f1bcb96903d) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Fix slim bundle + extension bundles crash caused by inconsistent property mangling
  (2026-04-02)
- Updated dependencies [[`a01a3d5`](https://github.com/PostHog/posthog-js/commit/a01a3d55dc134b1b269be58c7922ce3780c57fc5)]:
  - @posthog/core@1.24.6
  - @posthog/types@1.364.6

## 1.364.5

### Patch Changes

- [#3309](https://github.com/PostHog/posthog-js/pull/3309) [`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371) Thanks [@marandaneto](https://github.com/marandaneto)! - Extract CLI and sourcemap utilities from @posthog/core into @posthog/plugin-utils to remove cross-spawn from React Native dependencies
  (2026-04-01)

- [#3312](https://github.com/PostHog/posthog-js/pull/3312) [`c5feb5c`](https://github.com/PostHog/posthog-js/commit/c5feb5c35eefe0a459facc3b72752ab7d6696c1c) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Bump @posthog/rrweb-\* to 0.0.52 — adds error recovery to the canvas FPS snapshot pipeline, preventing canvas recording from permanently stopping when createImageBitmap or the worker encounters an error
  (2026-04-01)

- [#3315](https://github.com/PostHog/posthog-js/pull/3315) [`7b944fc`](https://github.com/PostHog/posthog-js/commit/7b944fc2a6099c0dfa4aa28f55872bd226b17b37) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Bump @posthog/rrweb-\* to 0.0.53 — fixes infinite recursion crash ("Maximum call stack size exceeded") when calling posthog.reset() or restarting the recorder on pages with shadow DOM elements (e.g. CometChat)
  (2026-04-01)
- Updated dependencies [[`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371)]:
  - @posthog/core@1.24.5
  - @posthog/types@1.364.5

## 1.364.4

### Patch Changes

- [#3298](https://github.com/PostHog/posthog-js/pull/3298) [`2365df5`](https://github.com/PostHog/posthog-js/commit/2365df5c420fb88dccb74c85beeb058be92eb66e) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix: skip deep copy for snapshot/exception events to prevent stack overflow on deeply nested DOM trees
  (2026-03-31)
- Updated dependencies []:
  - @posthog/types@1.364.4

## 1.364.3

### Patch Changes

- [#3300](https://github.com/PostHog/posthog-js/pull/3300) [`bab5f3a`](https://github.com/PostHog/posthog-js/commit/bab5f3a0c061dc48c2b573136c03758a3ba3c301) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Strip workspace:\* references from lib/package.json after build
  (2026-03-31)
- Updated dependencies []:
  - @posthog/types@1.364.3

## 1.364.2

### Patch Changes

- [#3297](https://github.com/PostHog/posthog-js/pull/3297) [`341caaf`](https://github.com/PostHog/posthog-js/commit/341caaf627d752b35a3b9461a8b1f1fd532f306f) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: wrap sendBeacon body in Blob to ensure Content-Type header is set
  (2026-03-30)
- Updated dependencies [[`a863914`](https://github.com/PostHog/posthog-js/commit/a863914bca09643f2aef7ca029b96de9cbfbc24c)]:
  - @posthog/core@1.24.4
  - @posthog/types@1.364.2

## 1.364.1

### Patch Changes

- Updated dependencies [[`4bdfdbc`](https://github.com/PostHog/posthog-js/commit/4bdfdbcfe6a5600664a609a6b17c7d7cb72cd20f)]:
  - @posthog/core@1.24.3
  - @posthog/types@1.364.1

## 1.364.0

### Minor Changes

- [#3285](https://github.com/PostHog/posthog-js/pull/3285) [`00a5079`](https://github.com/PostHog/posthog-js/commit/00a50795a16e9274fc6b4ea642b4a5e270f07222) Thanks [@pauldambra](https://github.com/pauldambra)! - Reject the strings "undefined" and "null" in posthog.identify(). All invalid distinct IDs now log a critical console error (always visible, not debug-only).
  (2026-03-27)

### Patch Changes

- [#3286](https://github.com/PostHog/posthog-js/pull/3286) [`8d34289`](https://github.com/PostHog/posthog-js/commit/8d34289f7cf91945223eed4366b11fb187a63a40) Thanks [@marandaneto](https://github.com/marandaneto)! - Use async native CompressionStream for gzip compression to avoid blocking the main thread
  (2026-03-27)
- Updated dependencies [[`8d34289`](https://github.com/PostHog/posthog-js/commit/8d34289f7cf91945223eed4366b11fb187a63a40)]:
  - @posthog/core@1.24.2
  - @posthog/types@1.364.0

## 1.363.6

### Patch Changes

- [#3279](https://github.com/PostHog/posthog-js/pull/3279) [`32edaad`](https://github.com/PostHog/posthog-js/commit/32edaadd509e32a3a679142ccb704fd9e404d1a2) Thanks [@pauldambra](https://github.com/pauldambra)! - Bump @posthog/rrweb packages to 0.0.51, which includes:
  - PostHog/posthog-rrweb#145: fix: handle cross-origin iframe errors during stop handler cleanup
  - PostHog/posthog-rrweb#148: fix: mask textarea innerText mutations
  - PostHog/posthog-rrweb#150: fix: guard WebGLRenderingContext access for iOS compatibility
  - PostHog/posthog-rrweb#151: refactor: extract slimDOMDefaults into shared function
  - PostHog/posthog-rrweb#152: fix: improve nested CSS rule handling
  - PostHog/posthog-rrweb#153: fix: allow clearing adopted stylesheets with empty strings
  - PostHog/posthog-rrweb#154: fix: prevent object reference mutation breaking remote CSS replay
  - PostHog/posthog-rrweb#156: fix: catch all SecurityError variants in stop handler cleanup (2026-03-26)
- Updated dependencies []:
  - @posthog/types@1.363.6

## 1.363.5

### Patch Changes

- [#3278](https://github.com/PostHog/posthog-js/pull/3278) [`c59dc90`](https://github.com/PostHog/posthog-js/commit/c59dc90e167f2e1dc3fc4e53d2d716f9dc5e3c70) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add tree-shakeable ESM extension-bundles entry point for slim builds
  (2026-03-25)

- [#3274](https://github.com/PostHog/posthog-js/pull/3274) [`ba08262`](https://github.com/PostHog/posthog-js/commit/ba08262a0bcf4ae1db3ef3bb841e0ad07002fbea) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: document visibility change shoudln't capture dead click
  (2026-03-25)
- Updated dependencies [[`ba08262`](https://github.com/PostHog/posthog-js/commit/ba08262a0bcf4ae1db3ef3bb841e0ad07002fbea)]:
  - @posthog/types@1.363.5

## 1.363.4

### Patch Changes

- [#3275](https://github.com/PostHog/posthog-js/pull/3275) [`664a11b`](https://github.com/PostHog/posthog-js/commit/664a11b083cf0a92630676207abb52aeb6a7c1e9) Thanks [@fasyy612](https://github.com/fasyy612)! - bump rrweb dependency version
  (2026-03-24)
- Updated dependencies []:
  - @posthog/types@1.363.4

## 1.363.3

### Patch Changes

- [#3253](https://github.com/PostHog/posthog-js/pull/3253) [`42fbd41`](https://github.com/PostHog/posthog-js/commit/42fbd4190ac4c4ce850158407512d15fa2e590c8) Thanks [@marandaneto](https://github.com/marandaneto)! - Reduce browser SDK bundle size by ~6.6 KB (-3.7%) through code modernization, build config tuning, string deduplication, enum-to-const conversions, and property access shorthand getters.
  (2026-03-23)
- Updated dependencies []:
  - @posthog/types@1.363.3

## 1.363.2

### Patch Changes

- [#3267](https://github.com/PostHog/posthog-js/pull/3267) [`e5ef520`](https://github.com/PostHog/posthog-js/commit/e5ef5201bf764aac11a765549f9561010d3b4329) Thanks [@ksvat](https://github.com/ksvat)! - bump rrweb dependency version
  (2026-03-23)

- [#3260](https://github.com/PostHog/posthog-js/pull/3260) [`1435ec8`](https://github.com/PostHog/posthog-js/commit/1435ec8bb64dd6ac8f5359630b7f01b051cc5fe6) Thanks [@kyleswank](https://github.com/kyleswank)! - Log warning instead of throwing error when session recording script is blocked by ad blockers
  (2026-03-23)
- Updated dependencies []:
  - @posthog/types@1.363.2

## 1.363.1

### Patch Changes

- Updated dependencies [[`314120a`](https://github.com/PostHog/posthog-js/commit/314120aa2377b3c8031dd774833fe9082ecdbd39)]:
  - @posthog/core@1.24.1
  - @posthog/types@1.363.1

## 1.363.0

### Minor Changes

- [#3247](https://github.com/PostHog/posthog-js/pull/3247) [`7efa558`](https://github.com/PostHog/posthog-js/commit/7efa558fa0a5e3355d4f3c7974ec20b6a1b810b4) Thanks [@dmarticus](https://github.com/dmarticus)! - prevent silent identity switch during bootstrap and auto-identify anonymous users
  (2026-03-20)

### Patch Changes

- [#3245](https://github.com/PostHog/posthog-js/pull/3245) [`1acd6fd`](https://github.com/PostHog/posthog-js/commit/1acd6fdfaaa46da71ca15bba2916c3bb81c3e7ef) Thanks [@dmarticus](https://github.com/dmarticus)! - handle plain array and object forms in overrideFeatureFlags
  (2026-03-20)
- Updated dependencies [[`1acd6fd`](https://github.com/PostHog/posthog-js/commit/1acd6fdfaaa46da71ca15bba2916c3bb81c3e7ef)]:
  - @posthog/types@1.363.0

## 1.362.0

### Minor Changes

- [#3244](https://github.com/PostHog/posthog-js/pull/3244) [`ff8a93e`](https://github.com/PostHog/posthog-js/commit/ff8a93e99bb9bab98d02074d84973430d279a29d) Thanks [@sampennington](https://github.com/sampennington)! - Fixed $set_once initial person properties (e.g. $initial_current_url) not being included with $identify calls when they had already been sent with a prior event. This ensures initial properties are reliably set when identifying users across subdomains, even if an anonymous event was captured first.
  (2026-03-18)

### Patch Changes

- Updated dependencies [[`9cd2313`](https://github.com/PostHog/posthog-js/commit/9cd23138343e1020811f85853d6016cc985bb24f)]:
  - @posthog/core@1.24.0
  - @posthog/types@1.362.0

## 1.361.1

### Patch Changes

- [#3249](https://github.com/PostHog/posthog-js/pull/3249) [`c265d62`](https://github.com/PostHog/posthog-js/commit/c265d6207c43986d0599ad2464df53e2b813f08c) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: preserve `_overrideSDKInfo` from terser mangling so wrapper SDKs can call it
  (2026-03-18)
- Updated dependencies []:
  - @posthog/types@1.361.1

## 1.361.0

### Minor Changes

- [#3201](https://github.com/PostHog/posthog-js/pull/3201) [`552c018`](https://github.com/PostHog/posthog-js/commit/552c01843b9ae1fbf8fdf1a2e98e0b7fdc37c851) Thanks [@frankh](https://github.com/frankh)! - Add a serviceName config option to logs config
  (2026-03-18)

- [#3240](https://github.com/PostHog/posthog-js/pull/3240) [`e4a58d0`](https://github.com/PostHog/posthog-js/commit/e4a58d0a071c7605a69ae4492efd895cd50047bd) Thanks [@marandaneto](https://github.com/marandaneto)! - Add internal `_overrideSDKInfo` method to allow wrapper SDKs to override `$lib` and `$lib_version` event properties
  (2026-03-18)

- [#3241](https://github.com/PostHog/posthog-js/pull/3241) [`fe1fd7b`](https://github.com/PostHog/posthog-js/commit/fe1fd7b222b2ca51164e01fceca892628efac89c) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: add `advanced_feature_flags_dedup_per_session` config option to scope `$feature_flag_called` deduplication to the current session
  (2026-03-18)

### Patch Changes

- [#3239](https://github.com/PostHog/posthog-js/pull/3239) [`bf4f078`](https://github.com/PostHog/posthog-js/commit/bf4f078096c506906afecb1dbe9fc31100900a0f) Thanks [@jonathanlab](https://github.com/jonathanlab)! - fix: debug mode not persisting across page navigations
  (2026-03-18)

- [#3228](https://github.com/PostHog/posthog-js/pull/3228) [`8773fdf`](https://github.com/PostHog/posthog-js/commit/8773fdfdb87980da3db1f141099577424b35153b) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix: restart session recorder when session rotates externally while idle, preventing "Recording not found" for sessions where analytics events triggered session rotation
  (2026-03-18)
- Updated dependencies [[`552c018`](https://github.com/PostHog/posthog-js/commit/552c01843b9ae1fbf8fdf1a2e98e0b7fdc37c851), [`fe1fd7b`](https://github.com/PostHog/posthog-js/commit/fe1fd7b222b2ca51164e01fceca892628efac89c)]:
  - @posthog/types@1.361.0

## 1.360.2

### Patch Changes

- [#3236](https://github.com/PostHog/posthog-js/pull/3236) [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: Calling reset() now automatically reloads feature flags
  (2026-03-13)
- Updated dependencies [[`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a), [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a)]:
  - @posthog/core@1.23.4
  - @posthog/types@1.360.2

## 1.360.1

### Patch Changes

- Updated dependencies [[`4009c15`](https://github.com/PostHog/posthog-js/commit/4009c15c85c96b5cf99fdbcda448b9893c95541e)]:
  - @posthog/core@1.23.3
  - @posthog/types@1.360.1

## 1.360.0

### Patch Changes

- [#3213](https://github.com/PostHog/posthog-js/pull/3213) [`db089fd`](https://github.com/PostHog/posthog-js/commit/db089fd81f35a9c5e825c43853a870a17c916ce0) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix(replay): treat legacy configs without cache_timestamp as fresh

  Configs persisted by older SDK versions never include a cache_timestamp.
  Defaulting to 0 treats them as always stale, causing the persisted config
  to be cleared before start() runs — so recording never starts for
  customers on older core SDK versions paired with the latest CDN recorder. (2026-03-09)

- [#3207](https://github.com/PostHog/posthog-js/pull/3207) [`c5a37cb`](https://github.com/PostHog/posthog-js/commit/c5a37cbc248515ff5333f425ffa270136169d47f) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: PostHogFeatureFlags uses a TreeShakeable<T> type
  (2026-03-09)
- Updated dependencies [[`c5a37cb`](https://github.com/PostHog/posthog-js/commit/c5a37cbc248515ff5333f425ffa270136169d47f)]:
  - @posthog/types@1.360.0

## 1.359.1

### Patch Changes

- [#3204](https://github.com/PostHog/posthog-js/pull/3204) [`2b0cd52`](https://github.com/PostHog/posthog-js/commit/2b0cd52bac03b50322c497eb1f2fd070e54c83b4) Thanks [@marandaneto](https://github.com/marandaneto)! - chore: upgrade dompurify to 3.3.2
  (2026-03-06)
- Updated dependencies []:
  - @posthog/types@1.359.1

## 1.359.0

### Minor Changes

- [#3166](https://github.com/PostHog/posthog-js/pull/3166) [`9180726`](https://github.com/PostHog/posthog-js/commit/91807266924dd6bf4689d94f1480158c38ec7ca3) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: Tree-shake feature flags
  (2026-03-05)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.359.0

## 1.358.1

### Patch Changes

- [#3191](https://github.com/PostHog/posthog-js/pull/3191) [`9f41d26`](https://github.com/PostHog/posthog-js/commit/9f41d26d460d1dae557a37a1bec9575a785322e9) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix(replay): fall back to persisted config when remote config fetch fails

  When the remote config fetch failed (network error, ad blocker, CDN outage), the SDK received an empty `{}` response with no `sessionRecording` key. The `onRemoteConfig` handler returned early without ever setting `_receivedFlags = true`, leaving the recording permanently stuck in `pending_config` status for the entire page session.

  This removes the `_receivedFlags` gate entirely. The 1-hour TTL on persisted config (added in #3051, increased from 5 minutes) and the stale-config retry in `_onScriptLoaded` (added in #3093) already prevent recording from starting with outdated config. The additional gate was redundant and created a deadlock when the config fetch failed.

  Now when the config fetch fails, `startIfEnabledOrStop()` is called and falls back to persisted config from a previous page load. If no persisted config exists (first-ever visit), recording is correctly disabled rather than silently stuck. (2026-03-04)

- [#3198](https://github.com/PostHog/posthog-js/pull/3198) [`9d0df0e`](https://github.com/PostHog/posthog-js/commit/9d0df0e9fe9b2439526d730df0e2cb7cd4868fee) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Reduce session replay memory pressure by tracking per-event sizes in SnapshotBuffer, eliminating redundant JSON.stringify calls during buffer operations. Also bumps @posthog/rrweb to 0.0.46 which uses FNV-1a hash-based canvas frame deduplication instead of storing full base64 strings.
  (2026-03-04)
- Updated dependencies []:
  - @posthog/types@1.358.1

## 1.358.0

### Minor Changes

- [#3165](https://github.com/PostHog/posthog-js/pull/3165) [`0e08337`](https://github.com/PostHog/posthog-js/commit/0e083378a1ee9133427b40b0a9350f7cfc902244) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: Tree-shake surveys, toolbar, exceptions, conversations, logs, experiments
  (2026-03-03)

### Patch Changes

- [#3164](https://github.com/PostHog/posthog-js/pull/3164) [`20c1ff2`](https://github.com/PostHog/posthog-js/commit/20c1ff2ac07705303aaf329a5b0143e89adec453) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add Extension interface for tree-shakable extensions
  (2026-03-03)
- Updated dependencies []:
  - @posthog/types@1.358.0

## 1.357.2

### Patch Changes

- [#3170](https://github.com/PostHog/posthog-js/pull/3170) [`f485c92`](https://github.com/PostHog/posthog-js/commit/f485c9217d17aae68ceb257420463946163d0060) Thanks [@slshults](https://github.com/slshults)! - fix: Move tablet detection logic into detectDeviceType for consistent classification across all call sites
  (2026-03-03)
- Updated dependencies []:
  - @posthog/types@1.357.2

## 1.357.1

### Patch Changes

- [#3149](https://github.com/PostHog/posthog-js/pull/3149) [`91223c5`](https://github.com/PostHog/posthog-js/commit/91223c5577c1dc6baf02c39ae708d840ff0ffcea) Thanks [@adboio](https://github.com/adboio)! - avoid re-checking URLs if they have not changed
  (2026-03-02)
- Updated dependencies [[`5e8d5fc`](https://github.com/PostHog/posthog-js/commit/5e8d5fc9c12e5545e015c9c5556167b9fb279347)]:
  - @posthog/core@1.23.2
  - @posthog/types@1.357.1

## 1.357.0

### Minor Changes

- [#3169](https://github.com/PostHog/posthog-js/pull/3169) [`4f885c0`](https://github.com/PostHog/posthog-js/commit/4f885c067f3e46398629f4163a204206e71d4757) Thanks [@marandaneto](https://github.com/marandaneto)! - feat: add local sampleRate config for session recording
  (2026-03-02)

### Patch Changes

- [#3179](https://github.com/PostHog/posthog-js/pull/3179) [`0dce119`](https://github.com/PostHog/posthog-js/commit/0dce11905e62737033f59294252f5f390212cf33) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Bump @posthog/rrweb-\* to 0.0.45 — reuses a single OffscreenCanvas in the canvas recording worker instead of allocating a new one per frame, fixing a memory leak in Safari where GPU-backed canvas resources were not being garbage collected promptly
  (2026-03-02)
- Updated dependencies [[`4f885c0`](https://github.com/PostHog/posthog-js/commit/4f885c067f3e46398629f4163a204206e71d4757)]:
  - @posthog/types@1.357.0

## 1.356.2

### Patch Changes

- [#3174](https://github.com/PostHog/posthog-js/pull/3174) [`e9127d8`](https://github.com/PostHog/posthog-js/commit/e9127d8d98f21886d1ca2f3b193a443c7a837b5f) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Detect and report when rrweb fails to initialize. rrweb's `record()` silently swallows startup errors and returns `undefined`, which previously left the SDK reporting an active recording status while capturing zero data. The SDK now checks the return value and reports a new `rrweb_error` status, making the failure visible in debug properties.
  (2026-03-02)

- [#3175](https://github.com/PostHog/posthog-js/pull/3175) [`6ee5f12`](https://github.com/PostHog/posthog-js/commit/6ee5f12254f8504ea317d587ba9244775f0e4344) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Fix memory leak in canvas recording on Safari < 16.4 where ImageBitmaps were never closed when OffscreenCanvas was unavailable in the web worker.
  (2026-03-02)

- [#3178](https://github.com/PostHog/posthog-js/pull/3178) [`186871a`](https://github.com/PostHog/posthog-js/commit/186871a277928a4c6ad010fc9b2ea6525cc3f61e) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Skip canvas FPS recording entirely on browsers without OffscreenCanvas support (Safari < 16.4) instead of running a wasteful requestAnimationFrame loop that can never produce data. Also includes displayWidth/displayHeight in canvas mutation data for correct replay sizing.
  (2026-03-02)

- [#3176](https://github.com/PostHog/posthog-js/pull/3176) [`87bae20`](https://github.com/PostHog/posthog-js/commit/87bae20a1ff9a7153a699e8e81de3ea16db2541e) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: Drop explicit exports
  (2026-03-02)

- [#3172](https://github.com/PostHog/posthog-js/pull/3172) [`2e46959`](https://github.com/PostHog/posthog-js/commit/2e46959e3b88a6571d1a0e60cdd0ef5a2db1a02b) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: Compressed requests use ArrayBuffer
  (2026-03-02)
- Updated dependencies []:
  - @posthog/types@1.356.2

## 1.356.1

### Patch Changes

- [#3128](https://github.com/PostHog/posthog-js/pull/3128) [`a500d14`](https://github.com/PostHog/posthog-js/commit/a500d141a13cee832b75e58e92f2239b9df9c6a7) Thanks [@ksvat](https://github.com/ksvat)! - wait for fresh config before recording start decision, add new recorder status, output recording started event
  (2026-02-27)
- Updated dependencies []:
  - @posthog/types@1.356.1

## 1.356.0

### Minor Changes

- [#3142](https://github.com/PostHog/posthog-js/pull/3142) [`ec54fd8`](https://github.com/PostHog/posthog-js/commit/ec54fd8fcfda496879e456361fb97de504063393) Thanks [@dmarticus](https://github.com/dmarticus)! - Add feature_flag_cache_ttl_ms config to prevent stale flag values
  (2026-02-26)

### Patch Changes

- [#3154](https://github.com/PostHog/posthog-js/pull/3154) [`a47179c`](https://github.com/PostHog/posthog-js/commit/a47179c1d007d17e2f65848c98b66cba2b706e65) Thanks [@slshults](https://github.com/slshults)! - fix: Improve tablet device type detection when Chrome sends desktop-like UA strings

  Chrome on Android tablets defaults to "request desktop site" mode, sending a UA string
  indistinguishable from desktop Linux. This uses the Client Hints API (navigator.userAgentData.platform)
  and touch capability (navigator.maxTouchPoints) to correctly classify these devices as Tablet or Mobile
  when UA-based detection falls through to the Desktop default. (2026-02-26)

- [#3145](https://github.com/PostHog/posthog-js/pull/3145) [`d741668`](https://github.com/PostHog/posthog-js/commit/d741668f6f966c729308d3b71fd7deebe16411f0) Thanks [@dmarticus](https://github.com/dmarticus)! - Adds a remote_config_refresh_interval_ms config option to control how often feature flags are automatically refreshed in long-running sessions.
  (2026-02-26)
- Updated dependencies [[`ec54fd8`](https://github.com/PostHog/posthog-js/commit/ec54fd8fcfda496879e456361fb97de504063393), [`d741668`](https://github.com/PostHog/posthog-js/commit/d741668f6f966c729308d3b71fd7deebe16411f0)]:
  - @posthog/types@1.356.0

## 1.355.0

### Minor Changes

- [#3109](https://github.com/PostHog/posthog-js/pull/3109) [`1d3f14c`](https://github.com/PostHog/posthog-js/commit/1d3f14cadfe49a83d70d1efd778c1a24268b0f4f) Thanks [@adboio](https://github.com/adboio)! - add product tour wait period support
  (2026-02-26)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.355.0

## 1.354.4

### Patch Changes

- [#3152](https://github.com/PostHog/posthog-js/pull/3152) [`d6fd9c9`](https://github.com/PostHog/posthog-js/commit/d6fd9c9c60564da2b095e6b83100a45676ea0f12) Thanks [@ksvat](https://github.com/ksvat)! - add re-entrancy guard for cases where ALL + regex + event trigger matching is configured
  (2026-02-26)
- Updated dependencies []:
  - @posthog/types@1.354.4

## 1.354.3

### Patch Changes

- [#3113](https://github.com/PostHog/posthog-js/pull/3113) [`77261d8`](https://github.com/PostHog/posthog-js/commit/77261d8a27e64e2f7b80db60a25616e9f1aa0959) Thanks [@adboio](https://github.com/adboio)! - add product tours device type targeting
  (2026-02-25)
- Updated dependencies []:
  - @posthog/types@1.354.3

## 1.354.2

### Patch Changes

- [#3153](https://github.com/PostHog/posthog-js/pull/3153) [`67cf41e`](https://github.com/PostHog/posthog-js/commit/67cf41e10cdca853b39f37d8b16b5dee37e0283a) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: Add additional legacy exports for fully qualified dist and lib exports
  (2026-02-25)
- Updated dependencies []:
  - @posthog/types@1.354.2

## 1.354.1

### Patch Changes

- [#3148](https://github.com/PostHog/posthog-js/pull/3148) [`9ae20e7`](https://github.com/PostHog/posthog-js/commit/9ae20e7cde5d474da1d52ae3b77929b4f4adb54e) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: Expose all export paths
  (2026-02-25)
- Updated dependencies []:
  - @posthog/types@1.354.1

## 1.354.0

### Minor Changes

- [#3080](https://github.com/PostHog/posthog-js/pull/3080) [`4d0c783`](https://github.com/PostHog/posthog-js/commit/4d0c783fadac64718da01d1773a65f1d350f8201) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: Introduce internal config to improve tree-shaking
  (2026-02-25)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.354.0

## 1.353.1

### Patch Changes

- [#3143](https://github.com/PostHog/posthog-js/pull/3143) [`0b86924`](https://github.com/PostHog/posthog-js/commit/0b86924ac25445686618cf36c2bfe58f1bcee9e7) Thanks [@adboio](https://github.com/adboio)! - fix autofill bug in hosted surveys
  (2026-02-24)
- Updated dependencies []:
  - @posthog/types@1.353.1

## 1.353.0

### Minor Changes

- [#3135](https://github.com/PostHog/posthog-js/pull/3135) [`fba7e5b`](https://github.com/PostHog/posthog-js/commit/fba7e5bcf67d3a7e5b55b6bb95a0dcb637f56f6a) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: Persist $user_state to cookie for server-side access
  (2026-02-23)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.353.0

## 1.352.1

### Patch Changes

- [#3129](https://github.com/PostHog/posthog-js/pull/3129) [`6bfa003`](https://github.com/PostHog/posthog-js/commit/6bfa003116aa8ef65fe605c29ffee711f4d39b74) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: no need to put rrweb and friends directly on window in posthog-recorder
  (2026-02-23)

- [#3131](https://github.com/PostHog/posthog-js/pull/3131) [`ad26474`](https://github.com/PostHog/posthog-js/commit/ad26474d8964798ee3e10b6cfdf14f1cbd0969ac) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Fix issue with toolbar interferring distinct id in conversations
  (2026-02-23)
- Updated dependencies []:
  - @posthog/types@1.352.1

## 1.352.0

### Minor Changes

- [#3121](https://github.com/PostHog/posthog-js/pull/3121) [`c3c9780`](https://github.com/PostHog/posthog-js/commit/c3c978053bda3466df47e244ec05812aecd01f1f) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Ability to retrieve previous conversations
  (2026-02-20)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.352.0

## 1.351.4

### Patch Changes

- [#3119](https://github.com/PostHog/posthog-js/pull/3119) [`2649a9a`](https://github.com/PostHog/posthog-js/commit/2649a9a6eeef19c67036c1298b5b5b6ba61eda8e) Thanks [@dmarticus](https://github.com/dmarticus)! - Adds a fresh option to getFeatureFlag(), getFeatureFlagResult(), and isFeatureEnabled() that only returns values loaded from the server, not cached localStorage values.
  (2026-02-19)
- Updated dependencies [[`2649a9a`](https://github.com/PostHog/posthog-js/commit/2649a9a6eeef19c67036c1298b5b5b6ba61eda8e)]:
  - @posthog/types@1.351.4

## 1.351.3

### Patch Changes

- [#3098](https://github.com/PostHog/posthog-js/pull/3098) [`1a53e8c`](https://github.com/PostHog/posthog-js/commit/1a53e8c7042575905e9fd9efa7b336c51f110e60) Thanks [@adboio](https://github.com/adboio)! - add animation option for tour banners
  (2026-02-19)
- Updated dependencies []:
  - @posthog/types@1.351.3

## 1.351.2

### Patch Changes

- [#3096](https://github.com/PostHog/posthog-js/pull/3096) [`d964a31`](https://github.com/PostHog/posthog-js/commit/d964a31414cbf5358e22af1e383ba44e1801ccdb) Thanks [@adboio](https://github.com/adboio)! - add banner click tracking for tours
  (2026-02-19)
- Updated dependencies []:
  - @posthog/types@1.351.2

## 1.351.1

### Patch Changes

- [#3112](https://github.com/PostHog/posthog-js/pull/3112) [`c0b911d`](https://github.com/PostHog/posthog-js/commit/c0b911da06333e4fbc153c7ccaec5552127cc78b) Thanks [@adboio](https://github.com/adboio)! - prevent infinite recursion bug with 3rd party proxy on posthog
  (2026-02-18)
- Updated dependencies []:
  - @posthog/types@1.351.1

## 1.351.0

### Minor Changes

- [#3115](https://github.com/PostHog/posthog-js/pull/3115) [`8655261`](https://github.com/PostHog/posthog-js/commit/8655261ad362c0001f1c86a5330b634421143733) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Strip markdown in tickets list
  (2026-02-18)

### Patch Changes

- [#3107](https://github.com/PostHog/posthog-js/pull/3107) [`9dbc05e`](https://github.com/PostHog/posthog-js/commit/9dbc05ed65ddc8c37c9262b9aebfc51d0c748971) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - warning on manual capture('$exception')
  (2026-02-18)
- Updated dependencies [[`9dbc05e`](https://github.com/PostHog/posthog-js/commit/9dbc05ed65ddc8c37c9262b9aebfc51d0c748971)]:
  - @posthog/types@1.351.0
  - @posthog/core@1.23.1

## 1.350.0

### Minor Changes

- [#2895](https://github.com/PostHog/posthog-js/pull/2895) [`1b47203`](https://github.com/PostHog/posthog-js/commit/1b47203a5cc1b8f76e224101975e462cd777e2ee) Thanks [@benjackwhite](https://github.com/benjackwhite)! - RemoteConfig (config.js) has been loaded for ages and is in use by us in production. This PR makes it the sole config loading mechanism for posthog-js, removing the legacy /flags/?v=2&config=true path and the \_\_preview_remote_config gate.
  (2026-02-17)

### Patch Changes

- Updated dependencies [[`1b47203`](https://github.com/PostHog/posthog-js/commit/1b47203a5cc1b8f76e224101975e462cd777e2ee)]:
  - @posthog/types@1.350.0

## 1.349.0

### Minor Changes

- [#3105](https://github.com/PostHog/posthog-js/pull/3105) [`f707ec9`](https://github.com/PostHog/posthog-js/commit/f707ec95e4b718bffe48e3e6be9afbc855b39f8f) Thanks [@adboio](https://github.com/adboio)! - add support for product tours localization
  (2026-02-17)

### Patch Changes

- Updated dependencies [[`f707ec9`](https://github.com/PostHog/posthog-js/commit/f707ec95e4b718bffe48e3e6be9afbc855b39f8f)]:
  - @posthog/types@1.349.0

## 1.348.0

### Minor Changes

- [#3108](https://github.com/PostHog/posthog-js/pull/3108) [`c4ca045`](https://github.com/PostHog/posthog-js/commit/c4ca0450e6bbd39e7e90c442776ba0cf0b848ce4) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Support multiple tickets
  (2026-02-17)

### Patch Changes

- [#3104](https://github.com/PostHog/posthog-js/pull/3104) [`b11c3c5`](https://github.com/PostHog/posthog-js/commit/b11c3c58fe14121cda89bc48aeabf817ae44a8d0) Thanks [@adboio](https://github.com/adboio)! - support customizable survey step button texts in product tours
  (2026-02-17)

- [#3081](https://github.com/PostHog/posthog-js/pull/3081) [`d36a6ed`](https://github.com/PostHog/posthog-js/commit/d36a6ed75c68742b07863fed0e7a64ad3f842c8d) Thanks [@adboio](https://github.com/adboio)! - move tour event names to constants
  (2026-02-17)
- Updated dependencies [[`e962f01`](https://github.com/PostHog/posthog-js/commit/e962f01c80476b9325f0bbb4ca591820cfb9f338)]:
  - @posthog/core@1.23.0
  - @posthog/types@1.348.0

## 1.347.2

### Patch Changes

- [#3094](https://github.com/PostHog/posthog-js/pull/3094) [`0d30218`](https://github.com/PostHog/posthog-js/commit/0d30218b3087f27104408e873a3421e3ba27633d) Thanks [@TueHaulund](https://github.com/TueHaulund)! - feat(replay): add $snapshot_max_depth_exceeded debug property and bump rrweb to 0.0.42 with DOM depth limit
  (2026-02-13)

- [#3093](https://github.com/PostHog/posthog-js/pull/3093) [`f19b7f2`](https://github.com/PostHog/posthog-js/commit/f19b7f2df37d24b81f57477497f21196006b72e7) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix(replay): retry session recording start when persisted remote config is stale
  (2026-02-13)
- Updated dependencies []:
  - @posthog/types@1.347.2

## 1.347.1

### Patch Changes

- [#3090](https://github.com/PostHog/posthog-js/pull/3090) [`312b785`](https://github.com/PostHog/posthog-js/commit/312b78520c68d02efd7b2f22ca3ed4c30911b045) Thanks [@adboio](https://github.com/adboio)! - enable product tour image preload
  (2026-02-13)
- Updated dependencies []:
  - @posthog/types@1.347.1

## 1.347.0

### Minor Changes

- [#3087](https://github.com/PostHog/posthog-js/pull/3087) [`512d578`](https://github.com/PostHog/posthog-js/commit/512d5785488a4fb507ef1edf2a5b1788e8c17e86) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: Revert tree shaking configuration
  (2026-02-12)

### Patch Changes

- [#3079](https://github.com/PostHog/posthog-js/pull/3079) [`9c078ac`](https://github.com/PostHog/posthog-js/commit/9c078ac771d09ad2e9df3c796cc4be01d949a806) Thanks [@adboio](https://github.com/adboio)! - update z-index hierarchy for tours > surveys > conversations
  (2026-02-12)
- Updated dependencies []:
  - @posthog/types@1.347.0

## 1.346.0

### Minor Changes

- [#3082](https://github.com/PostHog/posthog-js/pull/3082) [`0d730bd`](https://github.com/PostHog/posthog-js/commit/0d730bd8d6786bf9dc5a818caaa47e378531bd0c) Thanks [@adboio](https://github.com/adboio)! - enable tours by default
  (2026-02-12)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.346.0

## 1.345.5

### Patch Changes

- [#3060](https://github.com/PostHog/posthog-js/pull/3060) [`7437982`](https://github.com/PostHog/posthog-js/commit/7437982efa2c7a7a9ede563ddd97beba5c70d650) Thanks [@pauldambra](https://github.com/pauldambra)! - Add missing `featureFlags` property and `OverrideFeatureFlagsOptions` type to `PostHog` interface, restore `set_config` to the loaded callback type, and add `featureFlagsReloading` to `on()` event types
  (2026-02-11)
- Updated dependencies [[`7437982`](https://github.com/PostHog/posthog-js/commit/7437982efa2c7a7a9ede563ddd97beba5c70d650)]:
  - @posthog/types@1.345.5

## 1.345.4

### Patch Changes

- [#3074](https://github.com/PostHog/posthog-js/pull/3074) [`4e7fda9`](https://github.com/PostHog/posthog-js/commit/4e7fda93be4fe2afbbe9d11dd9b1b6517a37573d) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: session replay respects the network_timing remote config
  (2026-02-11)
- Updated dependencies []:
  - @posthog/types@1.345.4

## 1.345.3

### Patch Changes

- [#3064](https://github.com/PostHog/posthog-js/pull/3064) [`50ebdfb`](https://github.com/PostHog/posthog-js/commit/50ebdfb26306bdaaeaa081fb4b3722030e3c4378) Thanks [@jordanm-posthog](https://github.com/jordanm-posthog)! - Fixed an issue where Dead Clicks could continue being captured after being disabled via remote config.
  (2026-02-10)
- Updated dependencies [[`0acf16f`](https://github.com/PostHog/posthog-js/commit/0acf16fcbf8c32d5f28b86b6fa200271ad0b647e)]:
  - @posthog/core@1.22.0
  - @posthog/types@1.345.3

## 1.345.2

### Patch Changes

- [#3067](https://github.com/PostHog/posthog-js/pull/3067) [`4580975`](https://github.com/PostHog/posthog-js/commit/4580975b499069a60567e2844cfb0d8970ca641d) Thanks [@adboio](https://github.com/adboio)! - add "product tour button clicked" events
  (2026-02-10)
- Updated dependencies []:
  - @posthog/types@1.345.2

## 1.345.1

### Patch Changes

- [#3034](https://github.com/PostHog/posthog-js/pull/3034) [`de43d70`](https://github.com/PostHog/posthog-js/commit/de43d70e5d94f74cf58745695968eee09fbc64b6) Thanks [@adboio](https://github.com/adboio)! - add survey shown tracking to useThumbSurvey + option to disable shown tracking in displaySurvey
  (2026-02-10)
- Updated dependencies []:
  - @posthog/types@1.345.1

## 1.345.0

### Minor Changes

- [#2919](https://github.com/PostHog/posthog-js/pull/2919) [`fe8090c`](https://github.com/PostHog/posthog-js/commit/fe8090c00f0122ed4aad37465f43480c50392506) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add `$feature_flag_error` property to `$feature_flag_called` events
  (2026-02-09)

### Patch Changes

- [#3066](https://github.com/PostHog/posthog-js/pull/3066) [`90db5d4`](https://github.com/PostHog/posthog-js/commit/90db5d48d7ef0bff0ece31fa9a1047c10b76aa55) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: remote config cache invalidation was too aggressive
  (2026-02-09)
- Updated dependencies [[`fe8090c`](https://github.com/PostHog/posthog-js/commit/fe8090c00f0122ed4aad37465f43480c50392506)]:
  - @posthog/types@1.345.0

## 1.344.0

### Minor Changes

- [#2820](https://github.com/PostHog/posthog-js/pull/2820) [`d578824`](https://github.com/PostHog/posthog-js/commit/d578824395ceba3b854970c2a7723e97466d9e9d) Thanks [@ordehi](https://github.com/ordehi)! - Add survey response validation for message length (min and max length). Fixes whitespace-only bypass for required questions. Existing surveys work unchanged but now properly reject blank responses.
  (2026-02-09)

### Patch Changes

- [#3055](https://github.com/PostHog/posthog-js/pull/3055) [`afdf746`](https://github.com/PostHog/posthog-js/commit/afdf7467ecff7bf8ed8f1645de0d370808c3ee9a) Thanks [@adboio](https://github.com/adboio)! - do not attempt to load the toolbar from the toolbar itself
  (2026-02-09)
- Updated dependencies [[`d578824`](https://github.com/PostHog/posthog-js/commit/d578824395ceba3b854970c2a7723e97466d9e9d)]:
  - @posthog/core@1.21.0
  - @posthog/types@1.344.0

## 1.343.2

### Patch Changes

- Updated dependencies [[`e055f9a`](https://github.com/PostHog/posthog-js/commit/e055f9a344d7c11309c56444383f79df335a5c51)]:
  - @posthog/core@1.20.2
  - @posthog/types@1.343.2

## 1.343.1

### Patch Changes

- [#3051](https://github.com/PostHog/posthog-js/pull/3051) [`aa712a3`](https://github.com/PostHog/posthog-js/commit/aa712a37265c7f1bb4ac9532fe440f696115c3a2) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: replay remote config cache should be invalidated periodically
  (2026-02-09)
- Updated dependencies []:
  - @posthog/types@1.343.1

## 1.343.0

### Minor Changes

- [#3048](https://github.com/PostHog/posthog-js/pull/3048) [`dd3328f`](https://github.com/PostHog/posthog-js/commit/dd3328f82f56777217e0672f33d04924aff9b69f) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Do not show identification form if user is identified
  (2026-02-09)

### Patch Changes

- [#3049](https://github.com/PostHog/posthog-js/pull/3049) [`8d9bb16`](https://github.com/PostHog/posthog-js/commit/8d9bb16ea664fbd83529715edf1e330d45832e2d) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: sampled: true in persistence if legacy and should be ignored
  (2026-02-09)
- Updated dependencies []:
  - @posthog/types@1.343.0

## 1.342.1

### Patch Changes

- [#3039](https://github.com/PostHog/posthog-js/pull/3039) [`8f75dae`](https://github.com/PostHog/posthog-js/commit/8f75dae39ae2938624ca49e778915a92f2491556) Thanks [@hpouillot](https://github.com/hpouillot)! - fix(err): fix console error capturing
  (2026-02-06)
- Updated dependencies [[`8f75dae`](https://github.com/PostHog/posthog-js/commit/8f75dae39ae2938624ca49e778915a92f2491556)]:
  - @posthog/core@1.20.1
  - @posthog/types@1.342.1

## 1.342.0

### Minor Changes

- [#3032](https://github.com/PostHog/posthog-js/pull/3032) [`19d59ea`](https://github.com/PostHog/posthog-js/commit/19d59ea40a909a5018605ab04ee7598f1d1611b2) Thanks [@dmarticus](https://github.com/dmarticus)! - add featureFlagsReloading event for tracking flag reload state
  (2026-02-05)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.342.0

## 1.341.2

### Patch Changes

- [#3035](https://github.com/PostHog/posthog-js/pull/3035) [`b68e991`](https://github.com/PostHog/posthog-js/commit/b68e99105b3135f619e098a042d9a91c7c9ef8cf) Thanks [@adboio](https://github.com/adboio)! - unify element<>modal steps for product tours, deprecate element steps
  (2026-02-05)
- Updated dependencies []:
  - @posthog/types@1.341.2

## 1.341.1

### Patch Changes

- [#3041](https://github.com/PostHog/posthog-js/pull/3041) [`23292d4`](https://github.com/PostHog/posthog-js/commit/23292d4cfbb589908dd6a64b1472b1d6ac2e6c1c) Thanks [@adboio](https://github.com/adboio)! - replace stopPropagation with preventDefault for tour manaul click triggers
  (2026-02-05)
- Updated dependencies []:
  - @posthog/types@1.341.1

## 1.341.0

### Minor Changes

- [#3027](https://github.com/PostHog/posthog-js/pull/3027) [`d7b37f7`](https://github.com/PostHog/posthog-js/commit/d7b37f7d5140955da5adb11b6a6d4317a676bcc7) Thanks [@robbie-c](https://github.com/robbie-c)! - Rename setTestUser to setInternalOrTestUser
  (2026-02-04)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.341.0

## 1.340.0

### Minor Changes

- [#3024](https://github.com/PostHog/posthog-js/pull/3024) [`2b2725e`](https://github.com/PostHog/posthog-js/commit/2b2725efc24416cc659ea963d4a121c0c8666db7) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Support widget position
  (2026-02-04)

### Patch Changes

- Updated dependencies [[`bb62809`](https://github.com/PostHog/posthog-js/commit/bb62809917845685ae7e2e6d5adad6be5528356e)]:
  - @posthog/core@1.20.0
  - @posthog/types@1.340.0

## 1.339.1

### Patch Changes

- [#3007](https://github.com/PostHog/posthog-js/pull/3007) [`af665cc`](https://github.com/PostHog/posthog-js/commit/af665cc98b2fe2f59bdc5226bcf616b0a5bd0f25) Thanks [@adboio](https://github.com/adboio)! - add element inference precision to tours; do not mark as shown until we know first step rendered successfully
  (2026-02-03)
- Updated dependencies []:
  - @posthog/types@1.339.1

## 1.339.0

### Minor Changes

- [#3006](https://github.com/PostHog/posthog-js/pull/3006) [`b3ec434`](https://github.com/PostHog/posthog-js/commit/b3ec4346e77917121c4fe7bfd966d09850df00f6) Thanks [@robbie-c](https://github.com/robbie-c)! - Add a function isTestUser() and config option test_user_hostname
  (2026-02-03)

### Patch Changes

- [#2993](https://github.com/PostHog/posthog-js/pull/2993) [`5420f4d`](https://github.com/PostHog/posthog-js/commit/5420f4d5efb35e38d54df8dc0ec0c479f9e80eba) Thanks [@pauldambra](https://github.com/pauldambra)! - upgrade to posthog/rrweb 0.0.40
  (2026-02-03)
- Updated dependencies [[`b3ec434`](https://github.com/PostHog/posthog-js/commit/b3ec4346e77917121c4fe7bfd966d09850df00f6)]:
  - @posthog/types@1.339.0

## 1.338.1

### Patch Changes

- [#3002](https://github.com/PostHog/posthog-js/pull/3002) [`3105ff6`](https://github.com/PostHog/posthog-js/commit/3105ff6d0783c77ed75b1eb1be33617d836fd43f) Thanks [@adboio](https://github.com/adboio)! - fix stale element references in multi-page product tours
  (2026-02-03)
- Updated dependencies []:
  - @posthog/types@1.338.1

## 1.338.0

### Minor Changes

- [#3020](https://github.com/PostHog/posthog-js/pull/3020) [`5ccf27e`](https://github.com/PostHog/posthog-js/commit/5ccf27e1eb37f349c0f9602830df65a7cd3d02a4) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Fix issue with contrast colors in support widget
  (2026-02-03)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.338.0

## 1.337.1

### Patch Changes

- Updated dependencies [[`c99e5fe`](https://github.com/PostHog/posthog-js/commit/c99e5feb043870357c8f722eb52542327c3f472b)]:
  - @posthog/core@1.19.0
  - @posthog/types@1.337.1

## 1.337.0

### Minor Changes

- [#2996](https://github.com/PostHog/posthog-js/pull/2996) [`7768010`](https://github.com/PostHog/posthog-js/commit/77680105f1e8baf5ed1934d423494793d11ff01a) Thanks [@matheus-vb](https://github.com/matheus-vb)! - Filter out flags marked as failed before merging with cached values, preventing transient backend errors from overwriting previously evaluated flag states
  (2026-02-03)

- [#3000](https://github.com/PostHog/posthog-js/pull/3000) [`4a1af3b`](https://github.com/PostHog/posthog-js/commit/4a1af3bcdc659127fbdab43dbfe887096bfd9c8d) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Render markdown in support product
  (2026-02-03)

### Patch Changes

- [#3001](https://github.com/PostHog/posthog-js/pull/3001) [`9bd4dbc`](https://github.com/PostHog/posthog-js/commit/9bd4dbc89017b009cdbdc6ac21456b1f2bc590f4) Thanks [@adboio](https://github.com/adboio)! - do not intercept element clicks if a product tour fails to show
  (2026-02-03)
- Updated dependencies [[`7768010`](https://github.com/PostHog/posthog-js/commit/77680105f1e8baf5ed1934d423494793d11ff01a)]:
  - @posthog/core@1.18.0
  - @posthog/types@1.337.0

## 1.336.4

### Patch Changes

- Updated dependencies [[`727536c`](https://github.com/PostHog/posthog-js/commit/727536cf5f1ab5a8d21fa9d4e2e6b13efc851fca)]:
  - @posthog/core@1.17.0
  - @posthog/types@1.336.4

## 1.336.3

### Patch Changes

- Updated dependencies [[`cbe84c1`](https://github.com/PostHog/posthog-js/commit/cbe84c1ea8b6dd398569ed401139e9698e08fd64)]:
  - @posthog/core@1.16.0
  - @posthog/types@1.336.3

## 1.336.2

### Patch Changes

- [#2985](https://github.com/PostHog/posthog-js/pull/2985) [`2ed9623`](https://github.com/PostHog/posthog-js/commit/2ed9623261d93dbcd89981151c3bee6e55903fa0) Thanks [@adboio](https://github.com/adboio)! - support custom banner container for product tours
  (2026-01-29)

- [#2991](https://github.com/PostHog/posthog-js/pull/2991) [`2b32a60`](https://github.com/PostHog/posthog-js/commit/2b32a60721498936c8092c8bbf75297878140217) Thanks [@lricoy](https://github.com/lricoy)! - treat undefined and null the same when receiving config
  (2026-01-29)

- [#2973](https://github.com/PostHog/posthog-js/pull/2973) [`c1aa45c`](https://github.com/PostHog/posthog-js/commit/c1aa45ca4e4b4907974b14dc5e9aa388225347bb) Thanks [@lricoy](https://github.com/lricoy)! - make attribution opt-in by default to reduce memory usage
  (2026-01-29)
- Updated dependencies []:
  - @posthog/types@1.336.2

## 1.336.1

### Patch Changes

- Updated dependencies [[`8c0c495`](https://github.com/PostHog/posthog-js/commit/8c0c495caaf4cd7f950cbc77fdfc1df499772008)]:
  - @posthog/core@1.15.0
  - @posthog/types@1.336.1

## 1.336.0

### Minor Changes

- [#2954](https://github.com/PostHog/posthog-js/pull/2954) [`228930a`](https://github.com/PostHog/posthog-js/commit/228930a48b35f67cf12fc8dc155f431ff97b9f05) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: Add `getFeatureFlagResult` method
  (2026-01-28)

### Patch Changes

- Updated dependencies [[`228930a`](https://github.com/PostHog/posthog-js/commit/228930a48b35f67cf12fc8dc155f431ff97b9f05)]:
  - @posthog/types@1.336.0

## 1.335.5

### Patch Changes

- [#2981](https://github.com/PostHog/posthog-js/pull/2981) [`b5c1981`](https://github.com/PostHog/posthog-js/commit/b5c198143ba6befe200054680365ec9d9ccc3fbe) Thanks [@adboio](https://github.com/adboio)! - fix survey close button color
  (2026-01-27)
- Updated dependencies []:
  - @posthog/types@1.335.5

## 1.335.4

### Patch Changes

- [#2980](https://github.com/PostHog/posthog-js/pull/2980) [`f81d065`](https://github.com/PostHog/posthog-js/commit/f81d065aef7eacf568dea612dd2676331bd8d5c0) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: Bump preact minimum version to 10.28.2
  (2026-01-27)

- [#2978](https://github.com/PostHog/posthog-js/pull/2978) [`724587d`](https://github.com/PostHog/posthog-js/commit/724587d6fd0a852f17b78d3912e43c6628dd13d9) Thanks [@fasyy612](https://github.com/fasyy612)! - Bump rrweb dependency version to 0.0.37
  (2026-01-27)
- Updated dependencies [[`f51560c`](https://github.com/PostHog/posthog-js/commit/f51560caf78386cef5278f7cf0e9f253b2ec0e50)]:
  - @posthog/core@1.14.1
  - @posthog/types@1.335.4

## 1.335.3

### Patch Changes

- [#2956](https://github.com/PostHog/posthog-js/pull/2956) [`3f26f7f`](https://github.com/PostHog/posthog-js/commit/3f26f7fcfbcc549473310cb81243bf641d8a3753) Thanks [@ksvat](https://github.com/ksvat)! - Bump rr-web dependency version
  (2026-01-26)
- Updated dependencies []:
  - @posthog/types@1.335.3

## 1.335.2

### Patch Changes

- [#2958](https://github.com/PostHog/posthog-js/pull/2958) [`592a5d7`](https://github.com/PostHog/posthog-js/commit/592a5d788760c54744fb2b8ce71c8301c110e4a6) Thanks [@adboio](https://github.com/adboio)! - fix: update cancel button on surveys to be black
  (2026-01-23)
- Updated dependencies []:
  - @posthog/types@1.335.2

## 1.335.1

### Patch Changes

- Updated dependencies [[`933c763`](https://github.com/PostHog/posthog-js/commit/933c7639ae30390ca562a0891d59649711b53522)]:
  - @posthog/core@1.14.0
  - @posthog/types@1.335.1

## 1.335.0

### Minor Changes

- [#2953](https://github.com/PostHog/posthog-js/pull/2953) [`c8d3fbe`](https://github.com/PostHog/posthog-js/commit/c8d3fbe5e3a4944596d7a34086484affd94d7329) Thanks [@pauldambra](https://github.com/pauldambra)! - allows using web vitals with and without attribution
  (2026-01-23)

### Patch Changes

- [#2947](https://github.com/PostHog/posthog-js/pull/2947) [`b586b6b`](https://github.com/PostHog/posthog-js/commit/b586b6bdd8d77f1b6805b987233d50784d7a6084) Thanks [@adboio](https://github.com/adboio)! - enable linked flags for product tours
  (2026-01-23)
- Updated dependencies [[`c8d3fbe`](https://github.com/PostHog/posthog-js/commit/c8d3fbe5e3a4944596d7a34086484affd94d7329)]:
  - @posthog/types@1.335.0

## 1.334.1

### Patch Changes

- [#2940](https://github.com/PostHog/posthog-js/pull/2940) [`d38842d`](https://github.com/PostHog/posthog-js/commit/d38842d0337fad8ea78ee6dfea375d2045608049) Thanks [@adboio](https://github.com/adboio)! - enable element inference for product tours
  (2026-01-22)
- Updated dependencies []:
  - @posthog/types@1.334.1

## 1.334.0

### Minor Changes

- [#2802](https://github.com/PostHog/posthog-js/pull/2802) [`f8c17bc`](https://github.com/PostHog/posthog-js/commit/f8c17bca4846ea8d0a479169548af40c6f28075e) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: add external_scripts_inject_target config to control script injection location
  (2026-01-22)

### Patch Changes

- [#2950](https://github.com/PostHog/posthog-js/pull/2950) [`8543f0f`](https://github.com/PostHog/posthog-js/commit/8543f0fc30651cbee6cec6563b860ec840f9c890) Thanks [@fuziontech](https://github.com/fuziontech)! - fix(web-vitals): reduce memory leak in SPAs
  - Upgrade web-vitals from v4.2.4 to v5.1.0 (includes internal memory fixes from v5.0.3)
  - Remove duplicate observer creation on URL change

  Note: web-vitals has inherent memory accumulation in SPAs due to internal state.
  The v5 upgrade reduces this but doesn't fully eliminate it since web-vitals
  doesn't provide cleanup functions (Issue #629 was closed as "not planned"). (2026-01-22)

- Updated dependencies []:
  - @posthog/types@1.334.0

## 1.333.0

### Minor Changes

- [#2942](https://github.com/PostHog/posthog-js/pull/2942) [`994206d`](https://github.com/PostHog/posthog-js/commit/994206d4ceac218061ef35eec744a0698fb0afed) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Send context on sendMessage
  (2026-01-21)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.333.0

## 1.332.0

### Minor Changes

- [#2882](https://github.com/PostHog/posthog-js/pull/2882) [`8a5a3d5`](https://github.com/PostHog/posthog-js/commit/8a5a3d5693facda62b90b66dead338f7dca19705) Thanks [@adboio](https://github.com/adboio)! - add support for question prefill in popover surveys, add useThumbSurvey hook
  (2026-01-20)

### Patch Changes

- Updated dependencies [[`8a5a3d5`](https://github.com/PostHog/posthog-js/commit/8a5a3d5693facda62b90b66dead338f7dca19705)]:
  - @posthog/core@1.13.0
  - @posthog/types@1.332.0

## 1.331.3

### Patch Changes

- [#2916](https://github.com/PostHog/posthog-js/pull/2916) [`cbab5d2`](https://github.com/PostHog/posthog-js/commit/cbab5d2585b284b1adace8307a8acdb080501227) Thanks [@adboio](https://github.com/adboio)! - fix product tour tooltips on mobile
  (2026-01-20)

- [#2933](https://github.com/PostHog/posthog-js/pull/2933) [`d9eaf41`](https://github.com/PostHog/posthog-js/commit/d9eaf413bea479af86d6418f45a58ee1df2a8fe0) Thanks [@adboio](https://github.com/adboio)! - add url params to posthog logo in surveys footer
  (2026-01-20)
- Updated dependencies []:
  - @posthog/types@1.331.3

## 1.331.2

### Patch Changes

- [#2939](https://github.com/PostHog/posthog-js/pull/2939) [`6442f5d`](https://github.com/PostHog/posthog-js/commit/6442f5d6cd8ae097c07584f102bc6001948dce59) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: Rate limiting configuration changes are respected
  (2026-01-20)
- Updated dependencies []:
  - @posthog/types@1.331.2

## 1.331.1

### Patch Changes

- Updated dependencies [[`b7fa003`](https://github.com/PostHog/posthog-js/commit/b7fa003ef6ef74bdf4666be0748d89a5a6169054), [`f0cbc0d`](https://github.com/PostHog/posthog-js/commit/f0cbc0d8e4e5efc27d9595676e886d6d3d3892f4)]:
  - @posthog/core@1.12.0
  - @posthog/types@1.331.1

## 1.331.0

### Minor Changes

- [#2900](https://github.com/PostHog/posthog-js/pull/2900) [`23770e9`](https://github.com/PostHog/posthog-js/commit/23770e9e2eed1aca5c2bc7a34a6d64dc115b0d11) Thanks [@dmarticus](https://github.com/dmarticus)! - Renamed `evaluationEnvironments` to `evaluationContexts` for clearer semantics. The term "contexts" better reflects that this feature is for specifying evaluation contexts (e.g., "web", "mobile", "checkout") rather than deployment environments (e.g., "staging", "production").

  ### Deprecated
  - `posthog.init` option `evaluationEnvironments` is now deprecated in favor of `evaluationContexts`. The old property will continue to work and will log a deprecation warning. It will be removed in a future major version.

  ### Migration Guide

  ````javascript
  // Before
  posthog.init('<ph_project_api_key>', {
      evaluationEnvironments: ['production', 'web', 'checkout'],
  })

  // After
  posthog.init('<ph_project_api_key>', {
      evaluationContexts: ['production', 'web', 'checkout'],
  })
  ``` (2026-01-19)
  ````

### Patch Changes

- Updated dependencies [[`23770e9`](https://github.com/PostHog/posthog-js/commit/23770e9e2eed1aca5c2bc7a34a6d64dc115b0d11)]:
  - @posthog/core@1.11.0
  - @posthog/types@1.331.0

## 1.330.0

### Minor Changes

- [#2929](https://github.com/PostHog/posthog-js/pull/2929) [`6695383`](https://github.com/PostHog/posthog-js/commit/669538338970f4de22fe8c694db4cc880ba92ba9) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Add more context to a ticket when created
  (2026-01-19)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.330.0

## 1.329.0

### Minor Changes

- [#2927](https://github.com/PostHog/posthog-js/pull/2927) [`da78b8c`](https://github.com/PostHog/posthog-js/commit/da78b8c7e2fd7ecb9f16703a0e19582572b7ffbd) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Remove loading state in support product
  (2026-01-19)

### Patch Changes

- [#2926](https://github.com/PostHog/posthog-js/pull/2926) [`3676972`](https://github.com/PostHog/posthog-js/commit/3676972e7ddd75496ac17d9528508d97269c4e8a) Thanks [@pawel-cebula](https://github.com/pawel-cebula)! - Fix TypeError when logging objects with null/undefined property values in flattenObject
  (2026-01-19)
- Updated dependencies []:
  - @posthog/types@1.329.0

## 1.328.0

### Minor Changes

- [#2925](https://github.com/PostHog/posthog-js/pull/2925) [`ce4566d`](https://github.com/PostHog/posthog-js/commit/ce4566d9107c7fd7d802274c1b8ccf477b8ccd0d) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Restore fetch wrappers to most recent working version
  (2026-01-17)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.328.0

## 1.327.0

### Minor Changes

- [#2923](https://github.com/PostHog/posthog-js/pull/2923) [`b8b7f90`](https://github.com/PostHog/posthog-js/commit/b8b7f9058cba58b2ff2eb76ab49776304dabef1c) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Fixed issue with fetch wrappers reconsuming request bodies and generating mismatched FormData boundaries
  (2026-01-17)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.327.0

## 1.326.0

### Minor Changes

- [#2881](https://github.com/PostHog/posthog-js/pull/2881) [`d37e570`](https://github.com/PostHog/posthog-js/commit/d37e5709863e869825df57d0854588140c4294b2) Thanks [@adboio](https://github.com/adboio)! - add support for thumbs up/down survey rating scale
  (2026-01-16)

### Patch Changes

- Updated dependencies [[`d37e570`](https://github.com/PostHog/posthog-js/commit/d37e5709863e869825df57d0854588140c4294b2)]:
  - @posthog/core@1.10.0
  - @posthog/types@1.326.0

## 1.325.0

### Minor Changes

- [#2913](https://github.com/PostHog/posthog-js/pull/2913) [`262cb4b`](https://github.com/PostHog/posthog-js/commit/262cb4b6ef5c62aad4e2ef047f5349b6220fd2f9) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Ensure we always pass RequestInit object to wrapped fetch
  (2026-01-16)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.325.0

## 1.324.1

### Patch Changes

- [#2891](https://github.com/PostHog/posthog-js/pull/2891) [`4785cc4`](https://github.com/PostHog/posthog-js/commit/4785cc40fd8de6a49d31143abee826b786964ce4) Thanks [@ksvat](https://github.com/ksvat)! - introduce cache and url change tracking for regex
  (2026-01-15)
- Updated dependencies []:
  - @posthog/types@1.324.1

## 1.324.0

### Minor Changes

- [#2908](https://github.com/PostHog/posthog-js/pull/2908) [`b9efc01`](https://github.com/PostHog/posthog-js/commit/b9efc019df59329f7a146a8e61974fb444ef774f) Thanks [@adboio](https://github.com/adboio)! - add display frequency options for product tour announcements
  (2026-01-15)

### Patch Changes

- [#2906](https://github.com/PostHog/posthog-js/pull/2906) [`665d84f`](https://github.com/PostHog/posthog-js/commit/665d84f15bde57d1e255103c740b421a73c16468) Thanks [@frankh](https://github.com/frankh)! - do not require preflight requests for logs extension
  (2026-01-15)
- Updated dependencies []:
  - @posthog/types@1.324.0

## 1.323.0

### Minor Changes

- [#2902](https://github.com/PostHog/posthog-js/pull/2902) [`584657a`](https://github.com/PostHog/posthog-js/commit/584657a0686c80c439261a1a90bb69fe45e873d0) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Ensure wrapped fetch() passes duplex option when required
  (2026-01-15)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.323.0

## 1.322.0

### Minor Changes

- [#2904](https://github.com/PostHog/posthog-js/pull/2904) [`b9fb2e2`](https://github.com/PostHog/posthog-js/commit/b9fb2e2364b1f8c04689d6fb6635bd81a3caa8eb) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Fix the issue with \_currentTicketId
  (2026-01-15)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.322.0

## 1.321.3

### Patch Changes

- [#2899](https://github.com/PostHog/posthog-js/pull/2899) [`f56a875`](https://github.com/PostHog/posthog-js/commit/f56a875fd11dab296ad3c35f292192137579f22a) Thanks [@adboio](https://github.com/adboio)! - support configurable z-index
  (2026-01-15)

- [#2898](https://github.com/PostHog/posthog-js/pull/2898) [`037ccb5`](https://github.com/PostHog/posthog-js/commit/037ccb509fbf922171623888e9b9594bc01d69e9) Thanks [@adboio](https://github.com/adboio)! - more robust element-based tooltip positioning for product tours
  (2026-01-15)
- Updated dependencies []:
  - @posthog/types@1.321.3

## 1.321.2

### Patch Changes

- [#2893](https://github.com/PostHog/posthog-js/pull/2893) [`8eff3c0`](https://github.com/PostHog/posthog-js/commit/8eff3c0cf9b89f1bce37768dbd26665eab7235f3) Thanks [@ksvat](https://github.com/ksvat)! - bump rrweb version to 0.0.35
  (2026-01-14)
- Updated dependencies []:
  - @posthog/types@1.321.2

## 1.321.1

### Patch Changes

- [#2865](https://github.com/PostHog/posthog-js/pull/2865) [`54b064e`](https://github.com/PostHog/posthog-js/commit/54b064e1f92d1d12cca7ab997fe4b11a9d52a081) Thanks [@adboio](https://github.com/adboio)! - support banner rendering for product tours
  (2026-01-14)
- Updated dependencies []:
  - @posthog/types@1.321.1

## 1.321.0

### Minor Changes

- [#2880](https://github.com/PostHog/posthog-js/pull/2880) [`9ba650d`](https://github.com/PostHog/posthog-js/commit/9ba650d8fc632c64c4f88813a1b82b21ef5c1556) Thanks [@adboio](https://github.com/adboio)! - allow custom properties in API survey events
  (2026-01-14)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.321.0

## 1.320.0

### Minor Changes

- [#2875](https://github.com/PostHog/posthog-js/pull/2875) [`7662025`](https://github.com/PostHog/posthog-js/commit/76620251e0bb92eb362c4739c67b5b176c417d5e) Thanks [@lucasheriques](https://github.com/lucasheriques)! - chore(deps): bump preact from 10.19.3 to 10.28.0 to fix security vulnerability
  (2026-01-13)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.320.0

## 1.319.2

### Patch Changes

- [#2864](https://github.com/PostHog/posthog-js/pull/2864) [`f64ebef`](https://github.com/PostHog/posthog-js/commit/f64ebefe51b39d3c883f536624cc4b680fd2ba87) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - We were missing some public definitions inside `@posthog/types` so let's fix them here. We've also fixed the typing inside the `loaded` callback
  (2026-01-13)
- Updated dependencies [[`f64ebef`](https://github.com/PostHog/posthog-js/commit/f64ebefe51b39d3c883f536624cc4b680fd2ba87)]:
  - @posthog/types@1.319.2

## 1.319.1

### Patch Changes

- [#2863](https://github.com/PostHog/posthog-js/pull/2863) [`c17b44a`](https://github.com/PostHog/posthog-js/commit/c17b44ac1129d6f5581174a1d95b8be113f81e93) Thanks [@adboio](https://github.com/adboio)! - add button actions to product tour steps
  (2026-01-13)
- Updated dependencies []:
  - @posthog/types@1.319.1

## 1.319.0

### Minor Changes

- [#2784](https://github.com/PostHog/posthog-js/pull/2784) [`8195c0c`](https://github.com/PostHog/posthog-js/commit/8195c0c5d74d0c4994289cdb7ebe73b4f74b20b4) Thanks [@frankh](https://github.com/frankh)! - feat: add extension for PostHog Logs
  (2026-01-12)

### Patch Changes

- [#2873](https://github.com/PostHog/posthog-js/pull/2873) [`ec5b64b`](https://github.com/PostHog/posthog-js/commit/ec5b64b2f837742c448cc9d8eb80763d3dc91655) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: use property based testing to expose another edge case bug in checkAndGetSessionAndWindowId
  (2026-01-12)
- Updated dependencies []:
  - @posthog/types@1.319.0

## 1.318.2

### Patch Changes

- [#2871](https://github.com/PostHog/posthog-js/pull/2871) [`4f73495`](https://github.com/PostHog/posthog-js/commit/4f7349535a39b0bb1c46b5a319a28f3f691cf511) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: detecting activity timestamp should not compare null to numbers
  (2026-01-12)
- Updated dependencies []:
  - @posthog/types@1.318.2

## 1.318.1

### Patch Changes

- [#2862](https://github.com/PostHog/posthog-js/pull/2862) [`9337928`](https://github.com/PostHog/posthog-js/commit/9337928f8435dba9026c4281e58616bf5cb1dfad) Thanks [@adboio](https://github.com/adboio)! - add position options to modal and survey tour steps
  (2026-01-10)
- Updated dependencies []:
  - @posthog/types@1.318.1

## 1.318.0

### Minor Changes

- [#2870](https://github.com/PostHog/posthog-js/pull/2870) [`b703cbb`](https://github.com/PostHog/posthog-js/commit/b703cbbf2210d622b69492802f611877c04b2e4d) Thanks [@adboio](https://github.com/adboio)! - add missing sessionRecording types
  (2026-01-09)

### Patch Changes

- Updated dependencies [[`b703cbb`](https://github.com/PostHog/posthog-js/commit/b703cbbf2210d622b69492802f611877c04b2e4d)]:
  - @posthog/types@1.318.0

## 1.317.1

### Patch Changes

- [#2869](https://github.com/PostHog/posthog-js/pull/2869) [`a50645a`](https://github.com/PostHog/posthog-js/commit/a50645a4e8e322b08581438d88300a3db5640a23) Thanks [@ksvat](https://github.com/ksvat)! - Add first snapshot timestamp logging for monitoring/debugging purposes
  (2026-01-09)
- Updated dependencies []:
  - @posthog/types@1.317.1

## 1.317.0

### Minor Changes

- [#2857](https://github.com/PostHog/posthog-js/pull/2857) [`a2182ee`](https://github.com/PostHog/posthog-js/commit/a2182eeb39fa4123f7009ede74be623f6114f02d) Thanks [@adboio](https://github.com/adboio)! - add product tour element inference
  (2026-01-09)

### Patch Changes

- [#2853](https://github.com/PostHog/posthog-js/pull/2853) [`3390186`](https://github.com/PostHog/posthog-js/commit/339018635aa38d7792217169fee3723850263c07) Thanks [@adboio](https://github.com/adboio)! - product tours: support rich content
  (2026-01-09)
- Updated dependencies []:
  - @posthog/types@1.317.0

## 1.316.1

### Patch Changes

- [#2846](https://github.com/PostHog/posthog-js/pull/2846) [`5ce7252`](https://github.com/PostHog/posthog-js/commit/5ce7252dc97d231e9a4d4b9a1e814dc69792ab96) Thanks [@ordehi](https://github.com/ordehi)! - Fix survey URL prefill to respect branching/skip logic

  When using URL parameters to prefill survey responses (e.g., `?q0=9`), the SDK now correctly respects the survey's branching configuration. Previously, prefilled answers would always advance to the next sequential question, ignoring any skip logic. (2026-01-09)

- Updated dependencies []:
  - @posthog/types@1.316.1

## 1.316.0

### Minor Changes

- [#2851](https://github.com/PostHog/posthog-js/pull/2851) [`d4bf005`](https://github.com/PostHog/posthog-js/commit/d4bf005048473861632ca422b0a2e5e708151276) Thanks [@veryayskiy](https://github.com/veryayskiy)! - Expose Conversations API Methods for Custom UI
  (2026-01-08)

### Patch Changes

- [#2856](https://github.com/PostHog/posthog-js/pull/2856) [`c1ed63b`](https://github.com/PostHog/posthog-js/commit/c1ed63b0f03380a5e4bb2463491b3f767f64a514) Thanks [@marandaneto](https://github.com/marandaneto)! - chore: expose default stack parser creator
  (2026-01-08)
- Updated dependencies [[`fba9fb2`](https://github.com/PostHog/posthog-js/commit/fba9fb2ea4be2ea396730741b4718b4a2c80d026), [`c1ed63b`](https://github.com/PostHog/posthog-js/commit/c1ed63b0f03380a5e4bb2463491b3f767f64a514)]:
  - @posthog/core@1.9.1
  - @posthog/types@1.316.0

## 1.315.1

### Patch Changes

- [#2843](https://github.com/PostHog/posthog-js/pull/2843) [`579cd53`](https://github.com/PostHog/posthog-js/commit/579cd53fc282f9a5dbd15255e08901355df4070e) Thanks [@adboio](https://github.com/adboio)! - support mutli-page product tours
  (2026-01-07)
- Updated dependencies []:
  - @posthog/types@1.315.1

## 1.315.0

### Minor Changes

- [#2849](https://github.com/PostHog/posthog-js/pull/2849) [`8ddf472`](https://github.com/PostHog/posthog-js/commit/8ddf472ae952e7c1a402f10b9565a17176255d8d) Thanks [@veryayskiy](https://github.com/veryayskiy)! - separate enable conversation with enable conversations widget
  (2026-01-06)

- [#2839](https://github.com/PostHog/posthog-js/pull/2839) [`83b03fe`](https://github.com/PostHog/posthog-js/commit/83b03feb885d5d7def9afee6b1b915548bcf5278) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Release new @posthog/types library to make it easy for those using the script version of `posthog-js` to properly type `window.posthog`
  (2026-01-06)

### Patch Changes

- Updated dependencies [[`83b03fe`](https://github.com/PostHog/posthog-js/commit/83b03feb885d5d7def9afee6b1b915548bcf5278)]:
  - @posthog/types@1.315.0

## 1.314.0

### Minor Changes

- [#2835](https://github.com/PostHog/posthog-js/pull/2835) [`d50ffaa`](https://github.com/PostHog/posthog-js/commit/d50ffaa5a1b321249f280271c22d2925d9b2c562) Thanks [@adboio](https://github.com/adboio)! - adds person property for last-seen survey date, bringing more consistent behavior cross-browser/device/etc
  (2026-01-06)

### Patch Changes

- [#2810](https://github.com/PostHog/posthog-js/pull/2810) [`add0648`](https://github.com/PostHog/posthog-js/commit/add0648f9059438c60999217355c774b2b491aaa) Thanks [@ksvat](https://github.com/ksvat)! - Add targetSessionID to lifecycle start events
  (2026-01-06)

## 1.313.0

### Minor Changes

- [#2832](https://github.com/PostHog/posthog-js/pull/2832) [`f050f6c`](https://github.com/PostHog/posthog-js/commit/f050f6c0175b80a0b143b0c02e18ea77a4e4f605) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Introduce custom cookie properties for localStorage+cookie persistence using the new `cookie_persisted_properties` property. This allows people to opt-in to store properties in cookies even in `localstorage+cookies` mode
  (2026-01-01)

## 1.312.0

### Minor Changes

- [#2834](https://github.com/PostHog/posthog-js/pull/2834) [`548b466`](https://github.com/PostHog/posthog-js/commit/548b466d8786685f0ae21f42b4b5842414bb68f2) Thanks [@ordehi](https://github.com/ordehi)! - fix: Clear `PageViewManager` state on session rotation to prevent cross-session duration pollution

  When a browser tab is backgrounded and the session rotates (30 min idle or 24 hour max), `PageViewManager` now clears its state. This prevents `$prev_pageview_duration` from spanning session boundaries, which was causing impossibly large values (94+ hours observed) in web analytics "Average Time on Page" metrics.

  Users who implemented workarounds for inflated `$prev_pageview_duration` values (e.g., capping at 30 minutes) may want to review those after upgrading, as the root cause is now fixed. (2025-12-31)

## 1.311.0

### Minor Changes

- [#2813](https://github.com/PostHog/posthog-js/pull/2813) [`4b7443c`](https://github.com/PostHog/posthog-js/commit/4b7443c10e93d4647c84751e07500c416b140457) Thanks [@ordehi](https://github.com/ordehi)! - feat(flags): add updateFlags() method for injecting flags without network request

  Adds `posthog.updateFlags(flags, payloads?, options?)` to inject feature flag values from an external source (e.g., server-side evaluation, edge middleware) without making a network request. Supports `{ merge: true }` option to merge with existing flags instead of replacing. (2025-12-29)

## 1.310.2

### Patch Changes

- [#2812](https://github.com/PostHog/posthog-js/pull/2812) [`ad42eae`](https://github.com/PostHog/posthog-js/commit/ad42eaea16305719e93ea98e75b6ee39eff38f30) Thanks [@lucasheriques](https://github.com/lucasheriques)! - fix(surveys): queue callbacks when fetch is in progress instead of returning error
  (2025-12-29)

- [#2814](https://github.com/PostHog/posthog-js/pull/2814) [`3da6a4c`](https://github.com/PostHog/posthog-js/commit/3da6a4c739530db69d185d064f9d784c73cf404e) Thanks [@jurajmajerik](https://github.com/jurajmajerik)! - Persist $device_id to cookies so it survives localStorage clears
  (2025-12-29)

## 1.310.1

### Patch Changes

- [#2797](https://github.com/PostHog/posthog-js/pull/2797) [`8b1a39a`](https://github.com/PostHog/posthog-js/commit/8b1a39afc03bfe1117a7013c4f91326c7d355a14) Thanks [@adboio](https://github.com/adboio)! - product tours: support custom appearance, clean up animations
  (2025-12-23)

## 1.310.0

### Minor Changes

- [#2770](https://github.com/PostHog/posthog-js/pull/2770) [`6851061`](https://github.com/PostHog/posthog-js/commit/68510612c18fe6513b54dcf4545ca52196fc2dfd) Thanks [@daibhin](https://github.com/daibhin)! - feat: allow exception autocapture to be programatically enabled / disabled
  (2025-12-22)

- [#2792](https://github.com/PostHog/posthog-js/pull/2792) [`f7372c8`](https://github.com/PostHog/posthog-js/commit/f7372c8eb62d46ef8fc72da1a394014be21b0108) Thanks [@adboio](https://github.com/adboio)! - add event/action triggers for product tours
  (2025-12-22)

- [#2790](https://github.com/PostHog/posthog-js/pull/2790) [`96f42be`](https://github.com/PostHog/posthog-js/commit/96f42be6e1026862d1f64a914d8b180735cd3bfd) Thanks [@adboio](https://github.com/adboio)! - fix: hosted survey auto-submit behavior only submits skipped questions
  (2025-12-22)

- [#2786](https://github.com/PostHog/posthog-js/pull/2786) [`2c54d15`](https://github.com/PostHog/posthog-js/commit/2c54d1552c7d57359107ea8eb725353407a28f6e) Thanks [@adboio](https://github.com/adboio)! - emit new "survey abandoned" event on pageleave
  (2025-12-22)

- [#2787](https://github.com/PostHog/posthog-js/pull/2787) [`b676b4d`](https://github.com/PostHog/posthog-js/commit/b676b4d7342c8c3b64960aa55630b2810366014e) Thanks [@lucasheriques](https://github.com/lucasheriques)! - feat: allow customizing text colors on web and react native
  (2025-12-22)

### Patch Changes

- Updated dependencies [[`b676b4d`](https://github.com/PostHog/posthog-js/commit/b676b4d7342c8c3b64960aa55630b2810366014e)]:
  - @posthog/core@1.9.0

## 1.309.1

### Patch Changes

- Updated dependencies [[`6b0aabf`](https://github.com/PostHog/posthog-js/commit/6b0aabff893e44d1710b7d122a68bf023f4e0bd5)]:
  - @posthog/core@1.8.1

## 1.309.0

### Minor Changes

- [#2783](https://github.com/PostHog/posthog-js/pull/2783) [`0163c71`](https://github.com/PostHog/posthog-js/commit/0163c714de1a42227fa3f947f239897d440caaa3) Thanks [@adboio](https://github.com/adboio)! - product tours: enable click-element-to-progress steps
  (2025-12-17)

- [#2745](https://github.com/PostHog/posthog-js/pull/2745) [`ee5e76d`](https://github.com/PostHog/posthog-js/commit/ee5e76d5170fe5ebbc022f3dda3b27811e14fff0) Thanks [@adboio](https://github.com/adboio)! - reduce bundle size for product tours
  (2025-12-17)

## 1.308.0

### Minor Changes

- [#2736](https://github.com/PostHog/posthog-js/pull/2736) [`9871ee0`](https://github.com/PostHog/posthog-js/commit/9871ee0058f633465598fcba6fdd87bd44216b6d) Thanks [@adboio](https://github.com/adboio)! - build tour-specific survey step
  (2025-12-17)

- [#2777](https://github.com/PostHog/posthog-js/pull/2777) [`72b8595`](https://github.com/PostHog/posthog-js/commit/72b8595a09e8606ee9201ce264b5c65e6b5b0c0d) Thanks [@adboio](https://github.com/adboio)! - support lt/gt operator in survey event property filters
  (2025-12-17)

## 1.307.2

### Patch Changes

- Updated dependencies [[`2603a8d`](https://github.com/PostHog/posthog-js/commit/2603a8d6e1021cd8f84e8b61be77ce268435ebde)]:
  - @posthog/core@1.8.0

## 1.307.1

### Patch Changes

- [#2708](https://github.com/PostHog/posthog-js/pull/2708) [`3b7f30c`](https://github.com/PostHog/posthog-js/commit/3b7f30cfb5ea1ae743ca0e3471b33f7ba5ff1d0b) Thanks [@andehen](https://github.com/andehen)! - Include $device_id when fetching feature flags
  (2025-12-16)

## 1.307.0

### Minor Changes

- [#2700](https://github.com/PostHog/posthog-js/pull/2700) [`bb64696`](https://github.com/PostHog/posthog-js/commit/bb64696cc589f1b37e3fd864c10ee68bc0ee50a6) Thanks [@veryayskiy](https://github.com/veryayskiy)! - conversations widget
  (2025-12-16)

## 1.306.2

### Patch Changes

- [#2730](https://github.com/PostHog/posthog-js/pull/2730) [`79184bd`](https://github.com/PostHog/posthog-js/commit/79184bdd385d7413718ba9b10f9a9d7a68fdc350) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - include synthetic exception in console.error capture
  (2025-12-15)

## 1.306.1

### Patch Changes

- [#2746](https://github.com/PostHog/posthog-js/pull/2746) [`515c18f`](https://github.com/PostHog/posthog-js/commit/515c18fd32505cfe7afaa88f9950f0cdda2ecd8f) Thanks [@ksvat](https://github.com/ksvat)! - Update which network masking function usage
  (2025-12-13)

## 1.306.0

### Minor Changes

- [#2733](https://github.com/PostHog/posthog-js/pull/2733) [`e97857c`](https://github.com/PostHog/posthog-js/commit/e97857cb62ce3d11e39de3fea734ba4d56a40298) Thanks [@adboio](https://github.com/adboio)! - support hideCancelButton in survey appearance
  (2025-12-12)

### Patch Changes

- [#2725](https://github.com/PostHog/posthog-js/pull/2725) [`90a0f14`](https://github.com/PostHog/posthog-js/commit/90a0f143e639b898fc698f247ec8e08ea3db9ddf) Thanks [@ordehi](https://github.com/ordehi)! - fix: include initial person props in $identify when group() called first
  (2025-12-12)

## 1.305.0

### Minor Changes

- [#2732](https://github.com/PostHog/posthog-js/pull/2732) [`8496933`](https://github.com/PostHog/posthog-js/commit/849693303ef3527dd348c7c6e55c1f1780af13fe) Thanks [@adboio](https://github.com/adboio)! - support survey steps in product tours
  (2025-12-11)

## 1.304.0

### Minor Changes

- [#2723](https://github.com/PostHog/posthog-js/pull/2723) [`ecd68fb`](https://github.com/PostHog/posthog-js/commit/ecd68fbfa37bb0b6c692665818e630b9c604eb17) Thanks [@adboio](https://github.com/adboio)! - product tours: support auto-show config, add modal steps
  (2025-12-10)

## 1.303.1

### Patch Changes

- [#2719](https://github.com/PostHog/posthog-js/pull/2719) [`3f9e3d2`](https://github.com/PostHog/posthog-js/commit/3f9e3d2730acbfc00f8d53efa4e2d72558527549) Thanks [@ksvat](https://github.com/ksvat)! - Update rrweb version used
  (2025-12-10)

## 1.303.0

### Minor Changes

- [#2720](https://github.com/PostHog/posthog-js/pull/2720) [`915da62`](https://github.com/PostHog/posthog-js/commit/915da624eca3368f2f0d8143d4973bff4f2c67ef) Thanks [@adboio](https://github.com/adboio)! - product tours super-alpha
  (2025-12-10)

## 1.302.2

### Patch Changes

- [#2696](https://github.com/PostHog/posthog-js/pull/2696) [`daeacdb`](https://github.com/PostHog/posthog-js/commit/daeacdb4ca39d4274e3dd51908562b9d83c74f96) Thanks [@ksvat](https://github.com/ksvat)! - Update @posthog/rrweb dependencies to 0.0.33
  (2025-12-05)

## 1.302.1

### Patch Changes

- [#2694](https://github.com/PostHog/posthog-js/pull/2694) [`0d2e26b`](https://github.com/PostHog/posthog-js/commit/0d2e26bcbb8c4ae67470fdfeb3bb53382aa30bd7) Thanks [@ksvat](https://github.com/ksvat)! - Restart session recording after opt_in_capture() called
  (2025-12-05)

## 1.302.0

### Minor Changes

- [#2693](https://github.com/PostHog/posthog-js/pull/2693) [`4458da7`](https://github.com/PostHog/posthog-js/commit/4458da7cafa64749059eea6e6a1ef056f64fea98) Thanks [@adboio](https://github.com/adboio)! - fix(surveys): prefilled questions for hosted surveys
  (2025-12-04)

## 1.301.2

### Patch Changes

- [#2690](https://github.com/PostHog/posthog-js/pull/2690) [`e9c00fd`](https://github.com/PostHog/posthog-js/commit/e9c00fd451f6ee648ff40dcad538d38bfd5f3ff4) Thanks [@robbie-c](https://github.com/robbie-c)! - Related to https://www.wiz.io/blog/critical-vulnerability-in-react-cve-2025-55182

  We didn't include any of the vulnerable deps in any of our packages, however we did have them as dev / test / example project dependencies.

  There was no way that any of these vulnerable packages were included in any of our published packages.

  We've now patched out those dependencies.

  Out of an abundance of caution, let's create a new release of all of our packages. (2025-12-04)

- Updated dependencies [[`e9c00fd`](https://github.com/PostHog/posthog-js/commit/e9c00fd451f6ee648ff40dcad538d38bfd5f3ff4)]:
  - @posthog/core@1.7.1

## 1.301.1

### Patch Changes

- [#2666](https://github.com/PostHog/posthog-js/pull/2666) [`2004d36`](https://github.com/PostHog/posthog-js/commit/2004d369854d1467ae01120340cfa475ea8c42d5) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: session id rotation relied on in-memory cache which would be stale after log idle periods - particularly with multiple windows in play
  (2025-12-04)

## 1.301.0

### Minor Changes

- [#2676](https://github.com/PostHog/posthog-js/pull/2676) [`973bf70`](https://github.com/PostHog/posthog-js/commit/973bf70e4e9e9ea9dd4761c89c0ba8e1f212e941) Thanks [@adboio](https://github.com/adboio)! - support actions with all filter options
  (2025-12-04)

## 1.300.0

### Minor Changes

- [#2603](https://github.com/PostHog/posthog-js/pull/2603) [`e1617d9`](https://github.com/PostHog/posthog-js/commit/e1617d91255b23dc39b1dcb15b05ae64c735d9d0) Thanks [@dmarticus](https://github.com/dmarticus)! - add $feature_flag_evaluated_at properties to $feature_flag_called events
  (2025-12-03)

### Patch Changes

- [#2670](https://github.com/PostHog/posthog-js/pull/2670) [`4487d6b`](https://github.com/PostHog/posthog-js/commit/4487d6b28e4f76696f13cea5d08dfceda3aa2cd9) Thanks [@pauldambra](https://github.com/pauldambra)! - A click while holding a modifier key (CTRL, ALT, CMD, Windows) shouldn't ever count as a dead click - so that we don't pick up e.g. open in a new tab as a dead click
  (2025-12-03)

- [#2677](https://github.com/PostHog/posthog-js/pull/2677) [`0e67750`](https://github.com/PostHog/posthog-js/commit/0e6775030aa43d24588f2e6dbe624e8d8a1f6d7c) Thanks [@lucasheriques](https://github.com/lucasheriques)! - chore: allow customizing text input and background for surveys
  (2025-12-03)
- Updated dependencies [[`e1617d9`](https://github.com/PostHog/posthog-js/commit/e1617d91255b23dc39b1dcb15b05ae64c735d9d0)]:
  - @posthog/core@1.7.0

## 1.299.0

### Minor Changes

- [#2641](https://github.com/PostHog/posthog-js/pull/2641) [`f9c4dba`](https://github.com/PostHog/posthog-js/commit/f9c4dbac52823bafab41b948c59db1ee20c5d16c) Thanks [@adboio](https://github.com/adboio)! - add survey cancellation events
  (2025-12-01)

- [#2642](https://github.com/PostHog/posthog-js/pull/2642) [`37e4f76`](https://github.com/PostHog/posthog-js/commit/37e4f7600355137285aa98758e530bc01d699d85) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Add new `payload` entry to the `EarlyAccessFeature` type
  (2025-12-01)

- [#2661](https://github.com/PostHog/posthog-js/pull/2661) [`aaad806`](https://github.com/PostHog/posthog-js/commit/aaad8061cf90ee37728e6f9c42d41779d6f40902) Thanks [@adboio](https://github.com/adboio)! - add support for surveys triggered by actions with event property filters
  (2025-12-01)

### Patch Changes

- [#2582](https://github.com/PostHog/posthog-js/pull/2582) [`21365ff`](https://github.com/PostHog/posthog-js/commit/21365ff0db5d02f4e8b14e5ae81448c2b6526bc7) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: properly cleanup in network plugin
  (2025-12-01)

## 1.298.1

### Patch Changes

- [#2592](https://github.com/PostHog/posthog-js/pull/2592) [`7782dd9`](https://github.com/PostHog/posthog-js/commit/7782dd97a7093582bf169bd1ad0aec3ed58e1556) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: session replay on react native web
  (2025-11-24)

## 1.298.0

### Minor Changes

- [#2619](https://github.com/PostHog/posthog-js/pull/2619) [`86dab38`](https://github.com/PostHog/posthog-js/commit/86dab38e49eeac9819b1ab5f7f0c8b5df88d9f86) Thanks [@hpouillot](https://github.com/hpouillot)! - package deprecation
  (2025-11-24)

### Patch Changes

- Updated dependencies [[`86dab38`](https://github.com/PostHog/posthog-js/commit/86dab38e49eeac9819b1ab5f7f0c8b5df88d9f86)]:
  - @posthog/core@1.6.0

## 1.297.3

### Patch Changes

- [#2618](https://github.com/PostHog/posthog-js/pull/2618) [`3eed1a4`](https://github.com/PostHog/posthog-js/commit/3eed1a42a50bff310fde3a91308a0f091b39e3fe) Thanks [@marandaneto](https://github.com/marandaneto)! - last version was compromised
  (2025-11-24)
- Updated dependencies [[`3eed1a4`](https://github.com/PostHog/posthog-js/commit/3eed1a42a50bff310fde3a91308a0f091b39e3fe)]:
  - @posthog/core@1.5.6

## 1.297.2

### Patch Changes

- Updated dependencies [[`83f5d07`](https://github.com/PostHog/posthog-js/commit/83f5d07e4ae8c2ae5c6926858b6095ebbfaf319f)]:
  - @posthog/core@1.5.5

## 1.297.1

### Patch Changes

- Updated dependencies [[`c242702`](https://github.com/PostHog/posthog-js/commit/c2427029d75cba71b78e9822f18f5e73f7442288)]:
  - @posthog/core@1.5.4

## 1.297.0

### Minor Changes

- [#2578](https://github.com/PostHog/posthog-js/pull/2578) [`91f41ee`](https://github.com/PostHog/posthog-js/commit/91f41ee39ce1973ed3094e12f279c126b55414b3) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Output confirmation log message to the user when overriding feature flags to improve user feedback on whether the action actually did something or not
  (2025-11-19)

### Patch Changes

- [#2575](https://github.com/PostHog/posthog-js/pull/2575) [`8acd88f`](https://github.com/PostHog/posthog-js/commit/8acd88f1b71d2c7e1222c43dd121abce78ef2bab) Thanks [@hpouillot](https://github.com/hpouillot)! - fix frame platform property for $exception events
  (2025-11-19)
- Updated dependencies [[`8acd88f`](https://github.com/PostHog/posthog-js/commit/8acd88f1b71d2c7e1222c43dd121abce78ef2bab)]:
  - @posthog/core@1.5.3

## 1.296.1

### Patch Changes

- [#2590](https://github.com/PostHog/posthog-js/pull/2590) [`ab85422`](https://github.com/PostHog/posthog-js/commit/ab85422d2bc0c92658f49faad1f4d938f0282d8b) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: don't rely on order of method calls to gate calling url

## 1.296.0

### Minor Changes

- [#2595](https://github.com/PostHog/posthog-js/pull/2595) [`17d12f5`](https://github.com/PostHog/posthog-js/commit/17d12f5dd076b46a732c2667a2a42429f8c77120) Thanks [@adboio](https://github.com/adboio)! - fix(surveys): clean up popover surveys from dom on close

## 1.295.0

### Minor Changes

- [#2572](https://github.com/PostHog/posthog-js/pull/2572) [`ab6cc9e`](https://github.com/PostHog/posthog-js/commit/ab6cc9e7c7edd876f4ab005b964a75a808545ce0) Thanks [@adboio](https://github.com/adboio)! - survey html rendering bugfix

## 1.294.0

### Minor Changes

- [#2573](https://github.com/PostHog/posthog-js/pull/2573) [`f9260de`](https://github.com/PostHog/posthog-js/commit/f9260de5a66f6df6b32761d31cb2d0224ba2eedf) Thanks [@adboio](https://github.com/adboio)! - feat: add survey feedback button custom positions

## 1.293.0

### Minor Changes

- [#2565](https://github.com/PostHog/posthog-js/pull/2565) [`f2426db`](https://github.com/PostHog/posthog-js/commit/f2426dbd3dca3ac5ffc1934553b4bcff76af0d77) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: ignore rageclicks by content.

### Patch Changes

- [#2570](https://github.com/PostHog/posthog-js/pull/2570) [`de80a41`](https://github.com/PostHog/posthog-js/commit/de80a419a49cb26ee21147bc2241d3c0fec67909) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: rageclick detection should use event timestamp not current time

- [#2561](https://github.com/PostHog/posthog-js/pull/2561) [`4418d60 `](https://github.com/PostHog/posthog-js/commit/4418d605f1846f12824de0e82b42235700512eb6) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: upgrades posthog-rrweb to 0.0.30

## 1.292.0

### Minor Changes

- [#2519](https://github.com/PostHog/posthog-js/pull/2519) [`7c16ff7`](https://github.com/PostHog/posthog-js/commit/7c16ff7f3d7d8152ffbdde6839fee6fc513a8c55) Thanks [@rodrigomarcolin](https://github.com/rodrigomarcolin)! - Made rageclick detection fully parametrizable with configurable threshold_px, timeout_ms, and click_count, while preserving previous default behavior.

## 1.291.0

### Minor Changes

- [#2557](https://github.com/PostHog/posthog-js/pull/2557) [`c8c7de2`](https://github.com/PostHog/posthog-js/commit/c8c7de247eae0a688c6eca49d364b89243b2bac8) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: support strict minimum duration (more accurate on full page load)

## 1.290.0

### Minor Changes

- [#2553](https://github.com/PostHog/posthog-js/pull/2553) [`8a2b790`](https://github.com/PostHog/posthog-js/commit/8a2b790a61611c54e5e84a2954ae19d89d754afc) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: yield to the main thread during posthog init

## 1.289.0

### Minor Changes

- [#2551](https://github.com/PostHog/posthog-js/pull/2551) [`10be1b0`](https://github.com/PostHog/posthog-js/commit/10be1b071ab30da45749b91cfdeff913912e7bbb) Thanks [@dmarticus](https://github.com/dmarticus)! - Support bootstrapping feature flags during SSR in ReactJS

## 1.288.1

### Patch Changes

- Updated dependencies [[`87f9604`](https://github.com/PostHog/posthog-js/commit/87f96047739e67b847fe22137b97fc57f405b8d9)]:
  - @posthog/core@1.5.2

## 1.288.0

### Minor Changes

- [#2433](https://github.com/PostHog/posthog-js/pull/2433) [`392b190`](https://github.com/PostHog/posthog-js/commit/392b19061bcee86926d165ce3cd7742df1c474d5) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: Add `flags_api_host` config option

## 1.287.0

### Minor Changes

- [#2525](https://github.com/PostHog/posthog-js/pull/2525) [`ec65577`](https://github.com/PostHog/posthog-js/commit/ec6557796219502c8d6a04fc5943721dafef140b) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: track flushed size per session

## 1.286.0

### Minor Changes

- [#2547](https://github.com/PostHog/posthog-js/pull/2547) [`cd8bcd7`](https://github.com/PostHog/posthog-js/commit/cd8bcd79e4e41e51bcf9b40890708207ac927e72) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Fixed a bug where configuration overrides for session recording would not be applied if the recorder module was still loading

## 1.285.2

### Patch Changes

- Updated dependencies [[`d8d98c9`](https://github.com/PostHog/posthog-js/commit/d8d98c95f24b612110dbf52d228c0c3bd248cd58)]:
  - @posthog/core@1.5.1

## 1.285.1

### Patch Changes

- [#2545](https://github.com/PostHog/posthog-js/pull/2545) [`c26a12c`](https://github.com/PostHog/posthog-js/commit/c26a12cc55932ff5a014c57a01a25c06715a24a1) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: allow session ending payload when recording is idle

## 1.285.0

### Minor Changes

- [#2503](https://github.com/PostHog/posthog-js/pull/2503) [`e95a9d5`](https://github.com/PostHog/posthog-js/commit/e95a9d5075891861982e69ddcf09f1d6241ae088) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: store previous and next session id in session recording

## 1.284.0

### Minor Changes

- [#2529](https://github.com/PostHog/posthog-js/pull/2529) [`882d823`](https://github.com/PostHog/posthog-js/commit/882d823ca7bf9b31aa5bdcb0512d9109096bcba7) Thanks [@MattBro](https://github.com/MattBro)! - feat(surveys): add URL prefill and auto-submit support

  Surveys can now be prefilled and automatically submitted via URL parameters.

  **New configuration options:**

  ```javascript
  posthog.init("token", {
    surveys: {
      prefillFromUrl: true,
      autoSubmitIfComplete: true,
      autoSubmitDelay: 800,
    },
  });
  ```

  **URL format:** `?q0=1&q1=8&auto_submit=true`
  - `q{N}` = question index (0-based)
  - Value = choice index or rating value
  - `auto_submit=true` enables auto-submission

  **Supported question types:**
  - Single choice (choice index)
  - Multiple choice (multiple q{N} params)
  - Rating (numeric value, validated against scale)

  **Use cases:**
  - Pre-filled NPS surveys from email campaigns
  - One-click survey responses from notifications
  - SMS surveys with embedded feedback
  - QR code surveys at events

## 1.283.0

### Minor Changes

- [#2520](https://github.com/PostHog/posthog-js/pull/2520) [`068d55e`](https://github.com/PostHog/posthog-js/commit/068d55ed4193e82729cd34b42d9e433f85b6e606) Thanks [@lricoy](https://github.com/lricoy)! - Add bot pageview collection behind preview flag. Enables tracking bot traffic as `$bot_pageview` events when the `__preview_capture_bot_pageviews` flag is enabled.

### Patch Changes

- Updated dependencies [[`068d55e`](https://github.com/PostHog/posthog-js/commit/068d55ed4193e82729cd34b42d9e433f85b6e606)]:
  - @posthog/core@1.5.0

## 1.282.0

### Minor Changes

- [#2517](https://github.com/PostHog/posthog-js/pull/2517) [`46e3ca6`](https://github.com/PostHog/posthog-js/commit/46e3ca600ca478db1b319b36695dea090aa60f98) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: add a component that will wrap your components and capture an event when they are in view in the browser

### Patch Changes

- [#2517](https://github.com/PostHog/posthog-js/pull/2517) [`46e3ca6`](https://github.com/PostHog/posthog-js/commit/46e3ca600ca478db1b319b36695dea090aa60f98) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: complete react sdk featureflag component refactor

## 1.281.0

### Minor Changes

- [#2502](https://github.com/PostHog/posthog-js/pull/2502) [`751b440`](https://github.com/PostHog/posthog-js/commit/751b44040c4c0c55a19df2ad0e5f215943620e51) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: bucketed rate limiter can calculate tokens without a timer

### Patch Changes

- [#2500](https://github.com/PostHog/posthog-js/pull/2500) [`71ae0d2`](https://github.com/PostHog/posthog-js/commit/71ae0d2a55cbf69a2b60ac3ee29906f379408898) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: don't poll surveys while the page is hidden

- Updated dependencies [[`751b440`](https://github.com/PostHog/posthog-js/commit/751b44040c4c0c55a19df2ad0e5f215943620e51)]:
  - @posthog/core@1.4.0

## 1.280.1

### Patch Changes

- [#2492](https://github.com/PostHog/posthog-js/pull/2492) [`2b13291`](https://github.com/PostHog/posthog-js/commit/2b13291db4098f076e209caae71019ab10861956) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: extendUrlParams should always replace unless the caller says otherwise

- [#2491](https://github.com/PostHog/posthog-js/pull/2491) [`130c9e0`](https://github.com/PostHog/posthog-js/commit/130c9e0677dbce372986e72fca65075c4a4d78de) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: correctly update the retry count URL parameter

- [#2485](https://github.com/PostHog/posthog-js/pull/2485) [`d7dced1`](https://github.com/PostHog/posthog-js/commit/d7dced1772e9b2954a250c3ace8a21e74a4e8668) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: stop polling when the retry queue is empty

## 1.280.0

### Minor Changes

- [#2430](https://github.com/PostHog/posthog-js/pull/2430) [`5c14af2`](https://github.com/PostHog/posthog-js/commit/5c14af20818f8639dbe127de0ef7fddca06ed86b) Thanks [@daibhin](https://github.com/daibhin)! - exclude capture of exceptions thrown from the PostHog SDK

## 1.279.3

### Patch Changes

- [#2482](https://github.com/PostHog/posthog-js/pull/2482) [`04ba023`](https://github.com/PostHog/posthog-js/commit/04ba0230785ea118fe5016057b97813d1fa76d11) Thanks [@robbie-c](https://github.com/robbie-c)! - Fix https://github.com/PostHog/posthog-js/issues/2471

## 1.279.2

### Patch Changes

- Updated dependencies [[`e0a6fe0`](https://github.com/PostHog/posthog-js/commit/e0a6fe013b5a1e92a6e7685f35f715199b716b34)]:
  - @posthog/core@1.3.1

## 1.279.1

### Patch Changes

- [#2469](https://github.com/PostHog/posthog-js/pull/2469) [`b161bb3`](https://github.com/PostHog/posthog-js/commit/b161bb3258b6dae879f76fd828a438ff6c07797f) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: stop heatmap buffer interval when hidden

## 1.279.0

### Minor Changes

- [#2463](https://github.com/PostHog/posthog-js/pull/2463) [`3075888`](https://github.com/PostHog/posthog-js/commit/3075888be97e03b0485d2596f9fad2bd2ba7e192) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: remove rrweb types as a peer dependency

## 1.278.0

### Minor Changes

- [#2467](https://github.com/PostHog/posthog-js/pull/2467) [`b0f1390`](https://github.com/PostHog/posthog-js/commit/b0f1390d66c46c7abd308ffd88397d0ece7d5f82) Thanks [@lricoy](https://github.com/lricoy)! - Includes warning on advanced_disable_flags with extra examples on what it disables

## 1.277.0

### Minor Changes

- [#2460](https://github.com/PostHog/posthog-js/pull/2460) [`52da336`](https://github.com/PostHog/posthog-js/commit/52da3364ace5b879e1a7c64c8970ffb6fab439b6) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Bump posthog-rrweb

## 1.276.0

### Minor Changes

- [#2444](https://github.com/PostHog/posthog-js/pull/2444) [`d50899e`](https://github.com/PostHog/posthog-js/commit/d50899e9e86cd0ad6a43b3f6e840ee9638394992) Thanks [@pauldambra](https://github.com/pauldambra)! - chore: bump posthog rrweb version - not generally used yet

## 1.275.3

### Patch Changes

- [#2434](https://github.com/PostHog/posthog-js/pull/2434) [`10b3d23`](https://github.com/PostHog/posthog-js/commit/10b3d232b3c6ce38de5500654e6f8aa3e80c280a) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: allow turning off debug mode

## 1.275.2

### Patch Changes

- [#2431](https://github.com/PostHog/posthog-js/pull/2431) [`7d45a7a`](https://github.com/PostHog/posthog-js/commit/7d45a7a52c44ba768913d66a4c4363d107042682) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: remove deprecated attribute $exception_personURL from exception events

- Updated dependencies [[`daf919b`](https://github.com/PostHog/posthog-js/commit/daf919be225527ee4ad026d806dec195b75e44aa), [`7d45a7a`](https://github.com/PostHog/posthog-js/commit/7d45a7a52c44ba768913d66a4c4363d107042682)]:
  - @posthog/core@1.3.0

## 1.275.1

### Patch Changes

- [#2422](https://github.com/PostHog/posthog-js/pull/2422) [`4e15fda`](https://github.com/PostHog/posthog-js/commit/4e15fdada76201eaceb407c3260a8fef025c87d0) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: possible memory leak in session id replacement in cookieless mode

## 1.275.0

### Minor Changes

- [#2426](https://github.com/PostHog/posthog-js/pull/2426) [`ae941c2`](https://github.com/PostHog/posthog-js/commit/ae941c27673e50d01cecdbf55364cffa894379c4) Thanks [@thmsobrmlr](https://github.com/thmsobrmlr)! - Apply $current_url masking in web vitals and heatmaps extensions.

## 1.274.3

### Patch Changes

- [#2423](https://github.com/PostHog/posthog-js/pull/2423) [`2d4eac4`](https://github.com/PostHog/posthog-js/commit/2d4eac4cef765bec996a887f0c1124fe7db759a7) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: another small potential memory leak in the recorder wrapping code"

## 1.274.2

### Patch Changes

- [#2421](https://github.com/PostHog/posthog-js/pull/2421) [`43b8029`](https://github.com/PostHog/posthog-js/commit/43b80293301bae1a2b97a3c0b2a967ff88506904) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: potential source of memory leak in recorder mutation throttler

## 1.274.1

### Patch Changes

- Updated dependencies [[`10da2ee`](https://github.com/PostHog/posthog-js/commit/10da2ee0b8862ad0e32b68e452fae1bc77620bbf)]:
  - @posthog/core@1.2.4

## 1.274.0

### Minor Changes

- [#2404](https://github.com/PostHog/posthog-js/pull/2404) [`39ace01`](https://github.com/PostHog/posthog-js/commit/39ace016839ceaf2dac9a224612c78e45e26620c) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: remove eager loaded replay and reduce bundle size by 14.8%

### Patch Changes

- Updated dependencies [[`e19a384`](https://github.com/PostHog/posthog-js/commit/e19a384468d722c12f4ef21feb684da31f9dcd3b)]:
  - @posthog/core@1.2.3

## 1.273.1

### Patch Changes

- [#2412](https://github.com/PostHog/posthog-js/pull/2412) [`25a8846`](https://github.com/PostHog/posthog-js/commit/25a88461136ba453492bb277f8771ad0584873c1) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: rely on 'state' less when reporting replay status

## 1.273.0

### Minor Changes

- [#2408](https://github.com/PostHog/posthog-js/pull/2408) [`66b12f8`](https://github.com/PostHog/posthog-js/commit/66b12f827c272f878839c3eacbc9783db0ce0916) Thanks [@thmsobrmlr](https://github.com/thmsobrmlr)! - Fixes an issue where the event queue was not started until a page reload after calling `opt_in_capturing()`

## 1.272.1

### Patch Changes

- [#2395](https://github.com/PostHog/posthog-js/pull/2395) [`4a39a10`](https://github.com/PostHog/posthog-js/commit/4a39a10efe606170d48a43e5eb97b8c37cb5a182) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: increase max depth for app state diffing

## 1.272.0

### Minor Changes

- [#2405](https://github.com/PostHog/posthog-js/pull/2405) [`cdfbd6d`](https://github.com/PostHog/posthog-js/commit/cdfbd6dba8bf212067d94cf5e3eaae3f0648473e) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: session recording config can be false, correct the types

## 1.271.0

### Minor Changes

- [#2385](https://github.com/PostHog/posthog-js/pull/2385) [`7373238`](https://github.com/PostHog/posthog-js/commit/7373238d8b2e0d8777131ffc93caae0ff4dd3bad) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: switch replay to lazy loaded by default"

## 1.270.1

### Patch Changes

- [#2390](https://github.com/PostHog/posthog-js/pull/2390) [`244b3ad`](https://github.com/PostHog/posthog-js/commit/244b3ad2f6dea8086747046044245b1514bd658b) Thanks [@hpouillot](https://github.com/hpouillot)! - fix react sourcemaps

## 1.270.0

### Minor Changes

- [#2355](https://github.com/PostHog/posthog-js/pull/2355) [`9eccbab`](https://github.com/PostHog/posthog-js/commit/9eccbabbd219cee062b52fadd3b0c7ba55773f7a) Thanks [@lucasheriques](https://github.com/lucasheriques)! - fix: use persistence for surveys if localStorage usage is enabled

### Patch Changes

- [#2396](https://github.com/PostHog/posthog-js/pull/2396) [`13c6667`](https://github.com/PostHog/posthog-js/commit/13c6667d22edf8b0d1c1ff11ef3e8b32ac5cb2a2) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: no need to estimate the size of all rrweb events before compressing some of them

## 1.269.1

### Patch Changes

- [#2393](https://github.com/PostHog/posthog-js/pull/2393) [`a3b64e6`](https://github.com/PostHog/posthog-js/commit/a3b64e6788527acca485f0e6bfca8e207b72bb2c) Thanks [@pauldambra](https://github.com/pauldambra)! - chore: variable rename so i can trigger a releas

## 1.269.0

### Minor Changes

- [#2369](https://github.com/PostHog/posthog-js/pull/2369) [`2a6ea65`](https://github.com/PostHog/posthog-js/commit/2a6ea65333460027f163d186ab6b241488c4c750) Thanks [@dmarticus](https://github.com/dmarticus)! - This PR implements support for evaluation environments in the posthog-js SDK, allowing users to specify which environment tags their SDK instance should use when evaluating feature flags.

### Patch Changes

- [#2381](https://github.com/PostHog/posthog-js/pull/2381) [`06a79f9`](https://github.com/PostHog/posthog-js/commit/06a79f99e7bebcbf669e9ce37ef4441224339e9a) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: remove xhr event listener when handling it to avoid potential memory leak
- [#2374](https://github.com/PostHog/posthog-js/pull/2374) [`5af6e2d`](https://github.com/PostHog/posthog-js/commit/5af6e2d1fb1694cecfa4ef515cac192fb194fa4e) Thanks [@hpouillot](https://github.com/hpouillot)! - fix react sourcemaps

## 1.268.11

- failed release due to an error in CI, included in 1.269.0

* [#2381](https://github.com/PostHog/posthog-js/pull/2381) [`06a79f9`](https://github.com/PostHog/posthog-js/commit/06a79f99e7bebcbf669e9ce37ef4441224339e9a) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: remove xhr event listener when handling it to avoid potential memory leak

## 1.268.10

- failed release due to an error in CI, included in 1.269.0

* [#2374](https://github.com/PostHog/posthog-js/pull/2374) [`5af6e2d`](https://github.com/PostHog/posthog-js/commit/5af6e2d1fb1694cecfa4ef515cac192fb194fa4e) Thanks [@hpouillot](https://github.com/hpouillot)! - fix react sourcemaps

## 1.268.9

### Patch Changes

- [#2378](https://github.com/PostHog/posthog-js/pull/2378) [`b920bac`](https://github.com/PostHog/posthog-js/commit/b920bac4f4c561981eb4651dc02a841a5f87cfb0) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: don't mangle to $ in no external or es5 builds

- [#2376](https://github.com/PostHog/posthog-js/pull/2376) [`b5eb605`](https://github.com/PostHog/posthog-js/commit/b5eb605f193684c1e6dd9b698717810e8ac233a8) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: rotating buffer while trigger pending

## 1.268.8

### Patch Changes

- Updated dependencies [[`5820942`](https://github.com/PostHog/posthog-js/commit/582094255fa87009b02a4e193c3e63ef4621d9d0)]:
  - @posthog/core@1.2.2

## 1.268.7

### Patch Changes

- [#2373](https://github.com/PostHog/posthog-js/pull/2373) [`aff9455`](https://github.com/PostHog/posthog-js/commit/aff94552ccf9257c73c3704f0ad81815436460e0) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: 2 small conditional recording fixes

## 1.268.6

### Patch Changes

- [#2368](https://github.com/PostHog/posthog-js/pull/2368) [`2102ee4`](https://github.com/PostHog/posthog-js/commit/2102ee4ad300dfa1f6ee9260b332b27d780ff583) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: recorder behaviour when idle session is force terminated then restarted

## 1.268.5

### Patch Changes

- [#2362](https://github.com/PostHog/posthog-js/pull/2362) [`8b570b8`](https://github.com/PostHog/posthog-js/commit/8b570b832532d2827fd03a7da0d5554028ce7d77) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: over eager rename left a couple of old versions trying to call onRemoteConfig that doesn't exist

## 1.268.4

### Patch Changes

- Updated dependencies [[`caecb94`](https://github.com/PostHog/posthog-js/commit/caecb94493f6b85003ecbd6750a81e27139b1fa5)]:
  - @posthog/core@1.2.1

## 1.268.3

### Patch Changes

- [#2357](https://github.com/PostHog/posthog-js/pull/2357) [`d5d523c`](https://github.com/PostHog/posthog-js/commit/d5d523cdd86732827a48a9c7c39e6c5fceccab78) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: app state logging diff performance

## 1.268.2

### Patch Changes

- Updated dependencies [[`ac48d8f`](https://github.com/PostHog/posthog-js/commit/ac48d8fda3a4543f300ced705bce314a206cce6f)]:
  - @posthog/core@1.2.0

## 1.268.1

### Patch Changes

- [#2315](https://github.com/PostHog/posthog-js/pull/2315) [`fd2c51d`](https://github.com/PostHog/posthog-js/commit/fd2c51db4383779aabf9c2dc7fc619bd88ff10f4) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: lazy loaded replay relies on remote config having been persisted in storage to avoid race with config on restart

## 1.268.0

### Minor Changes

- [#2345](https://github.com/PostHog/posthog-js/pull/2345) [`4f37e77`](https://github.com/PostHog/posthog-js/commit/4f37e773107b518d22d29450a11b1439b87a96e7) Thanks [@lucasheriques](https://github.com/lucasheriques)! - feat: surveys matching on event properties

## 1.267.0

### Minor Changes

- [#2347](https://github.com/PostHog/posthog-js/pull/2347) [`5d13bed`](https://github.com/PostHog/posthog-js/commit/5d13beda6661f389bd75c103728c7d45a241e1b1) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: allow ignoring rageclicks on elements by css selector

## 1.266.3

### Patch Changes

- [#2344](https://github.com/PostHog/posthog-js/pull/2344) [`3d3fc37`](https://github.com/PostHog/posthog-js/commit/3d3fc37bfe351d9a464e652d8ec347192596769d) Thanks [@lucasheriques](https://github.com/lucasheriques)! - chore: mark renderSurvey as deprecated

## 1.266.2

### Patch Changes

- [#2341](https://github.com/PostHog/posthog-js/pull/2341) [`1cb3b42`](https://github.com/PostHog/posthog-js/commit/1cb3b42ca1db5d2a7824bd506967a00d292ad58f) Thanks [@hpouillot](https://github.com/hpouillot)! - fix exception loop

## 1.266.1

### Patch Changes

- [#2330](https://github.com/PostHog/posthog-js/pull/2330) [`da07e41`](https://github.com/PostHog/posthog-js/commit/da07e41ac2307803c302557a12b459491657a75f) Thanks [@hpouillot](https://github.com/hpouillot)! - use error tracking processing from core

- Updated dependencies [[`da07e41`](https://github.com/PostHog/posthog-js/commit/da07e41ac2307803c302557a12b459491657a75f)]:
  - @posthog/core@1.1.0

## 1.266.0

### Minor Changes

- [#2321](https://github.com/PostHog/posthog-js/pull/2321) [`b81e152`](https://github.com/PostHog/posthog-js/commit/b81e15236115aec3629f93baa552b768b327904f) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: expose rrweb custom events on the public interface of the recorder. not intended for arbitrary public use but useful for internal purposes

## 1.265.1

### Patch Changes

- [#2318](https://github.com/PostHog/posthog-js/pull/2318) [`e0f26ff`](https://github.com/PostHog/posthog-js/commit/e0f26ffbda97d36085c8604fdb7bc496642e0c9c) Thanks [@robbie-c](https://github.com/robbie-c)! - Add option to disable sendBeacon and xhr credentials

## 1.265.0

### Minor Changes

- [#2032](https://github.com/PostHog/posthog-js/pull/2032) [`822d8df`](https://github.com/PostHog/posthog-js/commit/822d8dfb74e0fdbe78a45bc6fc04fb86896ba2eb) Thanks [@lucasheriques](https://github.com/lucasheriques)! - feat: allow display surveys popups on demand

## 1.264.2

### Patch Changes

- [#2314](https://github.com/PostHog/posthog-js/pull/2314) [`5836a2f`](https://github.com/PostHog/posthog-js/commit/5836a2f6bbc32fa8717157edf1a29da29549691a) Thanks [@ordehi](https://github.com/ordehi)! - Fixed a bug that prevented surveys from loading in cookieless mode using the on_reject option. Surveys now correctly initialize when consent is given.

## 1.264.1

### Patch Changes

- [#2312](https://github.com/PostHog/posthog-js/pull/2312) [`dff84c6`](https://github.com/PostHog/posthog-js/commit/dff84c6c21af9a8f4e3bfb58b4fb85ae2cbcdbc6) Thanks [@daibhin](https://github.com/daibhin)! - chore: allow PostHog exception capture to be skipped in Sentry integration

## 1.264.0

### Minor Changes

- [#2310](https://github.com/PostHog/posthog-js/pull/2310) [`2eace6f`](https://github.com/PostHog/posthog-js/commit/2eace6f7efce6901ac8b51060bb2e6be834571b5) Thanks [@robbie-c](https://github.com/robbie-c)! - Add support for partitioned cookies

## 1.263.0

### Minor Changes

- [#2294](https://github.com/PostHog/posthog-js/pull/2294) [`5137440`](https://github.com/PostHog/posthog-js/commit/513744038f99b533f97c68235a730a1fefb6c330) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: add a redux logging middleware to posthog-js

## 1.262.1

### Patch Changes

- [#2309](https://github.com/PostHog/posthog-js/pull/2309) [`28223c1`](https://github.com/PostHog/posthog-js/commit/28223c149a965882e4a47a50a29f8cb4eb322d30) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: default to eager loading replay while investigating trigger bug reports

## 1.262.0

### Minor Changes

- [#2296](https://github.com/PostHog/posthog-js/pull/2296) [`f9fe3ba`](https://github.com/PostHog/posthog-js/commit/f9fe3ba56c96ae3b6c0716ec24de68123422643f) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: switch replay default to lazy loading

## 1.261.8

### Patch Changes

- [#2276](https://github.com/PostHog/posthog-js/pull/2276) [`97961e4`](https://github.com/PostHog/posthog-js/commit/97961e4b7a0914385bcb200cc0c32302ce911cae) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - `isFeatureEnabled` now returns `undefined` (instead of `false`) for missing or disabled feature flags, aligning with the documentation. Previously, `undefined` was returned only before flags had loaded, and missing/disabled flags returned `false`. This change clarifies the difference between flags that exist but don't match (`false`) and flags that don’t exist or are disabled (`undefined`).

## 1.261.7

### Patch Changes

- [#2284](https://github.com/PostHog/posthog-js/pull/2284) [`bdfe450`](https://github.com/PostHog/posthog-js/commit/bdfe4501899e57879cbda677f84d2a21a4ea9a7c) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: order of operations when replay does pageview fallback

## 1.261.6

### Patch Changes

- [#2274](https://github.com/PostHog/posthog-js/pull/2274) [`50fe70a`](https://github.com/PostHog/posthog-js/commit/50fe70ae4f22c08c7afe6fabd4430dbe7b946c67) Thanks [@robbie-c](https://github.com/robbie-c)! - Fix initial pageview not firing when using cookieless_mode: "always"

## 1.261.5

### Patch Changes

- [#2270](https://github.com/PostHog/posthog-js/pull/2270) [`980f5c4`](https://github.com/PostHog/posthog-js/commit/980f5c483f059bc3551975c9094f19ff04a985b0) Thanks [@lucasheriques](https://github.com/lucasheriques)! - fix: hosted surveys should ignore any delays

## 1.261.4

### Patch Changes

- [#2268](https://github.com/PostHog/posthog-js/pull/2268) [`999c63f`](https://github.com/PostHog/posthog-js/commit/999c63f56dea80efc32d45ffbdf897b20aa97547) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: session recorder wrapper had private field that should be public"

## 1.261.3

### Patch Changes

- [#2267](https://github.com/PostHog/posthog-js/pull/2267) [`f2ac956`](https://github.com/PostHog/posthog-js/commit/f2ac9569d80a10961919d51a8132e0153b471a69) Thanks [@pauldambra](https://github.com/pauldambra)! - feat: allow testing of the new lazy loaded session recorder

## 1.261.2

### Patch Changes

- [#2266](https://github.com/PostHog/posthog-js/pull/2266) [`9470d97`](https://github.com/PostHog/posthog-js/commit/9470d974dde28648559b3d853ab20331f6ef36b1) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: don't mangle variables to `# posthog-js

- [#2265](https://github.com/PostHog/posthog-js/pull/2265) [`2487d12`](https://github.com/PostHog/posthog-js/commit/2487d12548699e10f7a7f0f6917b3ae602bf80d9) Thanks [@pauldambra](https://github.com/pauldambra)! - chore: update to latest rollup and terser

## 1.261.1

### Patch Changes

- [#2263](https://github.com/PostHog/posthog-js/pull/2263) [`41d3890`](https://github.com/PostHog/posthog-js/commit/41d3890b72b880576a57d1e1133fdd16744835d4) Thanks [@pauldambra](https://github.com/pauldambra)! - chore: add unused lazy loaded session recorder to prime CDN

## 1.261.0

### Minor Changes

- [#2238](https://github.com/PostHog/posthog-js/pull/2238) [`be2104b`](https://github.com/PostHog/posthog-js/commit/be2104bbafc0a78dfd5c735aae4ae126e3a3253e) Thanks [@robbie-c](https://github.com/robbie-c)! - Improve Consent APIs

### Patch Changes

- Updated dependencies [[`1981815`](https://github.com/PostHog/posthog-js/commit/19818159b7074098150bc79cfa2962761a14cb46)]:
  - @posthog/core@1.0.2

## 1.260.3

### Patch Changes

- [#2219](https://github.com/PostHog/posthog-js/pull/2219) [`44d10c4`](https://github.com/PostHog/posthog-js/commit/44d10c46c5378fa046320b7c50bd046eb1e75994) Thanks [@daibhin](https://github.com/daibhin)! - add @posthog/core dependency

- Updated dependencies [[`44d10c4`](https://github.com/PostHog/posthog-js/commit/44d10c46c5378fa046320b7c50bd046eb1e75994)]:
  - @posthog/core@1.0.1

## 1.260.2

### Patch Changes

- [#2236](https://github.com/PostHog/posthog-js/pull/2236) [`f3269f3`](https://github.com/PostHog/posthog-js/commit/f3269f3f26447ef7f032f925de7b1082b213867a) Thanks [@lucasheriques](https://github.com/lucasheriques)! - fix: set survey person properties on SDK <1.249.2

## 1.260.1

### Patch Changes

- [#2215](https://github.com/PostHog/posthog-js/pull/2215) [`1e95d47`](https://github.com/PostHog/posthog-js/commit/1e95d47669af8c5824c4105906f0727bd67610c1) Thanks [@lucasheriques](https://github.com/lucasheriques)! - fix: always set surveySeen on local storage for old posthog-js versions

## 1.260.0

### Minor Changes

- [#2185](https://github.com/PostHog/posthog-js/pull/2185) [`fda2932`](https://github.com/PostHog/posthog-js/commit/fda2932d0c4835d205fe0e0d0efb724b964f9f9b) Thanks [@robbie-c](https://github.com/robbie-c)! - Support 2 cookieless modes - 'always' and 'on_reject'

### Patch Changes

- [#2200](https://github.com/PostHog/posthog-js/pull/2200) [`4387da4`](https://github.com/PostHog/posthog-js/commit/4387da42148a6b96c7bf1f9f5a2c529a3eb4dd8a) Thanks [@daibhin](https://github.com/daibhin)! - expose captured exception to React error boundary fallback

## 1.259.0

### Minor Changes

- [#2192](https://github.com/PostHog/posthog-js/pull/2192) [`dec3f44`](https://github.com/PostHog/posthog-js/commit/dec3f443465787216ee3015aa254c5312659ad3f) Thanks [@marandaneto](https://github.com/marandaneto)! - survey support for feature flag variants

## 1.258.6

### Patch Changes

- [#2194](https://github.com/PostHog/posthog-js/pull/2194) [`faa2f28`](https://github.com/PostHog/posthog-js/commit/faa2f2868762c527148d9a59098d4eae7f0b3ffb) Thanks [@realguse](https://github.com/realguse)! - block vercel screenshot bot

## 1.258.5

### Patch Changes

- [#2178](https://github.com/PostHog/posthog-js/pull/2178) [`db569fa`](https://github.com/PostHog/posthog-js/commit/db569fa952b4536280602db87bc12a0fa51923fa) Thanks [@lucasheriques](https://github.com/lucasheriques)! - - Fix surveys loading with advanced_enable_surveys config

## 1.258.4

### Patch Changes

- [#2172](https://github.com/PostHog/posthog-js/pull/2172) [`ac254d9`](https://github.com/PostHog/posthog-js/commit/ac254d945be598314c365310ed7c13047edc9ead) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Adds a new config, `advanced_enable_surveys`, to always enable surveys funcionality in the SDK

## 1.258.3

### Patch Changes

- [#2171](https://github.com/PostHog/posthog-js/pull/2171) [`14adc01`](https://github.com/PostHog/posthog-js/commit/14adc01875c87f6be10e70204307003d9d0f941c) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Fix early access features accumulation in persistence

- [#2170](https://github.com/PostHog/posthog-js/pull/2170) [`262cc5c`](https://github.com/PostHog/posthog-js/commit/262cc5cc9364605e31788e5370b0663507e4c832) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Removes the `_renderExternalSurvey` method which is not needed anymore

## 1.258.2

### Patch Changes

- [#2111](https://github.com/PostHog/posthog-js/pull/2111) [`7114593`](https://github.com/PostHog/posthog-js/commit/711459317bf807fa1d21be2f7067182952ea2a5e) Thanks [@pauldambra](https://github.com/pauldambra)! - checks for session activity in other windows when timing out in any particular window, avoids a race condition when proactively marking a session as idle

## 1.258.1

### Patch Changes

- [#2120](https://github.com/PostHog/posthog-js/pull/2120) [`c7b03cd`](https://github.com/PostHog/posthog-js/commit/c7b03cddb621988323238b22acdf8faefd93742e) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Updates the renderSurvey and getActiveMatchingSurveys methods to not take any external surveys into consideration

## 1.258.0

### Minor Changes

- [#2089](https://github.com/PostHog/posthog-js/pull/2089) [`0a19df2`](https://github.com/PostHog/posthog-js/commit/0a19df28d6a62b97949f0e99bfadf33b7aadcb45) Thanks [@daibhin](https://github.com/daibhin)! - feat: exclude exceptions autocaptured by extensions

## 1.257.2 - 2025-07-22

- chore: Safer iteration of experimental `__add_tracing_headers` (#2100)

## 1.257.1 - 2025-07-21

- return capture results from captureException (#2081)
- update posthog-js at workspace level (#2096)
- chore(tests): use playwright for integration tests (#2093)
- fix: Sync consent with persistence immediately (#2082)
- Use posthog consent in next playground (#2083)

## 1.257.0 - 2025-07-08

- one for flags and flags for all (#2079)
- Fix comment (#2078)
- feat: Enhance AssignableWindow type with additional properties for better SDK integration (#2077)
- reset flags internal state when posthog.reset is called (#2066)

## 1.256.2 - 2025-07-04

- fix: Fix backwards compatibility (#2074)
- feat: Sdk spec gen (#2029)
- Fix CHANGELOG.md (#2068)

## 1.256.1 - 2025-07-02

- fix survey input color on dark backgrounds (#2071)

## 1.256.0 - 2025-06-30

- feat: push replay and person data to intercom and crisp chat (#2039)

## 1.255.3 - 2025-06-30

- fix: init surveys manager if surveys is disabled in the project settings (#2056)

## 1.255.2 - 2025-06-30

- fix: word break on open ended choices (#2065)
- chore: make it easier to run locally (#2061)
- chore: deprecate ip config (#2053)
- Fix dev on nextjs playground (#2051)
- feat: add vscode extension playground (#2041)
- chore: add a top-level changelog (#2040)
- chore: improve eslint rule (#2038)
- chore: Make nextjs playground work with regular install (#2035)

## 1.255.1 - 2025-06-20

- chore: new survey config (#2031)
- split configuration and fix react linting (#2028)

## 1.255.0 - 2025-06-18

- feat: enhance campaign parameter retrieval from cookies and URL (#2027)

## 1.254.0 - 2025-06-17

- feat: add distinct id tracing header (#2026)
- Add flags project board workflow (#2014)

## 1.253.4 - 2025-06-16

- fix: some style problems in multiple/single-choice questions (#2016)

## 1.253.3 - 2025-06-16

- fix: don't call ff events for surveys (#2022)
- chore: move readme to root (#2023)

## 1.253.2 - 2025-06-16

- Revert "Revert "remove custom eslint rules (#2019)" (#2020)" (#2021)

## 1.253.1 - 2025-06-16

## 1.253.0 - 2025-06-16

- chore: update readme instructions (#2017)
- chore: workspace migration (#1991)

## 1.252.1 - 2025-06-15

- Fix crash when config has circular references (#2015)

## 1.252.0 - 2025-06-12

## 1.251.1 - 2025-06-12

- fix: Add warning for when the user tries to identify using the cookieless sentinel distinct ID (#2013)

## 1.251.0 - 2025-06-12

- feat: improve surveys accessibility (#1999)

## 1.250.2 - 2025-06-10

- fix: stop feedback surveys to re-render every second (#2006)

## 1.250.1 - 2025-06-10

## 1.250.0 - 2025-06-09

## 1.249.5 - 2025-06-05

- feat: exception rate limiter by type (#1994)

## 1.249.4 - 2025-06-05

- fix: use correct key for exception values in suppression rules (#2002)

## 1.249.3 - 2025-06-04

- fix: set survey properties before sending the event (#1997)
- chore: more playground scenarios (#1985)

## 1.249.2 - 2025-06-03

- fix: hide feedback tab if survey is not recurring (#1988)
- chore: apply survey seen attributes on posthog capture (#1987)

## 1.249.1 - 2025-06-02

- Fix: Block Leikibot (#1984)

## 1.249.0 - 2025-05-30

- feat(flags): add `advanced_only_evaluate_survey_feature_flags` config to explicitly only evaluate survey flags on the frontend (#1986)

## 1.248.1 - 2025-05-28

- chore: sync with main repo (#1982)

## 1.248.0 - 2025-05-27

- feat: Add "defaults" to config (#1978)

## 1.247.0 - 2025-05-27

- fix: getSurveySeen and waitPeriod checks (#1979)

## 1.246.0 - 2025-05-22

- fix: Block newer google bots (#1974)

## 1.245.2 - 2025-05-22

- fix: linked flag any variant match (#1972)
- fix: modernise domain spelunking cookie setting code (#1973)
- chore: fix changelog (#1971)

## 1.245.1 - 2025-05-21

- chore: update some dependencies (#1969)
- fix: don't call receivedFeatureFlags if flags were disabled (#1964)
- fix: csp trailing slash (#1967)

## 1.245.0 - 2025-05-19

- feat: add new options for survey positions (#1965)

## 1.244.0 - 2025-05-19

- automation let us down here, and this is identical to 1.243.1

## 1.243.1 - 2025-05-19

- feat: suppression matching (#1937)
- fix: survey should reappear after url is matching again (#1962)
- feat: sample violations for easier testing (#1966)
- feat: allow answer question when clicking on the choice (#1958)

## 1.242.3 - 2025-05-19

- fix: add new relic to payload host denylist (#1952)
- chore: remove unused function from survey extensions (#1960)

## 1.242.2 - 2025-05-15

- fix: center positioning for surveys (#1959)
- chore: escape quotation marks on elements string handling (#1943)

## 1.242.1 - 2025-05-14

- fix: retrieve survey shadow should include posthog ref (#1955)

## 1.242.0 - 2025-05-13

- feat: use css files for survey styles (#1950)

## 1.241.1 - 2025-05-13

- fix: Remove initial person info from event payload (#1953)

## 1.241.0 - 2025-05-13

- feat: Add calculateEventProperties to public API (#1951)

## 1.240.6 - 2025-05-09

- feat: use css files for survey widget styles (#1948)

## 1.240.5 - 2025-05-08

- fix: padding on cancel button (#1946)
- chore: make rollup able to bundle CSS files (#1945)

## 1.240.4 - 2025-05-07

- chore: include response within the survey_quesiton property (#1942)

## 1.240.3 - 2025-05-07

- fix: false flag should not trigger linked flags (#1944)

## 1.240.2 - 2025-05-07

- fix: conflict between event based vs feedback button surveys (#1941)

## 1.240.1 - 2025-05-07

- fix: getRenderSurvey behavior (#1939)
- chore: make internal vars private (#1938)

## 1.240.0 - 2025-05-06

- feat: submit partial responses for survey answers (#1888)

## 1.239.1 - 2025-05-02

- fix: dont mangle some surveys properties (#1934)
- docs: use history_change option on SPA playgrounds (#1929)

## 1.239.0 - 2025-05-01

- feat: Avoid tracking pageview from prerenders (#1910)

## 1.238.0 - 2025-05-01

- feat: allow ANY or ALL matches for triggers (#1875)

## 1.237.1 - 2025-04-30

- chore: use getConstratingColor and add question-container (#1926)

## 1.237.0 - 2025-04-29

- fix: prevent survey events to affect multiple surveys (#1924)
- chore: Add homepage fields and copy LICENSE to posthog-js-react (#1928)
- feat: Allow mangling of storage function names (#1927)

## 1.236.8 - 2025-04-29

- feat: Reduce bundle size with property mangling (#1902)
- Make the flags demo runnable (#1919)
- chore(err): add nuxtjs example (#1917)

## 1.236.7 - 2025-04-25

- chore: survey 10kb win (#1921)

## 1.236.6 - 2025-04-24

- fix: refactor canRenderSurvey and move logic to SurveyManager (#1897)
- chore: do not organize imports using VS Code functionality (#1914)
- fix: make feedback tab survey display responsive (#1704)

## 1.236.5 - 2025-04-22

- fix: dont propagate events in surveys (#1911)

## 1.236.4 - 2025-04-21

- fix: prevent multiple stylesheet creation for feedback survey (#1912)

## 1.236.3 - 2025-04-21

- fix: timezone offset property not being sent (#1908)
- fix(err): add support for error causes (#1909)

## 1.236.2 - 2025-04-17

- fix response based branching for open choice questions (#1907)

## 1.236.1 - 2025-04-15

- chore: refactor survey loadIfEnabled (#1903)
- feat: Enforce that private members of classes start with an underscore (#1901)
- chore: Remove giant Info object (#1900)

## 1.236.0 - 2025-04-14

- chore: add canRenderSurveyAsync (#1891)
- feat: capture pinterest, snapchat, and quora click ids (#1872)
- chore: Generate bundle size viz (#1899)
- Make react router playground handle pageviews on route change (#1895)

## 1.235.6 - 2025-04-11

- feat: Improve how PostHogProvider works with SSR (#1893)
- feat(err): add react error boundary (#1884)

## 1.235.5 - 2025-04-10

- fix: survey feedback button not showing after url change (#1892)
- chore: better license attribution (#1883)

## 1.235.4 - 2025-04-10

- Fix web vitals running when capture_performance: false is set (#1890)

## 1.235.3 - 2025-04-10

- chore: rename survey extension utils and fix logging (#1889)

## 1.235.2 - 2025-04-10

- fix: new survey position for feedback button (#1885)

## 1.235.1 - 2025-04-10

- chore: even more replay debug signal (#1887)

## 1.235.0 - 2025-04-08

- fix: make survey widget with selector work with SPAs (#1877)
- chore: add react router vite react playground (#1876)

## 1.234.11 - 2025-04-08

- chore: allow all surveys to be repeated if schedule is always (#1866)

## 1.234.10 - 2025-04-07

- feat: Only capture vitals on http and https (#1873)
- feat: Playwright tests should run over http rather than file (#1874)

## 1.234.9 - 2025-04-04

- fix: survey feedback button anchoring to trigger (#1865)

## 1.234.8 - 2025-04-04

- chore: deduplicate all $set calls done from setPersonProperties (#1813)

## 1.234.7 - 2025-04-03

- fix: clean styles to prevent <br> tags (#1863)
- docs: Keep nuxt examples in sync with nuxt playground (#1867)
- Add autocapture playground page (#1864)

## 1.234.6 - 2025-04-01

## 1.234.5 - 2025-04-01

- fix: focus open input field on choice click (#1856)

## 1.234.4 - 2025-03-31

## 1.234.3 - 2025-03-31

## 1.234.2 - 2025-03-28

- fix: do not always wrap console.error (#1853)
- fix(err): message must always be a string (#1852)

## 1.234.1 - 2025-03-27

## 1.234.0 - 2025-03-27

- feat: always include stack trace parsing (#1850)

## 1.233.1 - 2025-03-26

- Send timezone to flags v2 (#1849)

## 1.233.0 - 2025-03-26

- feat: capture console errors (#1771)
- chore(flags): use the new `/flags` endpoint to manage flag evaluation for team 2 (#1841)

## 1.232.7 - 2025-03-25

- chore: add onSurveysLoaded listener (#1834)

## 1.232.6 - 2025-03-24

## 1.232.5 - 2025-03-24

- fix: Switch from regex to trim (#1847)

## 1.232.4 - 2025-03-21

- Revert "Revert "feat: Enjoy the benefits of `/decide?v=4` (#1838)" (#1842)" (#1843)

## 1.232.3 - 2025-03-21

- Revert "feat: Enjoy the benefits of `/decide?v=4` (#1838)" (#1842)

## 1.232.2 - 2025-03-20

- feat: Enjoy the benefits of `/decide?v=4` (#1838)

## 1.232.1 - 2025-03-20

- feat: Screen dimensions and UA as person property (#1840)

## 1.232.0 - 2025-03-20

- feat: do not start recorder active-active (#1839)
- chore(dev): add config to make debugging with vs code and the orta jest extension… (#1836)
- feat(flags): Support `/decide?v=4` and include version info flag called events (#1837)

## 1.231.3 - 2025-03-19

- fix: do not allow non string `$current_url` to be provided (#1835)

## 1.231.2 - 2025-03-18

- fix: check surveys timeout in the survey manager level (#1832)

## 1.231.1 - 2025-03-18

- chore: update posthog rrweb (#1831)
- chore: add a regression example for toolbar z-index highlighting (#1827)

## 1.231.0 - 2025-03-14

- feat: no recording blob urls (#1768)
- chore: update changelog (#1824)
- feat: remote image masking (#1826)

## 1.230.4 - 2025-03-13

- chore: allow push to main in GH actions (#1825)
- chore: add new question index to id map (#1812)

## 1.230.3 - 2025-03-13

- fix: session recording class type and typo (#1815)
- chore: update web vitals (#1820)
- fix: default mask all inputs must be defined (#1819)
- fix(err): fix hosts, linting and documentation (#1818)

## 1.230.2 - 2025-03-11

- fix: simple loader race protection (#1804)
- chore(err): add next template (typescript + app router) (#1807)

## 1.230.1 - 2025-03-10

- fix: handle non Error objects being passed to captureException (#1806)

## 1.230.0 - 2025-03-10

- feat: allow early access feature stage specification (#1805)

## 1.229.5 - 2025-03-07

- fix: Stop logging error when client is uninitialized (#1803)

## 1.229.4 - 2025-03-07

- chore: use quesiton ID instead of question index if it's available (#1764)

## 1.229.3 - 2025-03-07

- Reverse error message (#1795)

## 1.229.2 - 2025-03-06

- fix: make survey preview behave like the actual (#1799)
- chore(err): add playground for error tracking (#1796)
- chore: sourcemap sample app (#1782)
- chore: refactor playwright helper for clarity (#1774)

## 1.229.1 - 2025-03-06

- fix: stop setting platform on sentry event (#1790)

## 1.229.0 - 2025-03-06

- feat: add chunk_id to stack frames (#1794)

## 1.228.2 - 2025-03-06

- chore(flags): support handling optional `requestId`s in `/decide` responses (#1793)

## 1.228.1 - 2025-03-05

- fix(flags): do not reset $anon_distinct_id after first decide call if advanced_disable_feature_flags_on_first_load is true (#1786)

## 1.228.0 - 2025-03-05

- fix: Fix site app loading (#1792)

## 1.227.2 - 2025-03-05

- feat: Block yet another semrush crawler/bot (#1791)

## 1.227.1 - 2025-03-05

- feat: posthog feature component should report variant too (#1783)
- chore: image blocking example (#1789)
- chore(): set all github actions to run on ubuntu-22.04 (#1784)
- fix(flags): Make sure flags are loaded when identify is called (#1785)
- fix(flags): pass along $initial\_ person properties in decide requests automatically (#1781)
- chore: Mark peerDependencies as optional (#1777)
- feat: Make `getQueryParams` more resilient (#1778)

## 1.227.0 - 2025-03-04

- feat: support loading masking remotely (#1734)

## 1.226.0 - 2025-03-04

- feat(web-analytics): Add $session property with an object of props on session_id lifecycle (#1780)
- feat: Block more bots (#1776)

## 1.225.1 - 2025-03-03

- fix: add semrush audit bot (#1775)
- chore: add posthog built rrweb (#1770)

## 1.225.0 - 2025-03-02

- feat: better positioning for survey selectors (#1772)

## 1.224.1 - 2025-02-27

- fix: dont require double click to show feedback surveys (#1767)

## 1.224.0 - 2025-02-27

- feat(feature-flags): support quota limiting for feature flags (#1758)

## 1.223.5 - 2025-02-26

- fix: nonce missing style script (#1765)

## 1.223.4 - 2025-02-25

- fix: support inherit font family on surveys (#1763)

## 1.223.3 - 2025-02-23

- fix: dont show survey on url change, only hide it (#1761)

## 1.223.2 - 2025-02-22

- fix: improve survey bundle size (#1759)

## 1.223.1 - 2025-02-22

## 1.223.0 - 2025-02-22

- feat: Add new `prepare_external_dependency_stylesheet` config option (#1757)

## 1.222.0 - 2025-02-20

- chore: Make `@rrweb/types` a peer dependency (#1749)

## 1.221.1 - 2025-02-20

- fix: check url matching on URL change for widget-type surveys (#1755)

## 1.221.0 - 2025-02-20

- feat: allow widget surveys to be repeated indefinitely (#1752)

## 1.220.0 - 2025-02-20

- feat(llm-observability): metric and feedback methods (#1709)

## 1.219.6 - 2025-02-19

- fix: Remove circular dependency (#1750)

## 1.219.5 - 2025-02-19

- Block Chrome-Lighthouse UA (used by ahrefs) (#1751)

## 1.219.4 - 2025-02-18

- fix: Fix types for `onFeatureFlags` callback (#1748)

## 1.219.3 - 2025-02-18

- fix(devex): update frontend/package.json when pushing to main repo (#1746)

## 1.219.2 - 2025-02-18

- fix: last seen survey date logic (#1745)

## 1.219.1 - 2025-02-17

- feat: add more debug signals (#1743)

## 1.219.0 - 2025-02-17

- feat(web-analytics): Handle set_once latest props in a cross-subdomain way (#1739)

## 1.218.2 - 2025-02-15

- chore: limit height of multiple choice question (#1740)

## 1.218.1 - 2025-02-14

## 1.218.0 - 2025-02-14

- feat(flags): Add remote config feature flag method that bypasses cached values (#1729)

## 1.217.7 - 2025-02-14

- fix: skip device type check if no devices set (#1737)

## 1.217.6 - 2025-02-14

- fix: heatmaps unload listener (#1736)

## 1.217.5 - 2025-02-14

- fix: check url match before trigger showSurvey (#1732)

## 1.217.4 - 2025-02-13

- fix: unexpected undefined should be expected (#1731)

## 1.217.3 - 2025-02-13

- Revert "fix: check url match twice because of potential race condition (#1722)" (#1733)

## 1.217.2 - 2025-02-12

- fix(no-code experiments): refactor (6) (#1728)

## 1.217.1 - 2025-02-11

- fix: canvas quality value (#1727)

## 1.217.0 - 2025-02-11

- feat: override exception capture clientside (#1726)

## 1.216.1 - 2025-02-10

- fix: capture when argument is not a string (#1724)
- feat: Add e-commerce test page to nextjs playground (#1725)

## 1.216.0 - 2025-02-10

- chore: Drop CI support for Node 16 (EOL), use pnpm 9 internally (#1723)

## 1.215.7 - 2025-02-10

## 1.215.6 - 2025-02-06

- fix(flags): set default state values in feature flag hooks (#1719)
- chore: correct type comment (#1721)

## 1.215.5 - 2025-02-06

- chore: small readability refactor to getActiveMatchingSurveys (#1718)

## 1.215.4 - 2025-02-05

- fix(flags): store setOnce properties in locally persisted feature flag props (#1716)
- chore: better reset comment (#1717)

## 1.215.3 - 2025-02-04

- refactor: Simplify `Posthog.init()` signature (#1712)

## 1.215.2 - 2025-02-03

- fix: checking status is too blunt for paused status (#1713)

## 1.215.1 - 2025-01-31

- chore: export some types (#1710)

## 1.215.0 - 2025-01-31

- feat: allow configuring request queue interval (#1708)

## 1.214.1 - 2025-01-31

- fix: never send when not sampled (#1706)
- chore: silence survey logging (#1707)

## 1.214.0 - 2025-01-30

- chore: add device types check (#1698)

## 1.213.0 - 2025-01-30

- feat: deprecate `featureFlags.override` in favor of `featureFlags.overrideFeatureFlags`, a new function that supports overriding flags and flag payloads (#1697)
- chore: snapshot types that we want to not accidentally deprecate or remove (#1705)

## 1.212.1 - 2025-01-29

- docs: Add missing types (#1703)

## 1.212.0 - 2025-01-29

- feat: sampling that can be shared (#1700)

## 1.211.4 - 2025-01-29

- feat: Add new rule to guarantee events are tracked as passive (#1689)

## 1.211.3 - 2025-01-29

- docs: Add documentation to all of our init options (#1681)
- chore: add survey files codeowners (#1696)

## 1.211.2 - 2025-01-28

- fix: survey URL targeting should re-evaluate after the URL changes (#1695)

## 1.211.1 - 2025-01-28

- revert: "chore: upgrade rrweb to alpha.18" (#1659)
- chore: codeowners for recorder file (#1693)

## 1.211.0 - 2025-01-27

- refactor: Remove/deprecate/rename old options (#1694)

## 1.210.2 - 2025-01-24

- fix: rrweb patch fix take 2 (#1691)

## 1.210.1 - 2025-01-24

- fix: bad rrweb patch (#1690)

## 1.210.0 - 2025-01-24

## 1.209.4 - 2025-01-24

- feat: Annotate our `scroll` events as `passive` (#1684)
- fix: Exclude more domains from cross subdomain tracking by default (#1680)

## 1.209.3 - 2025-01-24

- fix: Fix hitting call stack limit when deep comparing circular objects (#1688)

## 1.209.2 - 2025-01-24

- fix: Implement `isDeepEqual` manually (#1686)

## 1.209.1 - 2025-01-24

- fix: angular detection can be less blunt (#1687)
- fix: Fix CI check name (#1673)

## 1.209.0 - 2025-01-23

- feat: Enhance PostHogProvider to prevent double initialization on `React.StrictMode` (#1676)

## 1.208.1 - 2025-01-23

- fix: correctly cache split css (#1682)

## 1.208.0 - 2025-01-23

## 1.207.9 - 2025-01-23

- fix: silence noisy surveys logging (#1679)

## 1.207.8 - 2025-01-22

- fix: missing href on link (#1678)

## 1.207.7 - 2025-01-22

- fix: cache nested loops (#1677)

## 1.207.6 - 2025-01-22

- chore: better logging for surveys loaders (#1663)

## 1.207.5 - 2025-01-22

- fix: set last reset date as event super property (#1671)

## 1.207.4 - 2025-01-22

- fix: sentry integration fields (#1669)

## 1.207.3 - 2025-01-22

- fix: patch for css parsing performance (#1670)

## 1.207.2 - 2025-01-21

- fix(): prevent person processing if /decide fails to fetch remote config (#1658)

## 1.207.1 - 2025-01-21

- fix: expose getNextSurveyStep to use in posthog (#1661)
- chore: upgrade rrweb to alpha.18 (#1592)

## 1.207.0 - 2025-01-16

- chore: deduplicate subsequent identify calls (#1649)
- feat: Add the ability to mask some PII-containing URL parameters (#1654)
- chore: Remove '$web_experiment_applied' event (#1653)
- chore: Update pull_request_template.md (#1651)

## 1.206.1 - 2025-01-14

- fix: survey previews should never have the submit button disabled (#1650)

## 1.206.0 - 2025-01-14

- feat: add irclid and \_kx as campaign parameters (#1648)
- chore: Rename cklsh constants to cookieless (#1647)

## 1.205.1 - 2025-01-13

- feat: custom webfont selection on surveys (#1643)
- chore(ci): final move from cypress to playwright (#1646)
- feat: add Better Uptime string to blocked UA (#1644)

## 1.205.0 - 2025-01-07

- feat: Add a onPreviewSubmit callback to preview surveys (#1641)

## 1.204.0 - 2025-01-06

- feat: Deprecate `sanitize_properties` (#1632)
- test(ci): move more of the browser tests to playwright (#1638)

## 1.203.3 - 2025-01-03

- feat: Add pageview and prev pageview tracking (#1634)
- fix: safer toolbar function (#1637)
- chore: playwright tests (#1631)

## 1.203.2 - 2024-12-27

- Adds option for nonce support (#1630)

## 1.203.1 - 2024-12-20

- fix: recordings that are paused for their whole duration (#1626)
- feat: custom event with remote config (#1628)

## 1.203.0 - 2024-12-20

- chore: add feature name prop to event (#1624)
- fix: payload host deny list (#1627)
- chore: build against lowest and current version of TS (#1625)
- chore: fix changelog after automation error (#1623)

## 1.202.5 - 2024-12-19

- chore: lint a file that needs it (#1622)

## 1.202.4 - 2024-12-19

- fix: do not even send heatmap with no x or y (#1621)
- fix: type error accessing null object and added test case (#1620)
- chore: Small tweaks to make fetch default (#1610)
- chore: remove circular dependencies (#1618)

## 1.202.3 - 2024-12-18

> NB an error meant this version was never published to NPM

## 1.202.2 - 2024-12-17

- fix: specify transport in fewer places to let config control (#1614)
- chore: update rollup, bc y not (#1615)

## 1.202.1 - 2024-12-17

- feat: Use token scoped remote config (#1611)

## 1.202.0 - 2024-12-17

- fix: Change default transport to fetch (#1612)

## 1.201.1 - 2024-12-17

- fix: Load RemoteConfig by default but don't use it (#1607)
- chore: add websockets example to nextjs playground (#1605)

## 1.201.0 - 2024-12-16

- fix: rotate session id proactively (#1512)

## 1.200.2 - 2024-12-16

- feat(web-analytics): Add flag to send server hash instead of distinct id (#1490)

## 1.200.1 - 2024-12-13

- fix: Make legacy property sturdier (#1602)

## 1.200.0 - 2024-12-13

- fix: Refactor decide loading (#1596)

## 1.199.0 - 2024-12-12

- chore(flags): Add new debugging property `$used_bootstrap_value`, `$feature_flag_bootstrapped_response` and `$feature_flag_bootstrapped_payload` to `$feature_flag_called` event (#1567)

## 1.198.0 - 2024-12-12

- feat: Allow users to customize `fetch` behavior (#1599)

## 1.197.0 - 2024-12-12

- feat: send snapshot library (#1587)

## 1.196.1 - 2024-12-12

- feat: Don't create person profile when setting properties for flags (#1586)

## 1.196.0 - 2024-12-12

- feat: include attribution with all web vitals (#1594)

## 1.195.0 - 2024-12-10

- Reduce type (#1590)

## 1.194.6 - 2024-12-09

- feat: Load site functions via RemoteConfig (#1580)

## 1.194.5 - 2024-12-06

- feat: Added better sub logging utils (#1581)

## 1.194.4 - 2024-12-05

- feat: RemoteConfig loader (#1577)

## 1.194.3 - 2024-12-03

- fix: parse Chrome instead of Android as browser (#1575)

## 1.194.2 - 2024-12-02

- fix: use previous site-app variables (#1574)

## 1.194.1 - 2024-11-30

- fix: Don't crash on bigints (#1573)
- feat: Add customization to print events drop them (#1572)

## 1.194.0 - 2024-11-29

- feat: add $recording_status property (#1571)

## 1.193.1 - 2024-11-28

- fix: zone detection (#1570)

## 1.193.0 - 2024-11-28

- feat: allow decide to provide script name for recorder (#1509)

## 1.192.1 - 2024-11-28

## 1.192.0 - 2024-11-28

- feat: Start tracking timezone offset and language prefix (#1568)

## 1.191.0 - 2024-11-28

- feat: different default and max idle period (#1558)

## 1.190.2 - 2024-11-27

- fix: patch to angular detection in rrweb (#1566)
- chore: fix changelog (#1564)

## 1.190.1 - 2024-11-27

- fix: catch errors detecting dialog state when recording (#1562)

## 1.190.0 - 2024-11-27

- feat: Add initial person info to cookie when using localPlusCookieStore (#1559)

## 1.189.1 - 2024-11-27

- feat: hog site functions (#1546)

## 1.189.0 - 2024-11-26

- feat: Add better npm import, and script entrypoint for customizations (#1550)

## 1.188.1 - 2024-11-26

- fix: safari support requires we don't use (#1553)
- fix: endless capturing /s/ (#1551)
- chore: make platform more specific (#1549)

## 1.188.0 - 2024-11-22

- fix(surveys): Process feature_flag_keys on Survey object (#1548)
- chore: sentry integration fixes (#1544)

## 1.187.2 - 2024-11-20

- fix: improve ES6 bundling (#1542)

## 1.187.1 - 2024-11-19

- fix: patch angular wrap detection in rrweb (#1543)

## 1.187.0 - 2024-11-19

- feat: allow config of before_send function to edit or reject events (#1515)
- chore: timeout test cafe jobs (#1540)
- chore: specify an explicit browserslist version (#1539)

## 1.186.4 - 2024-11-19

- chore: always transform exponentiation (#1537)
- chore: very small change to IE11 bundling (#1536)

## 1.186.3 - 2024-11-18

- fix: refactor native mutation observer implementation (#1535)
- chore: update dependency versions (#1534)
- chore: remove custom exceptions endpoint (#1513)

## 1.186.2 - 2024-11-18

- fix: angular change detection mutation observer (#1531)
- chore: Added CSP headers to next app for testing what we document (#1528)

## 1.186.1 - 2024-11-15

- fix: XHR req method capture (#1527)

## 1.186.0 - 2024-11-15

- feat: allow triggering sessions when events occur (#1523)

## 1.185.0 - 2024-11-15

- feat: Add customization to add all person profile properties as setPersonPropertiesForFlags (#1517)

## 1.184.2 - 2024-11-13

- fix(flags): support multiple children prop in PostHogFeature (#1516)
- fix: Don't use session storage in memory mode (#1521)

## 1.184.1 - 2024-11-12

- chore: add type to Sentry exception (#1520)

## 1.184.0 - 2024-11-12

- feat: deadclicks in heatmaps (#1510)

## 1.183.0 - 2024-11-12

- feat: add recording url blocklist (#1500)

## 1.182.0 - 2024-11-11

- chore: upgrade rrweb to alpha.17 (#1489)

## 1.181.0 - 2024-11-05

- chore: add stack type (#1511)

## 1.180.1 - 2024-11-01

- fix: dead click fixes from watching in prod (#1508)

## 1.180.0 - 2024-10-31

- feat: allow mutation rate limiter configuration (#1506)

## 1.179.0 - 2024-10-31

- feat: dead click detection (#1463)
- chore: refactor towards dead clicks autocapture (#1505)

## 1.178.0 - 2024-10-30

- feat: Add timezone to events (#1504)
- chore: update README to include missing steps for running local nextjs playground (#1455)

## 1.177.0 - 2024-10-28

- feat: Only set missing campaign params to null if there is at least one non-null (#1493)

## 1.176.1 - 2024-10-28

- fix: reduce keep alive threshold (#1501)
- fix: empty query param when calling external dependency toolbar.js (#1456)
- fix: careful now (#1497)

## 1.176.0 - 2024-10-24

- fix(surveys): Reset Survey storage after posthog.reset is called (#1494)

## 1.175.1 - 2024-10-24

- chore: set platform on stack frame (#1495)

## 1.175.0 - 2024-10-24

- fix: allow canvas local config (#1496)

## 1.174.4 - 2024-10-24

- fix: expose the last activity timestamp in session id check result (#1491)

## 1.174.3 - 2024-10-22

- chore: upgrade rrweb to alpha.16 (#1276)
- chore: test that autocapture allowlists are unioned (#1476)

## 1.174.2 - 2024-10-18

- fix: no need to swallow import errors (#1486)

## 1.174.1 - 2024-10-18

- fix: do not capture entire elements in web vitals (#1483)

## 1.174.0 - 2024-10-17

- Make entire cancel button area clickable (#1473)
- feat: swap the default to identified_only (#1468)

## 1.173.0 - 2024-10-17

- feat(web-analytics): Store nulls for unset campaign params (#1482)

## 1.172.1 - 2024-10-17

- chore: add crossOrigin='anonymous' to snippet script (#1481)

## 1.172.0 - 2024-10-17

- chore: build an es5 bundle and move main to es6 (#1480)

## 1.171.0 - 2024-10-17

- feat: start session recording on url trigger (#1451)
- chore: babel targets in rollup config (#1479)

## 1.170.1 - 2024-10-16

- feat: add stack to stacktraceless "exceptions" (#1472)

## 1.170.0 - 2024-10-16

- fix: web vitals delayed capture (#1474)

## 1.169.1 - 2024-10-16

- chore: skip if Array.from is missing (#1475)

## 1.169.0 - 2024-10-15

- feat: report reason for recording start (#1452)
- chore: improve exception autocapture (#1466)

## 1.168.0 - 2024-10-15

- fix(errors): Better define schema, align with python (#1460)
- chore: refactor some cypress setup (#1467)

## 1.167.1 - 2024-10-14

- fix: sanitize set_once properties (#1462)

## 1.167.0 - 2024-10-08

- feat(web experiments): Emit web_experiment_applied event and do not render experiments for bots (#1443)

## 1.166.2 - 2024-10-07

- fix: Remove posthog error capture from replay (#1454)

## 1.166.1 - 2024-10-01

- fix: skip addition of `src` attribute for HLS videos (#1446)

## 1.166.0 - 2024-10-01

- feat: default replay partial compression on (#1445)
- chore: Add test for reset() and anonymous users (#1444)

## 1.165.1 - 2024-09-30

- fix: no custom events when idle (#1438)
- chore: downgrade jest types (#1442)

## 1.165.0 - 2024-09-25

- feat: compress replay data (#1436)

## 1.164.3 - 2024-09-24

- fix: it's just rude to assign to date now (#1435)

## 1.164.2 - 2024-09-24

- fix: get computed style error (#1433)
- fix: changelog (#1431)

## 1.164.1 - 2024-09-23

- chore: build when publishing (#1430)
- feat: Bundle option without any external scripts (#1413)

## 1.163.1 - 2024-09-23

- fix: session idle timestamp correction (#1428)

## 1.163.0 - 2024-09-20

- feat: type safe posthog extensions (#1407)

## 1.162.0 - 2024-09-19

- fix(surveys): 7-point likert scale didn't work with branching logic (#1424)

## 1.161.6 - 2024-09-18

- fix: when capturing without performance entry we can capture manual initiator type (#1422)
- chore: auto publish alpha versions (#1414)
- chore: move test file into **tests** (#1418)

## 1.161.5 - 2024-09-16

- fix: teardown and restart recording on session id change (#1411)

## 1.161.4 - 2024-09-16

- fix: no keep alive for large payloads (#1416)
- feat(experiments): Apply no-code experiments to the webpage. (#1409)

## 1.161.3 - 2024-09-10

- fix: manage capture pageview hook lifecycle (#1408)

## 1.161.2 - 2024-09-09

- fix: some clients need web vitals directly on window (#1406)

## 1.161.1 - 2024-09-09

- fix: warn on unavailable lazy load not throw (#1400)

## 1.161.0 - 2024-09-09

- feat: web vitals 3000 (#1401)

## 1.160.3 - 2024-09-03

- fix: captured network requests must always have name property (#1398)

## 1.160.2 - 2024-09-03

- fix: report requests even without timing (#1386)

## 1.160.1 - 2024-09-02

- fix: flushing the buffer for debug signal while idle extends session activity (#1396)
- fix: network capture tests should fail if we exhaust the body (#1395)
- chore: clarify that tests are exercising our fetch wrapper (#1393)

## 1.160.0 - 2024-08-29

- feat: manually capture errors (#1374)

## 1.159.0 - 2024-08-29

- fix: capture a $pageview event on opting in (#1372)

## 1.158.3 - 2024-08-28

- fix(errors): Build endpoint for sentry integration & exception observer correctly (#1390)

## 1.158.2 - 2024-08-27

- chore: skip rate limiting of snapshot events (#1383)
- chore: Remove retries for testcafe tests but increase timeout. Wait for lag in parallel (#1380)
- feat: default api host to new ingestion domain (#1370)

## 1.158.1 - 2024-08-26

- fix: event listeners should obey start and stop (#1379)

## 1.158.0 - 2024-08-26

- fix(segment): Posthog can identify after segment identifies a user, not just during bootstrap. (#1373)
- fix: Revert cypress back to 13.6.3 (#1384)

## 1.157.2 - 2024-08-20

- feat: Use NavigatorUAData and navigator.webdriver to improve bot detection (#1359)
- chore: Move chrome tests off of browserstack, add firefox (#1369)

## 1.157.1 - 2024-08-20

- Revert "fix: pass original fetch args along (#1351)" (#1371)

## 1.157.0 - 2024-08-19

- feat: allow overriding linked flag (#1368)

## 1.156.1 - 2024-08-19

- fix: Move @types/web to dev dependencies (#1367)

## 1.156.0 - 2024-08-19

- fix: pass original fetch args along (#1351)

## 1.155.6 - 2024-08-19

- fix: only add to window when it exists (#1362)

## 1.155.5 - 2024-08-19

- fix: endpoint for is already called inside loadscript (#1365)
- chore: Run ts on test files (#1358)

## 1.155.4 - 2024-08-14

- fix: Expose version (#1357)

## 1.155.3 - 2024-08-14

- feat: default to gzip compression instead of base64 (#1355)

## 1.155.2 - 2024-08-13

- remove x-posthog-token header (#1354)

## 1.155.1 - 2024-08-13

- feat: Added token to headers (#1347)

## 1.155.0 - 2024-08-09

- feat: Add prev pageview duration (#1348)

## 1.154.6 - 2024-08-09

- chore: make password capture more explicit (#1345)

## 1.154.5 - 2024-08-06

- fix(surveys): style the link button with black text (#1343)

## 1.154.4 - 2024-08-05

- feat: Remove storage logging and add reset logging (#1342)

## 1.154.3 - 2024-08-05

- feat(surveys): added a customizable submit button text color (#1339)
- fix(surveys): textarea border box was being set in the preview but not in the surveys rendered on user websites (#1340)

## 1.154.2 - 2024-08-02

- Add instructions for cross subdomain development (#1336)

## 1.154.1 - 2024-08-01

- fix(surveys): fix textarea, and make it easier to query the survey question description in the DOM (#1337)
- feat: Add debug logging for the initial props that posthog was started with (#1335)

## 1.154.0 - 2024-07-31

- feat(flags): give users the ability to suppress override warning logs, if desired (#1328)

## 1.153.0 - 2024-07-31

- chore: mask password by default (#1334)

## 1.152.1 - 2024-07-31

- feat: Add debug messages around storage (#1333)

## 1.152.0 - 2024-07-31

- feat: add renderSurvey option (#1324)

## 1.151.2 - 2024-07-31

- feat: Add debug logic for set_config (#1330)

## 1.151.1 - 2024-07-31

- fix(surveys): Center the X (#1329)

## 1.151.0 - 2024-07-30

- Accept eventPayload in onEvent handler (#1331)

## 1.150.1 - 2024-07-29

- fix: Array.from override (#1322)
- chore: finally remove given (#1321)

## 1.150.0 - 2024-07-25

- feat(surveys): add support for a 7 point likert scale (#1319)

## 1.149.2 - 2024-07-24

- feat: add debug startup log message (#1318)

## 1.149.1 - 2024-07-24

- fix: web vitals ignored error on init (#1317)
- chore: fix the rollup bundle visualiser output (#1315)

## 1.149.0 - 2024-07-23

- fix: Fix the referrer changing mid-session (#1314)

## 1.148.2 - 2024-07-22

- fix: don't load preact until you have to (#1311)
- chore: one less posthog mock and two fewer given tests (#1312)

## 1.148.1 - 2024-07-22

- fix: ignore ridonculously large web vitals values (#1309)
- chore: move test file (#1306)

## 1.148.0 - 2024-07-16

- feat: split large replay buffers before sending (#1305)

## 1.147.0 - 2024-07-12

- feat: add url_ignorelist for autocapture config (#1302)

## 1.146.3 - 2024-07-12

- feat: add new google crawler (#1300)
- chore: add a test (#1299)

## 1.146.2 - 2024-07-11

- fix: warn when on xhr error used (#1298)

## 1.146.1 - 2024-07-11

- fix: add web vitals to array full (#1297)
- feat(Surveys): Activate surveys based on actions (#1295)
- feat(Surveys): Add ActionMatcher to match CaptureResult to any known actions (#1294)

## 1.146.0 - 2024-07-10

- feat: move heatmaps to their own event (#1287)

## 1.145.1 - 2024-07-10

- fix: capture network recording type (#1296)
- feat(surveys): added close button text customization feature (#1288)
- chore: fix error tests listener registration (#1291)

## 1.145.0 - 2024-07-08

- feat: send errors one way (#1289)
- chore: missing changelog entry (#1290)

## 1.144.2 - 2024-07-05

- fix(surveys): polishing the popup survey UI (#1279)
- add rdt_cid as a campaign parameter (#1286)

## 1.144.1 - 2024-07-04

- fix: only take scheduled full snapshots (#1285)

## 1.144.0 - 2024-07-03

- feat: add payload host denylist (#1282)

## 1.143.0 - 2024-07-02

- feat(survey): Allow events to repeatedly activate surveys (#1273)

## 1.142.1 - 2024-06-28

- feat: warn when distinct id invalid for replay (#1277)

## 1.142.0 - 2024-06-28

- feat: Improved various bundles (#1265)

## 1.141.4 - 2024-06-26

- fix: use includes over contains (#1275)
- chore: add browsertack build name (#1271)

## 1.141.3 - 2024-06-25

- fix: dropped styles on route transition (#1272)

## 1.141.2 - 2024-06-25

- feat: add lazily loaded web vitals collection (#1203)

## 1.141.1 - 2024-06-25

- fix: exception autocapture (#1261)

## 1.141.0 - 2024-06-24

- feat(surveys): add configurable delay to popup surveys (#1228)
- chore: update pnpm action setup worfklow version (#1268)

## 1.140.1 - 2024-06-21

- fix: unwind recent changes things seem less stable (#1267)

## 1.140.0 - 2024-06-21

- feat(web-analytics): Add property for autocapture link click (#1259)
- chore: add sanitization test to heatmaps tests (#1256)

## 1.139.8 - 2024-06-21

- fix(surveys branching): rename confirmation_message -> end (#1257)

## 1.139.7 - 2024-06-21

- fix(surveys): fix missing confirmation message state (#1263)

## 1.139.6 - 2024-06-20

- fix(surveys): handle missing getNextSurveyStep (#1260)

## 1.139.5 - 2024-06-20

- fix: Allow no capture of $opt_in event (#1250)

## 1.139.4 - 2024-06-20

- fix: no scheduled snapshots while idle (#1254)
- feat: Allow bootstrapping session id (#1251)

## 1.139.3 - 2024-06-18

- feat(surveys): add branching logic (#1247)

## 1.139.2 - 2024-06-14

- fix: only wrap once when patching (#1245)
- chore: add clarifying test (#1246)
- feat: allow not operators in survey url targeting (#1219)

## 1.139.1 - 2024-06-12

- fix: less strict idle event dropping (#1241)
- chore: add inlineStylesheet prop (#1237)

## 1.139.0 - 2024-06-10

- feat(personless-events): set_once more initial properties accurately when a person is created (#1236)

## 1.138.3 - 2024-06-10

- fix: circular refs shouldn't explode capture (#1230)

## 1.138.2 - 2024-06-10

- feat: Updated v8 sentry integration (#1224)

## 1.138.1 - 2024-06-07

- feat: wrap fetch and add tracing headers (#1186)
- feat(survey): Support identifying iterations of a repeatable survey (#1200)

## 1.138.0 - 2024-06-06

- feat(surveys): `posthog-js` changes to support valid HTML question rendering (#1206)

## 1.137.0 - 2024-06-05

- chore: Bump version to 1.137.0 (#1227)
- feat(survey): Event based survey: Show survey popup based on custom event (#1213)

## 1.137.0 - 2024-06-05

- feat(survey): Event based survey: Show survey popup based on custom event #1213

## 1.136.8 - 2024-06-05

- fix: flush on idle (#1225)

## 1.136.7 - 2024-06-04

- fix: no full snapshot while idle (#1222)

## 1.136.6 - 2024-06-04

- chore(surveys): refactor survey popup (vol. 1) (#1214)

## 1.136.5 - 2024-06-03

- feat: add an explicit in-memory buffer (#1217)

## 1.136.4 - 2024-06-03

- fix: do not start recording buffer without id (#1215)

## 1.136.3 - 2024-06-03

- fix: heatmaps with segment integration (#1218)

## 1.136.2 - 2024-05-30

- fix: reference canvas not client (#1212)
- fix: Add auto approver for JS prs (#1209)

## 1.136.1 - 2024-05-29

- fix: fallback size when resizing (#1208)

## 1.136.0 - 2024-05-28

- feat: Refactor GDPR stuff into a more readable consent class (#1176)

## 1.135.2 - 2024-05-24

- feat: Add tests and fix regex for some obscure android browsers (#1196)

## 1.135.1 - 2024-05-24

- fix: Add missing retry info and test (#1202)
- fix: Pass `retriesPerformedSoFar` to keep count of retries (#1201)

## 1.135.0 - 2024-05-23

## 1.134.0 - 2024-05-23

- fix(survey): Retain question index if questions are shuffled (#1198)

## 1.133.0 - 2024-05-22

## 1.132.3 - 2024-05-22

- feat(survey): support internal_targeting_flag to show/hide survey popup (#1181)

## 1.132.2 - 2024-05-22

- feat(web-analytics): Add function for explictly enabling person processing (#1191)

## 1.132.1 - 2024-05-22

- fix: redact not hide headers (#1190)

## 1.132.0 - 2024-05-13

- chore: Bump release to 1.131.5 (#1183)
- fix issue with shuffling questions on every render (#1182)
- feat(survey): Randomize questions & choices in surveys (#1177)

## 1.131.5 - 2024-05-10

- feat: Support shuffling questions within a survey and options within a question (#1177)

## 1.131.4 - 2024-05-10

- fix: Update ui_host if using old app one (#1179)

## 1.131.3 - 2024-05-08

- feat: Added global state check for toolbar (#1173)
- fix: Retriable queued requests (#1171)

## 1.131.2 - 2024-05-08

- fix: remove transport method that doesn't work (#1167)

## 1.131.1 - 2024-05-08

- feat: Refactor request to make sure we only use available transports (#1166)
- fix: don't modify history state when loading toolbar (#1162)
- feat(surveys): add Vite devserver (#1164)

## 1.131.0 - 2024-05-07

- feat: Allow sending automatic pageleave with manual pageview (#1165)
- chore: Add script to deprecate old versions (#1161)

## 1.130.2 - 2024-05-02

- feat: Add rate limit info to events (#1160)
- chore: logging on start (#1158)

## 1.130.1 - 2024-04-29

- fix(surveys): use correct render method (#1157)

## 1.130.0 - 2024-04-26

- feat: Move heatmaps out of preview (#1156)

## 1.129.0 - 2024-04-24

- feat: Remotely enable heatmaps via decide (#1154)

## 1.128.5 - 2024-04-24

- chore: Fix duplicate string (#1153)
- chore: Update nextjs project to have more realistic controls (#1151)

## 1.128.4 - 2024-04-24

- fix: Don't track heatmaps of toolbar (#1152)

## 1.128.3 - 2024-04-22

- chore: upgrade rrweb to alpha-13 (#1149)

## 1.128.2 - 2024-04-22

- feat: add deepscan agent (#1145)

## 1.128.1 - 2024-04-18

- fix: Remove underscores from all functions (#1140)

## 1.128.0 - 2024-04-18

- feat: Heatmaps instrumentation (#1131)

## 1.127.0 - 2024-04-18

- feat: Added client side capture rate limiting (#1051)
- chore: add a test (#1144)

## 1.126.0 - 2024-04-17

- fix: Reacting to config changes (#1138)

## 1.125.0 - 2024-04-16

- Rename $process_person to $process_person_profile (#1143)

## 1.124.0 - 2024-04-16

- Update docs on versioning (#1142)
- feat: Update support for segment analytics (#1119)

## 1.123.1 - 2024-04-16

- feat: Update support for segment analytics (#1119)

## 1.123.0 - 2024-04-16

- feat: Rename process_person config option to person_profiles (#1141)
- feat: readonly event emitter (#1136)
- fix: Allow capturing `aria-label` attribute on sensitive elements (#1118)
- chore: Autocapture refactor (#1126)
- chore: patch to fix broken worker (#1134)
- fix: continue recording after reset (#1135)
- fix: sampling typescript error (#1129)
- chore: no only tests are allowed (#1128)

## 1.122.0 - 2024-04-15

- feat: readonly event emitter (#1136)
- fix: Allow capturing `aria-label` attribute on sensitive elements (#1118)

## 1.121.4 - 2024-04-15

- chore: Autocapture refactor (#1126)

## 1.121.3 - 2024-04-15

- chore: patch to fix broken worker (#1134)

## 1.121.2 - 2024-04-12

- fix: continue recording after reset (#1135)

## 1.121.1 - 2024-04-10

- fix: sampling typescript error (#1129)
- chore: no only tests are allowed (#1128)

## 1.121.0 - 2024-04-10

- feat(surveys): Add disable config option (#1123)
- feat: Person Processing 3: Handle $initial props across sessions, send $initial props with all person processing events, remove \_\_preview (#1127)

## 1.120.5 - 2024-04-10

- fix: missing parentNode protection (#1125)

## 1.120.4 - 2024-04-09

- feat: Person processing 2 - handle group and setPersonProperties (#1124)

## 1.120.3 - 2024-04-09

- fix: typing of maskTextFn (#1122)

## 1.120.2 - 2024-04-08

- Fix to include project in urls (#1098)

## 1.120.1 - 2024-04-08

- chore: Add workflow to update the posthog.com repo with new posthog-js versions (#1120)

## 1.120.0 - 2024-04-08

- feat: Add person processing mode preview (#1109)

## 1.119.2 - 2024-04-08

- chore: upgrade rrweb to 2.0.0-alpha.12 (#1115)

## 1.119.1 - 2024-04-08

- fix: Default api host to us.i.posthog.com (#1087)

## 1.119.0 - 2024-04-08

- feat: allow override sampling (#1105)

## 1.118.1 - 2024-04-05

- Fix nextjs playground version of posthog-js (#1117)
- Fix $is_identified (#1116)

## 1.118.0 - 2024-04-04

- feat: capture more sentry levels (#1104)

## 1.117.2 - 2024-04-03

- feat: measure identified events (#1114)

## 1.117.1 - 2024-04-03

- fix: block bytespider bot (#1113)
- fix: remove alpha comments from groups (#1111)

## 1.117.0 - 2024-04-03

- feat: Add \_\_posthog_debug query string (#1108)

## 1.116.7 - 2024-04-03

- fix(decide): Respect disable_compression for flags (#1102)

## 1.116.6 - 2024-03-25

- fix: Reloading toolbar after closing (#1095)

## 1.116.5 - 2024-03-23

- fix: posthog init should reject invalid config in TypeScript (#1097)

## 1.116.4 - 2024-03-22

- fix: custom event on sampling decision (#1094)
- feat: signal we have wrapped fetch (#1083)

## 1.116.3 - 2024-03-20

- fix: Return this if already loaded (#1092)

## 1.116.2 - 2024-03-18

- feat: add property so we can check if a client is using a proxy (#1084)

## 1.116.1 - 2024-03-18

- chore: Remove v2 rrweb checks (#1080)

## 1.116.0 - 2024-03-15

- fix: allow payload scrubbing override (#1085)

## 1.115.2 - 2024-03-15

- fix: canvas recording patches (#1082)
- chore: remove cypress log noise (#1086)

## 1.115.1 - 2024-03-15

- chore: remove v1 rrweb loading (#1078)

## 1.115.0 - 2024-03-14

- feat: track recording URL without pageview capture (#1076)
- fix: return typing of global functions (#1081)

## 1.114.2 - 2024-03-12

- fix: patch rrweb zero width canvas bug (#1075)

## 1.114.1 - 2024-03-12

- fix: Disabled compression and application json (#1074)

## 1.114.0 - 2024-03-12

- feat: report browser visibility state in replay (#1071)
- fix: typo in deny list (#1073)
- fix(posthog-js): manually bump patch (#1072)

## 1.113.4 - 2024-03-12

- fix(posthog-js): manually bump patch (#1072)
- fix: no empty requests (#1063)

## 1.113.2 - 2024-03-11

- fix: Send beacon request encoding (#1068)

## 1.113.1 - 2024-03-11

- fix: clarify redaction message (#1069)

## 1.113.0 - 2024-03-11

- feat: scrub payloads with forbidden words (#1059)
- chore: remove unused path (#1066)

## 1.112.1 - 2024-03-11

- Fix compression (#1062)

## 1.112.0 - 2024-03-08

- feat: Refactor request logic (#1055)
- feat: Add more ad ids (#1057)

## 1.111.3 - 2024-03-07

- chore: Rework SDK initialisation (#1023)

## 1.111.2 - 2024-03-06

- feat: Ensure ingestion domains follow the same logic. (#1049)

## 1.111.1 - 2024-03-06

- chore: Removed jsc callbacks (#1052)
- fix: posthog path to ignore (#1054)
- chore: add some privacy examples to the copy autocapture demo (#1053)

## 1.111.0 - 2024-03-05

- feat: copy and cut autocapture (#1047)
- fix: timezones are fun (#1050)

## 1.110.0 - 2024-02-28

- feat: allow linked flag variants to control recording (#1040)
- feat: reecord when timestamp is overriden by caller (#1033)
- chore: deprecate property_blacklist in favor of property_denylist (#1044)

## 1.109.0 - 2024-02-27

- feat: improve user agent detection (#1038)

## 1.108.4 - 2024-02-26

- Fix (#1042)

## 1.108.3 - 2024-02-23

- feat: Rollout new ingestion endpoints (#1032)

## 1.108.2 - 2024-02-22

- fix: Path for site apps (#1037)

## 1.108.1 - 2024-02-22

- fix(surveys): fix emoji scale (#1036)

## 1.108.0 - 2024-02-20

- fix(surveys): Render feedback preview (#1030)

## 1.107.0 - 2024-02-20

- feat: Allow changing persistence (#1025)

## 1.106.3 - 2024-02-19

- fix(surveys): survey popover improvements (#1029)

## 1.106.2 - 2024-02-19

- fix: protect against parent is not element (#1027)

## 1.106.1 - 2024-02-19

- fix: body capture handling (#1026)
- ci: Use GITHUB_OUTPUT envvar instead of set-output command (#958)

## 1.106.0 - 2024-02-15

- feat(surveys): preact surveys components (#964)

## 1.105.9 - 2024-02-14

- fix: empty token should be invalid (#1022)

## 1.105.8 - 2024-02-13

- feat: Simplify to just -api and -assets (#1018)
- fix: for want of a v the war was lost (#1017)

## 1.105.7 - 2024-02-11

- fix: allow custom events when idle (#1013)
- chore: no need to account for performance raw (#1012)
- chore: add test case for ahrefs bot (#1011)
- chore: really really write changelog to release (#1008)

## 1.105.6 - 2024-02-08

- feat: save posthog config at start of session recording (#1005)
- chore: test stopping and starting (#1009)

## 1.105.5 - 2024-02-08

- feat: account for persistence for canvas recording (#1006)
- chore: improve template to account for backwards compatibility (#1007)

## 1.105.4 - 2024-02-07

- feat: Add dynamic routing of ingestion endpoints (#986)
- Update CHANGELOG.md (#1004)

## 1.105.3 - 2024-02-07

identical to 1.105.1 - bug in CI scripts

## 1.105.2 - 2024-02-07

identical to 1.105.1 - bug in CI scripts

## 1.105.1 - 2024-02-07

- fix: autocapture allowlist should consider the tree (#1000)
- chore: move posthog test instance helper (#999)
- chore: nit pick log message (#997)
- chore: copy most recent changelog entry when creating a release (#995)

## 1.105.0 - 2024-02-06

- fix: Add warning and conversion for number distinct_id (#993)
- fix: Remove `baseUrl` from TypeScript compiler options (#996)

## 1.104.4 - 2024-02-02

- fix: very defensive body redaction (#988)
- fix: less eager timeout (#989)

## 1.104.3 - 2024-02-01

- feat: Fetch without window (#985)

## 1.104.2 - 2024-01-31

- fix: no throwing when reading the body (#984)

## 1.104.1 - 2024-01-31

- chore: make rate limiter error less scary (#983)

## 1.104.0 - 2024-01-31

- feat: Fetch support (#898)
- chore: Swap to main (#979)

## 1.103.2 - 2024-01-31

- fix: safer body processing (#980)

## 1.103.1 - 2024-01-28

- feat: safer rrweb events and regular full snapshots (#973)
- chore: update rollup (#974)
- chore: re-enable bundle checker now main and branches both use pnpm (#972)

## 1.103.0 - 2024-01-26

- feat: pnpm patch rrweb (#971)
- chore: convert to pnpm (#970)

## 1.102.1 - 2024-01-25

- chore: add debug logging for session id/recording (#969)

## 1.102.0 - 2024-01-24

- feat: send custom event when network status changes (#965)
- fix: integration test opting out (#959)

## 1.101.0 - 2024-01-22

- feat: canvas recording support (#946)
- refactor(surveys): Use Preact instead of vanilla JS (#963)

## 1.100.0 - 2024-01-15

- Enable scroll stats by default (#962)

## 1.99.0 - 2024-01-15

- feat: Support custom scroll selector (#961)

## 1.98.2 - 2024-01-11

- fix: Don't allow us.posthog.com to be used (#957)

## 1.98.1 - 2024-01-11

- fix: set the session id as soon as it changes (#956)
- fix: simplify test setup (#955)

## 1.98.0 - 2024-01-10

- feat: capture session options in a custom event (#954)

## 1.97.1 - 2024-01-09

- fix(surveys): fix feedback widget bugs (#953)

## 1.97.0 - 2024-01-09

- fix: add a comment explaining browser type prop (#952)
- feat: add opt_out_useragent_filter and $browser_type (#949)
- chore(surveys): add basic survey e2e tests (#948)
- Tidying and removing of old value (#941)

## 1.96.1 - 2023-12-15

- Add gas_source to campaign params (#934)
- feat: simplify payload config compared to rrweb proposal (#939)
- feat: remove given from another test file (#940)

## 1.96.0 - 2023-12-14

- make link survey link optional (#938)
- fix: import nuxt composables from #imports (#879)

## 1.95.1 - 2023-12-13

- Remove debug code from survey-utils (#937)

## 1.95.0 - 2023-12-12

- feat(surveys): custom and tab widget (#933)

## 1.94.4 - 2023-12-12

- Add a few more blocked uas (#936)

## 1.94.3 - 2023-12-12

- fix: class string separator (#935)

## 1.94.2 - 2023-12-11

- fix: cache subdomain discovery (#928)
- chore: corrects the changelog (#931)

## 1.94.1 - 2023-12-09

- fix: incorrect localhost handling (#930)

## 1.94.0 - 2023-12-08

- feat: Swap to localstorage+cookie as default (#927)
- fix: sanitize class string more (#925)
- chore: redirect users to the supportModal when implementation errors occur (#921)
- chore: Add comment to remind about updating the plugin-server (#924)
- add wbraid and gbraid to campaignParams (#923)

## 1.93.6 - 2023-12-05

- fix: Sanitize given api_host urls to not have a trailing slash (#920)

## 1.93.5 - 2023-12-05

- fix: handle newlines in classnames (#919)

## 1.93.4 - 2023-12-05

- feat: Show warning if identifying with "distinct_id" (#918)

## 1.93.3 - 2023-11-28

- fix: safer custom event on return from idle (#913)
- Add deprecation notice for disable_cookie (#912)

## 1.93.2 - 2023-11-23

- fix(flags): Make sure we don't override flags when decide is disabled (#911)

## 1.93.1 - 2023-11-23

- feat: send idle markers in session (#909)

## 1.93.0 - 2023-11-22

- feat(surveys): Add open-ended choices for multiple and single choice surveys (#910)

## 1.92.1 - 2023-11-21

- feat: payload capture - move timing into copied plugin (#902)

## 1.92.0 - 2023-11-20

- feat: Create elements chain string as we store it (#823)
- Move blocked UAs to own file (#905)
- chore: deflake a test (#904)
- chore: convert more tests to TS (#903)
- latest cypress action version (#900)

## 1.91.1 - 2023-11-15

- fix(surveys): button text field fix (#899)

## 1.91.0 - 2023-11-15

- fix: Window or document access across the code (#894)

## 1.90.2 - 2023-11-15

- chore: uniquify differently (#897)
- correct CHANGELOG.md (#896)

## 1.90.1 - 2023-11-15

- fix: seek subdomain correctly (#888)
- fix: merge server permissions for payload capture (#892)

## 1.90.0 - 2023-11-15

- fix(surveys): prioritize question button text field and thank you countdown is not automatic (#893)

## 1.89.2 - 2023-11-14

- fix: a little session buffering logic (#890)
- fix: make header comparison case insensitive (#891)
- fix: extend header denylist (#889)

## 1.89.1 - 2023-11-13

- fix(surveys): fix emoji rating scale bug (#887)
- feat: capture network payloads (internal alpha) (#886)
- fix: meaningful recordings integration tests (#885)
- fix(surveys): Send responded property with every type of survey (#883)
- Bump playground next yarn version (#874)
- chore: convert 2 more test files to remove given and switch to TS (#882)
- fix(surveys): whitelabel, input radio grouping, and auto text color bugs (#881)
- fix: session id should start null (#878)
- chore(deps): bump @babel/traverse from 7.11.0 to 7.23.2 (#835)
- chore(deps): bump @babel/traverse from 7.12.12 to 7.23.2 in /react (#836)
- chore(deps): bump next from 13.1.6 to 13.5.0 in /playground/nextjs (#855)

## 1.89.0 - 2023-11-13

- feat: capture network payloads (internal alpha) (#886)
- fix: meaningful recordings integration tests (#885)

## 1.88.4 - 2023-11-09

- fix(surveys): Send responded property with every type of survey (#883)
- Bump playground next yarn version (#874)
- chore: convert 2 more test files to remove given and switch to TS (#882)

## 1.88.3 - 2023-11-08

- fix(surveys): whitelabel, input radio grouping, and auto text color bugs (#881)

## 1.88.2 - 2023-11-08

- fix: session id should start null (#878)
- chore(deps): bump @babel/traverse from 7.11.0 to 7.23.2 (#835)
- chore(deps): bump @babel/traverse from 7.12.12 to 7.23.2 in /react (#836)

## 1.88.1 - 2023-11-02

- chore(deps): bump next from 13.1.6 to 13.5.0 in /playground/nextjs (#855)
- Tweak session prop names (#873)

## 1.88.0 - 2023-11-02

- feat(web-analytics): Add client-side session params (#869)

## 1.87.6 - 2023-10-31

- fix: add tests for browser and browser version detection (#870)

## 1.87.5 - 2023-10-30

- fix: include raw user agent in event properties (#868)

## 1.87.4 - 2023-10-30

- fix: logging pointless error when offline (#866)

## 1.87.3 - 2023-10-30

- feat: retry count in url (#864)

## 1.87.2 - 2023-10-27

- fix(surveys): Publish types in module (#863)

## 1.87.1 - 2023-10-26

- fix(surveys): clearer user property names (#861)

## 1.87.0 - 2023-10-26

- feat(surveys): Make selector targeting work, add user props (#858)

## 1.86.0 - 2023-10-26

- feat: allow backend to specify a custom analytics endpoint (#831)

## 1.85.4 - 2023-10-26

- fix: checkout every X minutes (#860)
- feat: lazily load exception autocapture (#856)

## 1.85.3 - 2023-10-25

- feat: Toolbar loading from state faster (#849)

## 1.85.2 - 2023-10-24

- fix(surveys): cancel listener should be on all questions (#854)
- Fix changelog.md (#853)
- fix: eslint does not fail build (#852)

## 1.85.1 - 2023-10-24

- fix: Disable the string reduction code until we can battle test it more. (#851)

## 1.85.0 - 2023-10-24

- feat: allow sampling based on decide response (#839)

## 1.84.4 - 2023-10-24

- log when browser offline (#850)
- chore: type checking in one place makes bundle smaller (#843)

## 1.84.3 - 2023-10-23

- fix: full snapshot every 10 minutes (#847)
- fix: really fix subdomain check to satisfy codeql (#845)

## 1.84.2 - 2023-10-23

- fix: heroku subdomain check (#842)

## 1.84.1 - 2023-10-19

- fix(surveys): fix multiple choice input unique ID bug (#841)

## 1.84.0 - 2023-10-18

- Fix bot user agent detection (#840)

## 1.83.3 - 2023-10-17

- fix(surveys): add listener to 0th element (#837)

## 1.83.2 - 2023-10-17

- chore: Make ratings start at 0 (#834)

## 1.83.1 - 2023-10-11

- feat: Move all logs everything over to logger (#830)
- Update DOMAIN_MATCH_REGEX (#787)

## 1.83.0 - 2023-10-10

- feat(surveys): Optional survey questions (#826)

## 1.82.3 - 2023-10-06

- fix: Typescript compilation of survey types (#827)

## 1.82.2 - 2023-10-05

- fix(surveys): open text value bug (#825)

## 1.82.1 - 2023-10-04

- fix(surveys): multiple choice survey submit button bug (#822)

## 1.82.0 - 2023-10-04

- feat: allow regex patterns and wildcards in survey url (#821)

## 1.81.4 - 2023-10-04

- fix(capture): Always update stored person props from $set (#820)

## 1.81.3 - 2023-10-02

- fix(surveys): Handle filtering on undefined (#810)
- feat(surveys): popup changes and multiple questions support (#819)

## 1.81.2 - 2023-09-28

- Fix config access (#816)
- fix: Remove complex get_config (#812)
- fix: Mask page URLs in session recordings (#811)

## 1.81.1 - 2023-09-26

- fix(types): Relative import to fix typescript compilation (#809)

## 1.81.0 - 2023-09-25

- feat(surveys): Make surveys site app native to posthog-js (#801)

## 1.80.0 - 2023-09-25

- Add root $el_text (#806)

## 1.79.1 - 2023-09-20

- fix: Increase timeout to 60 seconds (#803)
- chore: add tests on impact of empty autocapture config (#802)

## 1.79.0 - 2023-09-15

- feat: add an attribute denylist for autocapture (#800)

## 1.78.6 - 2023-09-15

- fix: toolbar cache busting (#798)

## 1.78.5 - 2023-09-14

- fix(flags): Enqueue follow up requests without dropping (#797)

## 1.78.4 - 2023-09-13

## 1.78.3 - 2023-09-13

- feat: different rate limiting handling (#765)

## 1.78.2 - 2023-09-12

- fix: Update rrweb (#793)

## 1.78.1 - 2023-09-07

- fix(flags): Re-enable reload only when request finishes (#791)

## 1.78.0 - 2023-09-07

- fix: Handle uninitialised helpers better (#767)

## 1.77.3 - 2023-09-05

- feat: test a better list of bots and allow users to configure the bot… (#788)

## 1.77.2 - 2023-08-25

- fix(autocapture): element properties tracked up to 1k bytes (#783)

## 1.77.1 - 2023-08-22

- feat: Add pathname to prev page events (#776)
- fix: Mitigate testcafe flakiness (#779)
- feat: Filter out events from GPTBot (#772)

## 1.77.0 - 2023-08-18

- feat: Add previous page properties to page events (#773)
- style: Tighten eslint rules (#775)
- chore: add media examples to playground (#771)

## 1.76.0 - 2023-08-10

- Fixed up tests to cover all cases (#770)

## 1.75.4 - 2023-08-09

- feat: remove old UUID code (#755)

## 1.75.3 - 2023-08-02

- chore: remove unused capture metrics (#766)

## 1.75.2 - 2023-07-26

## 1.75.1 - 2023-07-26

- fix: obey server side opt out for autocapture (#762)

## 1.75.0 - 2023-07-25

- feat: react to rate limiting responses (#757)

## 1.74.0 - 2023-07-25

- fix: Recording throttling for SVG-like things (#758)
- chore(deps): bump semver from 5.7.1 to 5.7.2 in /react (#732)
- chore(deps): bump semver from 6.3.0 to 6.3.1 in /playground/nextjs (#733)
- chore(deps): bump word-wrap from 1.2.3 to 1.2.4 in /react (#746)
- chore(deps): bump word-wrap from 1.2.3 to 1.2.4 (#747)
- chore(deps): bump word-wrap from 1.2.3 to 1.2.4 in /playground/nextjs (#750)

## 1.73.1 - 2023-07-21

- fix: protect against bundling bugs (#754)

## 1.73.0 - 2023-07-20

- feat: use uuidv7 everywhere (#742)

## 1.72.3 - 2023-07-19

- fix: defensive about unload logging (#751)

## 1.72.2 - 2023-07-19

- fix(flags): Don't return undefined for flags when decide is not hit but flags exist (#748)

## 1.72.1 - 2023-07-18

- fix(flags): Make sure flags are reloaded only once on identify calls (#744)

## 1.72.0 - 2023-07-18

- feat(flags): Allow disabling flags on first load (#740)
- chore: remove some slow tests that have served their purpose (#739)

## 1.71.0 - 2023-07-13

- chore: Removed people.set and mapped it to identify (#584)

## 1.70.2 - 2023-07-11

- feat: allow moving to UUID v7 by config in posthog-js (#731)

## 1.70.1 - 2023-07-10

- fix: UUIDs should not take literally forever to generate (#727)

## 1.70.0 - 2023-07-07

- feat: callback when session id changes (#725)

## 1.69.0 - 2023-07-05

- feat: capture page title with pageview (#721)

## 1.68.5 - 2023-06-28

- fix: invalid module d ts because computers are horrible (#715)
- fix(cd): use package manager field (#704)

## 1.68.4 - 2023-06-22

- feat(components): Give option to not track events on feature component (#708)

## 1.68.3 - 2023-06-22

- fix: PosthogProvider doesn't need to have the client be optional (#705)

## 1.68.2 - 2023-06-20

- feat: Group rrweb events into one capture (#694)

## 1.68.1 - 2023-06-15

## 1.68.0 - 2023-06-14

## 1.67.2 - 2023-06-12

- feat: allow decide response to configure errors to drop by pattern (#692)
- chore: no compatability testing for test files (#690)

## 1.67.1 - 2023-06-09

## 1.67.0 - 2023-06-07

- feat: get surveys api (#677)

## 1.66.1 - 2023-06-07

- Update utils.ts (#686)

## 1.66.0 - 2023-06-06

- chore: manual version bump (#684)
- feat: send event UUIDs (#672)

## 1.66.0 - 2023-06-06

Manual addition of version 1.66.0 because CI failed to automatically bump the version

- feat: send event UUIDs (#672)

## 1.65.0 - 2023-06-06

- feat: backoff with jitter (#678)

## 1.64.0 - 2023-06-06

- feat: Add missing maskTextFn for recordings (#679)

## 1.63.6 - 2023-06-06

## 1.63.5 - 2023-06-06

- add browserlist and eslint checking compatability using it (#673)

## 1.63.4 - 2023-06-05

- feat: default endpoint for session recordings is /s/ (#674)

## 1.63.3 - 2023-06-02

- fix: Typescript import issue with rrweb (#670)

## 1.63.2 - 2023-06-01

- fix: only allow exception capture on remote enabled (#659)

## 1.63.1 - 2023-05-31

- fix: performance observer is not always available (#663)
- chore: correct pnpm version (#662)

## 1.63.0 - 2023-05-31

- feat: remove lz compression (#654)

## 1.62.0 - 2023-05-31

- feat: Exception Autocapture (#649)

## 1.61.0 - 2023-05-30

- feat(react): Flag autocapture component (#622)

## 1.60.0 - 2023-05-30

- feat: Added support for cross origin iframe recording (#655)

## 1.59.0 - 2023-05-30

- feat: remove broken capture using img support (#651)

## 1.58.0 - 2023-05-26

- Add get_session_id and get_session_replay_url functions (#647)

## 1.57.4 - 2023-05-25

- fix: Session timeout overridden on reload (#645)

## 1.57.3 - 2023-05-23

- fix: properties with "length" value (#640)
- docs: Update README around releasing and development (#634)
- chore: add test for $identify events count optimization (#639)
- ci: consolidate library checks into one workflow (#638)
- ci: add prettier and eslint linting stage (#637)
- chore: add pre-commit to run lint staged. (#636)
- chore: add functional tests (#635)

## 1.57.2 - 2023-05-17

## 1.57.1 - 2023-05-17

- fix(decide): Make sure all stored properties are sent on first decide request (#633)
- fix(identify): actually send $set_once on identify calls (#629)

## 1.57.0 - 2023-05-15

- feat: Added OS version to the OS details (#624)
- fix: Don't delete existing flags on decide errors (#621)

## 1.56.0 - 2023-05-09

- feat: Allow custom masking of network events (#620)

## 1.55.2 - 2023-05-09

- feat: Added idle timer to recordings (#626)
- docs: Add Nuxt 3 demo (#623)

## 1.55.1 - 2023-05-03

- fix: Script loading before DOM is ready (#618)
- Expose options to mask text in session recording (#595)

## 1.55.0 - 2023-04-28

- feat(beta-management): Add opt-in and out functions (#616)

## 1.54.0 - 2023-04-26

- release new version (#617)
- feat(flags): Allow adding person and group property overrides for flags (#613)

## 1.53.4 - 2023-04-18

- feat: Allow masking of input by referencing the element (#611)

## 1.53.3 - 2023-04-17

- fix: Usage of sessionStorage even if memory persistence (#609)

## 1.53.2 - 2023-04-14

- fix: Don't enable web perf by default for localhost (#608)

## 1.53.1 - 2023-04-13

- chore: bump version (#607)
- feat: Swap over to storing network events in recordings (#606)

## 1.53.0 - 2023-04-12

- feat: Custom campaign param support (#603)
- chore(deps): Bump http-cache-semantics from 4.1.0 to 4.1.1 (#528)
- fix: change user_id -> $user_id in docstring (#525)
- Remove flag param from useActiveFeatureFlags (#599)

## 1.52.0 - 2023-04-05

- fix: Track referrer/search params per browser session (#496)
  _**Note:** This change improves the accuracy of properties `$referrer` and `$referring_domain` in a major way. Previously, the values of these properties often represented pure backlinks in non-SPAs (non-single-page applications). Now those values will represent the true referrer for the current browser-level session (effectively: for the tab). Due to this, referrer data after this update \_may_ look different. It will be significantly more accurate though.\_
- ci: Point out and close stale issues/PRs (#602)
- docs(testcafe): update docs removing posthog server requirements (#594)

## 1.51.5 - 2023-03-23

- fix(segment): handle race condition on loading segment integration (#586)

## 1.51.4 - 2023-03-20

- fix: fewer moving parts more like safe text (#590)

## 1.51.3 - 2023-03-17

- try/catch the bit that fails so we don't just eject the element (#585)
- fix(persistence): set SameSite=None explicitly (#578)

## 1.51.2 - 2023-03-15

- fix: Catch fullsnapshot error (#583)

## 1.51.1 - 2023-03-14

- fix: debug nested span text, part 3 (#582)

## 1.51.0 - 2023-03-14

- added types for PostHog provider `options` (#581)
- ci(testcafe): run browser tests in parallel (#579)

## 1.50.9 - 2023-03-13

- fix: debug nested span text (part 2) (#577)
- feat: use autocapture setting from decide (#575)

## 1.50.8 - 2023-03-10

- reinstate getNestedSpanText, but with no recursion (#576)

## 1.50.7 - 2023-03-09

- fix: debug return empty string on getNestedSpanText (#573)

## 1.50.6 - 2023-03-09

- fix: Only call capture snapshot if recording (#572)

## 1.50.5 - 2023-03-09

- Update rrweb (#570)
- fix: Race condition error with loading rrweb (#569)
- fix: remove warning of duplicate nextjs import (#566)

## 1.50.4 - 2023-03-06

- chore: Revert canvas recording option (#567)
- tolerate undefined target (#565)

## 1.50.3 - 2023-03-02

- fix: spans inside buttons (#563)

## 1.50.2 - 2023-03-02

- fix(bots): add "hubspot" and "crawler" to blocked user agents (#564)

## 1.50.1 - 2023-03-01

- feat: allow record canvas (#562)
- chore: remove old nextjs utils folder (#559)

## 1.50.0 - 2023-02-28

- feat: react library (#540)

## 1.49.0 - 2023-02-28

- feat: augment autocapture using data attributes (#551)

## 1.48.2 - 2023-02-28

- fix: safari iteration error on web performance server timing (#558)

## 1.48.1 - 2023-02-28

- chore: expose errors (#557)
- try the compressed-size-action GH action (#556)

## 1.48.0 - 2023-02-27

- fix: apply terser plugin to module.js and es.js (#555)

## 1.47.0 - 2023-02-27

- chore: no-op change to allow version bump (#554)
- feat(rrweb): implement rrweb2 dynamic loading on decide (#552)

## 1.46.2 - 2023-02-22

- no-op change to allow version bump (#549)
- more leniency for envs with 'window' undefined (#541)

## 1.46.1 - 2023-02-21

- chore: Remove Sentry types to reduce clashes (#546)
- fix: Removed Sentry types from compiled types (#545)

## 1.46.0 - 2023-02-21

- feat: Add optional loading of rrweb2 (#543)
- feat: Add rrweb2 support (experimental) (#536)
- chore: upgrade @sentry/types (#539)

## 1.45.1 - 2023-02-14

- fix: default persons to anonymous (#534)

## 1.45.0 - 2023-02-14

## 1.43.1 - 2023-02-07

- fix: correctly persist user state across page loads (#531)

## 1.43.0 - 2023-02-07

- feat: reset marks user anonymous (#524)

## 1.42.3 - 2023-01-31

- chore(feature-flag): only return truthy values for onFeatureFlag (#522)

## 1.42.2 - 2023-01-26

## 1.42.1 - 2023-01-26

- Revert status check

## 1.42.0 - 2023-01-26

- N/A

## 1.41.0 - 2023-01-24

- Use decide v3 and return defined JSON payloads with matching flags
- Optimistically save evaluated flags even if server has issues

## 1.40.2 - 2023-01-20

- Revert "chore: move types dependency from dependencies to devdependencies (#504)" (#509)

## 1.40.1 - 2023-01-19

- fix: Sentry URL for recording (#507)

## 1.40.0 - 2023-01-18

- feat: capture clicked elements on rageclicks (#506)

## 1.39.5 - 2023-01-13

- chore: move types dependency from dependencies to devdependencies (#504)

## 1.39.4 - 2023-01-12

- fix: use django cache for toolbar js (#503)

## 1.39.3 - 2023-01-11

- fix(toolbar): Load toolbar only in body for turbolink (#499)
- Install pnpm for usage in PR step (#502)

## 1.39.2 - 2023-01-06

- fix: page view ids didn't work with server side config (#501)
- chore(deps): Bump json5 from 2.1.3 to 2.2.3 in /react (#498)

## 1.39.1 - 2023-01-03

- feat: capture server timings (#497)

## 1.39.0 - 2022-12-23

- feat: Adds performance capture (#488)
- fix(options): Add capture_pageleave option (#491)
- fix(cd): use pnpm to install posthog-js version in main repo (#495)

## 1.38.1 - 2022-12-15

- fix: Reduce cookie modifications to stop infinite loops with CMP tools (#489)

## 1.38.0 - 2022-12-13

- feat: page view ids (#487)

## 1.37.0 - 2022-12-07

- feat: event_allowlist and url_allowlist for autocapture (#481)
- chore(deps): Bump qs from 6.5.2 to 6.5.3 (#484)
- chore(deps): Bump decode-uri-component from 0.2.0 to 0.2.2 (#485)
- chore(deps): Bump decode-uri-component from 0.2.0 to 0.2.2 in /react (#483)
- chore(deps): Bump minimatch from 3.0.4 to 3.1.2 (#469)
- feat(rageclicks): turn on rageclicks by default (#480)

## 1.36.1 - 2022-12-01

- update sentry types (#479)
- fix: support copying non-extensible objects (#478)
- feat(groups): allow resetting only user's groups (#476)

## 1.36.0 - 2022-11-22

- feat(sentry-integration): Add `ui_host` option for reverse-proxying (#475)
- chore(deps): Bump minimatch from 3.0.4 to 3.1.2 in /react (#468)

## 1.35.0 - 2022-11-15

- feat: Proper Segment plugin to enable Recordings and more (#471)

## 1.34.1 - 2022-11-14

- feat: allow disable compression in config (#467)

## 1.34.0 - 2022-10-25

- feat(toolbar): posthog.loadToolbar({ temporaryToken: 'key' }) (#464)
- chore(deps): Bump node-fetch from 2.6.1 to 2.6.7 (#361)
- chore(deps): bump glob-parent from 5.1.1 to 5.1.2 (#462)
- chore(deps): Bump browserslist from 4.16.1 to 4.21.4 (#463)
- chore(deps): Bump moment from 2.29.1 to 2.29.4 (#422)
- chore(deps): Bump tmpl from 1.0.4 to 1.0.5 (#329)
- chore(deps): Bump jsdom from 16.4.0 to 16.7.0 in /react (#415)
- chore(deps): Bump jsdom from 16.2.2 to 16.5.0 (#416)
- chore(deps): bump nanoid from 3.1.20 to 3.3.4 (#442)
- chore(deps): bump ansi-regex from 5.0.0 to 5.0.1 (#436)
- chore(deps): Bump async from 3.2.0 to 3.2.3 (#409)
- chore(deps): Bump minimist from 1.2.5 to 1.2.6 (#380)
- chore(deps): Bump minimist from 1.2.5 to 1.2.6 in /react (#379)
- chore(deps): Bump lodash from 4.17.19 to 4.17.21 (#353)
- Bump path-parse from 1.0.6 to 1.0.7 (#331)

## 1.33.0 - 2022-10-18

- feat(capture): Track `navigator.language` as `$language` (#460)

## 1.32.4 - 2022-10-11

- fix(apps): grab the correct global var (#459)

## 1.32.3 - 2022-10-11

- feat(apps): rename "inject" to "site apps" (#458)

## 1.32.2 - 2022-09-30

- feat(apps): load web apps from external scripts, no eval (#456)

## 1.32.1 - 2022-09-29

- feat(apps): add opt_in_web_app_injection (#454)

## 1.32.0 - 2022-09-29

- feat(apps): inject javascript from decide (#453)

## 1.31.1 - 2022-09-28

- feat(recordings): server side console log setting (#452)

## 1.31.0 - 2022-09-23

- feat: Improve SentryIntegration, include error message, type and tags at top level (#450)
- fix(recordings): unique window id on duplication (#446)

## 1.30.0 - 2022-09-12

- feat(feature-flags): Enable bootstrapping the library (#444)

## 1.29.3 - 2022-08-29

- fix(pageleave): Improve $pageleave reliability (#439)

## 1.29.2 - 2022-08-25

- fix(typing): rrweb types (#441)

## 1.29.1 - 2022-08-23

- fix(toolbar): Use apiURL from state if set (#438)

## 1.29.0 - 2022-08-16

- fix: Use rollup and fix define module issues (#434)

## 1.27.0 - 2022-08-01

- refactor: Dummy commit to trigger release (#431)
- chore(typescript): convert library to typescript (#425)

## 1.26.2 - 2022-07-28

- fix(session-id): reset session_id on reset() call (#430)

## 1.26.1 - 2022-07-28

- fix(storage): Fix cross subdomain cookies for localpluscookie (#429)
- fix: Testcafe using Posthog cloud (#428)

## 1.26.0 - 2022-07-19

- fix: dont set initial referrer (#426)

## 1.25.2 - 2022-07-12

- feat: Add msclkid param to campaign keywords (#424)
- chore(deps): Update @sentry/types for 7.2.0 (#412)

## 1.25.1 - 2022-06-29

- fix: Add facebook crawlers to blocked user agents (#417)

## 1.25.0 - 2022-06-28

- feat(feature-flags): Enable experience continuity (#404)
- chore: Update changelog for 1.24.0 (#411)

## 1.24.0 - 2022-06-01

- feat: Limit session recordings to 24 hours (#405)
  - a new recording is immediately started and no data is lost

## 1.23.0 - 2022-06-01

- feat: Allow overriding device id generation (#401)
- Fix this.get_config undefined error (#397)

## 1.22.0 - 2022-05-31

- feat: add support to `fbclid` campaign parameter (#400)

## 1.21.1 - 2022-05-13

- chore(build): bumping to make release (#396)
- chore(dep): update rrweb to 1.1.3 (#395)

## 1.21.0 - 2022-05-11

- fix(recordings): mask all input fields for recordings (#388)

## 1.20.5 - 2022-05-10

- feat: add recording url to sentry integration (#371)
- fix(config): Case-insensitive persistence (#389)

## 1.20.4 - 2022-04-15

- fix(console-logs): handle undefined and null log (#385)

## 1.20.3 - 2022-04-11

- feat(recordings): add inline stylesheet option (#383)
- fix(config): Handle config undefined (#382)

## 1.20.2 - 2022-03-31

- fix(web-performance): clear resource timings after reading (#377)

## 1.20.1 - 2022-03-29

- feat(tracking): add ahrefsbot to list of ignored bots (#378)

## 1.20.0 - 2022-03-23

- feat: send library version outside of compressed body as a debug signal (#376)

## 1.19.2 - 2022-03-22

- Revert "feat: send library version outside of compressed body as a debug signal (#351)" (#375)

## 1.19.1 - 2022-03-22

- fix: truncate console logs (#372)

## 1.19.0 - 2022-03-22

- feat: send library version outside of compressed body as a debug signal (#351)
- ci: create new PRs in main repo with chore: (#370)

## 1.18.0 - 2022-03-16

- Add console log recording (#367)
- fix(properties): dont modify input properties (#369)

## 1.17.9 - 2022-03-04

- fix(web performance): calculate duration when it isn't present on navigation timing (#368)
- Upgrade jest to remove security vulnerability (#365)

## 1.17.8 - 2022-02-02

- Fix for enabling a disabled session recording (#364)

## 1.17.7 - 2022-02-01

- fix onFeatureFlag (#363)

## 1.17.6 - 2022-01-28

- Remove capture failed request (#362)

## 1.17.5 - 2022-01-27

- Only hit onFeatureFlags callback after decide (#360)

## 1.17.4 - 2022-01-27

- Fix featureflags not working when /decide is down (#359)

## 1.17.3 - 2022-01-20

- Add an allow list to skip truncating strings when capturing events (#355)

## 1.17.2 - 2022-01-20

- remove debug option (#357)

## 1.17.1 - 2022-01-13

- Reduce the size of the APM performance data payload (#354)

## 1.17.0 - 2022-01-10

- Send APM data so that we don't need a plugin (#352)
- Allow APM performance on all $pageview events (#350)
- Include browser performance values on $pageview (#347)
- add more advice to pull request template (#349)
- Update README.md (#348)

## 1.16.8 - 2021-12-21

- add resetSessionId function (#345)

## 1.16.7 - 2021-11-25

- Feature flags groups support & /decide refactor (#341)

## 1.16.6 - 2021-11-18

- Avoid needless double /decide calls (#340)

## 1.16.5 - 2021-11-18

- try sendbeacon (#337)

## 1.16.4 - 2021-11-16

- allow disabling toolbar tracking for self-hosted users (#335)

## 1.16.3 - 2021-11-12

- Bumping the build for a release (#334)
- Filter out \_nghost attributes from autocapture (#332)

## 1.16.2 - 2021-11-07

- update rrweb (#328)

## 1.16.1 - 2021-11-02

- Add window_id and session_id to all events (#326)

## 1.16.0 - 2021-10-28

- Group analytics support (#325)

## 1.15.4 - 2021-10-27

- pass toolbar to posthog (#327)

## 1.15.3 - 2021-10-19

- Add localStorage+cookie as persistence type (#324)

## 1.15.2 - 2021-10-18

- drop data uri filter limit from 20mb to 5mb (#322)

## 1.15.1 - 2021-10-18

- Take a full recording snapshot when session ids update (a fix for missing recordings) (#318)

## 1.15.0 - 2021-10-18

- Revert "Add posthog.people.increment" (#320)

## 1.14.4 - 2021-10-14

- filter data urls out of large payloads (#317)

## 1.14.3 - 2021-10-12

- Expand allowed input types to 'button', 'checkbox', 'submit', 'reset' (#315)

## 1.14.2 - 2021-10-12

- dont mind me, just bumping versions (#316)
- fix: localStorage access denied error being thrown (#312)

## 1.14.1 - 2021-10-06

- Reduce code paths that could encode post data as the string undefined (#300)

## 1.14.0 - 2021-10-05

- Bump build and a readme change (#306)
- Add posthog.people.increment (#254)
- Send initial pageview immediately (#295)
- add a test for init-ing and reading the on xhr error handler (#308)

## 1.13.17 - 2021-10-04

- corrects exported type which got out of sync with core.js file (#307)

## 1.13.16 - 2021-10-04

- Allow injection from config of a function to call when xhr requests fail (#296)
- add instructions for developing with Yalc (#303)
- Revert "Speculative logging for PostHog/posthog#4816 (#293)" (#302)
- Filter out \_ngcontent attributes in autocapture (#298)
- corrects a test where assertion and setup didn't match test name (#299)

## 1.13.15 - 2021-09-29

- Speculative logging for PostHog/posthog#4816 (#293)
- Bump tmpl from 1.0.4 to 1.0.5 in /react (#287)
- Bump ansi-regex from 5.0.0 to 5.0.1 in /react (#294)

## 1.13.14 - 2021-09-28

- Revert "Trigger onFeatureFlags on reset (#263)" (#292)

## 1.13.13 - 2021-09-17

- Trigger onFeatureFlags on reset (#263)
- Do not crash when calling capture() after skipping init(), fixes #281 (#282)

## 1.13.12 - 2021-09-15

- Change UTM tags from first touch to last touch (#286)

## 1.13.11 - 2021-09-14

- Do not load toobar only if autocapture enabled (#285)

## 1.13.9 - 2021-09-10

- Split feature flags into `$feature/*` properties (#278)

## 1.13.8 - 2021-09-09

- Restore feature flag client-side override method (#280)

## 1.13.7 - 2021-09-06

- Revert "Do not load toolbar when disabled (#264)" (#276)

## 1.13.6 - 2021-09-06

- add gclid to campaign params (#277)

## 1.13.5 - 2021-09-02

- fix groupKey (#274)

## 1.13.4 - 2021-09-02

- console.warn to error (#273)

## 1.13.3 - 2021-09-02

- add posthog.group (#270)

## 1.13.2 - 2021-09-02

- fix "undefined is not an object" error (#272)

## 1.13.1 - 2021-09-02

- Deprecate client-side feature flag overrides (#271)

## 1.13.0 - 2021-09-01

- Feature flags API v2 (#268)

## 1.12.7 - 2021-08-29

- Update `rrweb` to 1.0.3 (#269)

## 1.12.6 - 2021-08-20

- Update `@sentry/types` to 6.11 (#267)

## 1.12.5 - 2021-08-17

- Do not load toolbar when disabled (#264)
- Bump path-parse from 1.0.6 to 1.0.7 in /react (#266)

## 1.12.4 - 2021-08-16

- Fix deps containing types not being installed (#265)

## 1.12.3 - 2021-08-04

- Add `rrweb-snapshot` to dev deps (#262)
- Don't retry 500 responses (#260)

## 1.12.2 - 2021-08-02

- Update decide.js (#258)

## 1.12.1 - 2021-07-16

- Allow session recording reload (#253)

## 1.12.0 - 2021-07-15

- Remove deprecated methods and options (#255)

## 1.11.4 - 2021-06-24

- fix invalid cookie (#250)

## 1.11.3 - 2021-06-14

- Capture viewport height and width (#246)
- Add extra local development instructions (#235)
- Update README.md (#243)

## 1.11.2 - 2021-06-07

- Fix overridden request retry data (#241)

## 1.11.1 - 2021-06-04

- Fix: avoid directly accessing localStorage (#239)

## 1.11.0 - 2021-06-02

- Retry Queue (#226)
- Bump hosted-git-info from 2.8.8 to 2.8.9 in /react (#229)
- Bump lodash from 4.17.20 to 4.17.21 in /react (#225)
- Bump ws from 7.4.2 to 7.4.6 in /react (#237)
- Remove duplicates in CHANGELOG (#236)

## 1.10.2 - 2021-05-25

- Reconcile Server and Client side configurations for session recording and autocapture (#233)

## 1.10.1 - 2021-05-25

- Fix sessionRecording bug (#234)
- Update outdated releasing instructions (#224)
- changelog for 1.10.0 (#223)
- 1.10.0 (#222)
- Refactor /decide enpoint & allow recording without autocapture (#212)
- Add missing `disable_session_recording` property in Config interface (#221)
- Update types, add missing reloadFeatureFlags (#219)
- Fix in-progress check for utils/deepCircularCopy (#216)

## 1.10.0 - 2021-05-07

- Refactor /decide endpoint & allow recording without autocapture (#212)
- Fix in-progress check for utils/deepCircularCopy (#216)
- Update types, add missing reloadFeatureFlags (#219)
- Add missing disable_session_recording property in Config interface (#221)

## 1.9.7 - 2021-04-09

- Config Additions: session_recording, mask_all_element_attributes, mask_all_text (#209)

## 1.9.6 - 2021-03-30

- Support rrweb mask all inputs (#207)
- fix: incorrect typing for isFeatureEnabled (#208)

## 1.9.3 - 2021-03-12

- Fix SentryIntegration optional param typing (#203)

## 1.9.2 - 2021-03-12

- Add SentryIntegration TS (#202)
- add SentryIntegration typing (#202)

## 1.9.1 - 2021-03-08

- Add posthog.debug() to types, remove bad docstring (#201)
- Fix ".identify" docstrings (#200)

## 1.9.0 - 2021-03-03

- Device Type (#198)

## 1.8.10 - 2021-03-02

- Add properties_string_max_length = 65535 (#197)
- Remove unused notification code (#191)
- Remove old upgrade code (never used) (#192)
- Support $set_once with identify (#190)

## 1.8.9 - 2021-03-02

- Add Yarn lock resiliency (#196)
- Update README.md (#194)
- Add debug function (#193)
- Fix auto changelog (#188)
- Fix auto new version (#187)

## 1.8.7 - 2021-02-11

- Fix internal metric unpacking error

## 1.8.6 - 2021-02-05

- When logging in as another user, don't link those two identities (#174)
- Testcafe E2E tests, IE11 fixes (#180)

## 1.8.5 - 2021-01-18

- Allow passing custom domain for sentry integration (#176)
- Update typing (#173)

## 1.8.3 - 2021-01-11

- Event names must be strings in `posthog.capture` (#171)

## 1.8.1 - 2021-01-08

- Increase compatibility with IE 11 (#169)

## 1.8.0 - 2020-12-14

- Using gzip-based compression over lzstring using the fflate library: [fflate](https://github.com/101arrowz/fflate). This reduces the amount of data transferred, and makes posthog servers respond faster (requires posthog 1.19.0). https://github.com/PostHog/posthog/issues/2560
- Support last touch $referrer and $referring_domain user properties https://github.com/PostHog/posthog-js/pull/139
- Publish a ES dist file https://github.com/PostHog/posthog-js/pull/157
- Publish a react integration for feature flags https://github.com/PostHog/posthog-js/pull/154

## 1.7.2 - 2020-11-28

- Fix issues with incorrect headers being set on decide

## 1.7.1 - 2020-11-27

- Force session recording to use lz64 compression (https://github.com/PostHog/posthog-js/pull/134)
- Bundle module.js in es5 (https://github.com/PostHog/posthog-js/pull/132)

## 1.7.0 - 2020-11-26

- Send session recording events to posthog in (short) batches, separate from rest of events to make sure we drop fewer events (#126)
- Send session recording events to a separate endpoint for newer versions of posthog (#118)
- Send correct LIB_VERSION to posthog with captures (#119)
- Handle capturing self-referential objects (#123)
- Make the library smaller by dropping unneeded code (#123, #128)
- Update request batching logic (#118, #126)
- Notify rrweb when $pageview events happen (#127)
- Fix 'this.people.delete_user is undefined' (issue #39, #113)
- Update rrweb block class to use `ph-no-capture` and `ph-ignore-input` (#112)
- Deprecate calling posthog.capture with a callback (#129)
- Attempted to re-add support for including posthog-js in server-side rendering. (#131)
- Bugfix: Don't truncate session recording data (#121)
- Bugfix: Kill `posthog.capture_links()` and `posthog.capture_forms()`. They were broken since initial release - you can use autocapture instead. (#128)

## 1.6.0 - 2020-11-05

- Allow updating user properties when calling `posthog.identify('identity, { some: 'value' })` (#105)
- Allow disabling $feature_flag_called event: `posthog.isFeatureEnabled('flag', { send_event: false }) (#100)
- Make cookieless analytics possible by passing `persistence: 'memory'` to posthog.init (#82)
- Avoid sending $pageleave events when `capture_pageview: false` passed to posthog.init (#109)
- Code cleanup, bug fixes, integration test suite and more tech debt work

## 1.5.2 - 2020-10-22

- Autocapture bugfix: Ignore extra spaces in classnames #99
- Improve typing of posthog-js (#103)

## 1.5.1 - 2020-10-22

- Improve typing of posthog.js #97 (thanks @stonesthatwhisper)
- Improve session recording, generate $session_id fields #91 #96
- Fix a bug with session recording events not being saved #95
- Improve test coverage #94

## 1.5.0 - 2020-09-08

- Add beta functionality to do session recording
- Add $feature_flag_called event
- Add beta Sentry integration

## 1.4.5 - 2020-09-08

- Fix clicks in shadowroot for Firefox and Safari

## 1.4.4 - 2020-08-26

- Fix clicks within shadowroot not being captured
- Fix type definition of loaded

## 1.4.3 - 2020-08-11

- Remove "?." to support older browsers

## 1.4.2 - 2020-08-11

- Capture actions even if toolbar is in used

## 1.4.1 - 2020-08-10

- Remove unused parameter for `.reloadFeatureFlags()`

## 1.4.0 - 2020-08-10

- Have `.onFeatureFlags(callback)` register multiple callbacks, which get called when feature flags are loaded or updated
- Update feature flags when `identify` is called.
- Add option `.reloadFeatureFlags()`. Call it to trigger a reload of feature flags. (See [#71](https://github.com/PostHog/posthog-js/pull/71))
- Add config option `sanitize_properties` that accepts a function which sanitizes parameters of events (See [#75](https://github.com/PostHog/posthog-js/issues/75))

## 1.3.8 - 2020-08-07

- Set `secure_cookie` config to `true` if the page is running over https

## 1.3.7 - 2020-07-28

- Store toolbar session in localStorage (instead of sessionStorage) so you don't need to authorize in every tab you have open

## 1.3.6 - 2020-07-27

- Fix a parameter in the type definition

## 1.3.5 - 2020-07-20

- Add flag to respect Do Not Track setting

## 1.3.4 - 2020-07-16

- Capture safe attributes (id, name and class) if the element is an input (#63)

## 1.3.3 - 2020-07-16

- Add payload compression support (with lz-string) (#48)

## 1.3.2 - 2020-07-16

- Fix request batching when loading the library from npm and running `.init()` after DOM load.

## 1.3.1 - 2020-07-13

- Support loading the toolbar with a `__posthog` has param (was: `state`) and `ph_authorize` action.

## 1.3.0 - 2020-07-03

- Add TypeScript defintions

## 1.2.4 - 2020-07-01

- Add support for feature flags (`posthog.isFeatureEnabled('keyword')`)

## 1.2.3 - 2020-07-01

- Send $host and $pathname with $pageview requests (was just with $autocapture)
- Track clicks on elements which have `cursor:pointer`
- Better test suite

## 1.2.2 - 2020-06-15

- Allow setting properties on anonymous users

## 1.2.1 - 2020-06-09

- Simplify passing of API token to editor

## 1.2.0 - 2020-06-08

- Support passing various/dynamic parameters to the toolbar

## 1.1.2 - 2020-06-04

- Fix another error when using a new posthog-js version with an old posthog version

## 1.1.1 - 2020-06-04

- Show a error if calling `posthog.identify` with `null` user (#34 by @rushabhnagda11)

## 1.1.0 - 2020-06-04

- Support loading new PostHog toolbar

## 1.0.6 - 2020-03-09

- Send beacon on $pageleave
- Clean up a bunch of code
- Don't reset device id on reset

## 1.0.4 - 2020-03-04

- Fix Heroku App Cookie Bug
- Batch Event Posts
- Support TurboLinks
- Send Timestamp with events

## 1.0.0 - 2020-02-20

First Release.
