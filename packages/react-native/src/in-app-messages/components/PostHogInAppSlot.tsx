import React, { useEffect, useMemo } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'
import type { PostHog } from '../../posthog-rn'
import { useInAppMessagesClient, useInAppMessagesState } from '../hooks'
import { selectSlotMessage } from '../utils'
import { MessageCard } from './MessageCard'

export type PostHogInAppSlotProps = {
  /** Matches the slot id set on inline messages in the workflow. */
  id: string
  client?: PostHog
  style?: StyleProp<ViewStyle>
}

/** Draws the newest inline message for this slot as a card in your layout. Renders nothing when there is none. */
export function PostHogInAppSlot({ id, client, style }: PostHogInAppSlotProps): JSX.Element | null {
  const manager = useInAppMessagesClient(client)
  const state = useInAppMessagesState(manager)
  const message = useMemo(
    () => selectSlotMessage(state.messages, id, state.dismissedIds, Date.now()),
    [state.messages, state.dismissedIds, id]
  )

  const messageId = message?.id
  const alreadyShown = !!message?.shown_at
  useEffect(() => {
    if (manager && messageId && !alreadyShown) {
      manager.markShown(messageId)
    }
  }, [manager, messageId]) // oxlint-disable-line react/exhaustive-deps

  if (!manager || !message) {
    return null
  }
  return (
    <MessageCard
      message={message}
      style={style}
      onButtonPress={(button) => manager._onButtonPress(message, button)}
      onDismiss={() => manager.dismiss(message.id)}
    />
  )
}
