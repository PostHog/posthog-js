import React, { useState } from 'react'
import { ScrollView, Text, TouchableOpacity, View, useColorScheme, type StyleProp, type ViewStyle } from 'react-native'
import { createSafeStyleSheet } from '../../surveys/safeStyleSheet'
import type { PostHog } from '../../posthog-rn'
import { useInAppMessages, useInAppMessagesClient } from '../hooks'
import type { InAppMessage } from '../types'
import { resolveTheme } from '../utils'
import { MessageBody, MessageButtons } from './MessageCard'

export type PostHogInAppInboxProps = {
  client?: PostHog
  style?: StyleProp<ViewStyle>
  /** Shown when there are no messages. */
  emptyText?: string
}

/**
 * A list of the messages workflows placed in the inbox, newest first, with a dot on unread ones.
 * Tapping a message opens it and marks it read. Build your own list with `useInAppMessages()` instead if you prefer.
 */
export function PostHogInAppInbox({
  client,
  style,
  emptyText = 'No messages yet',
}: PostHogInAppInboxProps): JSX.Element {
  const manager = useInAppMessagesClient(client)
  const { inboxMessages, markRead } = useInAppMessages(client)
  const theme = resolveTheme({ color_scheme: 'auto' }, useColorScheme())
  const [openId, setOpenId] = useState<string | null>(null)

  if (!inboxMessages.length) {
    return (
      <View style={[styles.empty, style]}>
        <Text style={[styles.emptyText, { color: theme.colors.text }]}>{emptyText}</Text>
      </View>
    )
  }

  const onPress = (message: InAppMessage): void => {
    if (!message.read_at) {
      markRead(message.id)
    }
    setOpenId(openId === message.id ? null : message.id)
  }

  return (
    <ScrollView style={[{ backgroundColor: theme.colors.background }, style]}>
      {inboxMessages.map((message) => {
        const page = message.pages?.[0]
        const open = openId === message.id
        const unread = !message.read_at
        return (
          <TouchableOpacity
            key={message.id}
            testID={`ph-in-app-inbox-${message.id}`}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityLabel={unread ? `Unread: ${page?.title || 'message'}` : undefined}
            onPress={() => onPress(message)}
            style={[styles.row, { borderBottomColor: theme.colors.text + '22' }]}
          >
            <View style={[styles.dot, { backgroundColor: unread ? '#1d4aff' : 'transparent' }]} />
            <View style={styles.rowContent}>
              {!!page?.title && (
                <Text style={[styles.title, { color: theme.colors.text }, unread && styles.unreadTitle]}>
                  {page.title}
                </Text>
              )}
              {!!page?.body && <MessageBody text={page.body} theme={theme} numberOfLines={open ? undefined : 2} />}
              {open && manager && (
                <MessageButtons
                  buttons={page?.buttons}
                  theme={theme}
                  onPress={(button) => manager._onButtonPress(message, button)}
                  alignment={message.button_alignment}
                />
              )}
              <Text style={[styles.date, { color: theme.colors.text }]}>
                {new Date(message.created_at).toLocaleDateString()}
              </Text>
            </View>
          </TouchableOpacity>
        )
      })}
    </ScrollView>
  )
}

const styles = createSafeStyleSheet({
  empty: { padding: 24, alignItems: 'center' },
  emptyText: { opacity: 0.6, fontSize: 15 },
  row: { flexDirection: 'row', paddingVertical: 14, paddingHorizontal: 16, borderBottomWidth: 1 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 7, marginRight: 10 },
  rowContent: { flex: 1 },
  title: { fontSize: 16, marginBottom: 2 },
  unreadTitle: { fontWeight: '600' },
  date: { fontSize: 12, opacity: 0.55, marginTop: 6 },
})
