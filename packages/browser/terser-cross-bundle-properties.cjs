// These properties are also used by separately emitted legacy extension bundles.
const globallyReservedPrivateProperties = ['_addCaptureHook', '_send_request']

const crossBundlePrivateProperties = [
    ...globallyReservedPrivateProperties,
    '_captureEvent',
    '_isCookieOnly',
    '_loadSavedSuppressionRules',
    '_onIdentityChanged',
    '_onOptOut',
    '_onIdentityCleared',
    '_originatedFromCaptureException',
    '_shouldDisableFlags',
    // The core's transport times the SDK's own requests through the metrics extension.
    '_timeRequest',
].sort()

// These names occur independently in both artifacts but are not exchanged across
// their boundary. Keep them classified so a new, unreviewed overlap fails the build.
const knownNonAbiOverlaps = [
    '_POSTHOG_REMOTE_CONFIG',
    '_batchKey',
    '_buffer',
    '_config',
    '_enqueue',
    '_error',
    '_events',
    '_extends',
    '_flush',
    '_get',
    '_instance',
    '_is_bot',
    '_loadRemoteConfigJSON',
    '_loadRemoteConfigJs',
    '_loadScript',
    '_log',
    '_logger',
    '_noTruncate',
    '_onRemoteConfig',
    '_persistence',
    '_queue',
    '_remove',
    '_runBeforeSend',
    '_set',
]

module.exports = {
    crossBundlePrivateProperties,
    globallyReservedPrivateProperties,
    knownNonAbiOverlaps,
}
