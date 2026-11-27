import { AppState, Linking } from 'react-native'
import {
  PostHogPersistedProperty,
  type Logger,
  type PostHogFetchOptions,
  type PostHogFetchResponse,
} from '@posthog/core'
import type {
  InAppMessage,
  InAppMessageActionCallback,
  InAppMessageButton,
  InAppMessageCallback,
  InAppMessageServerEvent,
} from './types'
import { isHttpUrl, isSafeDeepLink, selectPopupMessages } from './utils'

const MESSAGES_PATH = '/api/in_app_messages/'
const EVENTS_PATH = '/api/in_app_messages/events/'
// Refetch when the app comes back after being in the background this long.
const REFETCH_AFTER_BACKGROUND_MS = 60 * 1000
// Navigators can report several screens for one transition, so screen fetches are spaced out.
const SCREEN_FETCH_INTERVAL_MS = 5 * 1000
const MAX_STORED_IDS = 200

const EVENT_NAMES: Record<InAppMessageServerEvent, string> = {
  shown: '$in_app_message_shown',
  clicked: '$in_app_message_clicked',
  dismissed: '$in_app_message_dismissed',
  read: '$in_app_message_read',
}

interface StoredState {
  distinct_id?: string
  messages?: InAppMessage[]
  seen?: string[]
  dismissed?: string[]
}

/** The parts of the PostHog client in-app messages use. */
export interface InAppMessagesClient {
  readonly projectToken: string
  readonly host: string
  readonly optedOut: boolean
  readonly isDisabled: boolean
  getDistinctId(): string
  capture(event: string, properties?: Record<string, any>): void
  fetch(url: string, options: PostHogFetchOptions): Promise<PostHogFetchResponse>
  on(event: string, cb: (...args: any[]) => void): () => void
  getPersistedProperty<T>(key: PostHogPersistedProperty): T | undefined
  setPersistedProperty<T>(key: PostHogPersistedProperty, value: T | null): void
}

export interface InAppMessagesConfig {
  disabled: boolean
  identityToken?: string | null
  onAction?: InAppMessageActionCallback
  getScreenName: () => string | undefined
  getHeaders: () => Record<string, string>
  logger: Logger
}

/** @internal Snapshot read by the React components. Replaced on every change. */
export interface InAppMessagesState {
  messages: InAppMessage[]
  active: InAppMessage | null
  dismissedIds: Record<string, true>
  renderer: object | null
}

type AnchorRef = { current: any }

const toSet = (ids: string[] | undefined): Record<string, true> => {
  const set: Record<string, true> = {}
  ;(ids || []).forEach((id) => (set[id] = true))
  return set
}

const lastIds = (set: Record<string, true>): string[] => Object.keys(set).slice(-MAX_STORED_IDS)

/**
 * In-app messages sent to this person by workflows. Read it as `posthog.inAppMessages`.
 * Popups are drawn by `<PostHogInAppMessages />`, which `PostHogProvider` mounts for you.
 */
export class InAppMessages {
  private _enabled = false
  private _messages: InAppMessage[] = []
  private _distinctId: string | undefined
  private _seenIds: Record<string, true> = {}
  private _dismissedIds: Record<string, true> = {}
  // Messages an onMessage callback drew itself, so they are offered once per launch.
  private _offeredIds: Record<string, true> = {}
  private _callbackNotifiedIds: Record<string, true> = {}
  private _callbacks: InAppMessageCallback[] = []
  private _listeners: (() => void)[] = []
  // undefined until setIdentityToken() is called, so the init option applies until then.
  private _identityToken: string | null | undefined = undefined
  private _inFlight: { distinctId: string; promise: Promise<InAppMessage[]> } | null = null
  // Set when the server says this person can't read messages, until something that could change that happens.
  private _blocked = false
  private _identityWarningLogged = false
  private _active: InAppMessage | null = null
  private _pending: { id: string; timer: ReturnType<typeof setTimeout> } | null = null
  private _renderers: object[] = []
  private _anchors: Record<string, AnchorRef[]> = {}
  private _lastScreenFetchAt = 0
  private _backgroundAt: number | null = null
  private _stopListening: (() => void)[] = []
  private _state: InAppMessagesState = { messages: [], active: null, dismissedIds: {}, renderer: null }

  constructor(
    private readonly _client: InAppMessagesClient,
    private readonly _config: InAppMessagesConfig
  ) {}

  /** @internal Called once storage has loaded. Shows the cached inbox straight away when the feature was on last launch. */
  _initialize(cachedEnabled: boolean): void {
    if (!this._isAllowed()) {
      return
    }
    const stored = this._readStorage()
    this._seenIds = toSet(stored.seen)
    this._dismissedIds = toSet(stored.dismissed)
    if (!cachedEnabled) {
      return
    }
    this._enabled = true
    if (stored.distinct_id === this._client.getDistinctId() && Array.isArray(stored.messages)) {
      this._messages = stored.messages
      this._distinctId = stored.distinct_id
    }
    this._start()
    this._notify()
  }

