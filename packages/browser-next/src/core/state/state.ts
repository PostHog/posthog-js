import type { KeyValueStore, SessionContext } from '@posthog/browser-common'

import { createId, createTimeId } from '../../primitives/id'
import { createKeyValueStore, TabValues } from './key-value-store'
import type { BrowserNavigator, CookiePersistence, NewSessionReason, StorageLike } from '../types'

// Extensions share the client's key-value namespace, as in posthog-js persistence.
export const CLIENT_KV_NAMESPACE = 'core'
const STORED_GROUP_PROPERTIES_KEY = '$stored_group_properties'
const SESSION_MAX_LENGTH_MS = 86_400_000

export type ConsentState = 'implicit' | 'granted' | 'denied'
type ConsentChoice = Exclude<ConsentState, 'implicit'>

type StoredValue = [read: boolean, value: unknown]

interface PersistedSession {
    sessionId: string
    sessionStartTimestamp: number
    lastActivityTimestamp: number
    revision: string
}

interface PersistedState {
    version: 1
    deviceId: string
    anonymousId: string
    distinctId: string
    isIdentified: boolean
    groups: Record<string, string>
    session?: PersistedSession
    sessionReset?: string
    extensionData: Record<string, Record<string, unknown>>
}

interface PreparedSession {
    readonly context: SessionContext
    readonly session: PersistedSession
    readonly reason: NewSessionReason | undefined
    readonly rotated: boolean
    readonly lastActivityWriteTimestamp: number
    readonly windowStorage: StorageLike | undefined
    readonly windowStorageResolved: boolean
    readonly previousWindowId: string
    readonly previousWindowStorageInitialized: boolean
    readonly previousPendingReason: 'reset' | undefined
}

const emptyRecord = <T>(): Record<string, T> => Object.create(null) as Record<string, T>

export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const readGroups = (value: unknown): Record<string, string> => {
    const groups = emptyRecord<string>()
    if (isRecord(value)) {
        Object.entries(value).forEach(([key, group]) => {
            if (typeof group === 'string') {
                groups[key] = group
            }
        })
    }
    return groups
}

export const isTimestamp = (value: unknown): value is number =>
    // oxlint-disable-next-line posthog-js/no-direct-number-check
    typeof value === 'number' && Number.isFinite(value) && value >= 0

const sessionExpiryReason = (
    session: PersistedSession | undefined,
    now: number
): 'idleTimeout' | 'maxLength' | undefined => {
    if (!session) return undefined
    const safeNow = isTimestamp(now) ? now : 0
    if (Math.abs(safeNow - session.lastActivityTimestamp) > 1_800_000) return 'idleTimeout'
    if (Math.abs(safeNow - session.sessionStartTimestamp) > SESSION_MAX_LENGTH_MS) return 'maxLength'
    return undefined
}

const readRevision = (value: unknown, fallback?: unknown): string | undefined => {
    if (typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value)) {
        return value
    }
    const number = value === undefined ? fallback : value
    return isTimestamp(number) && Number.isSafeInteger(number) ? String(number) : undefined
}

const compareRevisions = (left: string | undefined, right: string | undefined): number => {
    if (left === right) {
        return 0
    }
    if (left === undefined) {
        return -1
    }
    if (right === undefined) {
        return 1
    }
    return left.length === right.length ? (left > right ? 1 : -1) : left.length > right.length ? 1 : -1
}

export const incrementRevision = (revision: string): string => {
    const digits = revision.split('')
    for (let index = digits.length - 1; index >= 0; index--) {
        if (digits[index] !== '9') {
            digits[index] = String(Number(digits[index]) + 1)
            return digits.join('')
        }
        digits[index] = '0'
    }
    return `1${digits.join('')}`
}

const readSession = (value: unknown): PersistedSession | undefined => {
    if (!isRecord(value)) {
        return undefined
    }

    const { sessionId, sessionStartTimestamp, lastActivityTimestamp } = value
    const revision = readRevision(value.revision, sessionStartTimestamp)
    if (
        typeof sessionId !== 'string' ||
        sessionId.length === 0 ||
        !isTimestamp(sessionStartTimestamp) ||
        !isTimestamp(lastActivityTimestamp) ||
        !revision
    ) {
        return undefined
    }

    return { sessionId, sessionStartTimestamp, lastActivityTimestamp, revision }
}

