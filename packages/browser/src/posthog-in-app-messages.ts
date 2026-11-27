import { PostHog } from './posthog-core'
import { RemoteConfigResult } from './types'
import { Extension } from './extensions/types'
import { createLogger } from '@posthog/browser-common/utils/logger'
import { addEventListener, isToolbarInstance } from '@posthog/browser-common/utils/general-utils'
import { getTargetingUrl } from '@posthog/browser-common/utils/url-targeting-utils'
import { document, window } from '@posthog/browser-common/utils/globals'
import { isArray, isFunction, isNumber, isString, isUndefined } from '@posthog/core'
import { assignableWindow } from './utils/globals'
import { getExtensionLoader } from './utils/extension-loader'
import { getNativeMutationObserverImplementation } from '@posthog/browser-common/utils/prototype-utils'
import {
    isHttpUrl,
    isPopupCandidate,
    selectPopupMessages,
    selectSlotMessage,
} from './extensions/in-app-messages/in-app-message-utils'
import type {
    InAppMessage,
    InAppMessageButton,
    InAppMessageCallback,
    InAppMessageServerEvent,
    RenderedInAppMessage,
} from './posthog-in-app-messages-types'

const logger = /* @__PURE__ */ createLogger('[In-app messages]')

const MESSAGES_PATH = '/api/in_app_messages/'
const EVENTS_PATH = '/api/in_app_messages/events/'
// Refetch when the tab comes back after being hidden this long.
const REFETCH_AFTER_HIDDEN_MS = 60 * 1000
// Routers can push several history entries for one navigation, so navigation fetches are spaced out.
const NAVIGATION_FETCH_INTERVAL_MS = 5 * 1000
const PAGE_CHANGE_DEBOUNCE_MS = 100
const MAX_SEEN_IDS = 200

const EVENT_NAMES: Record<InAppMessageServerEvent, string> = {
    shown: '$in_app_message_shown',
    clicked: '$in_app_message_clicked',
    dismissed: '$in_app_message_dismissed',
    read: '$in_app_message_read',
}

interface StoredState {
    enabled?: boolean
    distinct_id?: string
    messages?: InAppMessage[]
    seen?: string[]
}

export class PostHogInAppMessages implements Extension {
    private _enabled = false
    private _messages: InAppMessage[] = []
    private _distinctId: string | undefined
    private _seenIds: Record<string, true> = {}
    private _dismissedIds: Record<string, true> = {}
    // The inline message drawn in each slot element the app placed.
    private _slots: { element: Element; messageId: string; view: RenderedInAppMessage }[] = []
    // Messages handed to an onMessage callback that drew them itself, so they are offered once per page load.
    private _offeredIds: Record<string, true> = {}
    private _callbacks: InAppMessageCallback[] = []
    // undefined until setIdentityToken() is called, so the init option applies until then.
    private _identityToken: string | null | undefined = undefined
    private _inFlight: { distinctId: string; promise: Promise<InAppMessage[]> } | null = null
    // Set when the server says this visitor can't read messages, until something that could change that happens.
    private _blocked = false
    private _identityWarningLogged = false
    private _active: { id: string; view: RenderedInAppMessage | null } | null = null
    private _pending: { id: string; timer: ReturnType<typeof setTimeout> } | null = null
    private _lastUrl: string | undefined
    private _lastNavigationFetchAt = 0
    private _hiddenAt: number | null = null
    private _stopListening: (() => void)[] = []

    constructor(private readonly _instance: PostHog) {}

    initialize(): void {
        if (!this._isAllowed()) {
            return
        }
        const stored = this._readStorage()
        this._seenIds = {}
        ;(stored.seen || []).forEach((id) => (this._seenIds[id] = true))
        if (stored.enabled) {
            // Show cached popups straight away. Remote config confirms or turns this off shortly after.
            this._enabled = true
            if (stored.distinct_id === this._instance.get_distinct_id() && isArray(stored.messages)) {
                this._messages = stored.messages
                this._distinctId = stored.distinct_id
            }
            this._start()
        }
    }

    onRemoteConfig(result: RemoteConfigResult): void {
        if (!result.ok || !this._isAllowed()) {
            return
        }
        if (result.config.inAppMessages !== true) {
            this._enabled = false
            this._stop()
            this._messages = []
            this._distinctId = undefined
            this._removeStorage()
            return
        }
        this._enabled = true
        this._writeStorage()
        this._start()
        void this._fetch()
    }