  /** @internal Called when remote config loads, with the project's `inAppMessages` setting. */
  _onRemoteConfig(enabled: boolean): void {
    if (!this._isAllowed()) {
      return
    }
    if (!enabled) {
      this._enabled = false
      this._stop()
      this._messages = []
      this._distinctId = undefined
      this._client.setPersistedProperty(PostHogPersistedProperty.InAppMessages, null)
      this._notify()
      return
    }
    this._enabled = true
    this._start()
    void this._fetch()
  }

  /** @internal Called by `posthog.reset()`: the cached inbox belongs to the previous user. */
  _reset(): void {
    this._closeActive()
    this._messages = []
    this._distinctId = undefined
    this._offeredIds = {}
    this._callbackNotifiedIds = {}
    this._blocked = false
    if (this._enabled) {
      this._writeStorage()
      void this._fetch()
    }
    this._notify()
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
    this._showNext()
    return () => {
      this._callbacks = this._callbacks.filter((cb) => cb !== callback)
    }
  }

  markShown(messageId: string): void {
    this._seenIds[messageId] = true
    this._updateMessage(messageId, 'shown_at')
    this._report(messageId, 'shown')
  }

  markClicked(messageId: string, buttonId: string): void {
    this._updateMessage(messageId, 'clicked_at')
    const button = this._findButton(messageId, buttonId)
    this._report(messageId, 'clicked', { $in_app_button_id: buttonId, $in_app_button_action: button?.action })
  }

