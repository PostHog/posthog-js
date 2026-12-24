import { PostHog } from './posthog-core'
import { COOKIELESS_ALWAYS, COOKIELESS_ON_REJECT } from './constants'
import { navigator } from '@posthog/browser-common/utils/globals'
import { assignableWindow } from './utils/globals'
import { cookieStore, localStore, memoryStore, parseCookieValue, readRawDocumentCookie } from './storage'
import { PersistentStore } from './types'
import { isNoLike, isYesLike } from '@posthog/core'

const OPT_OUT_PREFIX = '__ph_opt_in_out_'
const OPTED_OUT_AT_SUFFIX = '_out_at'

// Consent decisions must never be served from the capture-scoped raw-cookie cache so
// a rejection written in another tab or hook takes effect immediately.
const readConsentStorage = (store: PersistentStore, key: string): any =>
    store === cookieStore ? parseCookieValue(readRawDocumentCookie(true), key) : store._get(key)

export const ConsentStatus = {
    PENDING: -1,
    DENIED: 0,
    GRANTED: 1,
} as const
export type ConsentStatus = (typeof ConsentStatus)[keyof typeof ConsentStatus]

/**
 * Reads consent from the shared store on each call, so it is true as soon as another tab rejects, before this
 * instance has dropped its own identity.
 */
export const isCookielessMode = (config: PostHog['config'], consent: ConsentManager): boolean =>
    config.cookieless_mode === COOKIELESS_ALWAYS ||
    (config.cookieless_mode === COOKIELESS_ON_REJECT && consent.isRejected())

/**
 * ConsentManager provides tools for managing user consent as configured by the application.
 */
export class ConsentManager {
    private _persistentStore?: PersistentStore

    constructor(private _instance: PostHog) {}

    private get _config() {
        return this._instance.config
    }

    public get consent(): ConsentStatus {
        if (this._getDnt()) {
            return ConsentStatus.DENIED
        }

        return this._storedConsent
    }

    public isOptedOut() {
        if (this._config.cookieless_mode === COOKIELESS_ALWAYS) {
            return true
        }
        // we are opted out if we are rejected, or if consent is pending and we are in cookieless mode "on_reject"
        // read once: session replay asks for every event it records, and a cookie store parses all cookies per read
        const consent = this.consent
        return (
            consent === ConsentStatus.DENIED ||
            (consent === ConsentStatus.PENDING &&
                (this._config.opt_out_capturing_by_default || this._config.cookieless_mode === COOKIELESS_ON_REJECT))
        )
    }

    public isOptedIn() {
        return !this.isOptedOut()
    }

    public isExplicitlyOptedOut() {
        return this.consent === ConsentStatus.DENIED
    }

    public isRejected() {
        const consent = this.consent
        return (
            consent === ConsentStatus.DENIED ||
            (consent === ConsentStatus.PENDING && this._config.opt_out_capturing_by_default)
        )
    }

    public optInOut(isOptedIn: boolean) {
        const stored = this._write(this._storageKey, isOptedIn ? 1 : 0)
        if (!isOptedIn && stored) {
            this._write(this._storageKey + OPTED_OUT_AT_SUFFIX, Date.now())
        }
    }

    /**
     * When any tab last opted out, in epoch milliseconds. It is stored next to the consent value, so a
     * tab that only reads the current consent can tell that an opt-out happened and was reversed since
     * it last looked. Undefined when no opt-out was stored, or an SDK version that does not store it wrote it.
     */
    public optedOutAt(): number | undefined {
        const value = Number(readConsentStorage(this._storage, this._storageKey + OPTED_OUT_AT_SUFFIX))
        return value > 0 ? value : undefined
    }

    // The time of the last opt-out stays: another tab that is still recording must be able to see
    // an opt-out that was cleared before it looked.
    public reset() {
        this._storage._remove(this._storageKey, this._config.cross_subdomain_cookie)
    }

    private _write(key: string, value: number): boolean {
        return this._storage._set(
            key,
            value,
            this._config.cookie_expiration,
            this._config.cross_subdomain_cookie,
            this._config.secure_cookie
        )
    }

    private get _storageKey() {
        const { token, opt_out_capturing_cookie_prefix, consent_persistence_name } = this._instance.config
        if (consent_persistence_name) {
            return consent_persistence_name
        } else if (opt_out_capturing_cookie_prefix) {
            // Deprecated, but we still support it for backwards compatibility.
            // This was deprecated because it differed in behaviour from storage.ts, and appends the token.
            // This meant it was not possible to share the same consent state across multiple PostHog instances,
            // and made it harder for people to migrate from other systems.
            return opt_out_capturing_cookie_prefix + token
        } else {
            return OPT_OUT_PREFIX + token
        }
    }

    private get _storedConsent(): ConsentStatus {
        const value = readConsentStorage(this._storage, this._storageKey)
        // be somewhat permissive in what we accept as yes/opt-in, to make it easier for people to migrate from other systems
        return isYesLike(value) ? ConsentStatus.GRANTED : isNoLike(value) ? ConsentStatus.DENIED : ConsentStatus.PENDING
    }

    private get _storage() {
        // Re-evaluate the store on every access so that a config change after the first
        // access (e.g. init() called after _dom_loaded() fires in bundled apps) is picked
        // up and any value already stored under the old backend is migrated across.
        const persistenceType = this._config.opt_out_capturing_persistence_type
        const preferredStore = persistenceType === 'localStorage' ? localStore : cookieStore
        // Neither backend exists in contexts like a `data:` URL, where Chrome disables
        // localStorage and cookies alike. Consent reads and writes there could only ever
        // fail, logging SecurityError noise on every capture, so fall back to in-memory
        // consent for the pageview instead of a store that cannot hold anything.
        const expectedStore = preferredStore._is_supported() ? preferredStore : memoryStore

        if (!this._persistentStore || this._persistentStore !== expectedStore) {
            this._persistentStore = expectedStore
            const otherStorage = persistenceType === 'localStorage' ? cookieStore : localStore

            const otherValue = readConsentStorage(otherStorage, this._storageKey)
            if (otherValue) {
                if (!readConsentStorage(this._persistentStore, this._storageKey)) {
                    // This indicates we have moved to a new storage format so we migrate the value over
                    this.optInOut(isYesLike(otherValue))
                }

                otherStorage._remove(this._storageKey, this._config.cross_subdomain_cookie)
            }
        }

        return this._persistentStore
    }

    private _getDnt(): boolean {
        if (!this._config.respect_dnt) {
            return false
        }
        return [
            navigator?.doNotTrack, // standard
            (navigator as any)?.['msDoNotTrack'],
            assignableWindow['doNotTrack'],
            // DNT replacement, EFF Privacy Badger, Firefox 120+. Possibly legally required
            (navigator as any)?.globalPrivacyControl,
        ].some((dntValue) => isYesLike(dntValue))
    }
}
