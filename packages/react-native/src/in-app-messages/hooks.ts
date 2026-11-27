import { useContext, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { PostHogContext } from '../PostHogContext'
import type { PostHog } from '../posthog-rn'
import type { InAppMessages, InAppMessagesState } from './InAppMessages'
import type { InAppMessage } from './types'
import { selectInboxMessages } from './utils'

const EMPTY_STATE: InAppMessagesState = { messages: [], active: null, dismissedIds: {}, renderer: null }

export function useInAppMessagesClient(client?: PostHog): InAppMessages | undefined {
  const { client: contextClient } = useContext(PostHogContext)
  return (client ?? contextClient)?.inAppMessages
}

export function useInAppMessagesState(manager: InAppMessages | undefined): InAppMessagesState {
  const [state, setState] = useState<InAppMessagesState>(() => manager?._getState() ?? EMPTY_STATE)
  useEffect(() => {
    if (!manager) {
      setState(EMPTY_STATE)
      return
    }
    setState(manager._getState())
    return manager._subscribe(() => setState(manager._getState()))
  }, [manager])
  return state
}

export interface UseInAppMessagesResult {
  /** Every message from the last fetch, newest first. */
  messages: InAppMessage[]
  /** Unexpired messages placed in the inbox, newest first. */
  inboxMessages: InAppMessage[]
  unreadCount: number
  reload: () => Promise<InAppMessage[]>
  markRead: (messageId: string) => void
  dismiss: (messageId: string) => void
}

/** The current person's in-app messages. Re-renders when they load or change. */
export function useInAppMessages(client?: PostHog): UseInAppMessagesResult {
  const manager = useInAppMessagesClient(client)
  const state = useInAppMessagesState(manager)
  return useMemo(() => {
    const inboxMessages = selectInboxMessages(state.messages, Date.now())
    return {
      messages: state.messages,
      inboxMessages,
      unreadCount: inboxMessages.filter((message) => !message.read_at).length,
      reload: () => manager?.reload() ?? Promise.resolve([]),
      markRead: (messageId: string) => manager?.markRead(messageId),
      dismiss: (messageId: string) => manager?.dismiss(messageId),
    }
  }, [state.messages, manager])
}

/**
 * Returns a ref to attach to the view a tooltip message should point at.
 * Tooltip messages whose `anchor` matches `anchorId` show only while this view is mounted.
 *
 * @example
 * ```tsx
 * const anchor = usePostHogInAppAnchor('upgrade_button')
 * return <Button ref={anchor} title="Upgrade" />
 * ```
 */
export function usePostHogInAppAnchor<T = any>(anchorId: string, client?: PostHog): MutableRefObject<T | null> {
  const manager = useInAppMessagesClient(client)
  const ref = useRef<T | null>(null)
  useEffect(() => manager?._registerAnchor(anchorId, ref), [manager, anchorId])
  return ref
}
