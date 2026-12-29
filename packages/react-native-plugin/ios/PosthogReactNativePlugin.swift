@_spi(PostHogInternal) import PostHog
import React

/// Meant for internally logging PostHog related things
private func hedgeLog(_ message: String) {
    print("[PostHog] \(message)")
}

#if !os(iOS)
    // Session replay is part of posthog-ios's iOS-only surface, so recording is a no-op on macOS.
    // Log once so a caller isn't left wondering why recording "started" but nothing arrives.
    private var didLogSessionReplayUnsupported = false
    private func logSessionReplayUnsupportedOnMacOS() {
        guard !didLogSessionReplayUnsupported else { return }
        didLogSessionReplayUnsupported = true
        hedgeLog("Session replay is not supported on macOS")
    }
#endif

/// Deduplication works on Android (both architectures), iOS (old architecture only), and macOS.
/// On the iOS new architecture, fatal JS exception events surface as a generic SIGABRT
/// crash event with no JS-error text in any field, so they currently cannot be filtered.
private let fatalJsErrorMarkers = ["Unhandled JS Exception", "ExceptionsManager.reportException", "facebook::jsi::JSError"]

private func containsFatalJsErrorMarker(_ text: String?) -> Bool {
    guard let text else { return false }
    return fatalJsErrorMarkers.contains { text.contains($0) }
}

private let fatalCaptureErrorCode = "PosthogReactNativePluginFatalCaptureError"
private let projectMismatchMessage = "PostHog is running natively for a different project token or host, so this call doesn't reach it."

/// How long a fatal capture waits for its request. JS gives the whole fatal path 2s
/// (`FATAL_PERSISTENCE_TIMEOUT_MS`) before React Native aborts the app.
private let fatalFlushTimeout: TimeInterval = 1.5

/// Holds the JS-approved properties for the thread on which the JS layer's own fatal capture
/// is running, so `beforeSend` can tell that capture apart from a native re-report of the same
/// crash — and can put back the values native's own enrichment would otherwise win.
private let jsFatalCaptureKey = "com.posthog.reactnative.jsFatalCapture"

private var jsFatalCaptureProperties: [String: Any]? {
    Thread.current.threadDictionary[jsFatalCaptureKey] as? [String: Any]
}

/// One file per launch for the fatal JS marker protocol. posthog-ios reports a crash only on the
/// next launch, so the state has to survive the crash. The file exists when the launch's JS layer
/// marks the fatals it sees; `messages` holds the starts of the most recent ones it marked.
private let jsFatalStateURL: URL? = FileManager.default
    .urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
    .appendingPathComponent(Bundle.main.bundleIdentifier ?? "", isDirectory: true)
    .appendingPathComponent("posthog-react-native-js-fatal-state.json")

private let jsFatalMessagesKey = "messages"

/// More fatals than this before the crash keep only the most recent ones.
private let maxJsFatalMessages = 10

/// Holds the previous launch's marker state, read and removed the first time this process uses
/// it — before `setup` or `markFatalExceptionHandled` can write this launch's state over it.
private final class JsFatalMarkers {
    static let shared = JsFatalMarkers()

    private let lock = NSLock()
    /// `nil` when the previous launch did not use the marker protocol.
    private var previousLaunch: [String: Any]?
    private var currentLaunch: [String: Any]?

    private init() {
        guard let url = jsFatalStateURL else { return }
        if let data = try? Data(contentsOf: url) {
            previousLaunch = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        }
        try? FileManager.default.removeItem(at: url)
    }

    /// Records that this launch's JS layer marks the fatals it sees.
    func useMarkers() throws {
        try updateCurrentLaunch { _ in }
    }

    /// Records the start of the message of a fatal this launch's JS layer saw.
    func markFatalHandled(message: String) throws {
        try updateCurrentLaunch { state in
            let messages = (state[jsFatalMessagesKey] as? [String] ?? []) + [message]
            state[jsFatalMessagesKey] = Array(messages.suffix(maxJsFatalMessages))
        }
    }

    private func updateCurrentLaunch(_ change: (inout [String: Any]) -> Void) throws {
        guard let url = jsFatalStateURL else {
            throw NSError(domain: fatalCaptureErrorCode, code: 0, userInfo: [
                NSLocalizedDescriptionKey: "no application support directory",
            ])
        }
        lock.lock()
        defer { lock.unlock() }
        var state = currentLaunch ?? [:]
        change(&state)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONSerialization.data(withJSONObject: state).write(to: url, options: .atomic)
        currentLaunch = state
    }

    /// Whether a native report of a fatal JS error duplicates a crash the JS layer captured.
    /// Reports from a launch without the protocol are always dropped, since that launch's JS layer
    /// captured every fatal its handler saw. Otherwise the first report consumes the markers and is
    /// dropped only when one of `texts` reports one of the marked messages.
    func isJsHandledFatal(_ texts: [String]) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard let previous = previousLaunch else { return true }
        previousLaunch = [:]
        let messages = previous[jsFatalMessagesKey] as? [String] ?? []
        return messages.contains { message in texts.contains { isJsFatalReport($0, of: message) } }
    }
}

/// Must match FATAL_MESSAGE_KEY_LENGTH in posthog-react-native's error tracking.
private let jsFatalMessageKeyLength = 80

/// Whether `text`, one field of a native fatal JS error report, reports the JS error whose message
/// starts with `message`. React Native writes `Unhandled JS Exception: <message>`, then `, stack:`
/// or the end of the field. A shorter message must end where the report's message ends, so a
/// marked `Error: ` does not match `Error: something else`.
private func isJsFatalReport(_ text: String, of message: String) -> Bool {
    guard let prefix = text.range(of: "Unhandled JS Exception: ") else { return false }
    // Unicode scalars, as JS truncates the message by code point and may split a character.
    let reported = text[prefix.upperBound...].unicodeScalars
    let marked = message.unicodeScalars
    guard reported.starts(with: marked) else { return false }
    if marked.count >= jsFatalMessageKeyLength { return true }
    let next = reported.dropFirst(marked.count).first
    return next == nil || next == "," || next == "\n"
}

/// The JS layer sends an ISO-8601 UTC timestamp (`Date#toISOString`). Parse it explicitly so
/// an unparseable value is a caller error rather than a silent substitution of "now", which
/// would attribute the crash to the wrong instant.
private let iso8601Formatter: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
}()

/// The fields of an exception that can carry React Native's fatal JS error text.
private func fatalJsErrorTexts(_ exception: [String: Any]) -> [String] {
    // New-architecture RN rethrows fatal JS errors as a C++ jsi::JSError (SIGABRT);
    // the JS-error text only survives in the signal's crash-info message.
    let mechanism = exception["mechanism"] as? [String: Any]
    let meta = mechanism?["meta"] as? [String: Any]
    let signal = meta?["signal"] as? [String: Any]
    return [exception["type"], exception["value"], signal?["crash_info_message"]].compactMap { $0 as? String }
}

/// The error texts of `event` when it is a native report of a fatal JS error, otherwise `nil`.
private func reactNativeFatalJsErrorTexts(_ event: PostHogEvent) -> [String]? {
    guard event.event == "$exception",
          let exceptionList = event.properties["$exception_list"] as? [[String: Any]]
    else { return nil }
    let texts = exceptionList.flatMap(fatalJsErrorTexts)
    return texts.contains { containsFatalJsErrorMarker($0) } ? texts : nil
}

/// Carries the distinct id and consent JS holds into `beforeSend` for the length of
/// `PostHogSDK.setup(_:)`.
///
/// `setup()` installs the push-open integration, which replays a tap that cold-launched the app
/// synchronously — before `setIdentify` can mirror that id into native storage, so the replayed
/// event would carry whatever identity the previous launch left behind, and before the JS layer
/// re-asserts its consent: the native SDK prefers the opt-out it persisted itself, so after an
/// earlier launch opted in, `config.optOut` no longer says what JS said and the replay is captured
/// for a user JS considers opted out. posthog-ios offers no seam for either earlier (its storage
/// manager is created inside `setup()`, with an internal initializer, and disabling the integration
/// to delay the replay discards the held tap instead of deferring it) — so both are applied on the
/// way out instead: the id is stamped, and a tap JS denied is dropped, consumed so a later opt-in
/// cannot resurrect it. Cleared once `setup()` returns, after which every event resolves its
/// identity and consent from native state as before.
private final class SetupWindow {
    private let lock = NSLock()
    private var distinctId: String?

    init(distinctId: String) {
        self.distinctId = distinctId.isEmpty ? nil : distinctId
    }

    var pendingDistinctId: String? {
        lock.lock()
        defer { lock.unlock() }
        return distinctId
    }