const readExtensionData = (value: unknown): Record<string, Record<string, unknown>> => {
    const extensionData = emptyRecord<Record<string, unknown>>()
    if (isRecord(value)) {
        Object.entries(value).forEach(([key, data]) => {
            if (isRecord(data)) {
                const namespaceData = emptyRecord<unknown>()
                Object.entries(data).forEach(([dataKey, dataValue]) => {
                    namespaceData[dataKey] = dataValue
                })
                extensionData[key] = namespaceData
            }
        })
    }
    return extensionData
}

const createSession = (
    now: number,
    revision: string,
    [sessionId, sessionStartTimestamp]: BootstrapSession = [createTimeId(now), now]
): PersistedSession => ({
    sessionId,
    sessionStartTimestamp,
    lastActivityTimestamp: now,
    revision,
})

/** A caller-supplied session ID and the start time encoded in it. */
type BootstrapSession = [sessionId: string, sessionStartTimestamp: number]

/** Reads a UUIDv7 session ID's start time, rejecting IDs more than a minute in the future. */
export const readBootstrapSession = (sessionId: unknown, now = Date.now()): BootstrapSession | undefined => {
    const hex = typeof sessionId === 'string' ? sessionId.replace(/-/g, '') : ''
    const start = /^[0-9a-f]{12}7[0-9a-f]{19}$/i.test(hex) ? parseInt(hex.slice(0, 12), 16) : NaN
    return start <= now + 60_000 ? [sessionId as string, start] : undefined
}

const authorityRevision = (state: PersistedState | undefined): string | undefined =>
    state?.session?.revision ?? state?.sessionReset

const persistedAuthorityWins = (persisted: PersistedState, local: PersistedState): boolean => {
    const persistedRevision = authorityRevision(persisted)
    const localRevision = authorityRevision(local)
    const comparison = compareRevisions(persistedRevision, localRevision)
    if (comparison !== 0) {
        return comparison > 0
    }
    if (persistedRevision === undefined) {
        return false
    }
    if (!persisted.session || !local.session) {
        return !!persisted.session !== !!local.session
    }
    return (
        persisted.session.sessionId !== local.session.sessionId ||
        persisted.session.lastActivityTimestamp > local.session.lastActivityTimestamp
    )
}

const copyAuthority = (target: PersistedState, source: PersistedState): void => {
    delete target.session
    delete target.sessionReset
    if (source.session) {
        target.session = source.session
    } else if (source.sessionReset !== undefined) {
        target.sessionReset = source.sessionReset
    }
}

const nextRevision = (now: number, local: PersistedState, external: PersistedState | undefined): string => {
    const localRevision = authorityRevision(local)
    const externalRevision = authorityRevision(external)
    const latest = compareRevisions(localRevision, externalRevision) >= 0 ? localRevision : externalRevision
    const incremented = latest ? incrementRevision(latest) : '0'
    const clock = readRevision(now) ?? '0'
    return compareRevisions(clock, incremented) > 0 ? clock : incremented
}

const createInitialState = (deviceId = createId(), anonymousId = deviceId): PersistedState => ({
    version: 1,
    deviceId,
    anonymousId,
    distinctId: anonymousId,
    isIdentified: false,
    groups: emptyRecord<string>(),
    extensionData: emptyRecord<Record<string, unknown>>(),
})

/** The identity a record describes, compared to notice an identify or reset made by another subdomain. */
const identityOf = (state: PersistedState): string =>
    JSON.stringify([state.distinctId, state.isIdentified, state.deviceId])

/** Seeds an identified ID beside the generated anonymous ID, or replaces the anonymous ID. */
const seedIdentity = (state: PersistedState, distinctId: string, identified: boolean): void => {
    state.distinctId = distinctId
    if (identified) state.isIdentified = true
    else state.anonymousId = distinctId
}

// Read independently so an inaccessible preference cannot mask the other signal.
const privacySignal = (
    navigator: BrowserNavigator | undefined,
    key: 'globalPrivacyControl' | 'doNotTrack',
    previous: boolean
) => {
    try {
        return decodeConsent(navigator?.[key]) === 'granted'
    } catch {
        return previous
    }
}

