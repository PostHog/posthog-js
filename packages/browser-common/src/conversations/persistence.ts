import type { UserProvidedTraits } from '../types/conversations'
import { createLogger } from '../utils/logger'
import { uuidv7 } from '../utils/uuidv7'

const logger = createLogger('[ConversationsPersistence]')

export interface ConversationsStorageData {
    widgetSessionId?: string
    widgetSessionRestored?: boolean
    widgetSessionOwner?: string
    ticketId?: string | null
    widgetState?: 'open' | 'closed'
    userTraits?: UserProvidedTraits | null
}

/** Storage for the conversations record. Implementations may throw; persistence contains failures. */
export interface ConversationsStorage {
    getItem(key: string): string | null | undefined
    setItem(key: string, value: string): void
    removeItem(key: string): void
}

/**
 * Dedicated storage key scoped to the PostHog project token.
 * Format: `ph_conv_<token>`
 */
export function getConversationsStorageKey(token: string | undefined): string | null {
    return token ? 'ph_conv_' + token : null
}

/**
 * ConversationsPersistence manages conversation data in its own dedicated
 * storage entry, independent of the SDK's core persistence layer.
 */
export class ConversationsPersistence {
    private _cachedWidgetSessionId: string | null = null
    // Cached with the session ID this tab uses, so a failed write or another tab's rotation
    // cannot clear the mark while this tab still holds the restored ID.
    private _cachedWidgetSessionRestored: boolean = false
    private _createdWidgetSessionId: boolean = false

    constructor(
        protected readonly _storageKey: string | null,
        private readonly _storage: () => ConversationsStorage | undefined
    ) {}

    /**
     * Get or create the widget session ID (random UUID for access control).
     * This ID is generated once per browser and persists across sessions.
     * It is NOT tied to distinct_id - it stays the same even when user identifies.
     *
     * SECURITY: This is the key for access control. Only the browser that created
     * the widget_session_id can access tickets associated with it.
     */
    getOrCreateWidgetSessionId(): string {
        if (this._cachedWidgetSessionId) {
            return this._cachedWidgetSessionId
        }

        const stored = this._read()
        let sessionId = stored?.widgetSessionId
        this._cachedWidgetSessionRestored = !!sessionId && stored?.widgetSessionRestored === true

        if (!sessionId) {
            sessionId = uuidv7()
            this._write({ widgetSessionId: sessionId })
            this._createdWidgetSessionId = true
        }

        this._cachedWidgetSessionId = sessionId
        return sessionId
    }

    /**
     * Whether getOrCreateWidgetSessionId() generated a new ID instead of reading a stored one.
     * The server cannot have tickets for a session ID that did not exist before.
     */
    isNewWidgetSession(): boolean {
        return this._createdWidgetSessionId
    }

    /**
     * Overwrite the widget session ID (used by restore flow).
     */
    setWidgetSessionId(id: string): void {
        this._cachedWidgetSessionId = id
        this._createdWidgetSessionId = false
        const data = this._read() || {}
        this._write({ ...data, widgetSessionId: id })
        this.markWidgetSessionRestored()
    }

    /**
     * Mark the current session as holding tickets that a restore link brought in.
     */
    markWidgetSessionRestored(): void {
        this._cachedWidgetSessionRestored = true
        const data = this._read() || {}
        this._write({ ...data, widgetSessionRestored: true })
    }

    /**
     * Whether the current session ID came from a restore link rather than from this browser.
     * Anyone can send a restore link, so such a session must not be handed to a verified user.
     */
    isRestoredWidgetSession(): boolean {
        if (!this._cachedWidgetSessionRestored) {
            // Another tab may have restored into the session this tab holds. Latch the mark so a
            // later rotation in another tab cannot clear it while this tab still holds the ID.
            const stored = this._read()
            this._cachedWidgetSessionRestored =
                !!this._cachedWidgetSessionId &&
                stored?.widgetSessionId === this._cachedWidgetSessionId &&
                stored?.widgetSessionRestored === true
        }
        return this._cachedWidgetSessionRestored
    }

    /**
     * Replace the widget session ID with a new one, keeping the rest of the stored state.
     */
    rotateWidgetSessionId(): string {
        const sessionId = uuidv7()
        const data = this._read() || {}
        delete data.widgetSessionRestored
        delete data.widgetSessionOwner
        if (!this._write({ ...data, widgetSessionId: sessionId })) {
            // The old ID must not come back on the next load, so drop the stored state instead.
            this._remove()
        }
        this._cachedWidgetSessionId = sessionId
        this._cachedWidgetSessionRestored = false
        this._createdWidgetSessionId = true
        return sessionId
    }

    /**
     * Clear the widget session ID (called on reset).
     * This will create a new session and lose access to previous tickets.
     */
    clearWidgetSessionId(): void {
        this._cachedWidgetSessionId = null
        this._cachedWidgetSessionRestored = false
        const data = this._read()
        if (data) {
            delete data.widgetSessionId
            delete data.widgetSessionRestored
            delete data.widgetSessionOwner
            this._write(data)
        }
    }

    saveTicketId(ticketId: string): void {
        const data = this._read() || {}
        this._write({ ...data, ticketId })
    }

    loadTicketId(): string | null {
        return this._read()?.ticketId || null
    }

    clearTicketId(): void {
        const data = this._read()
        if (data) {
            delete data.ticketId
            this._write(data)
        }
    }

    saveWidgetState(state: 'open' | 'closed'): void {
        const data = this._read() || {}
        this._write({ ...data, widgetState: state })
    }

    loadWidgetState(): 'open' | 'closed' | null {
        const state = this._read()?.widgetState
        return state === 'open' || state === 'closed' ? state : null
    }

    saveUserTraits(traits: UserProvidedTraits): void {
        const data = this._read() || {}
        this._write({ ...data, userTraits: traits })
    }

    loadUserTraits(): UserProvidedTraits | null {
        const traits = this._read()?.userTraits
        return traits && (traits.name || traits.email) ? traits : null
    }

    clearUserTraits(): void {
        const data = this._read()
        if (data) {
            delete data.userTraits
            this._write(data)
        }
    }

    /**
     * The verified distinct ID the current session was last handed to, if any.
     */
    getWidgetSessionOwner(): string | null {
        return this._read()?.widgetSessionOwner ?? null
    }

    setWidgetSessionOwner(distinctId: string): void {
        const data = this._read() || {}
        this._write({ ...data, widgetSessionOwner: distinctId })
    }

    clearAll(): void {
        this._cachedWidgetSessionId = null
        this._cachedWidgetSessionRestored = false
        this._remove()
    }

    private _remove(): void {
        if (this._storageKey) {
            try {
                this._storage()?.removeItem(this._storageKey)
            } catch {
                logger.error('Failed to remove localStorage item')
            }
        }
    }

    protected _read(): ConversationsStorageData | null {
        if (!this._storageKey) {
            return null
        }
        try {
            const raw = this._storage()?.getItem(this._storageKey)
            return raw ? (JSON.parse(raw) as ConversationsStorageData) : null
        } catch {
            return null
        }
    }

    protected _write(data: ConversationsStorageData): boolean {
        if (!this._storageKey) {
            return false
        }
        try {
            this._storage()?.setItem(this._storageKey, JSON.stringify(data))
            return true
        } catch (error) {
            logger.error('Failed to write to localStorage', error)
            return false
        }
    }
}