    func settled() {
        lock.lock()
        defer { lock.unlock() }
        distinctId = nil
    }
}

/// The key for a project's JS opt-out, mirrored to disk so early setup, which runs before JS,
/// captures nothing for a user JS opted out. Scoped to the project, so one project's consent never
/// starts another one.
private func optOutMirrorKey(projectToken: String, host: String) -> String {
    let trimmedHost = host.trimmingCharacters(in: .whitespacesAndNewlines)
    let normalizedHost = (trimmedHost.isEmpty ? PostHogConfig.defaultHost : trimmedHost)
        .lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    return "com.posthog.reactnative.optOut:\(projectToken.trimmingCharacters(in: .whitespacesAndNewlines)):\(normalizedHost)"
}

private func infoPlistValue<T>(_ key: String) -> T? {
    Bundle.main.object(forInfoDictionaryKey: "com.posthog.posthog.\(key)") as? T
}

/// Whether the shared instance is set up: posthog-ios answers an empty id until it is.
private var isSharedInstanceSetUp: Bool {
    !PostHogSDK.shared.getAnonymousId().isEmpty
}

/// Whether native holds an identified user other than the JS one, rather than an anonymous user or the
/// same person moving from anonymous to identified.
func isAnotherUser(_ nativeDistinctId: String, nativeAnonymousId: String, distinctId: String, anonymousId: String) -> Bool {
    !nativeDistinctId.isEmpty && nativeDistinctId != nativeAnonymousId && !distinctId.isEmpty
        && nativeDistinctId != distinctId && nativeDistinctId != anonymousId
}

// A nil identity token sends the request unauthenticated, which a project requiring
// identity verification rejects server-side. Log the reason so that failure is greppable
// and distinct from a host that deliberately returned nil.
private func declinePushIdentity(_ completion: (String?) -> Void, _ reason: String) {
    hedgeLog("Push subscription will be sent unauthenticated: \(reason)")
    completion(nil)
}

@objc(PosthogReactNativePlugin)
public class PosthogReactNativePlugin: RCTEventEmitter {
    private static let configLock = NSLock()
    private static var _ownConfig: PostHogConfig?

    /// The config the plugin set the shared instance up with. Static, because a JS reload creates a
    /// new module while the shared instance keeps running.
    private static var ownConfig: PostHogConfig? {
        get {
            configLock.lock()
            defer { configLock.unlock() }
            return _ownConfig
        }
        set {
            configLock.lock()
            defer { configLock.unlock() }
            _ownConfig = newValue
        }
    }

    private static var _bridgesIdentity = true

    private static var _mirrorsOptIn = true

    /// Whether an opt-in is stored for early setup on the next launch. `false` when JS keeps consent
    /// in memory and starts opted out, so a session-only opt-in doesn't outlive the session.
    private static var mirrorsOptIn: Bool {
        get {
            configLock.lock()
            defer { configLock.unlock() }
            return _mirrorsOptIn
        }
        set {
            configLock.lock()
            defer { configLock.unlock() }
            _mirrorsOptIn = newValue
        }
    }

    /// Serializes setting the shared instance up: early setup runs on the main thread while JS's
    /// setup() and isNativeSetUp() run on the module's queue.
    private static let setupLock = NSLock()

    /// Whether JS identity, consent, the session id and the app language are written to the shared
    /// instance. `false` once a JS reload brings another project, so its state never reaches the old one.
    private static var bridgesIdentity: Bool {
        get {
            configLock.lock()
            defer { configLock.unlock() }
            return _bridgesIdentity
        }
        set {
            configLock.lock()
            defer { configLock.unlock() }
            _bridgesIdentity = newValue
        }
    }

    private static var _replayGeneration: UInt64 = 0

    /// Moves on with every setup and every JS start or stop of replay, so a replay start deferred
    /// past one of them can tell it's stale.
    @discardableResult
    private static func bumpReplayGeneration() -> UInt64 {
        configLock.lock()
        defer { configLock.unlock() }
        _replayGeneration &+= 1
        return _replayGeneration
    }

    /// Whether nothing has changed replay since `generation`, and `config` still runs with JS identity.
    private static func isReplayGenerationCurrent(_ generation: UInt64, for config: PostHogConfig) -> Bool {
        configLock.lock()
        defer { configLock.unlock() }
        return _replayGeneration == generation && _bridgesIdentity && _ownConfig === config && config.storageManager != nil
    }

    /// The config of the running shared instance when the plugin set it up and JS identity follows
    /// it, otherwise `nil`.
    private static func runningConfig() -> PostHogConfig? {
        isSharedInstanceSetUp && bridgesIdentity ? activeOwnConfig() : nil
    }

    /// The plugin's own config while its instance is open. `close()` clears `storageManager`, after
    /// which app code may have set up an instance of its own.
    private static func activeOwnConfig() -> PostHogConfig? {
        guard let config = ownConfig, config.storageManager != nil else { return nil }
        return config
    }

    private static let appBeforeSendLock = NSLock()
    private static var appBeforeSend: [BeforeSendBlock] = []

    /// Adds a native `beforeSend` block that runs on every event the PostHog iOS SDK sends, on iOS
    /// and macOS, including the ones the JS `before_send` never sees.
    ///
    /// The JS `before_send` runs only on events captured from JS. Events the native SDK captures
    /// itself, such as crashes, push notification opens and session replay, reach only native
    /// blocks. JS events captured through the native SDK, such as a fatal JS error, pass through
    /// both. Blocks run in the order they're added, after the plugin's own block. Return the
    /// event, changed or not, to send it, or `nil` to drop it.
    ///
    /// A block applies from the moment it's added. Add blocks before the JS bundle loads, so they
    /// also see the crash reported from the previous launch.
    ///
    /// ```swift
    /// import posthog_react_native_plugin // `import PosthogReactNativePlugin` with full SwiftPM
    ///
    /// // AppDelegate.swift, in application(_:didFinishLaunchingWithOptions:),
    /// // before React Native starts
    /// PosthogReactNativePlugin.addBeforeSend { event in
    ///     event.event == "$exception" ? nil : event
    /// }
    /// ```
    public static func addBeforeSend(_ block: @escaping BeforeSendBlock) {
        appBeforeSendLock.lock()
        defer { appBeforeSendLock.unlock() }
        appBeforeSend.append(block)
    }

    private static func runAppBeforeSend(_ event: PostHogEvent) -> PostHogEvent? {
        appBeforeSendLock.lock()
        let blocks = appBeforeSend
        appBeforeSendLock.unlock()
        return blocks.reduce(Optional(event)) { current, block in current.flatMap(block) }
    }

    private static let pushIdentityEvent = "PostHogPushIdentityRequest"
    private static let replayNetworkStateEvent = "PostHogSessionReplayNetworkStateChanged"

    // This module dies on every bridge reload, so the provider closure resolves the live
    // module through this static weak reference at call time, not a captured setup-time one.
    // Written on the module's method queue and read on the main queue, so it's behind configLock.
    private static weak var _pushInstance: PosthogReactNativePlugin?
    private static var pushInstance: PosthogReactNativePlugin? {
        get {
            configLock.lock()
            defer { configLock.unlock() }
            return _pushInstance
        }
        set {
            configLock.lock()
            defer { configLock.unlock() }
            _pushInstance = newValue
        }
    }

    private static weak var _replayStateInstance: PosthogReactNativePlugin?
    private static var _replayStateUnsubscribe: (@Sendable () -> Void)?

    // Main-thread confined, like the rest of the identity-request bookkeeping below.
    private var hasPushListeners = false
    private var pushIdentityCompletions: [String: (String?) -> Void] = [:]

    #if os(iOS)
        /// The one opt-out that reaches both halves of push-open capture, named and read exactly as in
        /// posthog-flutter: `false` skips the launch hook below *and* forces the native config flag off
        /// in setup(), so the JS flag can't re-enable what the plist turned off.
        private static var plistCapturePushNotificationOpened: Bool {
            Bundle.main.object(forInfoDictionaryKey: "com.posthog.posthog.CAPTURE_PUSH_NOTIFICATION_OPENED") as? Bool ?? true
        }

        /// Runs at launch, before JS config exists, so the Info.plist key is the only way to skip it.
        @objc static func prewarmPushNotificationOpenCapture() {
            guard plistCapturePushNotificationOpened else { return }
            PostHogSDK.prewarmPushNotificationOpenCapture()
        }
    #endif

    public override func supportedEvents() -> [String]! {
        [
            PosthogReactNativePlugin.pushIdentityEvent,
            PosthogReactNativePlugin.replayNetworkStateEvent,
        ]
    }