const decodeConsent = (value: unknown): ConsentChoice | undefined => {
    const normalized = typeof value === 'string' ? value.trim().toLowerCase() : value
    return normalized === true ||
        normalized === 1 ||
        normalized === '1' ||
        normalized === 'true' ||
        normalized === 'yes'
        ? 'granted'
        : normalized === false ||
            normalized === 0 ||
            normalized === '0' ||
            normalized === 'false' ||
            normalized === 'no'
          ? 'denied'
          : undefined
}

const parseState = (value: string | null): PersistedState | undefined => {
    if (!value) {
        return undefined
    }

    try {
        const parsed: unknown = JSON.parse(value)
        if (!isRecord(parsed) || parsed.version !== 1) {
            return undefined
        }

        const anonymousId = parsed.anonymousId
        const distinctId = parsed.distinctId
        const deviceId = typeof parsed.deviceId === 'string' ? parsed.deviceId : anonymousId
        const hasSession = Object.prototype.hasOwnProperty.call(parsed, 'session')
        const hasReset = Object.prototype.hasOwnProperty.call(parsed, 'sessionReset')
        const session = readSession(parsed.session)
        const sessionReset = readRevision(parsed.sessionReset)
        if (
            typeof deviceId !== 'string' ||
            typeof anonymousId !== 'string' ||
            typeof distinctId !== 'string' ||
            (hasSession && !session) ||
            (hasReset && !sessionReset) ||
            (session && hasReset)
        ) {
            return undefined
        }

        return {
            version: 1,
            deviceId,
            anonymousId,
            distinctId,
            isIdentified: parsed.isIdentified === true || distinctId !== anonymousId,
            groups: readGroups(parsed.groups),
            ...(session ? { session } : {}),
            ...(sessionReset ? { sessionReset } : {}),
            extensionData: readExtensionData(parsed.extensionData),
        }
    } catch {
        return undefined
    }
}

export const getDefaultStorage = (): StorageLike | undefined => {
    try {
        return globalThis.localStorage
    } catch {
        return undefined
    }
}

export const getDefaultSessionStorage = (): StorageLike | undefined => {
    try {
        return globalThis.sessionStorage
    } catch {
        return undefined
    }
}

export class BrowserState {
    private _state: PersistedState
    /** A signal or explicit denial also blocks delivery of work retained across a reset. */
    hasDenial = false
    private _gpc = false
    private _dnt = false
    private _consent: ConsentState
    private _consentChoice: ConsentChoice | undefined
    private readonly _stateKey: string
    readonly consentKey: string
    private readonly _windowKey: string
    private readonly _primaryWindowKey: string
    private _windowId = ''
    private _windowStorage: StorageLike | undefined
    private _windowStorageInitialized = false
    private _windowListenerInstalled = false
    private _lastActivityWriteTimestamp = 0
    private _pendingSessionReason: 'reset' | undefined
    private _bootstrapSession: BootstrapSession | undefined
    private _stateReadPending = false
    private _generated: boolean
    // Only the cookie adapter keeps stale writers from replacing the stored identity, so only it is adopted live.
    private readonly _sharesIdentity: boolean
    /** The stored identity this context last read, which a sibling subdomain's change replaces. */
    private _storedIdentity: string | undefined
    private _lastConsentValue: unknown = null
    private _ignoredConsentValue: unknown
    private _hasIgnoredConsentValue = false

    private readonly _storage: StorageLike | undefined
    private readonly _windowStorageFactory: (() => StorageLike | undefined) | undefined
    private readonly _defaultConsent: ConsentState
    private readonly _onConsentChange: (consent: ConsentState, previousConsent: ConsentState, explicit: boolean) => void
    private readonly _beforeUnload = (): void => {
        this._flushSession()
        this._windowRemove(this._primaryWindowKey)
    }