    /** Called by `posthog.reset()`: the cached inbox belongs to the previous user. */
    reset(): void {
        this._closeActive()
        this._closeSlots()
        this._dismissedIds = {}
        this._messages = []
        this._distinctId = undefined
        this._offeredIds = {}
        this._blocked = false
        if (this._enabled) {
            this._writeStorage()
            // reset() assigns the new distinct id after the extensions reset, so fetch once it has.
            setTimeout(() => void this._fetch(), 0)
        }
    }

    /** The messages from the last fetch, newest first. Includes inbox-only, tooltip and inline messages. */
    getMessages(): InAppMessage[] {
        return this._messages.slice()
    }

    /** Fetch messages now. A call while a fetch is in flight returns that fetch. */
    reload(): Promise<InAppMessage[]> {
        this._blocked = false
        return this._fetch()
    }

    /**
     * Called before the SDK draws a popup message. Return `false` to draw it yourself instead; then call
     * `markShown`, `markClicked` and `dismiss` so the message isn't shown again.
     *
     * @returns a function that removes the callback
     */
    onMessage(callback: InAppMessageCallback): () => void {
        this._callbacks.push(callback)
        return () => {
            this._callbacks = this._callbacks.filter((cb) => cb !== callback)
        }
    }

    markShown(messageId: string): void {
        this._markSeen(messageId)
        this._updateMessage(messageId, 'shown_at')
        this._report(messageId, 'shown')
    }

    markClicked(messageId: string, buttonId: string): void {
        this._updateMessage(messageId, 'clicked_at')
        const button = this._findButton(messageId, buttonId)
        this._report(messageId, 'clicked', {
            $in_app_button_id: buttonId,
            $in_app_button_action: button?.action,
        })
    }

    dismiss(messageId: string): void {
        this._markSeen(messageId)
        this._dismissedIds[messageId] = true
        this._report(messageId, 'dismissed')
        this.renderSlots()
        if (this._active?.id === messageId) {
            this._closeActive()
            this._showNext()
        }
    }

    markRead(messageId: string): void {
        this._updateMessage(messageId, 'read_at')
        this._report(messageId, 'read')
    }

    /** Set or clear the signed identity token for projects that require one, then fetch again. */
    setIdentityToken(token: string | null): void {
        this._identityToken = token || null
        this._blocked = false
        this._identityWarningLogged = false
        if (this._enabled) {
            void this._fetch()
        }
    }

    private _isAllowed(): boolean {
        const config = this._instance.config
        return !!window && !config.disable_in_app_messages && !isToolbarInstance(config)
    }

    private _canRun(): boolean {
        return this._enabled && this._isAllowed() && !this._instance.consent.isOptedOut()
    }

    private _start(): void {
        if (this._stopListening.length) {
            this._showNext()
            return
        }
        this._lastUrl = getTargetingUrl(this._instance)
        this._stopListening.push(
            this._instance.on('eventCaptured', () => {
                this._checkDistinctId()
                this._onNavigation()
            })
        )
        const onNavigation = () => this._onNavigation()
        addEventListener(window, 'popstate', onNavigation)
        addEventListener(window, 'hashchange', onNavigation)
        const onVisibilityChange = () => this._onVisibilityChange()
        addEventListener(document, 'visibilitychange', onVisibilityChange)
        this._stopListening.push(() => {
            window?.removeEventListener('popstate', onNavigation)
            window?.removeEventListener('hashchange', onNavigation)
            document?.removeEventListener('visibilitychange', onVisibilityChange)
        })
        this._observePage()
        this._showNext()
    }

    /** Fills slots and shows tooltips whose element the app renders after a navigation or a fetch. */
    private _observePage(): void {
        const NativeMutationObserver = getNativeMutationObserverImplementation(assignableWindow)
        if (!NativeMutationObserver || !document?.body) {
            return
        }
        let timer: ReturnType<typeof setTimeout> | undefined
        const observer = new NativeMutationObserver(() => {
            const waitsForElement = this._messages.some(
                (message) => message.format === 'inline' || message.format === 'tooltip'
            )
            if (!waitsForElement || !isUndefined(timer)) {
                return
            }
            timer = setTimeout(() => {
                timer = undefined
                this._showNext()
                this.renderSlots()
            }, PAGE_CHANGE_DEBOUNCE_MS)
        })
        observer.observe(document.body, { childList: true, subtree: true })
        this._stopListening.push(() => {
            observer.disconnect()
            clearTimeout(timer)
        })
    }

    private _stop(): void {
        this._stopListening.forEach((stop) => stop())
        this._stopListening = []
        this._closeActive()
        this._closeSlots()
    }

    private _closeSlots(): void {
        this._slots.forEach((slot) => slot.view.close())
        this._slots = []
    }