    public override func startObserving() {
        DispatchQueue.main.async {
            self.hasPushListeners = true
            #if os(iOS)
                self.sendCurrentReplayNetworkState()
            #endif
        }
    }

    public override func stopObserving() {
        DispatchQueue.main.async { self.hasPushListeners = false }
    }

    public override func invalidate() {
        #if os(iOS)
            PosthogReactNativePlugin.clearReplayNetworkStateSubscription(ifOwnedBy: self)
        #endif
        super.invalidate()
    }

    #if os(iOS)
        /// Only the plugin's own instance proves which project runs, so an app-owned one, also one set
        /// up after `close()`, never takes JS network records. Checked per use, as app code can replace
        /// the instance at any time.
        private static func activeReplayStateInstance() -> PosthogReactNativePlugin? {
            // Outside the lock: runningConfig() takes it.
            guard runningConfig() != nil else { return nil }
            configLock.lock()
            defer { configLock.unlock() }
            return _replayStateInstance
        }

        private func ownsReplayNetworkState() -> Bool {
            PosthogReactNativePlugin.activeReplayStateInstance() === self
        }

        private static func replayNetworkStateDict(_ state: PostHogSessionReplayNetworkCaptureState) -> [String: Any] {
            [
                "replayActive": state.replayActive,
                "optedOut": state.optedOut,
                "explicitlyStopped": state.explicitlyStopped,
                "replayActivationGeneration": state.replayActivationGeneration,
                "stopGeneration": state.stopGeneration,
                "lifecycleGeneration": state.lifecycleGeneration,
                "remoteNetworkTimingEnabled": state.remoteNetworkTimingEnabled,
                "remoteRecordHeaders": state.remoteRecordHeaders,
                "remoteRecordBody": state.remoteRecordBody,
                "headersDisableGeneration": state.headersDisableGeneration,
                "bodyDisableGeneration": state.bodyDisableGeneration,
            ]
        }

        /// Sends `state` to the subscribed module. When the plugin's own instance no longer runs, such
        /// as after `close()`, JS gets an inactive state instead, so it stops capturing and never sees
        /// the state of an instance app code set up. The generations stay native's: JS compares them,
        /// and posthog-ios counts them across setups. Main thread only.
        private static func sendReplayNetworkState(_ state: PostHogSessionReplayNetworkCaptureState) {
            configLock.lock()
            let subscribed = _bridgesIdentity ? _replayStateInstance : nil
            configLock.unlock()
            guard let subscribed, subscribed.hasPushListeners else { return }
            var body = replayNetworkStateDict(state)
            if runningConfig() == nil {
                body["replayActive"] = false
                body["explicitlyStopped"] = false
                body["optedOut"] = true
                body["remoteNetworkTimingEnabled"] = false
                body["remoteRecordHeaders"] = false
                body["remoteRecordBody"] = false
            }
            subscribed.sendEvent(withName: replayNetworkStateEvent, body: body)
        }

        /// Reads the state on the main thread, where changes are sent too, so it can't land after a newer one.
        private func sendCurrentReplayNetworkState() {
            PosthogReactNativePlugin.configLock.lock()
            let isSubscribed = PosthogReactNativePlugin._replayStateInstance === self
            PosthogReactNativePlugin.configLock.unlock()
            guard isSubscribed else { return }
            PosthogReactNativePlugin.sendReplayNetworkState(PostHogSDK.shared.sessionReplayNetworkCaptureState())
        }

        private static func clearReplayNetworkStateSubscription(ifOwnedBy owner: PosthogReactNativePlugin? = nil) {
            configLock.lock()
            if let owner, _replayStateInstance !== owner {
                configLock.unlock()
                return
            }
            let previous = _replayStateUnsubscribe
            _replayStateUnsubscribe = nil
            _replayStateInstance = nil
            configLock.unlock()
            previous?()
        }

        private func installReplayNetworkStateSubscription() {
            PosthogReactNativePlugin.configLock.lock()
            let previous = PosthogReactNativePlugin._replayStateUnsubscribe
            PosthogReactNativePlugin._replayStateInstance = self
            PosthogReactNativePlugin._replayStateUnsubscribe = nil
            PosthogReactNativePlugin.configLock.unlock()
            previous?()

            let unsubscribe = PostHogSDK.shared.onSessionReplayNetworkCaptureStateChanged { state in
                DispatchQueue.main.async { PosthogReactNativePlugin.sendReplayNetworkState(state) }
            }
            PosthogReactNativePlugin.configLock.lock()
            guard PosthogReactNativePlugin._bridgesIdentity,
                  PosthogReactNativePlugin._replayStateInstance === self
            else {
                PosthogReactNativePlugin.configLock.unlock()
                unsubscribe()
                return
            }
            PosthogReactNativePlugin._replayStateUnsubscribe = unsubscribe
            PosthogReactNativePlugin.configLock.unlock()

            DispatchQueue.main.async { [weak self] in self?.sendCurrentReplayNetworkState() }
        }
    #endif

    @objc(setup:sdkOptions:pluginConfig:resolve:reject:)
    func setup(
        sessionId: String, sdkOptions: [String: Any], pluginConfig: [String: Any]?,
        resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock
    ) {
        let pluginConfig = pluginConfig ?? [:]
        let sessionReplayConfig = pluginConfig["sessionReplay"] as? [String: Any] ?? [:]
        let errorTrackingConfig = pluginConfig["errorTracking"] as? [String: Any] ?? [:]
        let exceptionStepsConfig = errorTrackingConfig["exceptionSteps"] as? [String: Any] ?? [:]

        setupNativeSdk(
            sessionId: sessionId,
            sdkOptions: sdkOptions,
            sessionReplayEnabled: sessionReplayConfig["enabled"] as? Bool ?? false,
            sdkReplayConfig: sessionReplayConfig["sdkReplayConfig"] as? [String: Any] ?? [:],
            decideReplayConfig: sessionReplayConfig["decideReplayConfig"] as? [String: Any] ?? [:],
            nativeErrorTrackingAutocapture: errorTrackingConfig["nativeAutocapture"] as? Bool ?? false,
            fatalExceptionMarker: errorTrackingConfig["fatalExceptionMarker"] as? Bool ?? false,
            exceptionStepsConfig: exceptionStepsConfig,
            pushConfig: pluginConfig["push"] as? [String: Any] ?? [:],
            rageClickConfig: pluginConfig["rageClick"] as? [String: Any] ?? [:],
            resolve: resolve
        )
    }

