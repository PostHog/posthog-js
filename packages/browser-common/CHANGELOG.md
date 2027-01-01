# @posthog/browser-common

## 0.17.1

### Patch Changes

- [#6358](https://github.com/PostHog/posthog-js/pull/6358) [`708a5a8`](https://github.com/PostHog/posthog-js/commit/708a5a81bdb29be556bd4732388c5d86de344e19) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay masks the value of `ph-ignore-input` fields in snapshots
  (2026-12-31)
- Updated dependencies [[`8729a97`](https://github.com/PostHog/posthog-js/commit/8729a9701754635a41c5020ade35e784f7fc3bc5), [`708a5a8`](https://github.com/PostHog/posthog-js/commit/708a5a81bdb29be556bd4732388c5d86de344e19)]:
  - @posthog/types@1.430.3

## 0.17.0

### Minor Changes

- [#6411](https://github.com/PostHog/posthog-js/pull/6411) [`e37b5ad`](https://github.com/PostHog/posthog-js/commit/e37b5ad97d62ecd1162826c4a98f0858a5c68c30) Thanks [@haacked](https://github.com/haacked)! - Keep the properties a project's test-account filter reads on minimal `$feature_flag_called` events, from the keep list in `/flags` responses and local-evaluation definitions.
  (2026-12-30)

### Patch Changes

- Updated dependencies [[`e37b5ad`](https://github.com/PostHog/posthog-js/commit/e37b5ad97d62ecd1162826c4a98f0858a5c68c30)]:
  - @posthog/core@1.75.0

## 0.16.21

### Patch Changes

- [#6286](https://github.com/PostHog/posthog-js/pull/6286) [`151ccdd`](https://github.com/PostHog/posthog-js/commit/151ccdd8f2b617758c8adcf32ee1a8d0e6d0d416) Thanks [@itsvedantkumar](https://github.com/itsvedantkumar)! - `posthog.reset()` now also clears which surveys were abandoned, so the next person on the same browser sends `survey abandoned` when they leave a survey half answered, even if the previous person already abandoned it.
  (2026-12-30)
- Updated dependencies [[`f322412`](https://github.com/PostHog/posthog-js/commit/f322412a67e81ef60e98baa6824fa3e8f1362e9d), [`22ac0d1`](https://github.com/PostHog/posthog-js/commit/22ac0d1676966d40bfc6d2168950260cb8369a31)]:
  - @posthog/core@1.74.9

## 0.16.20

### Patch Changes

- [#6394](https://github.com/PostHog/posthog-js/pull/6394) [`b309b9d`](https://github.com/PostHog/posthog-js/commit/b309b9dc064678a6ef014540fd0e8b5283193bb6) Thanks [@cavalcanticampos](https://github.com/cavalcanticampos)! - fix: treat `Object.prototype` keys such as `constructor` as unknown property filter operators
  (2026-12-28)
- Updated dependencies [[`b309b9d`](https://github.com/PostHog/posthog-js/commit/b309b9dc064678a6ef014540fd0e8b5283193bb6)]:
  - @posthog/core@1.74.6

## 0.16.19

### Patch Changes

- [#6355](https://github.com/PostHog/posthog-js/pull/6355) [`e7fe6dd`](https://github.com/PostHog/posthog-js/commit/e7fe6dd5eef8093a7ab85c7220f1b62f6d0299af) Thanks [@ioannisj](https://github.com/ioannisj)! - Extend credit card redaction to Mastercard 2-series prefixes (2221-2720) and 19-digit Visa PANs, and require Luhn validation for whole-value autocapture card matches so Luhn-invalid IDs are preserved
  (2026-12-24)
- Updated dependencies [[`e7fe6dd`](https://github.com/PostHog/posthog-js/commit/e7fe6dd5eef8093a7ab85c7220f1b62f6d0299af)]:
  - @posthog/core@1.74.5

## 0.16.18

### Patch Changes

- [#6307](https://github.com/PostHog/posthog-js/pull/6307) [`64e315f`](https://github.com/PostHog/posthog-js/commit/64e315f6acc2a0319c8a98b07cb76d18043ba46d) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - perf: reduce redundant cookie and storage I/O during persistence writes and event capture
  (2026-12-23)

## 0.16.17

### Patch Changes

- [#6306](https://github.com/PostHog/posthog-js/pull/6306) [`525426c`](https://github.com/PostHog/posthog-js/commit/525426cb6dcc00b2991664be2e6b50c40108a884) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Cache static environment properties (timezone and user-agent/device detection) across event captures to reduce per-capture CPU overhead.
  (2026-12-23)
- Updated dependencies [[`93cdc31`](https://github.com/PostHog/posthog-js/commit/93cdc310d08e714a4494147f751985ed5379bf16)]:
  - @posthog/core@1.74.3

## 0.16.16

### Patch Changes

- [#6325](https://github.com/PostHog/posthog-js/pull/6325) [`a71095f`](https://github.com/PostHog/posthog-js/commit/a71095fed1e285c0f469b634ba61348d5c065440) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop bundling the unused persisted-property key list in the browser SDK, making it about 0.4 KB gzipped smaller
  (2026-12-22)
- Updated dependencies [[`a71095f`](https://github.com/PostHog/posthog-js/commit/a71095fed1e285c0f469b634ba61348d5c065440)]:
  - @posthog/core@1.74.2

## 0.16.15

### Patch Changes

- [#6271](https://github.com/PostHog/posthog-js/pull/6271) [`c847a30`](https://github.com/PostHog/posthog-js/commit/c847a30bc4a28e362ce7dfc419245c3debd86be1) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Stop copy and cut autocapture (`capture_copied_text`) from sending the selected text when the selection includes a `ph-no-capture` or `ph-sensitive` element.
  (2026-12-18)

## 0.16.14

### Patch Changes

- [#6252](https://github.com/PostHog/posthog-js/pull/6252) [`9645be0`](https://github.com/PostHog/posthog-js/commit/9645be092bccea1a5028e0c83f4220f2a97bae64) Thanks [@fasyy612](https://github.com/fasyy612)! - Redact session replay network bodies that contain a credential keyword in any letter case, such as `accessToken`, `apiKey` or `Password`. The default scrubber matched only lowercase keywords.
  (2026-12-18)
- Updated dependencies [[`699453a`](https://github.com/PostHog/posthog-js/commit/699453af3fd2498a8db8e041204994d5bcc5e684)]:
  - @posthog/core@1.74.0

## 0.16.13

### Patch Changes

- [#6230](https://github.com/PostHog/posthog-js/pull/6230) [`4bfc329`](https://github.com/PostHog/posthog-js/commit/4bfc329afb8f8a84d0bddae294e552f2ef927eba) Thanks [@josunghoon53](https://github.com/josunghoon53)! - Detect `$search_engine` from the referrer host only, so a referrer whose path or query mentions a search engine (such as `https://github.com/google/zx`) is no longer counted as a search referral. Google is matched on Google's own domains only, so ad referrers such as `googleadservices.com` no longer get `$search_engine=google`.
  (2026-12-18)
- Updated dependencies [[`30371e1`](https://github.com/PostHog/posthog-js/commit/30371e102a247a6caed723ce1a064fe8edda6b1e)]:
  - @posthog/types@1.430.2

## 0.16.12

### Patch Changes

- [#6178](https://github.com/PostHog/posthog-js/pull/6178) [`9bc952b`](https://github.com/PostHog/posthog-js/commit/9bc952b5e9d069b3be36da762ed5358258c67111) Thanks [@itsvedantkumar](https://github.com/itsvedantkumar)! - Show a survey's open choice label as written, so existing open choices lose the colon that was always added ("Other:" now shows as "Other"); to keep it, add the colon to the choice text.
  (2026-12-17)

## 0.16.11

### Patch Changes

- [#6231](https://github.com/PostHog/posthog-js/pull/6231) [`bd02d41`](https://github.com/PostHog/posthog-js/commit/bd02d41415350a33d140caa938cab246995c4bba) Thanks [@josunghoon53](https://github.com/josunghoon53)! - Read `$initial_ph_keyword` from the stored initial referrer instead of the current page referrer.
  (2026-12-17)

## 0.16.10

### Patch Changes

- [#5848](https://github.com/PostHog/posthog-js/pull/5848) [`b38619c`](https://github.com/PostHog/posthog-js/commit/b38619c66e8721ccac3a1851eb4feaf088552543) Thanks [@heavykenny](https://github.com/heavykenny)! - Recover a failed session replay upload when a supported browser reloads the same tab.
  (2026-12-17)
- Updated dependencies [[`1bbc80e`](https://github.com/PostHog/posthog-js/commit/1bbc80ea3101edfc99490a164acd7a7a37a3561d)]:
  - @posthog/types@1.430.0

## 0.16.9

### Patch Changes

- [#6239](https://github.com/PostHog/posthog-js/pull/6239) [`83375cd`](https://github.com/PostHog/posthog-js/commit/83375cd8bf469c464ca66fc87b7d231a4745a702) Thanks [@adboio](https://github.com/adboio)! - Remove leftover product tours handling from survey event matching. `SurveyEventProperties.PRODUCT_TOUR_ID` and `RemoteConfig.productTours` are now deprecated.
  (2026-12-16)

## 0.16.8

### Patch Changes

- [#6145](https://github.com/PostHog/posthog-js/pull/6145) [`a4368b2`](https://github.com/PostHog/posthog-js/commit/a4368b2cce62761765a4e60a333cca571daced6b) Thanks [@pcbeingused33](https://github.com/pcbeingused33)! - Stop capturing web vitals when `set_config` disables `capture_performance`, and start them when it enables it.
  (2026-12-16)

- [#6143](https://github.com/PostHog/posthog-js/pull/6143) [`fc78e4d`](https://github.com/PostHog/posthog-js/commit/fc78e4da23e4d7f11ed11458520dc5b21a129776) Thanks [@pcbeingused33](https://github.com/pcbeingused33)! - fix: a listener that throws on an emitted event such as `eventCaptured` no longer stops `capture()`, so the event is still sent
  (2026-12-16)

- [#6215](https://github.com/PostHog/posthog-js/pull/6215) [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Require every action property filter when a step filters the same key more than once.
  (2026-12-16)

- [#6215](https://github.com/PostHog/posthog-js/pull/6215) [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Match `gte`, `lte`, `is_set` and `is_not_set` property filters on survey action steps.
  (2026-12-16)
- Updated dependencies [[`5b2e345`](https://github.com/PostHog/posthog-js/commit/5b2e34598b8d2b09d9fddfdc47226beff0dc3ddb), [`cbb0476`](https://github.com/PostHog/posthog-js/commit/cbb04764a2f3d3b684f1b6096b00df3f08521858), [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3), [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3)]:
  - @posthog/types@1.429.2
  - @posthog/core@1.73.5

## 0.16.7

### Patch Changes

- [#6038](https://github.com/PostHog/posthog-js/pull/6038) [`fa886f1`](https://github.com/PostHog/posthog-js/commit/fa886f1039b55b8ab734a225eaecdf2799528693) Thanks [@phillram](https://github.com/phillram)! - Survey link questions can now hide their button with `hideButton`, so an announcement shows only its text and the close button. The button is hidden only when the link question is the survey's only question and the survey shows a close button: a web popup or the React Native survey modal. Inline web surveys keep the button.
  (2026-12-15)
- Updated dependencies [[`63a5768`](https://github.com/PostHog/posthog-js/commit/63a57686391e0092198ce9c05cb066b4c10323fa), [`fa886f1`](https://github.com/PostHog/posthog-js/commit/fa886f1039b55b8ab734a225eaecdf2799528693)]:
  - @posthog/types@1.429.1
  - @posthog/core@1.73.4

## 0.16.6

### Patch Changes

- [#6086](https://github.com/PostHog/posthog-js/pull/6086) [`df80204`](https://github.com/PostHog/posthog-js/commit/df80204b7e778589733a26315a2150ccd94b13b0) Thanks [@kccrcodes](https://github.com/kccrcodes)! - Warn in the console when `capture`, `identify`, `reset`, or `shutdown` run before `init()`, instead of only in debug mode, including during server-side rendering
  (2026-12-14)
- Updated dependencies [[`38034f5`](https://github.com/PostHog/posthog-js/commit/38034f50eaecb7a4f420d27e53cd4e07d6231eb6)]:
  - @posthog/types@1.429.0

## 0.16.5

### Patch Changes

- [#6172](https://github.com/PostHog/posthog-js/pull/6172) [`5e622a6`](https://github.com/PostHog/posthog-js/commit/5e622a600640807faf4232176c060e118e475eb0) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop sending `$feature_flag_called` and `$experiment_exposure` when surveys and product tours check their linked, targeting and feature flags, and when session replay evaluates its linked flag or a trigger group flag. These internal reads no longer count users as exposed to an experiment on those flags. This reverts the replay flag read added in 1.458.0.
  (2026-12-14)

## 0.16.4

### Patch Changes

- [#6152](https://github.com/PostHog/posthog-js/pull/6152) [`79225af`](https://github.com/PostHog/posthog-js/commit/79225af498bfd3d2fb9c2a4176906c978a60ec6f) Thanks [@willwearing](https://github.com/willwearing)! - Forward the `expires_at` of signed identity claims to conversations, so the server can verify claims that it signs with an expiry.
  (2026-12-10)

- [#6152](https://github.com/PostHog/posthog-js/pull/6152) [`79225af`](https://github.com/PostHog/posthog-js/commit/79225af498bfd3d2fb9c2a4176906c978a60ec6f) Thanks [@willwearing](https://github.com/willwearing)! - Keep the signed identity and Conversations widget requests out of session recordings, including behind a reverse proxy path or a `rewriteRequestPath` hook. Clear the widget's ticket list when the identity changes, and drop Conversations responses that arrive for the previous identity.
  (2026-12-10)
- Updated dependencies [[`79225af`](https://github.com/PostHog/posthog-js/commit/79225af498bfd3d2fb9c2a4176906c978a60ec6f)]:
  - @posthog/types@1.428.2

## 0.16.3

### Patch Changes

- [#6102](https://github.com/PostHog/posthog-js/pull/6102) [`66a4ed5`](https://github.com/PostHog/posthog-js/commit/66a4ed50f3c652eccf536d303658907f6dbdc894) Thanks [@ioannisj](https://github.com/ioannisj)! - Fix stale cross-origin iframe content in session replay after a full snapshot; the page and the iframe both need this SDK version. In standalone @posthog/rrweb, events relayed from cross-origin iframes no longer count toward checkoutEveryNth.
  (2026-12-10)

## 0.16.2

### Patch Changes

- [#6109](https://github.com/PostHog/posthog-js/pull/6109) [`8bcb037`](https://github.com/PostHog/posthog-js/commit/8bcb037ca22538355bc34224951efa411aa5ac1b) Thanks [@gantoine](https://github.com/gantoine)! - Skipping an optional survey question now records no answer (`null`) for every question type, instead of `""` for open text and `[]` for multiple choice. Blank text and empty lists no longer count as answers, so a survey dismissed or abandoned after only skipping is no longer reported as partially completed. With partial responses enabled, no in-progress `survey sent` event is sent until a question has an answer.
  (2026-12-10)
- Updated dependencies [[`8bcb037`](https://github.com/PostHog/posthog-js/commit/8bcb037ca22538355bc34224951efa411aa5ac1b)]:
  - @posthog/core@1.72.2

## 0.16.1

### Patch Changes

- [#6118](https://github.com/PostHog/posthog-js/pull/6118) [`26b5a33`](https://github.com/PostHog/posthog-js/commit/26b5a3325292c2142a4e1728d04e5effb867b17f) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix surveys sending two completed `survey sent` events when a visitor quickly taps two auto-submitting choices or double-clicks Submit.
  (2026-12-09)
- Updated dependencies [[`318b6b9`](https://github.com/PostHog/posthog-js/commit/318b6b985b56c309da4ae24c1f99f44451115157)]:
  - @posthog/core@1.72.1

## 0.16.0

### Minor Changes

- [#6028](https://github.com/PostHog/posthog-js/pull/6028) [`92fc4f9`](https://github.com/PostHog/posthog-js/commit/92fc4f98f6b7ee0149c39791918d91a603eca545) Thanks [@ioannisj](https://github.com/ioannisj)! - Send `$feature_flag_called` when session replay evaluates its linked flag or a trigger group flag, so the flag's Usage tab counts replay reads. This can count users as exposed to an experiment on that flag. Versions before 1.417.0 that load the unversioned recorder from the PostHog CDN also send these events without upgrading.
  (2026-12-08)

- [#5995](https://github.com/PostHog/posthog-js/pull/5995) [`38eeb14`](https://github.com/PostHog/posthog-js/commit/38eeb14fb09b294a06fe0677e200435bc624051e) Thanks [@gantoine](https://github.com/gantoine)! - Add a Skip action to optional survey questions and keep Submit disabled until the question is answered. The Skip label is configurable and translatable through the new `skipButtonText` appearance field. Tests that click Submit on an unanswered optional question need to click Skip (`.form-skip` on web) instead.
  (2026-12-08)

### Patch Changes

- [#6094](https://github.com/PostHog/posthog-js/pull/6094) [`2b289ad`](https://github.com/PostHog/posthog-js/commit/2b289ad362ba8a7f6979cc6a758064a08a341e5e) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop autocapture from capturing card numbers grouped by spaces in element text, attribute values and copied text. Autocapture now leaves out element text and attribute values longer than 100,000 characters.
  (2026-12-08)
- Updated dependencies [[`38eeb14`](https://github.com/PostHog/posthog-js/commit/38eeb14fb09b294a06fe0677e200435bc624051e)]:
  - @posthog/core@1.72.0

## 0.15.8

### Patch Changes

- [#6031](https://github.com/PostHog/posthog-js/pull/6031) [`0fef219`](https://github.com/PostHog/posthog-js/commit/0fef219ffb984a765a09bbc283a33ac8ef5bc7ba) Thanks [@gantoine](https://github.com/gantoine)! - Skipping an optional single-choice question no longer follows the open choice's branch. The last question now always ends the survey when it is skipped, its answer has no branch, or it uses next-question branching, instead of moving past the last question.
  (2026-12-07)

## 0.15.7

### Patch Changes

- [#6091](https://github.com/PostHog/posthog-js/pull/6091) [`af373ff`](https://github.com/PostHog/posthog-js/commit/af373ff252807a7017271b8da9f3a46530b42e48) Thanks [@ioannisj](https://github.com/ioannisj)! - Autocapture no longer captures the text, link URL, or most attributes of elements inside a `contenteditable` element, including parts of it marked `contenteditable="false"`. `contenteditable=""` and `contenteditable="plaintext-only"` count as editable. `data-ph-capture-attribute-*` values are still captured. Content slotted into an editor inside a closed shadow root can't be detected, so set `ph-no-capture` on the host element to exclude it.
  (2026-12-07)

## 0.15.6

### Patch Changes

- [#6070](https://github.com/PostHog/posthog-js/pull/6070) [`50475c9`](https://github.com/PostHog/posthog-js/commit/50475c91bd3722a67a568717426662e8b92ebae4) Thanks [@pauldambra](https://github.com/pauldambra)! - Update DOMPurify to 3.5.0.
  (2026-12-07)

## 0.15.5

### Patch Changes

- [#6050](https://github.com/PostHog/posthog-js/pull/6050) [`c59b460`](https://github.com/PostHog/posthog-js/commit/c59b460fc161a8233cd0ae38d285b1dafcf6feee) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix `getRemoteConfigPayload` returning undefined for `/flags?v=2` responses, and decode JSON payloads like `getFeatureFlagPayload`.
  (2026-12-04)

## 0.15.4

### Patch Changes

- [#6054](https://github.com/PostHog/posthog-js/pull/6054) [`f36bb04`](https://github.com/PostHog/posthog-js/commit/f36bb04882626563bcc35ba30c7f85933dbb6c37) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Mask configured personal-data URL query parameters even when their keys are percent-encoded or `+`-encoded.
  (2026-12-04)
- Updated dependencies [[`acdf36a`](https://github.com/PostHog/posthog-js/commit/acdf36ab3e384d188c56905fd05260377a1d88dc)]:
  - @posthog/core@1.71.1

## 0.15.3

### Patch Changes

- [#6044](https://github.com/PostHog/posthog-js/pull/6044) [`e89454a`](https://github.com/PostHog/posthog-js/commit/e89454a0683da5d573ff3c9e1139d58c4589fb9c) Thanks [@TueHaulund](https://github.com/TueHaulund)! - Record DOM nested up to 100 levels deep in session replay when event compression is on, instead of cutting it at 50. An event sent uncompressed is still cut at 50 levels so capture can parse it.

  Mask text inside the shadow DOM of an element marked for text masking, including when that element has no other children or is added after recording starts. Mask the document of a same-origin iframe marked for text masking. (2026-12-03)

## 0.15.2

### Patch Changes

- [#6007](https://github.com/PostHog/posthog-js/pull/6007) [`af4f754`](https://github.com/PostHog/posthog-js/commit/af4f7546ff9d9aa6e980f4228b3ad8d21745c614) Thanks [@jordanm-posthog](https://github.com/jordanm-posthog)! - Heatmaps now respect the project's heatmap capture URL allowlist. When the allowlist is enforced, heatmap data is only sent for URLs that match it.
  (2026-12-03)
- Updated dependencies [[`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252), [`af4f754`](https://github.com/PostHog/posthog-js/commit/af4f7546ff9d9aa6e980f4228b3ad8d21745c614)]:
  - @posthog/core@1.70.0
  - @posthog/types@1.428.1

## 0.15.1

### Patch Changes

- [#5991](https://github.com/PostHog/posthog-js/pull/5991) [`38426a3`](https://github.com/PostHog/posthog-js/commit/38426a37bd194c39209958eb06bfca261003f2e2) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop a stale feature flag cache from reloading flags in a loop when `onFeatureFlags` callbacks read flags and the flags response leaves the cache stale
  (2026-12-02)

## 0.15.0

### Minor Changes

- [#5792](https://github.com/PostHog/posthog-js/pull/5792) [`f6e6c98`](https://github.com/PostHog/posthog-js/commit/f6e6c98dcf1b1c21ef8bda4e7cd0da286461967b) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add error tracking to `@posthog/browser`.
  (2026-12-01)

- [#5794](https://github.com/PostHog/posthog-js/pull/5794) [`397d03c`](https://github.com/PostHog/posthog-js/commit/397d03c820c00beb478c2f764415fc623517d985) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add session recording to `@posthog/browser`.
  (2026-12-01)

- [#5793](https://github.com/PostHog/posthog-js/pull/5793) [`68ee603`](https://github.com/PostHog/posthog-js/commit/68ee603374f194b18dd5e124ec1540152eb55e5f) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add toolbar loading, conversations and a client-level `uiHost` option to `@posthog/browser`.
  (2026-12-01)

- [#5791](https://github.com/PostHog/posthog-js/pull/5791) [`f78fc84`](https://github.com/PostHog/posthog-js/commit/f78fc84e6bf1e9690e301605c7bd9c3afb63b489) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add tracing headers to `@posthog/browser`.
  (2026-12-01)

- [#5790](https://github.com/PostHog/posthog-js/pull/5790) [`0dc4520`](https://github.com/PostHog/posthog-js/commit/0dc4520b0cb9ae05c081c41d6e51f6ab7caaf9a2) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add web vitals capture to `@posthog/browser`.
  (2026-12-01)

### Patch Changes

- [#5914](https://github.com/PostHog/posthog-js/pull/5914) [`82658c3`](https://github.com/PostHog/posthog-js/commit/82658c3d5f82e6cb80f2a979f57d9cd8e1e34b59) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop property, survey, action, and web experiment regex filters with nested repetition, such as `(a+)+`, from stalling event capture. Filters using these patterns no longer match, under both `regex` and `not_regex`, and log a warning.
  (2026-12-01)
- Updated dependencies [[`82658c3`](https://github.com/PostHog/posthog-js/commit/82658c3d5f82e6cb80f2a979f57d9cd8e1e34b59)]:
  - @posthog/core@1.69.7

## 0.14.2

### Patch Changes

- [#5772](https://github.com/PostHog/posthog-js/pull/5772) [`e6b10dc`](https://github.com/PostHog/posthog-js/commit/e6b10dc87febb5f5c95a1b580eef859beb3c7f62) Thanks [@Vivek1898](https://github.com/Vivek1898)! - Stop counting the browser's forwarded click from a `<label>` as a second click, so clicking a label no longer triggers a false rage click
  (2026-11-25)

## 0.14.1

### Patch Changes

- [#5729](https://github.com/PostHog/posthog-js/pull/5729) [`6cd9664`](https://github.com/PostHog/posthog-js/commit/6cd96645135e79dbe122223963e96e62561650e3) Thanks [@andehen](https://github.com/andehen)! - Let a browser SDK that reads the `/flags?v=4` response send the config version 2 flag events. SDKs that do not opt in send `$feature_flag_called` as before.
  (2026-11-25)

- [#5729](https://github.com/PostHog/posthog-js/pull/5729) [`6cd9664`](https://github.com/PostHog/posthog-js/commit/6cd96645135e79dbe122223963e96e62561650e3) Thanks [@andehen](https://github.com/andehen)! - Let a browser SDK choose the `/flags` response version it requests and how it reads it. SDKs that do not opt in keep requesting `v=2`.
  (2026-11-25)

## 0.14.0

### Minor Changes

- [#5789](https://github.com/PostHog/posthog-js/pull/5789) [`6715a04`](https://github.com/PostHog/posthog-js/commit/6715a04401ec840ac78cc1998a1dfcce4bf0d906) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add local flag property overrides, flag read controls, early-access features and `onActiveMatchingSurveysChanged` to `@posthog/browser`, and load its feature flags while capture is opted out as `posthog-js` does.
  (2026-11-25)

- [#5787](https://github.com/PostHog/posthog-js/pull/5787) [`c17ad19`](https://github.com/PostHog/posthog-js/commit/c17ad19fa3977385ac5c277769ab14e1dc8719e1) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add `setConfig()` and `debug()`, immediate per-event delivery, and `getPageViewId()` to `@posthog/browser`.
  (2026-11-25)

## 0.13.1

### Patch Changes

- [#5857](https://github.com/PostHog/posthog-js/pull/5857) [`2f8247d`](https://github.com/PostHog/posthog-js/commit/2f8247d2dcb40bab0495d390b953768f1e1f32bb) Thanks [@slshults](https://github.com/slshults)! - Updated DOMPurify from 3.4.13 to 3.4.18.
  (2026-11-23)

## 0.13.0

### Minor Changes

- [#5851](https://github.com/PostHog/posthog-js/pull/5851) [`54220f6`](https://github.com/PostHog/posthog-js/commit/54220f673c69fd4ff1b40cb7df61eea713a0032b) Thanks [@ella-c-ph](https://github.com/ella-c-ph)! - Capture the Snapchat click ID as `sccid` when the landing URL spells it `ScCid` or `SsCid`. When `mask_personal_data_properties` is on, also mask `ScCid`, `SsCid` and `sscid` in captured URLs, including landing URLs stored by older SDK versions.
  (2026-11-23)

### Patch Changes

- Updated dependencies [[`54220f6`](https://github.com/PostHog/posthog-js/commit/54220f673c69fd4ff1b40cb7df61eea713a0032b)]:
  - @posthog/types@1.427.1

## 0.12.2

### Patch Changes

- [#5829](https://github.com/PostHog/posthog-js/pull/5829) [`1c8b544`](https://github.com/PostHog/posthog-js/commit/1c8b544e9725a51497e0d2c74b9f021c31029a9e) Thanks [@srednoff888-art](https://github.com/srednoff888-art)! - Name survey buttons by their visible text instead of a hard-coded English "Submit survey" label, so screen readers and voice control match the configured or translated button text. Tests that find the button by the name "Submit survey" need to use the visible button text or the `.form-submit` class instead.
  (2026-11-20)

## 0.12.1

### Patch Changes

- [#5715](https://github.com/PostHog/posthog-js/pull/5715) [`4e53c65`](https://github.com/PostHog/posthog-js/commit/4e53c65f62e094d8c630bad0b51eaabc3c4582b1) Thanks [@marandaneto](https://github.com/marandaneto)! - Skip autocapture when ancestor privacy checks cannot complete.
  (2026-11-19)

- [#5715](https://github.com/PostHog/posthog-js/pull/5715) [`4e53c65`](https://github.com/PostHog/posthog-js/commit/4e53c65f62e094d8c630bad0b51eaabc3c4582b1) Thanks [@marandaneto](https://github.com/marandaneto)! - Honor autocapture privacy markers across shadow hosts and slots before collecting text and attributes.
  (2026-11-19)

- [#5715](https://github.com/PostHog/posthog-js/pull/5715) [`4e53c65`](https://github.com/PostHog/posthog-js/commit/4e53c65f62e094d8c630bad0b51eaabc3c4582b1) Thanks [@marandaneto](https://github.com/marandaneto)! - Expose a narrow autocapture client type for shared renderer integrations.
  (2026-11-19)

## 0.12.0

### Minor Changes

- [#5693](https://github.com/PostHog/posthog-js/pull/5693) [`d8389d7`](https://github.com/PostHog/posthog-js/commit/d8389d7a4e7070e26c3baab96b77f8c0607df82a) Thanks [@marandaneto](https://github.com/marandaneto)! - Treat failed flag evaluations as unavailable: Node `getFeatureFlag()`/`isFeatureEnabled()` return `undefined`, `getAllFlags()` omits failed keys, and no failed values or payloads are exposed.
  (2026-11-15)

### Patch Changes

- Updated dependencies [[`d8389d7`](https://github.com/PostHog/posthog-js/commit/d8389d7a4e7070e26c3baab96b77f8c0607df82a)]:
  - @posthog/core@1.68.0

## 0.11.0

### Minor Changes

- [#5640](https://github.com/PostHog/posthog-js/pull/5640) [`ec79e8a`](https://github.com/PostHog/posthog-js/commit/ec79e8a47db0bff6de7f3fbcb3ef7bcd24991097) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Allow shared extensions to declare their host type while retaining the default client contract.
  (2026-11-13)

## 0.10.8

### Patch Changes

- [#5635](https://github.com/PostHog/posthog-js/pull/5635) [`fc00120`](https://github.com/PostHog/posthog-js/commit/fc0012058241622dcc8bbb0978087ff9a2ea5fce) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Use the gradient PostHog logo in the survey and product tour footer branding, and the one-color (mono) logo on dark backgrounds
  (2026-11-10)

## 0.10.7

### Patch Changes

- [#5544](https://github.com/PostHog/posthog-js/pull/5544) [`8ddb57f`](https://github.com/PostHog/posthog-js/commit/8ddb57fc895a04f92797d8f574a660659dff096b) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix tree shaking of unselected extensions and shared utilities when using the slim SDK.
  (2026-11-05)
- Updated dependencies [[`8ddb57f`](https://github.com/PostHog/posthog-js/commit/8ddb57fc895a04f92797d8f574a660659dff096b)]:
  - @posthog/core@1.63.2

## 0.10.6

### Patch Changes

- [#5488](https://github.com/PostHog/posthog-js/pull/5488) [`358a77e`](https://github.com/PostHog/posthog-js/commit/358a77e55f9a5597d2ec36e2fc61442d580110e6) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - A `$feature_flag_called` event that the client rate limit drops is now sent again at the next capture. Before, the flag was marked as reported and its exposure was lost.
  (2026-11-04)

## 0.10.5

### Patch Changes

- [#5481](https://github.com/PostHog/posthog-js/pull/5481) [`5764ddd`](https://github.com/PostHog/posthog-js/commit/5764ddda162d28d0535133658ac68486376234a6) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - Feature flags read before the user opts in to capturing now send `$feature_flag_called` when the user opts in, without being read again. This fixes missing exposures from the React and React Native hooks, which read a flag once on mount.
  (2026-11-04)
- Updated dependencies [[`5764ddd`](https://github.com/PostHog/posthog-js/commit/5764ddda162d28d0535133658ac68486376234a6)]:
  - @posthog/core@1.63.1

## 0.10.4

### Patch Changes

- [#5503](https://github.com/PostHog/posthog-js/pull/5503) [`89c3a6b`](https://github.com/PostHog/posthog-js/commit/89c3a6b54aa35b971af850a55c37c04d3417b842) Thanks [@abdullah129026](https://github.com/abdullah129026)! - Fix tab widget surveys ignoring the selected position. The popup is only centred next to the tab for the default right position or next to trigger; any other position picked in the survey appearance settings is now honoured.
  (2026-11-02)
- Updated dependencies [[`3fbb667`](https://github.com/PostHog/posthog-js/commit/3fbb66717cd21013241fdb9b81639e2b4730ad85)]:
  - @posthog/core@1.62.1

## 0.10.3

### Patch Changes

- [#5491](https://github.com/PostHog/posthog-js/pull/5491) [`aedb488`](https://github.com/PostHog/posthog-js/commit/aedb4882264c88bc4d7ab94c1f6035ddacc6c72f) Thanks [@marandaneto](https://github.com/marandaneto)! - Sanitize survey HTML descriptions while preserving rich text formatting.
  (2026-11-02)

## 0.10.2

### Patch Changes

- [#5341](https://github.com/PostHog/posthog-js/pull/5341) [`de6b06f`](https://github.com/PostHog/posthog-js/commit/de6b06f8a53faac5113ba979aa48472e6965a2b5) Thanks [@sebxt](https://github.com/sebxt)! - Keep the rest of the URL when masking personal data query params and a query value contains `?` or the hash contains `#`.
  (2026-10-29)

## 0.10.1

### Patch Changes

- [#5222](https://github.com/PostHog/posthog-js/pull/5222) [`6d12d24`](https://github.com/PostHog/posthog-js/commit/6d12d24ed24b2846415dbd95fc5d7ccf57779a99) Thanks [@posthog](https://github.com/apps/posthog)! - Fall back to `Math.random` when `crypto.getRandomValues` throws, so UUID generation no longer breaks capture.
  (2026-10-28)

## 0.10.0

### Minor Changes

- [#5269](https://github.com/PostHog/posthog-js/pull/5269) [`950d034`](https://github.com/PostHog/posthog-js/commit/950d03423605d1567c90a3f27f50d4603a89ae45) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add `$input_value` to autocapture `change` events for fields marked `data-ph-capture-value`, or matched by the new `autocapture.capture_value_css_selector_allowlist` option (CSS selectors or an `(element) => boolean` predicate).
  (2026-10-28)

### Patch Changes

- Updated dependencies [[`950d034`](https://github.com/PostHog/posthog-js/commit/950d03423605d1567c90a3f27f50d4603a89ae45)]:
  - @posthog/types@1.418.0

## 0.9.12

### Patch Changes

- [#5279](https://github.com/PostHog/posthog-js/pull/5279) [`d47c184`](https://github.com/PostHog/posthog-js/commit/d47c184b03040d6034bb15e7f7a0dcbd9b9a909f) Thanks [@github-actions](https://github.com/apps/github-actions)! - Fix optional rating surveys with response-based branching when skipped.
  (2026-10-26)

## 0.9.11

### Patch Changes

- [#5346](https://github.com/PostHog/posthog-js/pull/5346) [`f91145d`](https://github.com/PostHog/posthog-js/commit/f91145de49347be34de2a0dcd0f5741f1f6ec428) Thanks [@sebxt](https://github.com/sebxt)! - Reject a prefilled survey rating of 0 on rating scales that start at 1.
  (2026-10-23)

- [#5399](https://github.com/PostHog/posthog-js/pull/5399) [`02616e1`](https://github.com/PostHog/posthog-js/commit/02616e1ffb93c71dde2804f691e2c10d5016755b) Thanks [@ARXHHHH](https://github.com/ARXHHHH)! - Ship the IE11 `Math.trunc` and `Number.isInteger` polyfills only in `array.full.es5.js`, so the modern bundles no longer trigger Lighthouse's "Legacy JavaScript" audit.
  (2026-10-23)
- Updated dependencies [[`f827137`](https://github.com/PostHog/posthog-js/commit/f82713756db5bc351f6e2ac4e3653b4ba23e904d)]:
  - @posthog/core@1.60.1

## 0.9.10

### Patch Changes

- [#5292](https://github.com/PostHog/posthog-js/pull/5292) [`d73e6c7`](https://github.com/PostHog/posthog-js/commit/d73e6c7169319105780bef7b07a93247f6126968) Thanks [@sarmah-rup](https://github.com/sarmah-rup)! - Read query params with form-encoding rules: an encoded plus (`%2B`) is kept as `+` instead of becoming a space, and values that contain `=` are no longer cut off. This fixes UTM, click ID and search keyword properties such as `utm_term=c%2B%2B`.
  (2026-10-23)

## 0.9.9

### Patch Changes

- [#4994](https://github.com/PostHog/posthog-js/pull/4994) [`bcd33ce`](https://github.com/PostHog/posthog-js/commit/bcd33ce0f8c9658e0e37c336ced7968960228fbd) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Share autocapture across browser SDKs while preserving existing event capture behavior.
  (2026-10-22)

## 0.9.8

### Patch Changes

- [#5365](https://github.com/PostHog/posthog-js/pull/5365) [`964e736`](https://github.com/PostHog/posthog-js/commit/964e736e0bf1649c7207b30e880828ecb8af897c) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - Feature flags read before the user opts in to capturing now send `$feature_flag_called` the next time they are read after opt in.
  (2026-10-22)
- Updated dependencies [[`964e736`](https://github.com/PostHog/posthog-js/commit/964e736e0bf1649c7207b30e880828ecb8af897c)]:
  - @posthog/core@1.59.4

## 0.9.7

### Patch Changes

- [#5273](https://github.com/PostHog/posthog-js/pull/5273) [`d9148bb`](https://github.com/PostHog/posthog-js/commit/d9148bbf9a92807464402515aed5d628810087eb) Thanks [@posthog](https://github.com/apps/posthog)! - Warn in debug mode when `reloadFeatureFlags()` runs inside an `onFeatureFlags` callback, because cross-tab flag changes can turn it into a request loop
  (2026-10-22)

## 0.9.6

### Patch Changes

- [#4992](https://github.com/PostHog/posthog-js/pull/4992) [`3b7ffc6`](https://github.com/PostHog/posthog-js/commit/3b7ffc6fe4990ff26d661f48612166e31850ef31) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Share surveys across browser SDKs; calls to `getSurveys` before survey setup now invoke the callback immediately with an unavailable error. Notify all survey subscribers when survey loading fails.
  (2026-10-22)

## 0.9.5

### Patch Changes

- [#5300](https://github.com/PostHog/posthog-js/pull/5300) [`09d4ba2`](https://github.com/PostHog/posthog-js/commit/09d4ba28c41b7183c49e74376ea25b5e9219c2c3) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Capture the Freebuff click identifier (`bfcid`) as a campaign parameter, so it is set on events and as `$initial_bfcid` like every other ad click ID.
  (2026-10-14)
- Updated dependencies [[`09d4ba2`](https://github.com/PostHog/posthog-js/commit/09d4ba28c41b7183c49e74376ea25b5e9219c2c3)]:
  - @posthog/core@1.59.1

## 0.9.4

### Patch Changes

- [#4990](https://github.com/PostHog/posthog-js/pull/4990) [`a66cada`](https://github.com/PostHog/posthog-js/commit/a66cadac23bc13b7aa6cfbe32a467b531591982a) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Share browser logging across SDKs with consistent initialization and cleanup; `captureLog` and `logger` calls before logging setup are now dropped instead of buffered.
  (2026-10-09)

## 0.9.3

### Patch Changes

- [#5245](https://github.com/PostHog/posthog-js/pull/5245) [`76b4402`](https://github.com/PostHog/posthog-js/commit/76b4402d91a5e1b7b2d7530e14af8191d3779c4e) Thanks [@abrahamguo](https://github.com/abrahamguo)! - Fix type checking in posthog-js 1.438.2 by publishing the feature flag types it imports from @posthog/browser-common.
  (2026-10-09)

## 0.9.2

### Patch Changes

- [#5004](https://github.com/PostHog/posthog-js/pull/5004) [`730d92b`](https://github.com/PostHog/posthog-js/commit/730d92baaf7cca48acf9ac9efb02b8cdf851879e) Thanks [@posthog](https://github.com/apps/posthog)! - Stop carousel and pager arrow controls from capturing false `$rageclick` events. The rageclick content ignorelist, active from the `2025-11-30` config defaults, now also covers arrow glyphs (`→`, `←`, `›`, `‹`, `»`, `«`, `▶`, `◀`, `❯`, `❮`). The built-in word keywords match whole words wherever they appear, including inside a list you pass yourself, so "Preview" keeps capturing; other word keywords you add still match as substrings. Keywords now match against the clicked control (the nearest button, link, ARIA control or `cursor: pointer` wrapper), reading its label from the control's whole subtree instead of every ancestor up to the body, so a region labelled "Featured carousel" no longer suppresses the buttons inside it. A control's own text or `aria-label` wins over an icon's `aria-label` inside it, so clicking the icon and clicking the text agree. Set `rageclick: { content_ignorelist: false }` to keep capturing these events.
  (2026-10-06)
- Updated dependencies [[`730d92b`](https://github.com/PostHog/posthog-js/commit/730d92baaf7cca48acf9ac9efb02b8cdf851879e)]:
  - @posthog/types@1.415.1

## 0.9.1

### Patch Changes

- [#5046](https://github.com/PostHog/posthog-js/pull/5046) [`c360da1`](https://github.com/PostHog/posthog-js/commit/c360da1e93ba7fc04eea7cc4f96dd9782dd931a7) Thanks [@luke-belton](https://github.com/luke-belton)! - Capture the OpenAI Ads click identifier (`oppref`) as a campaign parameter, so it is set on events and as `$initial_oppref` like every other ad click ID.
  (2026-10-01)
- Updated dependencies [[`c360da1`](https://github.com/PostHog/posthog-js/commit/c360da1e93ba7fc04eea7cc4f96dd9782dd931a7)]:
  - @posthog/core@1.55.3

## 0.9.0

### Minor Changes

- [#4675](https://github.com/PostHog/posthog-js/pull/4675) [`2828b6b`](https://github.com/PostHog/posthog-js/commit/2828b6bdbd33faddf77226c3e04c296823833315) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Make browser extension capture synchronous so its return semantics match immediate event admission rather than implying delivery completion.
  (2026-09-16)

## 0.8.3

### Patch Changes

- [#4899](https://github.com/PostHog/posthog-js/pull/4899) [`18ae6bb`](https://github.com/PostHog/posthog-js/commit/18ae6bba2c46f5e9ac2708ac7800f1c24774e628) Thanks [@marandaneto](https://github.com/marandaneto)! - Share the trySafe utility through @posthog/core.
  (2026-09-11)
- Updated dependencies [[`18ae6bb`](https://github.com/PostHog/posthog-js/commit/18ae6bba2c46f5e9ac2708ac7800f1c24774e628)]:
  - @posthog/core@1.53.2

## 0.8.2

### Patch Changes

- [#4803](https://github.com/PostHog/posthog-js/pull/4803) [`87b34af`](https://github.com/PostHog/posthog-js/commit/87b34af44e46427eba97eaf63aafb82255896a42) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve Error details, causes, aggregate errors, and custom enumerable properties in event properties, including cross-realm Errors. Apply string truncation to ordinary capture properties and retain custom toJSON serialization for exception additional properties.
  (2026-09-07)

## 0.8.1

### Patch Changes

- [#4804](https://github.com/PostHog/posthog-js/pull/4804) [`988f03a`](https://github.com/PostHog/posthog-js/commit/988f03a75c544eb928904085286446ad39281478) Thanks [@marandaneto](https://github.com/marandaneto)! - Recover autocapture targets for dropdown clicks retargeted to the page root, and attribute nested SVG icon clicks to their enclosing button or link while preserving privacy checks.
  (2026-09-07)

## 0.8.0

### Minor Changes

- [#4809](https://github.com/PostHog/posthog-js/pull/4809) [`3a5b322`](https://github.com/PostHog/posthog-js/commit/3a5b32229a135af56d43a17350a222784d94c88d) Thanks [@marandaneto](https://github.com/marandaneto)! - Add best-effort in-app browser attribution using `$webview_app` and `$webview_app_version`, without changing existing `$browser` or `$browser_version` values. Detect explicit user-agent markers for Facebook, Facebook Lite, Messenger, Instagram, Threads, LinkedIn, Twitter, TikTok, WhatsApp, Snapchat, WeChat, LINE, Google, Bing, Pinterest, Naver, and KakaoTalk. Unknown apps and versions are omitted; missing markers do not imply a standalone browser.
  (2026-09-07)

### Patch Changes

- Updated dependencies [[`3a5b322`](https://github.com/PostHog/posthog-js/commit/3a5b32229a135af56d43a17350a222784d94c88d)]:
  - @posthog/core@1.51.0

## 0.7.3

### Patch Changes

- [#4814](https://github.com/PostHog/posthog-js/pull/4814) [`21dcebd`](https://github.com/PostHog/posthog-js/commit/21dcebd3361a2fe24b022601b8131ae85a3f077d) Thanks [@posthog](https://github.com/apps/posthog)! - Prevent invalid clock values from breaking UUID generation and continue capturing replay chunks after a chunk fails.
  (2026-09-07)
- Updated dependencies [[`74ca945`](https://github.com/PostHog/posthog-js/commit/74ca9458a166b0a5a9f707e74b1a2e6e2852c829), [`5e74132`](https://github.com/PostHog/posthog-js/commit/5e74132a76a32d5df9c6706dddf1597c748061d2)]:
  - @posthog/core@1.50.6
  - @posthog/types@1.409.1

## 0.7.2

### Patch Changes

- [#4732](https://github.com/PostHog/posthog-js/pull/4732) [`f00e24d`](https://github.com/PostHog/posthog-js/commit/f00e24d0109c88f667b6e477edae31a04dd18ac6) Thanks [@posthog](https://github.com/apps/posthog)! - Polyfill `Array.prototype.findLast` in the web vitals attribution bundles so they keep capturing on browsers older than Chrome 97 and Safari 15.4
  (2026-09-03)
- Updated dependencies [[`c475070`](https://github.com/PostHog/posthog-js/commit/c47507068cd8156334afb3c48758a1b92d590f99)]:
  - @posthog/core@1.50.4

## 0.7.1

### Patch Changes

- [#4683](https://github.com/PostHog/posthog-js/pull/4683) [`6309cb2`](https://github.com/PostHog/posthog-js/commit/6309cb22e3f1b419d232f7bfbd1656917d4e24dc) Thanks [@posthog](https://github.com/apps/posthog)! - Harden the directly importable `getElementsChainString` utility against runtime JavaScript callers that pass a non-array value. It now returns an empty string instead of calling `.map` on malformed input.
  (2026-09-01)
- Updated dependencies [[`444bf35`](https://github.com/PostHog/posthog-js/commit/444bf350ea2334d207f1b2a26ccaff2e04c4a03b), [`6ae173f`](https://github.com/PostHog/posthog-js/commit/6ae173fdae206b54614184e804c6cdf78c8fcdf3), [`6723395`](https://github.com/PostHog/posthog-js/commit/67233955a77840e35ce62067e4f5a4c5106a6e5a)]:
  - @posthog/core@1.50.0

## 0.7.0

### Minor Changes

- [#4378](https://github.com/PostHog/posthog-js/pull/4378) [`a895e7e`](https://github.com/PostHog/posthog-js/commit/a895e7ecf78e434e43958052096ac03aa4670e9d) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add a direct pubsub export, isolate publisher listener failures, and make disposal terminal.
  (2026-08-28)

## 0.6.2

### Patch Changes

- [#4669](https://github.com/PostHog/posthog-js/pull/4669) [`d0279e5`](https://github.com/PostHog/posthog-js/commit/d0279e5bc8758d12825927f4565d981f21085288) Thanks [@posthog](https://github.com/apps/posthog)! - Autocapture no longer throws a `RangeError` into the host page when it sorts element attributes. It now sorts attribute keys with a plain lexical comparator instead of `localeCompare`, which can throw on browsers with faulty ICU data.
  (2026-08-28)

## 0.6.1

### Patch Changes

- [#4636](https://github.com/PostHog/posthog-js/pull/4636) [`74ff567`](https://github.com/PostHog/posthog-js/commit/74ff567fa5c065f3e30c007c7a5155d2c7f1cee7) Thanks [@yfwmaniish](https://github.com/yfwmaniish)! - Narrow the `pinterest` entry in the bot-detection blocklist to `pinterestbot`, so real users on Pinterest's in-app browser (whose UA also contains the substring `pinterest`) are no longer misclassified as bots and silently excluded from analytics. The crawler's other UA variant remains covered by the existing generic `bot.htm` entry, so no bot-detection coverage is lost.
  (2026-08-27)
- Updated dependencies [[`74ff567`](https://github.com/PostHog/posthog-js/commit/74ff567fa5c065f3e30c007c7a5155d2c7f1cee7)]:
  - @posthog/core@1.49.1

## 0.6.0

### Minor Changes

- [#4592](https://github.com/PostHog/posthog-js/pull/4592) [`ca540f9`](https://github.com/PostHog/posthog-js/commit/ca540f94f2c301f4ea8f5273a250ac2516292613) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add typed stable-name lookup for installed browser extensions and use it when independently loaded survey code resolves feature flags.
  (2026-08-25)

### Patch Changes

- [#4533](https://github.com/PostHog/posthog-js/pull/4533) [`53fcb2d`](https://github.com/PostHog/posthog-js/commit/53fcb2d34eac1e83afbfa810ab7b9e9f691d6ce6) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Expose host capture permission to browser extensions.
  (2026-08-25)
- Updated dependencies [[`ed4dd97`](https://github.com/PostHog/posthog-js/commit/ed4dd97d461f9dd871507c8b929ab38cae376181)]:
  - @posthog/types@1.406.1

## 0.5.2

### Patch Changes

- [#4611](https://github.com/PostHog/posthog-js/pull/4611) [`d4eee8f`](https://github.com/PostHog/posthog-js/commit/d4eee8fe12de2caab4e91d6a0ada25ee6b822e12) Thanks [@marandaneto](https://github.com/marandaneto)! - Share survey property matching between the browser and React Native SDKs while preserving their existing missing-value behavior.
  (2026-08-25)
- Updated dependencies [[`930de19`](https://github.com/PostHog/posthog-js/commit/930de1960872cb73d85bbeb71d8d5159d1740c74), [`d4eee8f`](https://github.com/PostHog/posthog-js/commit/d4eee8fe12de2caab4e91d6a0ada25ee6b822e12)]:
  - @posthog/core@1.48.11

## 0.5.1

### Patch Changes

- [#4532](https://github.com/PostHog/posthog-js/pull/4532) [`60ee0ac`](https://github.com/PostHog/posthog-js/commit/60ee0ac04c3c08a467717464b4936d74e7d1532e) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Migrate surveys to the shared browser extension lifecycle.
  (2026-08-24)

## 0.5.0

### Minor Changes

- [#4316](https://github.com/PostHog/posthog-js/pull/4316) [`f999394`](https://github.com/PostHog/posthog-js/commit/f9993947c7436672f5daf2a2a284fa1c9771f602) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add richer client request and identity context alongside initialized, synchronously buffered batch key-value persistence operations.
  (2026-08-11)

## 0.4.0

### Minor Changes

- [#4376](https://github.com/PostHog/posthog-js/pull/4376) [`2da12b8`](https://github.com/PostHog/posthog-js/commit/2da12b8cbe7c3fa2354bfc157a4db927ef5a3ac1) Thanks [@posthog](https://github.com/apps/posthog)! - Add attribute-level masking to session replay: `maskAttributeFn` provides per-attribute control over the final serialized value, while `maskAllElementAttributes` masks all source DOM string attributes (including rendering attributes and synthesized form values) at the cost of replay fidelity.
  (2026-08-05)

### Patch Changes

- Updated dependencies [[`2da12b8`](https://github.com/PostHog/posthog-js/commit/2da12b8cbe7c3fa2354bfc157a4db927ef5a3ac1)]:
  - @posthog/types@1.402.0

## 0.3.1

### Patch Changes

- [#4340](https://github.com/PostHog/posthog-js/pull/4340) [`4b8867c`](https://github.com/PostHog/posthog-js/commit/4b8867c1e3f752b29ae17339870bd7175d5117c5) Thanks [@marandaneto](https://github.com/marandaneto)! - Avoid redacting session replay network bodies when timestamps or UUID fragments resemble social security or credit card numbers.
  (2026-07-31)

## 0.3.0

### Minor Changes

- [#4300](https://github.com/PostHog/posthog-js/pull/4300) [`6b48a59`](https://github.com/PostHog/posthog-js/commit/6b48a59ed096a52f720a608ce59cc81c54c2ef4d) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Stream replayable remote config outcomes through shared browser extension clients.
  (2026-07-31)

## 0.2.5

### Patch Changes

- [#4325](https://github.com/PostHog/posthog-js/pull/4325) [`3bd8a2d`](https://github.com/PostHog/posthog-js/commit/3bd8a2d7599c0ee089594e27be39f3af171e5371) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix dead-click false positives on WebKit when the SDK uses an iframe-sourced MutationObserver fallback.
  (2026-07-30)
- Updated dependencies [[`3bd8a2d`](https://github.com/PostHog/posthog-js/commit/3bd8a2d7599c0ee089594e27be39f3af171e5371)]:
  - @posthog/core@1.45.3

## 0.2.4

### Patch Changes

- [#4284](https://github.com/PostHog/posthog-js/pull/4284) [`fbd457f`](https://github.com/PostHog/posthog-js/commit/fbd457fbba704e9b42ff02728eae42ea844c7fd7) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Reduce extension runtime and contract overhead by replacing the `CoreExtension` and capability-token registry with one host-provided `Client`. Extensions now access analytics, identity, session, events, remote config, transport, persistence, and logging directly from that client.

  Cross-extension `getExtension`/`provides` lookup and session lifecycle observation are no longer part of the shared contract. Extension cleanup is synchronous and best-effort: resources are released in reverse registration order, and Promise-returning legacy cleanup is not awaited but rejected Promises are contained. (2026-07-28)

## 0.2.3

### Patch Changes

- [#4272](https://github.com/PostHog/posthog-js/pull/4272) [`2551b08`](https://github.com/PostHog/posthog-js/commit/2551b0840a810d252e40e61eb529785a780020a2) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Replace the extension client `apiRequest` bridge with `sendRequest`, exposing the public project token and caller-directed request targets, headers, and browser transports.
  (2026-07-27)

## 0.2.2

### Patch Changes

- [#4240](https://github.com/PostHog/posthog-js/pull/4240) [`7210789`](https://github.com/PostHog/posthog-js/commit/7210789efa46a6e2a1aa51b2faba4f67187f6cf6) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add the shared extension runtime and `CoreExtension` capability contract, expose core observer and configuration payloads as deeply readonly views, allow key-value stores to return values synchronously or asynchronously, and expose host API response details. Nullish values passed to `set` follow host-native storage semantics; use `remove` to delete a key.
  (2026-07-27)

## 0.2.1

### Patch Changes

- [#4225](https://github.com/PostHog/posthog-js/pull/4225) [`4bf533a`](https://github.com/PostHog/posthog-js/commit/4bf533a629fafd0c525e6259ed27250ce1367964) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Represent extension capability tokens as branded runtime strings so independently compiled bundles resolve the same providers.
  (2026-07-23)

## 0.2.0

### Minor Changes

- [#4194](https://github.com/PostHog/posthog-js/pull/4194) [`d39b903`](https://github.com/PostHog/posthog-js/commit/d39b903f8f77e32f729703156fa5a9430d778104) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Move shared browser utility implementations into `@posthog/browser-common` and consume them directly from `posthog-js`.
  (2026-07-21)

## 0.1.0

### Minor Changes

- [#4190](https://github.com/PostHog/posthog-js/pull/4190) [`7b8a11c`](https://github.com/PostHog/posthog-js/commit/7b8a11cdefdede6614ea1f1812e48fd49a8a3671) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Initial publish
  (2026-07-17)