    private _checkDistinctId(): void {
        const distinctId = this._instance.get_distinct_id()
        if (!this._distinctId || this._distinctId === distinctId) {
            return
        }
        this._closeActive()
        this._closeSlots()
        this._messages = []
        this._distinctId = undefined
        this._offeredIds = {}
        this._blocked = false
        void this._fetch()
    }

    /**
     * Draws inline messages into the slot elements on the page, `<div data-ph-in-app-slot="home_top">`.
     * Runs after every fetch and navigation. Call it after your app renders a slot outside of a navigation.
     */
    renderSlots(): void {
        if (!this._canRun() || !document) {
            return
        }
        const url = getTargetingUrl(this._instance)
        // Drop slots that left the page or whose message was dismissed or replaced.
        const live = Array.from(document.querySelectorAll('[data-ph-in-app-slot]'))
        this._slots = this._slots.filter((slot) => {
            const wanted = selectSlotMessage(
                this._messages,
                slot.element.getAttribute('data-ph-in-app-slot') || '',
                this._dismissedIds,
                Date.now(),
                url
            )
            if (live.indexOf(slot.element) > -1 && wanted?.id === slot.messageId) {
                return true
            }
            slot.view.close()
            return false
        })
        const slotsToFill = live.filter((element) => !this._slots.some((slot) => slot.element === element))
        if (!slotsToFill.length) {
            return
        }
        this._loadRenderer((error) => {
            const render = assignableWindow.__PosthogExtensions__?.renderInAppSlot
            if (error || !render) {
                return
            }
            slotsToFill.forEach((element) => {
                if (this._slots.some((slot) => slot.element === element)) {
                    return
                }
                const message = selectSlotMessage(
                    this._messages,
                    element.getAttribute('data-ph-in-app-slot') || '',
                    this._dismissedIds,
                    Date.now(),
                    url
                )
                if (!message) {
                    return
                }
                try {
                    const view = render(this._instance, element, message, {
                        onButtonClick: (button) => this._onSlotButtonClick(message, button),
                        onDismiss: () => this.dismiss(message.id),
                    })
                    this._slots.push({ element, messageId: message.id, view })
                } catch (e) {
                    logger.error('Could not show in-app message in slot', e)
                    return
                }
                if (!message.shown_at && !this._seenIds[message.id]) {
                    this.markShown(message.id)
                }
            })
        })
    }

    private _onSlotButtonClick(message: InAppMessage, button: InAppMessageButton): void {
        this.markClicked(message.id, button.id)
        if (button.action === 'dismiss') {
            this.dismiss(message.id)
            return
        }
        const url = button.url
        if (isHttpUrl(url) && window) {
            window.location.href = url
        }
    }

    private _onNavigation(): void {
        const url = getTargetingUrl(this._instance)
        if (url === this._lastUrl) {
            return
        }
        this._lastUrl = url
        const pending = this._pending
        if (pending) {
            const message = this._findMessage(pending.id)
            if (!message || !isPopupCandidate(message, this._seenIds, Date.now(), url)) {
                clearTimeout(pending.timer)
                this._pending = null
            }
        }
        this._showNext()
        this.renderSlots()
        if (Date.now() - this._lastNavigationFetchAt >= NAVIGATION_FETCH_INTERVAL_MS) {
            void this._fetch()
        }
    }

    private _onVisibilityChange(): void {
        if (document?.visibilityState === 'hidden') {
            this._hiddenAt = Date.now()
            return
        }
        if (this._hiddenAt && Date.now() - this._hiddenAt > REFETCH_AFTER_HIDDEN_MS) {
            void this._fetch()
        }
        this._hiddenAt = null
    }

    private _fetch(): Promise<InAppMessage[]> {
        if (!this._canRun() || this._blocked) {
            return Promise.resolve(this.getMessages())
        }
        const distinctId = this._instance.get_distinct_id()
        if (this._inFlight && this._inFlight.distinctId === distinctId) {
            return this._inFlight.promise
        }
        const fetchFn = window?.fetch
        if (!isFunction(fetchFn)) {
            return Promise.resolve(this.getMessages())
        }
        this._lastNavigationFetchAt = Date.now()
        // A POST with a text/plain body is a simple request, so the browser sends it without a CORS preflight,
        // and the identity token stays out of the URL.
        const promise: Promise<InAppMessage[]> = fetchFn(
            this._instance.requestRouter.endpointFor('api', MESSAGES_PATH),
            {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain' },
                body: JSON.stringify(this._callerBody(distinctId)),
            }
        )
            .then(async (response) => ({ statusCode: response.status, json: await response.json().catch(() => null) }))
            .catch((e) => {
                logger.warn('Could not load in-app messages', e)
                return { statusCode: 0, json: null }
            })
            .then(({ statusCode, json }) => {
                if (this._inFlight?.promise === promise) {
                    this._inFlight = null
                }
                // A newer fetch for another user replaced this one, or in-app messages were turned off meanwhile.
                if (distinctId !== this._instance.get_distinct_id() || !this._canRun()) {
                    return this.getMessages()
                }
                this._handleResponse(distinctId, statusCode, json)
                return this.getMessages()
            })
        this._inFlight = { distinctId, promise }
        return promise
    }