    constructor(
        projectToken: string,
        storage: StorageLike | undefined,
        persistenceKey: string | undefined,
        consentPersistenceName: string | undefined,
        optOutByDefault: boolean,
        windowStorageFactory: (() => StorageLike | undefined) | undefined,
        onConsentChange: (consent: ConsentState, previousConsent: ConsentState, explicit: boolean) => void,
        cookie?: CookiePersistence,
        private readonly _navigator?: BrowserNavigator
    ) {
        this._stateKey = persistenceKey ?? `ph_${projectToken}_posthog_browser_v2`
        try {
            this._storage = storage && cookie ? cookie.wrap(storage, this._stateKey, projectToken) : storage
        } catch {
            this._storage = storage
        }
        this._sharesIdentity = this._storage !== storage
        this._windowStorageFactory = windowStorageFactory
        const windowPrefix = persistenceKey ?? `ph_${projectToken}`
        this._windowKey = `${windowPrefix}_window_id`
        this._primaryWindowKey = `${windowPrefix}_primary_window_exists`
        this.consentKey =
            consentPersistenceName === undefined ? `__ph_opt_in_out_${projectToken}` : consentPersistenceName
        this._defaultConsent = optOutByDefault ? 'denied' : 'implicit'
        this._onConsentChange = onConsentChange

        const [consentRead, storedConsent] = this._read(this.consentKey)
        if (consentRead) {
            this._lastConsentValue = storedConsent
            this._consentChoice = decodeConsent(storedConsent)
        }
        this._consent = this._effectiveConsent()
        const [stateRead, storedState] = this._read(this._stateKey)
        const persisted = parseState(typeof storedState === 'string' ? storedState : null)
        this._generated = !persisted
        this._state = persisted ?? createInitialState()
        this._lastActivityWriteTimestamp = this._state.session?.lastActivityTimestamp ?? 0
        this._stateReadPending = !stateRead
        if (stateRead) {
            this._save()
            this._storedIdentity = identityOf(this._state)
        }
    }

    prepare(): boolean {
        if (!this._stateReadPending) {
            return true
        }
        const [read, storedState] = this._read(this._stateKey)
        if (!read) {
            return false
        }
        this._stateReadPending = false
        const persisted = parseState(typeof storedState === 'string' ? storedState : null)
        if (persisted) {
            this._state = persisted
            this._generated = false
            this._lastActivityWriteTimestamp = persisted.session?.lastActivityTimestamp ?? 0
        } else {
            this._save(false)
        }
        this._storedIdentity = identityOf(this._state)
        return true
    }

    /**
     * Adopts an identity that another subdomain stored since this context last read it, as posthog-js does before
     * each identity operation and event. Session authority still follows revisions. Returns whether it changed.
     */
    adoptStoredIdentity(): boolean {
        const known = this._storedIdentity
        const [, stored] = this._sharesIdentity && known ? this._readPersistedState() : []
        if (!stored) {
            return false
        }
        this._storedIdentity = identityOf(stored)
        if (this._storedIdentity === identityOf(this._state)) {
            // Another subdomain can enable person processing without changing the identity.
            if (stored.extensionData[CLIENT_KV_NAMESPACE]?.personProcessingEnabled === true) {
                ;(this._state.extensionData[CLIENT_KV_NAMESPACE] ??= emptyRecord()).personProcessingEnabled = true
            }
            return false
        }
        if (this._storedIdentity === known) {
            return false
        }
        // The stored record already drops groups and caches that belonged to this context's identity.
        copyAuthority(stored, this._state)
        this._state = stored
        // Writing the adopted identity tells the cookie adapter it is current, so a later write from this context
        // cannot restore it over a newer identity that another subdomain stores.
        this._save()
        return true
    }

    /** Whether this identity was generated rather than read from storage, including a later successful read. */
    get generated(): boolean {
        return this._generated
    }

    get deviceId(): string {
        return this._state.deviceId
    }

    get anonymousId(): string {
        return this._state.anonymousId
    }

    get distinctId(): string {
        return this._state.distinctId
    }

    get isIdentified(): boolean {
        return this._state.isIdentified
    }

    get groups(): Record<string, string> {
        return { ...this._state.groups }
    }

    get sessionId(): string | undefined {
        return this._state.session?.sessionId
    }

    get activeSessionId(): string | undefined {
        if (this._pendingSessionReason) return undefined
        const { session } = this._readSessionAuthority()
        return sessionExpiryReason(session, Date.now()) ? undefined : session?.sessionId
    }