    private func setupNativeSdk(
        sessionId: String,
        sdkOptions: [String: Any],
        sessionReplayEnabled: Bool,
        sdkReplayConfig: [String: Any],
        decideReplayConfig: [String: Any],
        nativeErrorTrackingAutocapture: Bool,
        fatalExceptionMarker: Bool,
        exceptionStepsConfig: [String: Any],
        pushConfig: [String: Any],
        rageClickConfig: [String: Any],
        resolve: RCTPromiseResolveBlock
    ) {
        Self.setupLock.lock()
        defer { Self.setupLock.unlock() }
        PosthogReactNativePlugin.bumpReplayGeneration()
        if sessionId.isEmpty {
            hedgeLog("Invalid empty sessionId provided.")
            resolve(nil)
            return
        }

        guard let projectToken = sdkOptions["projectToken"] as? String, !projectToken.isEmpty else {
            hedgeLog("setup() needs sdkOptions.projectToken, which posthog-react-native sends from 4.88.4. Native PostHog stays off.")
            resolve(nil)
            return
        }
        let host = sdkOptions["host"] as? String ?? PostHogConfig.defaultHost
        let debug = sdkOptions["debug"] as? Bool ?? false

        let distinctId = sdkOptions["distinctId"] as? String ?? ""
        let anonymousId = sdkOptions["anonymousId"] as? String ?? ""
        let jsOptedOut = sdkOptions["optOut"] as? Bool ?? false
        let sdkVersion = sdkOptions["sdkVersion"] as? String ?? ""

        // posthog-ios ignores a second setup(), so when the shared instance is already running, such
        // as after a JS reload, use it instead of building a config it would reject, unless it
        // belongs to another project.
        let adopting = isSharedInstanceSetUp
        if adopting {
            PosthogReactNativePlugin.bridgesIdentity = Self.isSameProjectAsRunning(projectToken: projectToken, host: host)
            guard PosthogReactNativePlugin.bridgesIdentity else {
                hedgeLog("PostHog is already running natively with a different project token or host than the ones passed to posthog-react-native, so it keeps its own identity and settings until the app restarts.")
                if jsOptedOut {
                    Self.applyOptOut(true)
                }
                // The JS push identity provider now belongs to another project.
                PosthogReactNativePlugin.pushInstance = nil
                #if os(iOS)
                    PosthogReactNativePlugin.clearReplayNetworkStateSubscription()
                    // Like the opt-out above, turning capture off in the app reaches the running instance even on
                    // mismatch. The other project's remote config, which can also turn it off, doesn't.
                    if sdkReplayConfig["networkCaptureOffLocally"] as? Bool == true {
                        Self.turnOffNetworkTelemetry()
                    }
                    // JS can't tell on its own, and a client's mask callback has to see what this instance records.
                    resolve([
                        "projectMismatch": true,
                        "recordsNetwork": Self.activeOwnConfig()?.sessionReplayConfig.captureNetworkTelemetry ?? false,
                    ])
                #else
                    resolve(nil)
                #endif
                return
            }
        }
        // Stored for early setup on the next launch. Only this project's opt-in: another project's
        // would start this one opted in. Default true: an older JS layer doesn't send it.
        PosthogReactNativePlugin.mirrorsOptIn = sdkOptions["persistOptIn"] as? Bool ?? true
        UserDefaults.standard.set(
            jsOptedOut || !PosthogReactNativePlugin.mirrorsOptIn,
            forKey: optOutMirrorKey(projectToken: projectToken, host: host)
        )

        // React Native rethrows fatal JS errors natively (RCTFatalException / ExceptionsManager).
        // Drop that report only when the JS layer saw the crash. Fatals that bypass the JS handler,
        // such as React render errors, have no marker and are reported natively instead.
        // A JS layer that sends no flag marks nothing, so its launch's reports are always dropped.
        if fatalExceptionMarker {
            do {
                try JsFatalMarkers.shared.useMarkers()
            } catch {
                hedgeLog("Failed to record the fatal JS marker state: \(error.localizedDescription)")
            }
        }

        PostHogSessionManager.shared.setSessionId(sessionId)
        // Set before setup so the push open setup captures on a cold launch carries it. The shared
        // instance keeps it across setup, and nil clears a value an earlier JS client left.
        PostHogSDK.shared.setAppLanguage(sdkOptions["appLanguage"] as? String)

        if adopting {
            let adopted = adoptRunningInstance(
                sessionId: sessionId,
                distinctId: distinctId,
                anonymousId: anonymousId,
                optOut: sdkOptions["optOut"] as? Bool,
                preloadFeatureFlags: sdkOptions["preloadFeatureFlags"] as? Bool ?? true,
                sessionReplayEnabled: sessionReplayEnabled,
                sdkReplayConfig: sdkReplayConfig,
                nativeErrorTrackingAutocapture: nativeErrorTrackingAutocapture,
                pushConfig: pushConfig
            )
            #if os(iOS)
                installReplayNetworkStateSubscription()
                // Tells JS its network options have no effect here, so it can warn the app.
                resolve(adopted ? nil : ["networkCaptureApplied": false])
            #else
                _ = adopted
                resolve(nil)
            #endif
            return
        }

        let config = PostHogConfig(projectToken: projectToken, host: host)
        PosthogReactNativePlugin.applyReactNativeDefaults(config)
        config.debug = debug
        config.errorTrackingConfig.autoCapture = nativeErrorTrackingAutocapture

        // Keep the native exception-steps buffer aligned with the JS layer (one logical buffer).
        if let enabled = exceptionStepsConfig["enabled"] as? Bool {
            config.errorTrackingConfig.exceptionSteps.enabled = enabled
        }
        if let maxBytes = exceptionStepsConfig["maxBytes"] as? Int {
            config.errorTrackingConfig.exceptionSteps.maxBytes = maxBytes
        }

        #if os(iOS) || targetEnvironment(macCatalyst)
            if let enabled = rageClickConfig["enabled"] as? Bool {
                config.rageClickConfig.enabled = enabled
            }
            if let minimumTapCount = rageClickConfig["minimumTapCount"] as? Int {
                config.rageClickConfig.minimumTapCount = minimumTapCount
            }
            if let thresholdPoints = rageClickConfig["thresholdPoints"] as? Double {
                config.rageClickConfig.thresholdPoints = CGFloat(thresholdPoints)
            }
            if let timeoutInterval = rageClickConfig["timeoutInterval"] as? Double {
                config.rageClickConfig.timeoutInterval = timeoutInterval
            }
        #endif

        let setupWindow = SetupWindow(distinctId: distinctId)
        // Every exit below is past the point where native storage carries the ids, or past a
        // failure that left the SDK disabled, so no path can leave the window armed.
        defer { setupWindow.settled() }
        PosthogReactNativePlugin.setBeforeSend(config, setupWindow: setupWindow)

        PosthogReactNativePlugin.applySessionReplayConfig(
            config, enabled: sessionReplayEnabled, sdkReplayConfig: sdkReplayConfig
        )
        #if os(iOS)
            if let endpoint = decideReplayConfig["endpoint"] as? String, !endpoint.isEmpty {
                config.snapshotEndpoint = endpoint
            }
        #endif

        let flushAt = sdkOptions["flushAt"] as? Int ?? 20
        config.flushAt = flushAt

        config.optOut = jsOptedOut
        // JS owns flags; it tells us when the native preload would be a duplicate. posthog-ios
        // has no remoteConfig switch to mirror — it deprecated the option and always loads.
        config.preloadFeatureFlags = sdkOptions["preloadFeatureFlags"] as? Bool ?? true

        // Forward custom headers (e.g. Authorization for a reverse proxy) so the native SDK
        // attaches them to the requests it sends directly (session replay, crash uploads).
        // Keep only string values so a stray non-string doesn't drop every header (matches Android).
        if let rawHeaders = sdkOptions["requestHeaders"] as? [String: Any] {
            config.requestHeaders = rawHeaders.compactMapValues { $0 as? String }
        }

        if !sdkVersion.isEmpty {
            postHogSdkName = "posthog-react-native"
            postHogVersion = sdkVersion
        }

        // Only set when present: setup() from a posthog-react-native that predates push sends
        // no push config, and there the native defaults (both true) must win, matching posthog-ios.
        if let capturePushSubscriptions = pushConfig["capturePushNotificationSubscriptions"] as? Bool {
            config.capturePushNotificationSubscriptions = capturePushSubscriptions
        }
        if let capturePushOpened = pushConfig["capturePushNotificationOpened"] as? Bool {
            config.capturePushNotificationOpened = capturePushOpened
        }
        #if os(iOS)
            // Only ever turns capture off: the plist is the app's build-time kill switch, so it wins
            // over the JS flag, while a plist `true` leaves a JS opt-out alone.
            if !PosthogReactNativePlugin.plistCapturePushNotificationOpened {
                config.capturePushNotificationOpened = false
            }
        #endif

        // Installed only when JS asked for it: an uninvited bridging provider would change
        // how the native SDK handles a 401 on the subscription call.
        if pushConfig["pushIdentityProviderEnabled"] as? Bool == true {
            PosthogReactNativePlugin.pushInstance = self
            config.pushIdentityProvider = PosthogReactNativePlugin.makePushIdentityProvider()
        }

        PostHogSDK.shared.setup(config)

        guard let storageManager = config.storageManager else {
            hedgeLog("Storage manager is not available in the config.")
            resolve(nil)
            return
        }
        PosthogReactNativePlugin.ownConfig = config
        PosthogReactNativePlugin.bridgesIdentity = true

        setIdentify(storageManager, distinctId: distinctId, anonymousId: anonymousId)
        #if os(iOS)
            installReplayNetworkStateSubscription()
        #endif

        resolve(nil)
    }

