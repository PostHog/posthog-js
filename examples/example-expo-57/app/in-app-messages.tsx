import { Button, ScrollView, StyleSheet, View } from 'react-native'
import { PostHogInAppInbox, PostHogInAppSlot, useInAppMessages, usePostHogInAppAnchor } from 'posthog-react-native'

import { ThemedText } from '@/components/ThemedText'

// Messages come from a workflow's in-app message step. Popups are drawn by PostHogProvider;
// this screen shows the inline slot, a tooltip anchor and the inbox.
export default function InAppMessagesScreen() {
    const { messages, unreadCount, reload } = useInAppMessages()
    const anchor = usePostHogInAppAnchor<View>('upgrade_button')

    return (
        <ScrollView contentContainerStyle={styles.container}>
            <PostHogInAppSlot id="home_top" style={styles.slot} />
            <ThemedText>
                {messages.length} messages, {unreadCount} unread
            </ThemedText>
            <Button title="Reload messages" onPress={() => void reload()} />
            <View ref={anchor} collapsable={false} style={styles.anchor}>
                <Button title="Upgrade (tooltip anchor)" onPress={() => undefined} />
            </View>
            <ThemedText type="subtitle">Inbox</ThemedText>
            <PostHogInAppInbox />
        </ScrollView>
    )
}

const styles = StyleSheet.create({
    container: { padding: 16, gap: 12 },
    slot: { marginBottom: 8 },
    anchor: { alignSelf: 'flex-start' },
})