    private _handleResponse(distinctId: string, statusCode: number, json: any): void {
        if (statusCode === 200 && json) {
            if (json.identity_required) {
                this._blocked = true
                this._messages = []
                if (!this._identityWarningLogged) {
                    this._identityWarningLogged = true
                    logger.warn(
                        'This project requires an identity token. Pass in_app_messages_identity_token or call posthog.inAppMessages.setIdentityToken().'
                    )
                }
            } else {
                this._messages = isArray(json.messages) ? json.messages : []
            }
            this._distinctId = distinctId
            this._writeStorage()
            this._showNext()
            this.renderSlots()
            return
        }
        if (statusCode === 400 || statusCode === 401) {
            this._blocked = true
            logger.error(`Could not load in-app messages, status: ${statusCode}`, json)
            return
        }
        logger.warn(`Could not load in-app messages, status: ${statusCode}`)
    }

    private _showNext(): void {
        if (!this._canRun() || this._active || this._pending) {
            return
        }
        const skipped = { ...this._seenIds, ...this._offeredIds }
        const next = selectPopupMessages(this._messages, skipped, Date.now(), getTargetingUrl(this._instance))[0]
        if (!next) {
            return
        }
        const delaySeconds = next.display?.delay_seconds
        if (isNumber(delaySeconds) && delaySeconds > 0) {
            this._pending = {
                id: next.id,
                timer: setTimeout(() => {
                    this._pending = null
                    this._present(next)
                }, delaySeconds * 1000),
            }
            return
        }
        this._present(next)
    }

    private _present(message: InAppMessage): void {
        if (!this._canRun()) {
            return
        }
        let drawnByApp = this._instance.config.in_app_messages_render === false
        this._callbacks.forEach((callback) => {
            try {
                if (callback(message) === false) {
                    drawnByApp = true
                }
            } catch (e) {
                logger.error('Error in onMessage callback', e)
            }
        })
        if (drawnByApp) {
            this._offeredIds[message.id] = true
            this._showNext()
            return
        }

        const active: { id: string; view: RenderedInAppMessage | null } = { id: message.id, view: null }
        this._active = active
        this._loadRenderer((error) => {
            if (this._active !== active) {
                return
            }
            const render = assignableWindow.__PosthogExtensions__?.renderInAppMessage
            if (error || !render) {
                logger.error('Could not load in-app messages script', error)
                this._active = null
                return
            }
            try {
                active.view = render(this._instance, message, {
                    onButtonClick: (button) => this._onButtonClick(message, button),
                    onDismiss: () => this.dismiss(message.id),
                    onAnchorLost: () => {
                        if (this._active === active) {
                            this._closeActive()
                            this._showNext()
                        }
                    },
                })
            } catch (e) {
                logger.error('Could not show in-app message', e)
                this._active = null
                this._offeredIds[message.id] = true
                return
            }
            this.markShown(message.id)
        })
    }

    private _onButtonClick(message: InAppMessage, button: InAppMessageButton): void {
        this.markClicked(message.id, button.id)
        // A click closes the popup, so the server also records it as dismissed.
        void this._postEvent(message.id, 'dismissed')
        this._closeActive()
        const url = button.url
        if ((button.action === 'url' || button.action === 'deep_link') && isHttpUrl(url) && window) {
            window.location.href = url
            return
        }
        this._showNext()
    }

    private _closeActive(): void {
        if (this._pending) {
            clearTimeout(this._pending.timer)
            this._pending = null
        }
        const active = this._active
        this._active = null
        try {
            active?.view?.close()
        } catch (e) {
            logger.error('Could not close in-app message', e)
        }
    }

    private _loadRenderer(callback: (error?: string | Event) => void): void {
        if (assignableWindow.__PosthogExtensions__?.renderInAppMessage) {
            callback()
            return
        }
        const load = getExtensionLoader(this._instance)
        if (!load) {
            callback('extension loader not found')
            return
        }
        load(this._instance, 'in-app-messages', (error) => callback(error))
    }