    get session(): SessionContext | undefined {
        const session = this._state.session
        if (!session || !this._windowId) return undefined
        return {
            sessionId: session.sessionId,
            windowId: this._windowId,
            sessionStartTimestamp: session.sessionStartTimestamp,
            lastActivityTimestamp: session.lastActivityTimestamp,
        }
    }

    /**
     * The session ID the next capture would use, when it is known without starting a session, for read-only
     * consumers: the persisted session, including one adopted from another tab, while it is not expired and no
     * reset is pending, or else a valid pending bootstrap session, which the next capture adopts. Writes nothing.
     * The window ID is included only when this tab already has one and the session continues.
     */
    peekSession(now = Date.now()): { sessionId: string; windowId?: string } | undefined {
        const { session, bootstrap, rotated } = this._nextSession(isTimestamp(now) ? now : 0)
        if (rotated || !session) {
            return bootstrap ? { sessionId: bootstrap[0] } : undefined
        }
        return this._windowId
            ? { sessionId: session.sessionId, windowId: this._windowId }
            : { sessionId: session.sessionId }
    }

    get consent(): ConsentState {
        return this.refreshConsent()
    }

    /** The persisted opt-in or opt-out choice, independently of `optOutByDefault`. */
    get consentChoice(): ConsentChoice | undefined {
        this.refreshConsent()
        return this._consentChoice
    }

    refreshConsent(): ConsentState {
        const [read, value] = this._read(this.consentKey)
        return read ? this.observeConsent(value) : this._applyConsent()
    }

    observeConsent(value: unknown): ConsentState {
        if (this._hasIgnoredConsentValue && value === this._ignoredConsentValue) {
            return this._applyConsent()
        }
        this._hasIgnoredConsentValue = false
        this._lastConsentValue = value
        this._consentChoice = decodeConsent(value)
        return this._applyConsent()
    }

    identify(distinctId: string): void {
        this._state.distinctId = distinctId
        this._state.isIdentified = true
        this._save()
    }

    /** Seeds a generated identity. An anonymous ID also becomes the device ID, as in posthog-js. */
    bootstrapIdentity(distinctId: string, identified: boolean): void {
        seedIdentity(this._state, distinctId, identified)
        if (!identified) this._state.deviceId = distinctId
        this._save()
    }

    /** Uses the session for the next admitted event unless it has exceeded the maximum session length by then. */
    bootstrapSession(session: BootstrapSession): void {
        this._bootstrapSession = session
    }

    group(type: string, key: string): boolean {
        if (this._state.groups[type] === key) {
            return false
        }
        this._state.groups[type] = key
        this._save()
        return true
    }

    resetGroups(): void {
        this._state.groups = emptyRecord<string>()
        const flagsData = this._state.extensionData[CLIENT_KV_NAMESPACE]
        if (flagsData && STORED_GROUP_PROPERTIES_KEY in flagsData) {
            delete flagsData[STORED_GROUP_PROPERTIES_KEY]
        }
        this._save()
    }

    prepareSessionForEvent(now = Date.now()): PreparedSession {
        const safeNow = isTimestamp(now) ? now : 0
        const { external, session, lastActivityWriteTimestamp, adoptedAfterReset, bootstrap, expiry, rotated } =
            this._nextSession(safeNow)
        const reason = adoptedAfterReset ? 'reset' : (this._pendingSessionReason ?? expiry)
        const preparedSession = rotated
            ? createSession(safeNow, nextRevision(safeNow, this._state, external), bootstrap)
            : { ...session!, lastActivityTimestamp: Math.max(safeNow, session!.lastActivityTimestamp) }
        const window = this._prepareWindow(rotated, safeNow)
        return {
            context: {
                sessionId: preparedSession.sessionId,
                windowId: window.windowId,
                sessionStartTimestamp: preparedSession.sessionStartTimestamp,
                lastActivityTimestamp: preparedSession.lastActivityTimestamp,
            },
            session: preparedSession,
            reason,
            rotated,
            lastActivityWriteTimestamp,
            windowStorage: window.storage,
            windowStorageResolved: window.storageResolved,
            previousWindowId: this._windowId,
            previousWindowStorageInitialized: this._windowStorageInitialized,
            previousPendingReason: this._pendingSessionReason,
        }
    }