    // Resolves the live module at call time, so it outlives the module that installed it.
    private static func makePushIdentityProvider() -> @Sendable (String, String, @escaping @Sendable (String?) -> Void) -> Void {
        { distinctId, appId, completion in
            DispatchQueue.main.async {
                guard PosthogReactNativePlugin.bridgesIdentity else {
                    declinePushIdentity(completion, "JS runs another project's PostHog client")
                    return
                }
                guard let instance = PosthogReactNativePlugin.pushInstance, instance.hasPushListeners else {
                    declinePushIdentity(completion, "no JS listener attached")
                    return
                }
                let requestId = UUID().uuidString
                instance.pushIdentityCompletions[requestId] = completion
                instance.sendEvent(
                    withName: PosthogReactNativePlugin.pushIdentityEvent,
                    body: ["requestId": requestId, "distinctId": distinctId, "appId": appId]
                )
                // The native SDK's own 10s mint watchdog handles the fallback; this only
                // drops the entry so a late JS reply is ignored and the closure doesn't leak.
                DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak instance] in
                    instance?.pushIdentityCompletions.removeValue(forKey: requestId)
                }
            }
        }
    }

    /// Settings the plugin applies to every config it builds.
    private static func applyReactNativeDefaults(_ config: PostHogConfig) {
        config.captureApplicationLifecycleEvents = false
        config.captureScreenViews = false
        // JS owns consent: posthog-js core keeps its own store, so `config.optOut` is the answer,
        // not a default the SDK may override from its own disk copy.
        config.persistOptOut = false
        // React Native apps usually translate in JS, so the bundle's localization is often just the
        // development region. JS reports the language it displays through setAppLanguage instead.
        config.detectAppLanguage = false
        #if os(iOS)
            // Surveys render in JS, so turn off native surveys whenever posthog-ios was built with them.
            // `config.surveys` exists only when posthog-ios's `Surveys` trait is on. SwiftPM turns the
            // trait on if any package in the app asks for posthog-ios's default traits, even though
            // Package.swift leaves it out, so check for the setter at runtime.
            if config.responds(to: NSSelectorFromString("setSurveys:")) {
                config.setValue(false, forKey: "surveys")
            }
        #endif
    }

    private static func setBeforeSend(_ config: PostHogConfig, setupWindow: SetupWindow?) {
        let jsFatalMarkers = JsFatalMarkers.shared
        let pluginBeforeSend: BeforeSendBlock = { event in
            // The JS layer's own fatal capture is the event we want; only native re-reports
            // of a crash JS already captured are duplicates. Matching the event name as well
            // as the thread-local keeps anything else posthog-ios emits on this thread during
            // the call from having this event's properties written over it.
            if event.event == "$exception", let jsProperties = jsFatalCaptureProperties {
                // posthog-ios 4.0 lets caller properties win over its own values, so this
                // re-applies what JS already sent. It keeps what JS decided final —
                // `$process_person_profile` from `personProfiles: 'never'`, or any value the
                // app's `before_send` rewrote.
                // On Android, the module restores only `$process_person_profile` and `$is_identified`.
                // A null `$is_identified` from JS removes native's value, as on Android.
                for (key, value) in jsProperties {
                    if key == "$is_identified", value is NSNull {
                        event.properties.removeValue(forKey: key)
                    } else {
                        event.properties[key] = value
                    }
                }
                return event
            }
            if let texts = reactNativeFatalJsErrorTexts(event) {
                return jsFatalMarkers.isJsHandledFatal(texts) ? nil : event
            }
            // Only the replayed tap. `setup()` also replays the previous launch's crash report,
            // and that `$exception` carries the distinct id recorded at crash time, which stands.
            if event.event == "$push_notification_opened", let distinctId = setupWindow?.pendingDistinctId {
                event.distinctId = distinctId
            }
            return event
        }
        // The app's blocks run after the plugin's, so they see the properties JS decided and
        // can't strip the text the fatal JS dedupe reads. They're read per event, so blocks the
        // app adds after setup apply too.
        config.setBeforeSend(pluginBeforeSend, { event in PosthogReactNativePlugin.runAppBeforeSend(event) })
    }

    // Surveys and session replay are iOS-only in posthog-ios, so the APIs below
    // don't exist on macOS. macOS gets error tracking only.
    /// Writes only the values that differ, so a reload that changes nothing leaves the running
    /// recorder's config alone. `willChange` runs once, before the first write.
    private static func applySessionReplayConfig(
        _ config: PostHogConfig, enabled: Bool, sdkReplayConfig: [String: Any],
        willChange: (() -> Void)? = nil
    ) {
        #if os(iOS)
            var notified = false
            func update<Root: AnyObject, Value: Equatable>(_ root: Root, _ keyPath: ReferenceWritableKeyPath<Root, Value>, _ value: Value) {
                guard root[keyPath: keyPath] != value else { return }
                if !notified {
                    notified = true
                    willChange?()
                }
                root[keyPath: keyPath] = value
            }
            let replayConfig = config.sessionReplayConfig

            // Always apply the session replay configuration so that recording started later
            // (e.g. startRecording or a linked feature flag) uses the right masking;
            // sessionReplayEnabled only controls whether recording starts at setup.
            update(config, \.sessionReplay, enabled)
            update(replayConfig, \.captureTouches, sdkReplayConfig["captureTouches"] as? Bool ?? true)
            update(replayConfig, \.maskAllTextInputs, sdkReplayConfig["maskAllTextInputs"] as? Bool ?? true)
            update(replayConfig, \.maskAllImages, sdkReplayConfig["maskAllImages"] as? Bool ?? true)
            update(replayConfig, \.maskAllSandboxedViews, sdkReplayConfig["maskAllSandboxedViews"] as? Bool ?? true)

            let throttleDelayMs = sdkReplayConfig["throttleDelayMs"] as? Int ?? 1000
            update(replayConfig, \.throttleDelay, Double(throttleDelayMs) / 1000.0)

            update(replayConfig, \.captureNetworkTelemetry, sdkReplayConfig["captureNetworkTelemetry"] as? Bool ?? true)
            update(replayConfig, \.captureLogs, sdkReplayConfig["captureLog"] as? Bool ?? true)
            update(replayConfig, \.sampleRate, sdkReplayConfig["sampleRate"] as? NSNumber)

            // posthog-ios 4.0 removed background capture, so screenshotModeBackgroundCapture is ignored.
            update(replayConfig, \.captureMethod, sdkReplayConfig["iOSCaptureMethod"] as? String == "gpu" ? .gpu : .standard)
        #endif
    }

    #if os(iOS)
        /// Stops native network recording on the plugin's running instance, leaving its other settings alone.
        private static func turnOffNetworkTelemetry() {
            guard let config = activeOwnConfig(), config.sessionReplayConfig.captureNetworkTelemetry else { return }
            // The recorder reads the setting while it runs, so change it on a stopped one.
            let wasActive = PostHogSDK.shared.isSessionReplayActive()
            if wasActive {
                PostHogSDK.shared.stopSessionRecording()
            }
            config.sessionReplayConfig.captureNetworkTelemetry = false
            if wasActive {
                PostHogSDK.shared.startSessionRecording(resumeCurrent: true)
            }
        }
    #endif

    /// Mirrors JS state into a shared instance that was set up before this `setup()`. Returns
    /// `false` when app code owns the instance, so the JS replay settings weren't applied.
    ///
    /// Identity, consent, the app language and the session id can change at runtime, so they
    /// follow JS. Settings posthog-ios reads only at setup, such as crash autocapture, push flags and
    /// request headers, stay as the earlier setup left them. Replay masking follows JS, since
    /// posthog-ios reads it when recording starts.
    private func adoptRunningInstance(
        sessionId: String,
        distinctId: String,
        anonymousId: String,
        optOut: Bool?,
        preloadFeatureFlags: Bool,
        sessionReplayEnabled: Bool,
        sdkReplayConfig: [String: Any],
        nativeErrorTrackingAutocapture: Bool,
        pushConfig: [String: Any]
    ) -> Bool {
        let pushIdentityProviderEnabled = pushConfig["pushIdentityProviderEnabled"] as? Bool == true
        PosthogReactNativePlugin.pushInstance = pushIdentityProviderEnabled ? self : nil
        guard let config = PosthogReactNativePlugin.runningConfig() else {
            // Unlike Android, identity doesn't follow JS here: posthog-ios keeps an app-owned
            // instance's config, and so its storage, private.
            hedgeLog("PostHog was set up by app code, not @posthog/react-native-plugin, so native events keep their own identity and replay settings. Use the plugin's Info.plist keys instead. JS network headers and bodies aren't captured, and maskCapturedNetworkRequest doesn't see what native network recording captures. Set sessionReplayConfig.captureNetworkTelemetry = false in the app's PostHogConfig to turn it off.")
            if let optOut {
                PosthogReactNativePlugin.applyOptOut(optOut)
            }
            // optIn() starts a native session on an app-owned instance; JS owns the session id.
            PostHogSessionManager.shared.setSessionId(sessionId)
            return false
        }
        if nativeErrorTrackingAutocapture != config.errorTrackingConfig.autoCapture {
            hedgeLog("PostHog was set up natively before React Native, so the native crash autocapture setting from JS isn't applied.")
        }
        // Consent comes first: posthog-ios ignores replay start and stop while opted out and applies
        // the last replay intent on optIn(), and reset() re-registers push unless opted out. Opting out
        // also stops the recorder without clearing that intent, so the replay settings below change on
        // a stopped recorder.
        if optOut == true {
            #if os(iOS)
                // Clear the replay intent while still opted in (ignored when already opted out), so a
                // later optIn() doesn't restart a recording JS has turned off.
                if !sessionReplayEnabled {
                    PostHogSDK.shared.stopSessionRecording()
                }
            #endif
            PostHogSDK.shared.optOut()
        }
        // postHogVersion stays as the first setup set it: posthog-ios reads it unsynchronized, so
        // it can't change while the SDK runs. snapshotEndpoint does too: the recorder's uploads read
        // it, and posthog-ios keeps it current from /config.
        PosthogReactNativePlugin.applySessionReplayConfig(
            config, enabled: sessionReplayEnabled, sdkReplayConfig: sdkReplayConfig,
            willChange: {
                // The recorder reads these while it runs; stop it first. The end of this method
                // restarts it when JS wants replay.
                #if os(iOS)
                    if PostHogSDK.shared.isSessionReplayActive() {
                        PostHogSDK.shared.stopSessionRecording()
                    }
                #endif
            }
        )
        // Never cleared: posthog-ios reads it unsynchronized. When a reloaded bundle stops bridging push
        // identity, no module is registered, so the provider declines every request.
        if pushIdentityProviderEnabled, config.pushIdentityProvider == nil {
            config.pushIdentityProvider = PosthogReactNativePlugin.makePushIdentityProvider()
        }

        let switchedUser = isAnotherUser(
            PostHogSDK.shared.getDistinctId(), nativeAnonymousId: PostHogSDK.shared.getAnonymousId(),
            distinctId: distinctId, anonymousId: anonymousId
        )
        // Early setup skips the flag preload, but replay's linked flag needs native flags.
        let loadFlags = preloadFeatureFlags && !config.preloadFeatureFlags
        if loadFlags {
            config.preloadFeatureFlags = true
        }
        if switchedUser {
            // A logout or account switch while JS reloaded: reset() unregisters the previous user's
            // push subscription, so it must run before the new ids are written.
            PostHogSDK.shared.reset()
        }
        if let storageManager = config.storageManager {
            setIdentify(storageManager, distinctId: distinctId, anonymousId: anonymousId)
        }
        if optOut == false {
            PostHogSDK.shared.optIn()
        }
        #if os(iOS)
            // Only once opted in: JS arms replay even while opted out, so a later opt-in can start it.
            if !PostHogSDK.shared.isOptOut() {
                if sessionReplayEnabled {
                    PostHogSDK.shared.startSessionRecording(resumeCurrent: true)
                } else {
                    PostHogSDK.shared.stopSessionRecording()
                }
            }
        #endif
        if switchedUser || loadFlags {
            // reset() cleared the replay flag and loaded flags for its own anonymous id, and early
            // setup loads none, so the start above can't record yet. Load them for the user JS just
            // set, then start again, unless a JS stop or start, another setup, or close() came first.
            #if os(iOS)
                let generation = PosthogReactNativePlugin.bumpReplayGeneration()
                PostHogSDK.shared.reloadFeatureFlags { _ in
                    if sessionReplayEnabled,
                       PosthogReactNativePlugin.isReplayGenerationCurrent(generation, for: config),
                       !PostHogSDK.shared.isOptOut()
                    {
                        PostHogSDK.shared.startSessionRecording(resumeCurrent: true)
                    }
                }
            #else
                PostHogSDK.shared.reloadFeatureFlags()
            #endif
        }
        return true
    }

    /// Whether the running shared instance is the project JS asks for. Only the plugin's own instance
    /// can be checked: posthog-ios keeps an app-owned instance's config private.
    private static func isSameProjectAsRunning(projectToken: String, host: String) -> Bool {
        guard let config = activeOwnConfig() else { return true }
        // PostHogConfig trims both and replaces a blank host with the default, so compare them that way.
        let trimmedHost = host.trimmingCharacters(in: .whitespacesAndNewlines)
        return config.projectToken == projectToken.trimmingCharacters(in: .whitespacesAndNewlines)
            && sameHost(config.host, trimmedHost.isEmpty ? PostHogConfig.defaultHost : trimmedHost)
    }

    private static func sameHost(_ running: URL, _ host: String) -> Bool {
        func normalized(_ value: String) -> String {
            value.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        }
        return normalized(running.absoluteString) == normalized(host)
    }

    private static func applyOptOut(_ optOut: Bool) {
        // Stored under the project it applies to: the plugin's running instance, or before setup the
        // Info.plist's, which only an opt-out can safely reach. An app-owned instance's is unknown.
        if let config = activeOwnConfig() {
            UserDefaults.standard.set(
                optOut || !mirrorsOptIn,
                forKey: optOutMirrorKey(projectToken: config.projectToken, host: config.host.absoluteString)
            )
        } else if optOut, !isSharedInstanceSetUp, !earlySetupProjectToken.isEmpty {
            UserDefaults.standard.set(true, forKey: optOutMirrorKey(projectToken: earlySetupProjectToken, host: earlySetupHost))
        }
        if optOut {
            PostHogSDK.shared.optOut()
        } else {
            PostHogSDK.shared.optIn()
        }
    }

    #if os(iOS)
        /// Sets the shared instance up at launch from the app's Info.plist, before JS runs, so events
        /// native code captures early, such as App Intents run in the background, aren't dropped.
        ///
        /// Runs only when the Info.plist has `com.posthog.posthog.PROJECT_TOKEN` and
        /// `com.posthog.posthog.AUTO_INIT` isn't `false`, and once JS has run. The config is the one
        /// the plugin builds from JS, minus what only JS knows: no feature flag preload and no crash
        /// autocapture. It runs only for a project JS last reported opted in.
        @objc static func setupEarlyFromInfoPlist() {
            let projectToken = earlySetupProjectToken
            guard !projectToken.isEmpty else { return }
            if infoPlistValue("AUTO_INIT") as Bool? == false {
                hedgeLog("com.posthog.posthog.AUTO_INIT is false, so PostHog is set up when JS starts.")
                return
            }
            // Never waits on the main thread: when JS's setup() holds the lock, it sets PostHog up.
            guard setupLock.try() else {
                hedgeLog("JS is setting PostHog up, so the Info.plist keys are ignored.")
                return
            }
            defer { setupLock.unlock() }
            if isSharedInstanceSetUp {
                hedgeLog("PostHog is already set up, so the Info.plist keys are ignored.")
                return
            }
            let host = earlySetupHost
            // Only once JS has opted this project in: until JS has run there's no consent to follow,
            // and an opted-out setup would capture nothing yet still fetch remote config, withdraw an
            // existing push subscription and drop a held push open. JS sets native up instead.
            guard UserDefaults.standard.object(forKey: optOutMirrorKey(projectToken: projectToken, host: host)) as? Bool == false else {
                hedgeLog("JS hasn't opted this project in yet, so PostHog is set up when JS starts.")
                return
            }

            let config = PostHogConfig(projectToken: projectToken, host: host)
            applyReactNativeDefaults(config)
            config.debug = infoPlistValue("DEBUG") as Bool? ?? false
            config.preloadFeatureFlags = false
            config.capturePushNotificationOpened = plistCapturePushNotificationOpened
            config.capturePushNotificationSubscriptions = infoPlistValue("CAPTURE_PUSH_NOTIFICATION_SUBSCRIPTIONS") as Bool? ?? true
            setBeforeSend(config, setupWindow: nil)
            // Before setup: posthog-ios reads it to leave session ids to JS.
            postHogSdkName = "posthog-react-native"

            PostHogSDK.shared.setup(config)
            if config.storageManager != nil {
                ownConfig = config
            }
        }
    #endif

    @objc(startSession:resolve:reject:)
    func startSession(
        sessionId: String, resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock
    ) {
        if sessionId.isEmpty {
            hedgeLog("Invalid empty sessionId provided.")
            resolve(nil)
            return
        }
        guard PosthogReactNativePlugin.bridgesIdentity else {
            resolve(nil)
            return
        }
        PostHogSessionManager.shared.setSessionId(sessionId)
        PostHogSDK.shared.startSession()
        resolve(nil)
    }

    @objc(isEnabled:reject:)
    func isEnabled(resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
        #if os(iOS)
            resolve(PosthogReactNativePlugin.bridgesIdentity && PostHogSDK.shared.isSessionReplayActive())
        #else
            // Session replay is unsupported on macOS.
            resolve(false)
        #endif
    }

    @objc(getSessionReplayDebugProperties:reject:)
    func getSessionReplayDebugProperties(resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
        #if os(iOS)
            resolve(PosthogReactNativePlugin.bridgesIdentity ? PostHogSDK.shared.sessionReplayDebugProperties() : [:])
        #else
            // Session replay is unsupported on macOS.
            resolve([:])
        #endif
    }

    @objc(setSessionReplayMinimumDuration:resolve:reject:)
    func setSessionReplayMinimumDuration(
        options: NSDictionary, resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock
    ) {
        #if os(iOS)
            guard PosthogReactNativePlugin.bridgesIdentity else {
                resolve(nil)
                return
            }
            PostHogSDK.shared.setSessionReplayMinimumDuration((options["minimumDurationMs"] as? NSNumber)?.intValue)
        #endif
        // JS sends one after every setup, including on macOS where replay is unsupported, so no log here.
        resolve(nil)
    }

    @objc(getSessionReplayNetworkState:reject:)
    func getSessionReplayNetworkState(
        resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock
    ) {
        #if os(iOS)
            // Read before the check, so an instance app code swaps in between can't answer.
            let state = PostHogSDK.shared.sessionReplayNetworkCaptureState()
            guard ownsReplayNetworkState() else {
                resolve(NSNull())
                return
            }
            resolve(PosthogReactNativePlugin.replayNetworkStateDict(state))
        #else
            resolve(NSNull())
        #endif
    }

    /// Turns native network recording off for a JS client whose mask callback has to see every request. Changes only
    /// that setting and never the recorder, which reads it for each request and again before it keeps the record.
    /// Reaches the plugin's own instance whichever project it runs, like `networkCaptureOffLocally` in setup().
    /// Resolves `false` without one: posthog-ios keeps an app-owned instance's config private.
    @objc(turnOffNetworkRecording:reject:)
    func turnOffNetworkRecording(resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
        #if os(iOS)
            Self.setupLock.lock()
            defer { Self.setupLock.unlock() }
            guard let config = Self.activeOwnConfig() else {
                resolve(false)
                return
            }
            config.sessionReplayConfig.captureNetworkTelemetry = false
            resolve(true)
        #else
            // Session replay is unsupported on macOS.
            resolve(false)
        #endif
    }

    @objc(captureNetworkEvent:timestampMs:stateMeta:resolve:reject:)
    func captureNetworkEvent(
        request: [String: Any],
        timestampMs: Double,
        stateMeta: [String: Any]?,
        resolve: RCTPromiseResolveBlock,
        reject _: RCTPromiseRejectBlock
    ) {
        #if os(iOS)
            guard ownsReplayNetworkState() else {
                resolve(false)
                return
            }
            guard timestampMs.isFinite else {
                resolve(false)
                return
            }
            let timestamp = Date(timeIntervalSince1970: timestampMs / 1000.0)
            let millis = timestamp.timeIntervalSince1970 * 1000
            guard millis.isFinite, millis >= Double(Int64.min), millis < Double(Int64.max) else {
                resolve(false)
                return
            }
            var cleanedItem: [String: Any] = [:]
            for (key, value) in request where !(value is NSNull) {
                if key == "requestHeaders" || key == "responseHeaders" {
                    if let rawHeaders = value as? [String: Any] {
                        var stringHeaders: [String: String] = [:]
                        for (hk, hv) in rawHeaders {
                            if let str = hv as? String {
                                stringHeaders[hk] = str
                            }
                        }
                        cleanedItem[key] = stringHeaders
                    }
                } else {
                    cleanedItem[key] = value
                }
            }
            let rawMirror = stateMeta?["startMirrorState"] as? String ?? "unknown"
            let startMirrorState = PostHogWrapperNetworkStartMirrorState(rawValue: rawMirror) ?? .unknown
            let startReplayActivationGeneration = (stateMeta?["startReplayActivationGeneration"] as? NSNumber)?.intValue
            let startStopGeneration = (stateMeta?["startStopGeneration"] as? NSNumber)?.intValue
            let startLifecycleGeneration = (stateMeta?["startLifecycleGeneration"] as? NSNumber)?.intValue
            let startHeadersDisableGeneration = (stateMeta?["startHeadersDisableGeneration"] as? NSNumber)
                .flatMap { $0.int64Value >= 0 ? $0.uint64Value : nil }
            let startBodyDisableGeneration = (stateMeta?["startBodyDisableGeneration"] as? NSNumber)
                .flatMap { $0.int64Value >= 0 ? $0.uint64Value : nil }
            let sessionId = stateMeta?["sessionId"] as? String
            let captured = PostHogSDK.shared.captureWrapperReplayNetworkRecord(
                cleanedItem,
                timestamp: timestamp,
                sessionId: sessionId,
                startMirrorState: startMirrorState,
                startReplayActivationGeneration: startReplayActivationGeneration,
                startStopGeneration: startStopGeneration,
                startLifecycleGeneration: startLifecycleGeneration,
                startHeadersDisableGeneration: startHeadersDisableGeneration,
                startBodyDisableGeneration: startBodyDisableGeneration
            )
            resolve(captured)
        #else
            _ = request
            _ = timestampMs
            _ = stateMeta
            resolve(false)
        #endif
    }

    @objc(endSession:reject:)
    func endSession(resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
        if PosthogReactNativePlugin.bridgesIdentity {
            PostHogSDK.shared.endSession()
        }
        resolve(nil)
    }

    @objc(identify:anonymousId:resolve:reject:)
    func identify(
        distinctId: String, anonymousId: String, resolve: RCTPromiseResolveBlock,
        reject _: RCTPromiseRejectBlock
    ) {
        guard let storageManager = PosthogReactNativePlugin.runningConfig()?.storageManager else {
            hedgeLog("Storage manager is not available in the config.")
            resolve(nil)
            return
        }
        setIdentify(storageManager, distinctId: distinctId, anonymousId: anonymousId)

        resolve(nil)
    }

    // Calls the native SDK rather than writing storage like identify() does: reset() is what
    // unregisters the logged-out user's push subscription and re-registers under the new identity.
    @objc(reset:anonymousId:resolve:reject:)
    func reset(
        distinctId: String, anonymousId: String, resolve: RCTPromiseResolveBlock,
        reject _: RCTPromiseRejectBlock
    ) {
        guard PosthogReactNativePlugin.bridgesIdentity else {
            resolve(nil)
            return
        }
        PostHogSDK.shared.reset()
        // Native reset() mints its own anonymous id; overwrite it with the JS one so the two SDKs
        // stay on the same identity. Must run after reset(), which needs the pre-reset distinctId
        // to know which subscription to unregister.
        if let storageManager = PosthogReactNativePlugin.runningConfig()?.storageManager {
            setIdentify(storageManager, distinctId: distinctId, anonymousId: anonymousId)
        }
        resolve(nil)
    }

    private func setIdentify(
        _ storageManager: PostHogStorageManager, distinctId: String, anonymousId: String
    ) {
        if !anonymousId.isEmpty {
            storageManager.setAnonymousId(anonymousId)
        }
        if !distinctId.isEmpty {
            storageManager.setDistinctId(distinctId)
        }
    }

    // Runtime consent changes must reach native: it persists its own opt-out flag and only
    // reads the JS value at setup(), so a refreshed APNs token could otherwise auto-register
    // after the user opted out. optIn() also reinstalls the integrations opt-out removed.
    @objc(setOptOut:resolve:reject:)
    func setOptOut(
        optOut: Bool, resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock
    ) {
        // applyOptOut reads the state setupEarlyFromInfoPlist writes on the main thread.
        Self.setupLock.lock()
        defer { Self.setupLock.unlock() }
        // Withdrawing consent always reaches native, even an instance from another project.
        guard PosthogReactNativePlugin.bridgesIdentity || optOut else {
            resolve(nil)
            return
        }
        PosthogReactNativePlugin.applyOptOut(optOut)
        resolve(nil)
    }

    /// Whether the plugin set the shared instance up for `projectToken` and `host`, or would have at
    /// launch from Info.plist keys if JS had run before, so JS knows to set it up even when no JS
    /// feature needs native. Another project's client gets false, so it leaves the instance alone.
    @objc(isNativeSetUp:host:resolve:reject:)
    func isNativeSetUp(
        projectToken: String, host: String, resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock
    ) {
        Self.setupLock.lock()
        defer { Self.setupLock.unlock() }
        guard isSharedInstanceSetUp else {
            resolve(Self.earlySetupKeysActive
                && optOutMirrorKey(projectToken: Self.earlySetupProjectToken, host: Self.earlySetupHost)
                == optOutMirrorKey(projectToken: projectToken, host: host))
            return
        }
        // Only an instance the plugin set up: JS must not take over one the app's own code set up.
        resolve(Self.activeOwnConfig() != nil && Self.isSameProjectAsRunning(projectToken: projectToken, host: host))
    }

    /// Whether the Info.plist asks for early setup: a project token, and `AUTO_INIT` not `false`.
    private static var earlySetupKeysActive: Bool {
        #if os(iOS)
            !earlySetupProjectToken.isEmpty && infoPlistValue("AUTO_INIT") as Bool? != false
        #else
            false
        #endif
    }

    private static var earlySetupProjectToken: String {
        (infoPlistValue("PROJECT_TOKEN") as String? ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static var earlySetupHost: String {
        (infoPlistValue("POSTHOG_HOST") as String? ?? PostHogConfig.defaultHost).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    @objc(startRecording:resolve:reject:)
    func startRecording(
        resumeCurrent: Bool, resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock
    ) {
        #if os(iOS)
            PosthogReactNativePlugin.bumpReplayGeneration()
            if PosthogReactNativePlugin.bridgesIdentity {
                PostHogSDK.shared.startSessionRecording(resumeCurrent: resumeCurrent)
            }
        #else
            logSessionReplayUnsupportedOnMacOS()
        #endif
        resolve(nil)
    }

    @objc(stopRecording:reject:)
    func stopRecording(resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
        #if os(iOS)
            PosthogReactNativePlugin.bumpReplayGeneration()
            if PosthogReactNativePlugin.bridgesIdentity {
                PostHogSDK.shared.stopSessionRecording()
            }
        #else
            logSessionReplayUnsupportedOnMacOS()
        #endif
        resolve(nil)
    }

    @objc(addExceptionStep:properties:resolve:reject:)
    func addExceptionStep(
        message: String, properties: [String: Any]?, resolve: RCTPromiseResolveBlock,
        reject _: RCTPromiseRejectBlock
    ) {
        if PosthogReactNativePlugin.bridgesIdentity {
            PostHogSDK.shared.addExceptionStep(message, properties: properties)
        }
        resolve(nil)
    }

    /// Capture a fatal JavaScript exception through the native SDK.
    ///
    /// The JS layer has already run `before_send` and built the final payload; this only
    /// hands it to posthog-ios, whose `capture` writes the record to its own disk queue
    /// synchronously on the calling thread — the durability the JS event queue cannot
    /// promise while AsyncStorage is still draining. Delivery, retry and the relaunch flush
    /// are then the native SDK's job.
    ///
    /// It resolves only after the request finishes, or after `fatalFlushTimeout`. React Native
    /// aborts the app once this resolves; exiting before the request finished would leave the
    /// event on disk, and the next launch would send it again. posthog-android sends a fatal
    /// `$exception` the same way on its own. The capture runs on the module's method queue; the
    /// wait runs on a background queue, so it doesn't hold the queue New Architecture modules share.
    ///
    /// The JS side drops its own copy of the event when this path is taken, so this must not
    /// silently no-op: a rejection tells JS the capture did not happen.
    @objc(captureFatalException:timestamp:properties:resolve:reject:)
    func captureFatalException(
        distinctId: String, timestamp: String, properties: [String: Any],
        resolve: @escaping RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock
    ) {
        guard PosthogReactNativePlugin.bridgesIdentity else {
            reject(fatalCaptureErrorCode, "captureFatalException: \(projectMismatchMessage)", nil)
            return
        }
        guard let date = iso8601Formatter.date(from: timestamp) else {
            reject(
                fatalCaptureErrorCode,
                "captureFatalException: invalid timestamp '\(timestamp)'", nil
            )
            return
        }
        // capture() returns silently when the SDK is not capturing. `isOptOut()` is true both
        // when it was never set up and when the user opted out; JS gates on both before
        // calling, so either answer here means the event was dropped. It has already given up
        // its own copy, so report the loss rather than resolving successfully.
        guard !PostHogSDK.shared.isOptOut() else {
            reject(
                fatalCaptureErrorCode,
                "captureFatalException: the native SDK is not capturing (not set up, or opted out)", nil
            )
            return
        }
        // `beforeSend` below drops native re-reports of fatal JS errors to avoid duplicating
        // what JS already captured. This event *is* the JS capture, so hand the filter the
        // JS-approved properties for the duration of the call: it passes the event through
        // and restores those values over native's enrichment. A thread-local keeps a
        // concurrent native crash report on another thread subject to the filter as usual.
        do {
            Thread.current.threadDictionary[jsFatalCaptureKey] = properties
            defer { Thread.current.threadDictionary.removeObject(forKey: jsFatalCaptureKey) }
            PostHogSDK.shared.capture(
                "$exception",
                distinctId: distinctId.isEmpty ? nil : distinctId,
                properties: properties,
                timestamp: date
            )
        }
        DispatchQueue.global(qos: .userInitiated).async {
            PostHogSDK.shared.flushBeforeExit(timeout: fatalFlushTimeout)
            resolve(nil)
        }
    }

    /// Records that the JS fatal handler saw a crash, so the native report of that crash on the
    /// next launch is dropped as a duplicate when it contains `message`. Resolves only after the
    /// marker is on disk.
    @objc(markFatalExceptionHandled:resolve:reject:)
    func markFatalExceptionHandled(
        message: String, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock
    ) {
        guard PosthogReactNativePlugin.bridgesIdentity else {
            resolve(nil)
            return
        }
        do {
            try JsFatalMarkers.shared.markFatalHandled(message: message)
            resolve(nil)
        } catch {
            reject(fatalCaptureErrorCode, "markFatalExceptionHandled: \(error.localizedDescription)", error)
        }
    }

    @objc(setAppLanguage:resolve:reject:)
    func setAppLanguage(
        language: String?, resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock
    ) {
        guard PosthogReactNativePlugin.bridgesIdentity else {
            resolve(nil)
            return
        }
        PostHogSDK.shared.setAppLanguage(language)
        resolve(nil)
    }

    @objc(gzip:resolve:reject:)
    func gzip(
        payload: String, resolve: @escaping RCTPromiseResolveBlock, reject _: @escaping RCTPromiseRejectBlock
    ) {
        // Capture request bodies can be megabytes, so keep compression off the module's queue.
        DispatchQueue.global(qos: .utility).async {
            resolve((try? Data(payload.utf8).posthogGzipped())?.base64EncodedString())
        }
    }

    @objc(registerPushNotificationToken:appId:resolve:reject:)
    func registerPushNotificationToken(
        deviceToken: String, appId: String?, resolve: RCTPromiseResolveBlock,
        reject: RCTPromiseRejectBlock
    ) {
        #if os(iOS)
            guard PosthogReactNativePlugin.bridgesIdentity else {
                reject("PosthogReactNativePluginError", "registerPushNotificationToken: \(projectMismatchMessage)", nil)
                return
            }
            // A blank token is dropped silently by the native SDK, so surface it here
            // instead of reporting false success.
            if deviceToken.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                reject("PosthogReactNativePluginError", "registerPushNotificationToken: deviceToken is blank; token not registered.", nil)
                return
            }
            PostHogSDK.shared.registerPushNotificationToken(deviceToken, appId: appId)
            resolve(nil)
        #else
            // posthog-ios push registration is iOS-only (the backend rejects the macos platform).
            _ = reject
            hedgeLog("registerPushNotificationToken is not supported on macOS; token not registered.")
            resolve(nil)
        #endif
    }

    @objc(unregisterPushNotificationToken:reject:)
    func unregisterPushNotificationToken(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        #if os(iOS)
            guard PosthogReactNativePlugin.bridgesIdentity else {
                reject("PosthogReactNativePluginError", "unregisterPushNotificationToken: \(projectMismatchMessage)", nil)
                return
            }
            PostHogSDK.shared.unregisterPushNotificationToken()
        #else
            hedgeLog("unregisterPushNotificationToken is not supported on macOS; nothing to unregister.")
        #endif
        resolve(nil)
    }

    @objc(capturePushNotificationOpened:resolve:reject:)
    func capturePushNotificationOpened(
        properties: [String: Any], resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock
    ) {
        guard PosthogReactNativePlugin.bridgesIdentity else {
            reject("PosthogReactNativePluginError", "capturePushNotificationOpened: \(projectMismatchMessage)", nil)
            return
        }
        PostHogSDK.shared.capturePushNotificationOpened(
            title: properties["title"] as? String,
            subtitle: properties["subtitle"] as? String,
            body: properties["body"] as? String,
            payload: properties["payload"] as? [String: Any],
            action: properties["action"] as? String
        )
        resolve(nil)
    }

    @objc(providePushIdentityToken:token:resolve:reject:)
    func providePushIdentityToken(
        requestId: String, token: String?, resolve: RCTPromiseResolveBlock,
        reject _: RCTPromiseRejectBlock
    ) {
        DispatchQueue.main.async { [weak self] in
            guard let completion = self?.pushIdentityCompletions.removeValue(forKey: requestId) else {
                return
            }
            // A token minted by another project's JS never reaches this one.
            completion(PosthogReactNativePlugin.bridgesIdentity ? token : nil)
        }
        resolve(nil)
    }
}