  dismiss(messageId: string): void {
    this._seenIds[messageId] = true
    this._dismissedIds[messageId] = true
    this._writeStorage()
    this._report(messageId, 'dismissed')
    if (this._active?.id === messageId) {
      this._closeActive()
      this._showNext()
    }
    this._notify()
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

  /** @internal */
  _subscribe(listener: () => void): () => void {
    this._listeners.push(listener)
    return () => {
      this._listeners = this._listeners.filter((l) => l !== listener)
    }
  }

  /** @internal */
  _getState(): InAppMessagesState {
    return this._state
  }

  /** @internal Only the most recently mounted renderer draws, so mounting two never shows a popup twice. */
  _attachRenderer(token: object): () => void {
    this._renderers.push(token)
    this._notify()
    this._showNext()
    return () => {
      this._renderers = this._renderers.filter((t) => t !== token)
      if (!this._renderers.length && this._active) {
        this._closeActive()
      }
      this._notify()
    }
  }

  /** @internal */
  _registerAnchor(anchorId: string, ref: AnchorRef): () => void {
    this._anchors[anchorId] = [...(this._anchors[anchorId] || []), ref]
    this._showNext()
    return () => {
      const remaining = (this._anchors[anchorId] || []).filter((r) => r !== ref)
      if (remaining.length) {
        this._anchors[anchorId] = remaining
        return
      }
      delete this._anchors[anchorId]
      if (this._active?.format === 'tooltip' && this._active.anchor === anchorId) {
        this._closeActive()
        this._showNext()
        this._notify()
      }
    }
  }

  /** @internal */
  _getAnchor(anchorId: string | undefined): AnchorRef | undefined {
    const refs = anchorId ? this._anchors[anchorId] : undefined
    return refs?.[refs.length - 1]
  }

  /** @internal The renderer drew the active popup. */
  _onPresented(messageId: string): void {
    if (this._active?.id === messageId && !this._seenIds[messageId]) {
      this.markShown(messageId)
    }
  }

  /** @internal A button in a popup, slot or inbox row was pressed. */
  _onButtonPress(message: InAppMessage, button: InAppMessageButton): void {
    this.markClicked(message.id, button.id)
    const closesMessage = this._active?.id === message.id || button.action === 'dismiss'
    if (closesMessage) {
      // A click closes the message, so the server also records it as dismissed.
      void this._postEvent(message.id, 'dismissed')
      this._seenIds[message.id] = true
      this._dismissedIds[message.id] = true
      this._writeStorage()
      if (this._active?.id === message.id) {
        this._closeActive()
        this._showNext()
      }
      this._notify()
    }
    if (button.action === 'url' || button.action === 'deep_link') {
      this._openLink(message, button)
    }
  }

  private _openLink(message: InAppMessage, button: InAppMessageButton): void {
    try {
      if (this._config.onAction?.(message, button) === false) {
        return
      }
    } catch (e) {
      this._config.logger.error('Error in onInAppMessageAction callback', e)
    }
    const url = button.url
    const allowed = button.action === 'url' ? isHttpUrl(url) : isSafeDeepLink(url)
    if (!url || !allowed) {
      this._config.logger.warn(`Not opening in-app message link with an unsupported URL: ${url}`)
      return
    }
    Linking.openURL(url).catch((e: unknown) => this._config.logger.warn('Could not open in-app message link', e))
  }

  private _isAllowed(): boolean {
    return !this._config.disabled && !this._client.isDisabled
  }

  private _canRun(): boolean {
    return this._enabled && this._isAllowed() && !this._client.optedOut
  }

  private _start(): void {
    if (this._stopListening.length) {
      this._showNext()
      return
    }
    const onEnqueued = (message: unknown): void => {
      if (!message || typeof message !== 'object') {
        return
      }
      this._checkDistinctId()
      if ((message as { event?: string }).event === '$screen') {
        this._onScreen()
      }
    }
    this._stopListening.push(this._client.on('capture', onEnqueued), this._client.on('identify', onEnqueued))
    const subscription = AppState.addEventListener('change', (state) => this._onAppStateChange(state))
    this._stopListening.push(() => subscription?.remove?.())
    this._showNext()
  }

  private _stop(): void {
    this._stopListening.forEach((stop) => stop())
    this._stopListening = []
    this._closeActive()
  }

  private _checkDistinctId(): void {
    const distinctId = this._client.getDistinctId()
    if (!this._distinctId || this._distinctId === distinctId) {
      return
    }
    this._closeActive()
    this._messages = []
    this._distinctId = undefined
    this._offeredIds = {}
    this._callbackNotifiedIds = {}
    this._blocked = false
    this._notify()
    void this._fetch()
  }

  private _onScreen(): void {
    const pending = this._pending
    if (pending) {
      const message = this._findMessage(pending.id)
      const stillCandidate = !!message && selectPopupMessages([message], this._popupContext()).length > 0
      if (!stillCandidate) {
        clearTimeout(pending.timer)
        this._pending = null
      }
    }
    this._showNext()
    if (Date.now() - this._lastScreenFetchAt >= SCREEN_FETCH_INTERVAL_MS) {
      void this._fetch()
    }
  }

  private _onAppStateChange(state: string): void {
    if (state === 'background') {
      this._backgroundAt = Date.now()
      return
    }
    if (state !== 'active') {
      return
    }
    if (this._backgroundAt && Date.now() - this._backgroundAt > REFETCH_AFTER_BACKGROUND_MS) {
      void this._fetch()
    }
    this._backgroundAt = null
  }

  private _fetch(): Promise<InAppMessage[]> {
    if (!this._canRun() || this._blocked) {
      return Promise.resolve(this.getMessages())
    }
    const distinctId = this._client.getDistinctId()
    if (this._inFlight && this._inFlight.distinctId === distinctId) {
      return this._inFlight.promise
    }
    this._lastScreenFetchAt = Date.now()
    const promise: Promise<InAppMessage[]> = this._client
      .fetch(`${this._client.host}${MESSAGES_PATH}`, {
        method: 'POST',
        // text/plain matches the browser SDK, which uses it to avoid a CORS preflight.
        headers: { ...this._config.getHeaders(), 'Content-Type': 'text/plain' },
        body: JSON.stringify(this._callerBody(distinctId)),
      })
      .then(async (response) => ({ statusCode: response.status, json: await response.json().catch(() => null) }))
      .catch((e) => {
        this._config.logger.warn('Could not load in-app messages', e)
        return { statusCode: 0, json: null }
      })
      .then(({ statusCode, json }) => {
        if (this._inFlight?.promise === promise) {
          this._inFlight = null
        }
        // A newer fetch for another user replaced this one, or in-app messages were turned off meanwhile.
        if (distinctId !== this._client.getDistinctId() || !this._canRun()) {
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
          this._config.logger.warn(
            'This project requires an identity token. Pass inAppMessagesIdentityToken or call posthog.inAppMessages.setIdentityToken().'
          )
        }
      } else {
        this._messages = Array.isArray(json.messages) ? json.messages : []
      }
      this._distinctId = distinctId
      this._writeStorage()
      this._showNext()
      this._notify()
      return
    }
    if (statusCode === 400 || statusCode === 401) {
      this._blocked = true
      this._config.logger.error(`Could not load in-app messages, status: ${statusCode}`, json)
      return
    }
    if (statusCode !== 0) {
      this._config.logger.warn(`Could not load in-app messages, status: ${statusCode}`)
    }
  }

  private _popupContext(): Parameters<typeof selectPopupMessages>[1] {
    const anchors: Record<string, true> = {}
    Object.keys(this._anchors).forEach((id) => (anchors[id] = true))
    return {
      skippedIds: { ...this._seenIds, ...this._offeredIds },
      now: Date.now(),
      screenName: this._config.getScreenName(),
      anchors,
    }
  }

  private _showNext(): void {
    if (!this._canRun() || this._active || this._pending) {
      return
    }
    const next = selectPopupMessages(this._messages, this._popupContext())[0]
    if (!next) {
      return
    }
    const delaySeconds = next.display?.delay_seconds
    if (typeof delaySeconds === 'number' && delaySeconds > 0) {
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
    if (!this._callbackNotifiedIds[message.id]) {
      this._callbackNotifiedIds[message.id] = true
      let drawnByApp = false
      this._callbacks.forEach((callback) => {
        try {
          if (callback(message) === false) {
            drawnByApp = true
          }
        } catch (e) {
          this._config.logger.error('Error in onMessage callback', e)
        }
      })
      if (drawnByApp) {
        this._offeredIds[message.id] = true
        this._showNext()
        return
      }
    }
    // Without a mounted renderer the message waits until one mounts.
    if (!this._renderers.length) {
      return
    }
    this._active = message
    this._notify()
  }

  private _closeActive(): void {
    if (this._pending) {
      clearTimeout(this._pending.timer)
      this._pending = null
    }
    if (this._active) {
      this._active = null
      this._notify()
    }
  }

  private _report(messageId: string, event: InAppMessageServerEvent, extra?: Record<string, unknown>): void {
    if (this._client.optedOut) {
      return
    }
    const message = this._findMessage(messageId)
    const attribution = message?.attribution
    this._client.capture(EVENT_NAMES[event], {
      $in_app_message_id: messageId,
      $in_app_message_format: message?.format,
      $in_app_workflow_id: attribution?.workflow_id,
      $in_app_action_id: attribution?.action_id,
      $in_app_invocation_id: attribution?.invocation_id,
      $in_app_parent_run_id: attribution?.parent_run_id,
      ...extra,
    })
    void this._postEvent(messageId, event)
  }

  private _postEvent(messageId: string, event: InAppMessageServerEvent): Promise<void> {
    if (this._client.optedOut || !this._isAllowed()) {
      return Promise.resolve()
    }
    const body = { ...this._callerBody(this._client.getDistinctId()), message_id: messageId, event }
    return this._client
      .fetch(`${this._client.host}${EVENTS_PATH}`, {
        method: 'POST',
        headers: { ...this._config.getHeaders(), 'Content-Type': 'text/plain' },
        body: JSON.stringify(body),
      })
      .then((response) => {
        if (response.status === 404) {
          this._messages = this._messages.filter((message) => message.id !== messageId)
          this._writeStorage()
          this._notify()
        } else if (response.status >= 400 && response.status !== 401) {
          // 401 means the project requires an identity token and the app has not set one.
          this._config.logger.warn(`Could not record in-app message ${event}, status: ${response.status}`)
        }
      })
      .catch((e) => this._config.logger.warn(`Could not record in-app message ${event}`, e))
  }

  private _callerBody(distinctId: string): Record<string, string> {
    const body: Record<string, string> = { token: this._client.projectToken, distinct_id: distinctId }
    const identityToken = this._identityToken === undefined ? this._config.identityToken : this._identityToken
    if (identityToken) {
      body.identity_token = identityToken
    }
    return body
  }

  private _findMessage(messageId: string): InAppMessage | undefined {
    return this._messages.filter((message) => message.id === messageId)[0]
  }

  private _findButton(messageId: string, buttonId: string): InAppMessageButton | undefined {
    for (const page of this._findMessage(messageId)?.pages || []) {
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
      const updated = { ...message, [field]: new Date().toISOString() }
      this._messages = this._messages.map((m) => (m.id === messageId ? updated : m))
    }
    this._writeStorage()
    this._notify()
  }

  private _readStorage(): StoredState {
    const stored = this._client.getPersistedProperty<StoredState>(PostHogPersistedProperty.InAppMessages)
    return stored && typeof stored === 'object' ? stored : {}
  }

  private _writeStorage(): void {
    const state: StoredState = {
      distinct_id: this._distinctId,
      messages: this._messages,
      seen: lastIds(this._seenIds),
      dismissed: lastIds(this._dismissedIds),
    }
    this._client.setPersistedProperty<StoredState>(PostHogPersistedProperty.InAppMessages, state)
  }

  private _notify(): void {
    this._state = {
      messages: this._messages,
      active: this._active,
      dismissedIds: { ...this._dismissedIds },
      renderer: this._renderers[this._renderers.length - 1] || null,
    }
    this._listeners.forEach((listener) => {
      try {
        listener()
      } catch (e) {
        this._config.logger.error('Error in in-app messages listener', e)
      }
    })
  }
}