    sessionAdmitted(prepared: PreparedSession): boolean {
        const [, external] = this._readPersistedState()
        const preparedState = { ...this._state, session: prepared.session }
        delete preparedState.sessionReset
        if (external && persistedAuthorityWins(external, preparedState)) {
            return false
        }

        this._state.session = prepared.session
        delete this._state.sessionReset
        this._pendingSessionReason = undefined
        this._windowId = prepared.context.windowId
        this._initializeWindowStorage(prepared.windowStorage, prepared.windowStorageResolved)
        this._setWindowId(prepared.context.windowId)

        if (prepared.rotated) {
            this._lastActivityWriteTimestamp = prepared.session.lastActivityTimestamp
            this._save()
        } else if (Math.abs(prepared.session.lastActivityTimestamp - prepared.lastActivityWriteTimestamp) >= 60_000) {
            this._lastActivityWriteTimestamp = prepared.session.lastActivityTimestamp
            this._save()
        } else {
            this._lastActivityWriteTimestamp = prepared.lastActivityWriteTimestamp
        }

        const [, committed] = this._readPersistedState()
        if (committed && persistedAuthorityWins(committed, preparedState)) {
            copyAuthority(this._state, committed)
            this._pendingSessionReason = prepared.previousPendingReason
            this._lastActivityWriteTimestamp = committed.session?.lastActivityTimestamp ?? 0
            if (prepared.previousWindowStorageInitialized) {
                this._setWindowId(prepared.previousWindowId)
            } else {
                this._clearWindow(true)
            }
            return false
        }
        this._bootstrapSession = undefined
        return true
    }

    reset(
        resetDeviceId = false,
        bootstrap?: readonly [distinctId: string, identified: boolean],
        bootstrapSession?: BootstrapSession
    ): void {
        const [, external] = this._readPersistedState()
        const now = Date.now()
        const safeNow = isTimestamp(now) ? now : 0
        const resetRevision = nextRevision(safeNow, this._state, external)
        this._state = createInitialState(resetDeviceId ? createId() : this._state.deviceId, createId())
        if (bootstrap) seedIdentity(this._state, ...bootstrap)
        this._state.sessionReset = resetRevision
        this._lastActivityWriteTimestamp = 0
        this._pendingSessionReason = 'reset'
        this._bootstrapSession = bootstrapSession
        this._clearWindow(true)
        this._save(false)
    }

    dispose(): void {
        this._flushSession()
        this._removeWindowListener()
        this._windowRemove(this._primaryWindowKey)
    }

    // Each choice is stored before listeners learn of it, so a listener that reads consent sees the new choice.
    optIn(): boolean {
        this._consentChoice = 'granted'
        const written = this._writeConsent('1')
        this._applyConsent()
        this._save()
        return written
    }

    optOut(): boolean {
        this._consentChoice = 'denied'
        const written = this._writeConsent('0')
        this._applyConsent()
        return written
    }

    /** Forgets the persisted choice, returning consent to the configured default. */
    clearConsent(): boolean {
        this._consentChoice = undefined
        const written = this._writeConsent(null)
        this._applyConsent()
        return written
    }

    keyValueStore(namespace: string, canAccess: () => boolean = () => true): KeyValueStore {
        return createKeyValueStore({
            values: () => (this._state.extensionData[namespace] ??= emptyRecord<unknown>()),
            save: () => this._save(),
            canAccess,
        })
    }

    tabKeyValueStore(namespace: string, canAccess: () => boolean): KeyValueStore {
        const values = new TabValues(`${this._stateKey}_tab_${namespace}`, () => this._tabStorage())
        return createKeyValueStore({ values: () => values.values(), save: () => values.save(), canAccess })
    }

    private _tabStorage(): StorageLike | undefined {
        return this._windowStorage ?? this._windowStorageFactory?.()
    }

    private _readPersistedState(): [read: boolean, state?: PersistedState] {
        if (!this._storage) {
            return [false]
        }
        const [read, value] = this._read(this._stateKey)
        if (!read) {
            return [false]
        }
        if (value === null) {
            return [true]
        }
        if (typeof value !== 'string') {
            return [false]
        }
        const state = parseState(value)
        return state ? [true, state] : [false]
    }