    private _report(messageId: string, event: InAppMessageServerEvent, extra?: Record<string, unknown>): void {
        const message = this._findMessage(messageId)
        const attribution = message?.attribution
        // Sent at once, because a button can navigate the page and drop events still waiting in the batch.
        this._instance.capture(
            EVENT_NAMES[event],
            {
                $in_app_message_id: messageId,
                $in_app_message_format: message?.format,
                $in_app_workflow_id: attribution?.workflow_id,
                $in_app_action_id: attribution?.action_id,
                $in_app_invocation_id: attribution?.invocation_id,
                $in_app_parent_run_id: attribution?.parent_run_id,
                ...extra,
            },
            { send_instantly: true }
        )
        void this._postEvent(messageId, event)
    }

    private _postEvent(messageId: string, event: InAppMessageServerEvent): Promise<void> {
        const fetchFn = window?.fetch
        if (!isFunction(fetchFn) || this._instance.consent.isOptedOut()) {
            return Promise.resolve()
        }
        const body = { ...this._callerBody(this._instance.get_distinct_id()), message_id: messageId, event }
        // text/plain keeps this a simple request, so the browser sends it without a CORS preflight.
        return fetchFn(this._instance.requestRouter.endpointFor('api', EVENTS_PATH), {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify(body),
            keepalive: true,
        })
            .then((response) => {
                if (response.status === 404) {
                    this._messages = this._messages.filter((message) => message.id !== messageId)
                    this._writeStorage()
                } else if (!response.ok && response.status !== 401) {
                    // 401 means the project requires an identity token and the app has not set one.
                    logger.warn(`Could not record in-app message ${event}, status: ${response.status}`)
                }
            })
            .catch((e) => logger.warn(`Could not record in-app message ${event}`, e))
    }

    private _callerBody(distinctId: string): Record<string, string> {
        const body: Record<string, string> = { token: this._instance.config.token, distinct_id: distinctId }
        const identityToken = this._getIdentityToken()
        if (identityToken) {
            body.identity_token = identityToken
        }
        return body
    }

    private _getIdentityToken(): string | null {
        return isUndefined(this._identityToken)
            ? this._instance.config.in_app_messages_identity_token || null
            : this._identityToken
    }

    private _findMessage(messageId: string): InAppMessage | undefined {
        return this._messages.filter((message) => message.id === messageId)[0]
    }

    private _findButton(messageId: string, buttonId: string): InAppMessageButton | undefined {
        const pages = this._findMessage(messageId)?.pages || []
        for (const page of pages) {
            for (const button of page.buttons || []) {
                if (button.id === buttonId) {
                    return button
                }
            }
        }
        return undefined
    }

    private _updateMessage(messageId: string, field: 'shown_at' | 'clicked_at' | 'read_at'): void {
        const message = this._findMessage(messageId)
        if (message && !message[field]) {
            message[field] = new Date().toISOString()
            this._writeStorage()
        }
    }

    private _markSeen(messageId: string): void {
        this._seenIds[messageId] = true
        this._writeStorage()
    }

    // Kept out of the main persistence blob: the inbox can be large and must not ride along in cookies.
    private _cacheStorage(): { storage: Storage; key: string } | null {
        const config = this._instance.config
        if (config.disable_persistence || config.persistence === 'memory') {
            return null
        }
        try {
            const storage = window?.localStorage
            return storage ? { storage, key: `ph_${config.token}_in_app_messages` } : null
        } catch {
            return null
        }
    }

    private _readStorage(): StoredState {
        const cache = this._cacheStorage()
        try {
            const stored = cache ? JSON.parse(cache.storage.getItem(cache.key) || '{}') : {}
            return stored && !isString(stored) ? (stored as StoredState) : {}
        } catch {
            return {}
        }
    }

    private _writeStorage(): void {
        const cache = this._cacheStorage()
        if (!cache) {
            return
        }
        const seen = Object.keys(this._seenIds)
        const state: StoredState = {
            enabled: this._enabled,
            distinct_id: this._distinctId,
            messages: this._messages,
            seen: seen.slice(Math.max(0, seen.length - MAX_SEEN_IDS)),
        }
        try {
            cache.storage.setItem(cache.key, JSON.stringify(state))
        } catch (e) {
            logger.warn('Could not cache in-app messages', e)
        }
    }

    private _removeStorage(): void {
        const cache = this._cacheStorage()
        try {
            cache?.storage.removeItem(cache.key)
        } catch {
            // Storage can throw when blocked; there is nothing to remove then.
        }
    }
}
