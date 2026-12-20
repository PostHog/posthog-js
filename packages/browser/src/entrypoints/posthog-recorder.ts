import {
    record as rrwebRecord,
    wasMaxDepthReached,
    resetMaxDepthState,
    getLastSnapshotCost,
    getMutationCost,
    getDeferredStylesheetStats,
    getDiscardedDurationSamples,
    getObserverInitFailures,
    resetSnapshotCostState,
} from '@posthog/rrweb-record'
import { getRecordConsolePlugin } from '@posthog/rrweb-plugin-console-record'
import { assignableWindow } from '../utils/globals'
import { getRecordNetworkPlugin } from '@posthog/browser-common/replay/network-plugin'
import { LazyLoadedSessionRecording } from '../extensions/replay/external/lazy-loaded-session-recorder'

assignableWindow.__PosthogExtensions__ = assignableWindow.__PosthogExtensions__ || {}
assignableWindow.__PosthogExtensions__.rrwebPlugins = { getRecordConsolePlugin, getRecordNetworkPlugin }
// a second evaluation of this bundle replaces the object, so keep the recorder that owns the page
const recorderOwner = assignableWindow.__PosthogExtensions__.rrweb?.recorderOwner
assignableWindow.__PosthogExtensions__.rrweb = {
    record: rrwebRecord,
    recorderOwner,
    version: 'v2',
    wasMaxDepthReached,
    resetMaxDepthState,
    getLastSnapshotCost,
    getMutationCost,
    getDeferredStylesheetStats,
    getDiscardedDurationSamples,
    getObserverInitFailures,
    resetSnapshotCostState,
}
assignableWindow.__PosthogExtensions__.initSessionRecording = (ph, documentWasEverVisible) =>
    new LazyLoadedSessionRecording(ph, documentWasEverVisible)
assignableWindow.__PosthogExtensions__.initSessionRecording.supportsSelectMasking = true
assignableWindow.__PosthogExtensions__.initSessionRecording.blocksSurveyLinks = true

export default rrwebRecord