    /**
     * Decides, without writing anything, whether the next capture continues the persisted session or rotates to
     * a new one (seeded from a valid pending bootstrap). Capture and `peekSession` share it so that read-only
     * consumers see the session the next capture uses.
     */
    private _nextSession(safeNow: number) {
        const authority = this._readSessionAuthority()
        const { session } = authority
        const expiry = sessionExpiryReason(session, safeNow)
        const bootstrap =
            this._bootstrapSession && safeNow - this._bootstrapSession[1] <= SESSION_MAX_LENGTH_MS
                ? this._bootstrapSession
                : undefined
        const rotated = !!(
            this._pendingSessionReason ||
            !session ||
            expiry ||
            (bootstrap && bootstrap[0] !== session.sessionId)
        )
        return { ...authority, expiry, bootstrap, rotated }
    }

    private _readSessionAuthority(): {
        external: PersistedState | undefined
        session: PersistedSession | undefined
        lastActivityWriteTimestamp: number
        adoptedAfterReset: boolean
    } {
        const [read, external] = this._readPersistedState()
        const adopted = read && external !== undefined && persistedAuthorityWins(external, this._state)
        const session = adopted ? external.session : this._state.session
        return {
            external,
            session,
            lastActivityWriteTimestamp:
                adopted && session ? session.lastActivityTimestamp : this._lastActivityWriteTimestamp,
            adoptedAfterReset: adopted && session !== undefined && this._pendingSessionReason === 'reset',
        }
    }

    private _prepareWindow(
        rotated: boolean,
        now: number
    ): {
        windowId: string
        storage: StorageLike | undefined
        storageResolved: boolean
    } {
        if (rotated || this._windowId) {
            return {
                windowId: rotated ? createTimeId(now) : this._windowId,
                storage: undefined,
                storageResolved: false,
            }
        }

        let storage: StorageLike | undefined
        try {
            storage = this._windowStorageFactory?.()
        } catch {
            storage = undefined
        }
        let lastWindowId: string | null = null
        let primaryWindowExists: string | null = null
        try {
            lastWindowId = storage?.getItem(this._windowKey) ?? null
        } catch {
            // A fresh in-memory window remains available.
        }
        try {
            primaryWindowExists = storage?.getItem(this._primaryWindowKey) ?? null
        } catch {
            // A fresh in-memory window remains available.
        }
        const reusable = lastWindowId && (!primaryWindowExists || this._isReload()) ? lastWindowId : undefined
        return { windowId: reusable ?? createTimeId(now), storage, storageResolved: true }
    }

    private _initializeWindowStorage(
        preparedStorage: StorageLike | undefined = undefined,
        storageResolved = false
    ): void {
        if (this._windowStorageInitialized) {
            return
        }
        this._windowStorageInitialized = true
        if (storageResolved) {
            this._windowStorage = preparedStorage
        } else {
            try {
                this._windowStorage = this._windowStorageFactory?.()
            } catch {
                this._windowStorage = undefined
            }
        }
        const lastWindowId = this._windowRead(this._windowKey)
        const primaryWindowExists = this._windowRead(this._primaryWindowKey)
        if (lastWindowId && (!primaryWindowExists || this._isReload())) {
            this._windowId = lastWindowId
        } else if (primaryWindowExists) {
            this._windowRemove(this._windowKey)
        }
        if (!this._windowStorage) {
            return
        }
        try {
            // oxlint-disable-next-line posthog-js/no-add-event-listener
            globalThis.addEventListener('beforeunload', this._beforeUnload)
            this._windowListenerInstalled = true
        } catch {
            // Try the unload fallback used by Firefox reloads.
        }
        try {
            // oxlint-disable-next-line posthog-js/no-add-event-listener
            globalThis.addEventListener('unload', this._beforeUnload)
            this._windowListenerInstalled = true
        } catch {
            // beforeunload remains available when unload registration fails.
        }
        if (this._windowListenerInstalled) {
            this._windowSet(this._primaryWindowKey, '1')
        } else {
            this._windowRemove(this._windowKey)
            this._windowRemove(this._primaryWindowKey)
            this._windowStorage = undefined
        }
    }

    private _isReload(): boolean {
        try {
            return (
                (globalThis.performance?.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)
                    ?.type === 'reload'
            )
        } catch {
            return false
        }
    }

    private _setWindowId(windowId: string): void {
        this._windowId = windowId
        this._windowSet(this._windowKey, windowId)
    }

    private _clearWindow(removeWindow: boolean): void {
        this._removeWindowListener()
        if (removeWindow) {
            this._windowRemove(this._windowKey)
        }
        this._windowRemove(this._primaryWindowKey)
        this._windowStorage = undefined
        this._windowStorageInitialized = false
        this._windowId = ''
    }

    private _removeWindowListener(): void {
        if (!this._windowListenerInstalled) {
            return
        }
        for (const event of ['beforeunload', 'unload']) {
            try {
                globalThis.removeEventListener(event, this._beforeUnload)
            } catch {
                // Listener cleanup is best effort.
            }
        }
        this._windowListenerInstalled = false
    }

    private _flushSession(): void {
        const session = this._state.session
        if (!session || session.lastActivityTimestamp === this._lastActivityWriteTimestamp) {
            return
        }
        const [sharedRead, sharedState] = this._readPersistedState()
        const shared = sharedState?.session
        if (
            sharedRead &&
            (!shared ||
                shared.revision !== session.revision ||
                shared.sessionId !== session.sessionId ||
                shared.sessionStartTimestamp !== session.sessionStartTimestamp ||
                shared.lastActivityTimestamp > session.lastActivityTimestamp)
        ) {
            return
        }
        this._lastActivityWriteTimestamp = session.lastActivityTimestamp
        this._save(false)
    }

    private _windowRead(key: string): string | null {
        try {
            return this._windowStorage?.getItem(key) ?? null
        } catch {
            return null
        }
    }

    private _windowSet(key: string, value: string): void {
        try {
            this._windowStorage?.setItem(key, value)
        } catch {
            // Window IDs remain usable in memory.
        }
    }

    private _windowRemove(key: string): void {
        try {
            this._windowStorage?.removeItem(key)
        } catch {
            // Window state is already clear in memory.
        }
    }

    // A browser signal vetoes even a saved grant without changing the stored choice.
    private _effectiveConsent(): ConsentState {
        this._gpc = privacySignal(this._navigator, 'globalPrivacyControl', this._gpc)
        this._dnt = privacySignal(this._navigator, 'doNotTrack', this._dnt)
        this.hasDenial = this._gpc || this._dnt || this._consentChoice === 'denied'
        return this.hasDenial ? 'denied' : (this._consentChoice ?? this._defaultConsent)
    }

    private _applyConsent(): ConsentState {
        const consent = this._effectiveConsent()
        if (consent === this._consent) {
            return consent
        }
        const previousConsent = this._consent
        this._consent = consent
        try {
            this._onConsentChange(consent, previousConsent, this.hasDenial)
        } catch {
            // The consent transition remains authoritative when host reactions fail.
        }
        return this._consent
    }

    private _save(preserveSession = true): void {
        if (!this.prepare()) {
            return
        }

        let state = this._state
        if (preserveSession) {
            const [read, persisted] = this._readPersistedState()
            if (read && persisted && persistedAuthorityWins(persisted, state)) {
                state = { ...state }
                copyAuthority(state, persisted)
            }
        }
        try {
            this._storage?.setItem(this._stateKey, JSON.stringify(state))
        } catch {
            // Storage failure changes persistence, not capture behavior.
        }
    }

    private _writeConsent(value: '0' | '1' | null): boolean {
        if (!this._storage) {
            this._ignoredConsentValue = this._lastConsentValue
            this._hasIgnoredConsentValue = true
            return false
        }
        try {
            if (value === null) this._storage.removeItem(this.consentKey)
            else this._storage.setItem(this.consentKey, value)
            this._lastConsentValue = value
            this._hasIgnoredConsentValue = false
            return true
        } catch {
            this._ignoredConsentValue = this._lastConsentValue
            this._hasIgnoredConsentValue = true
            return false
        }
    }

    private _read(key: string): StoredValue {
        if (!this._storage) {
            return [true, null]
        }
        try {
            return [true, this._storage.getItem(key)]
        } catch {
            return [false, null]
        }
    }
}
