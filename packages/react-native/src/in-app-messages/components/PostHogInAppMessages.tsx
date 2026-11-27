import React, { useEffect, useRef, useState } from 'react'
import { Animated, Modal, Pressable, View, useWindowDimensions } from 'react-native'
import { useOptionalSafeAreaInsets } from '../../optional/OptionalReactNativeSafeArea'
import { createSafeStyleSheet } from '../../surveys/safeStyleSheet'
import type { PostHog } from '../../posthog-rn'
import { useInAppMessagesClient, useInAppMessagesState } from '../hooks'
import type { InAppMessages } from '../InAppMessages'
import type { InAppMessage, InAppMessageButton } from '../types'
import { MessageCard, useMessageTheme } from './MessageCard'

const BACKDROP = 'rgba(0, 0, 0, 0.45)'
const MAX_CARD_WIDTH = 420
const TOOLTIP_WIDTH = 300
const EDGE = 16

export type PostHogInAppMessagesProps = {
  /** Defaults to the client from `PostHogProvider`. */
  client?: PostHog
}

/**
 * Draws in-app popup messages one at a time, newest first. `PostHogProvider` mounts it for you; mount it yourself
 * near the root of your app only when you don't use `PostHogProvider`. Banners are positioned inside this view's
 * parent, so mount it as the last child of a full-screen view.
 */
export function PostHogInAppMessages({ client }: PostHogInAppMessagesProps): JSX.Element | null {
  const manager = useInAppMessagesClient(client)
  const state = useInAppMessagesState(manager)
  const token = useRef({}).current
  useEffect(() => manager?._attachRenderer(token), [manager, token])

  if (!manager || state.renderer !== token || !state.active) {
    return null
  }
  return <ActivePopup key={state.active.id} message={state.active} manager={manager} />
}

type PopupProps = {
  message: InAppMessage
  onDismiss: () => void
  onButtonPress: (button: InAppMessageButton) => void
  onPresented: () => void
}

function ActivePopup({ message, manager }: { message: InAppMessage; manager: InAppMessages }): JSX.Element | null {
  const dismissible = message.dismissible !== false
  const popupProps: PopupProps = {
    message,
    onDismiss: () => manager.dismiss(message.id),
    onButtonPress: (button) => manager._onButtonPress(message, button),
    onPresented: () => manager._onPresented(message.id),
  }
  // Android's back button closes a dismissible popup, and does nothing for one that isn't.
  const onRequestClose = (): void => {
    if (dismissible) {
      popupProps.onDismiss()
    }
  }
  switch (message.format) {
    case 'banner':
      return <Banner {...popupProps} />
    case 'bottom_sheet':
      return <BottomSheet {...popupProps} onRequestClose={onRequestClose} />
    case 'full_screen':
      return <FullScreen {...popupProps} onRequestClose={onRequestClose} />
    case 'tooltip':
      return <Tooltip {...popupProps} anchor={manager._getAnchor(message.anchor)} onRequestClose={onRequestClose} />
    default:
      return <CenteredModal {...popupProps} onRequestClose={onRequestClose} />
  }
}

function usePresented(onPresented: () => void, ready = true): void {
  useEffect(() => {
    if (ready) {
      onPresented()
    }
  }, [ready]) // oxlint-disable-line react/exhaustive-deps
}

function Backdrop({ dismissible, onDismiss }: { dismissible: boolean; onDismiss: () => void }): JSX.Element {
  return (
    <Pressable
      testID="ph-in-app-backdrop"
      style={[styles.fill, { backgroundColor: BACKDROP }]}
      accessible={false}
      onPress={dismissible ? onDismiss : undefined}
    />
  )
}

function CenteredModal({
  message,
  onDismiss,
  onButtonPress,
  onPresented,
  onRequestClose,
}: PopupProps & {
  onRequestClose: () => void
}): JSX.Element {
  const insets = useOptionalSafeAreaInsets()
  usePresented(onPresented)
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onRequestClose}>
      <View
        style={[
          styles.center,
          { paddingTop: insets.top + EDGE, paddingBottom: insets.bottom + EDGE, paddingHorizontal: EDGE },
        ]}
      >
        <Backdrop dismissible={message.dismissible !== false} onDismiss={onDismiss} />
        <MessageCard
          message={message}
          onButtonPress={onButtonPress}
          onDismiss={onDismiss}
          style={styles.centeredCard}
        />
      </View>
    </Modal>
  )
}

function FullScreen({
  message,
  onDismiss,
  onButtonPress,
  onPresented,
  onRequestClose,
}: PopupProps & {
  onRequestClose: () => void
}): JSX.Element {
  const insets = useOptionalSafeAreaInsets()
  const theme = useMessageTheme(message)
  usePresented(onPresented)
  return (
    <Modal visible animationType="slide" statusBarTranslucent onRequestClose={onRequestClose}>
      <View
        style={[
          styles.fullScreen,
          {
            backgroundColor: theme.colors.background,
            paddingTop: insets.top + EDGE,
            paddingBottom: insets.bottom + EDGE,
            paddingLeft: insets.left + EDGE,
            paddingRight: insets.right + EDGE,
          },
        ]}
      >
        <MessageCard
          message={message}
          onButtonPress={onButtonPress}
          onDismiss={onDismiss}
          style={styles.fullScreenCard}
        />
      </View>
    </Modal>
  )
}

function BottomSheet({
  message,
  onDismiss,
  onButtonPress,
  onPresented,
  onRequestClose,
}: PopupProps & {
  onRequestClose: () => void
}): JSX.Element {
  const insets = useOptionalSafeAreaInsets()
  const { height } = useWindowDimensions()
  const translateY = useRef(new Animated.Value(height)).current
  usePresented(onPresented)
  useEffect(() => {
    Animated.timing(translateY, { toValue: 0, duration: 260, useNativeDriver: true }).start()
  }, [translateY])
  const theme = useMessageTheme(message)
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onRequestClose}>
      <View style={styles.bottom}>
        <Backdrop dismissible={message.dismissible !== false} onDismiss={onDismiss} />
        <Animated.View style={{ transform: [{ translateY }] }}>
          <MessageCard
            message={message}
            onButtonPress={onButtonPress}
            onDismiss={onDismiss}
            style={[
              styles.sheet,
              {
                borderBottomLeftRadius: 0,
                borderBottomRightRadius: 0,
                borderTopLeftRadius: theme.cornerRadius,
                borderTopRightRadius: theme.cornerRadius,
                paddingBottom: insets.bottom + 20,
              },
            ]}
          />
        </Animated.View>
      </View>
    </Modal>
  )
}

function Banner({ message, onDismiss, onButtonPress, onPresented }: PopupProps): JSX.Element {
  const insets = useOptionalSafeAreaInsets()
  const atBottom = message.position === 'bottom'
  usePresented(onPresented)
  return (
    <View style={styles.fill} pointerEvents="box-none">
      <View
        accessibilityRole="alert"
        style={[styles.banner, atBottom ? { bottom: insets.bottom + 8 } : { top: insets.top + 8 }]}
      >
        <MessageCard message={message} onButtonPress={onButtonPress} onDismiss={onDismiss} compact />
      </View>
    </View>
  )
}

type Rect = { x: number; y: number; width: number; height: number }

function Tooltip({
  message,
  anchor,
  onDismiss,
  onButtonPress,
  onPresented,
  onRequestClose,
}: PopupProps & { anchor: { current: any } | undefined; onRequestClose: () => void }): JSX.Element | null {
  const window = useWindowDimensions()
  const theme = useMessageTheme(message)
  const [rect, setRect] = useState<Rect | null>(null)
  useEffect(() => {
    anchor?.current?.measureInWindow?.((x: number, y: number, width: number, height: number) => {
      if (width || height) {
        setRect({ x, y, width, height })
      }
    })
  }, [anchor])
  usePresented(onPresented, !!rect)
  if (!rect) {
    return null
  }

  const width = Math.min(TOOLTIP_WIDTH, window.width - EDGE * 2)
  const left = Math.min(Math.max(rect.x + rect.width / 2 - width / 2, EDGE), window.width - width - EDGE)
  const below = rect.y + rect.height + 180 < window.height
  const arrowLeft = Math.min(Math.max(rect.x + rect.width / 2 - left - 7, 12), width - 26)
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onRequestClose}>
      <Pressable
        testID="ph-in-app-backdrop"
        style={styles.fill}
        accessible={false}
        onPress={message.dismissible !== false ? onDismiss : undefined}
      />
      <View
        style={[
          styles.tooltip,
          { left, width },
          below ? { top: rect.y + rect.height + 10 } : { bottom: window.height - rect.y + 10 },
        ]}
      >
        <View
          style={[
            styles.arrow,
            { left: arrowLeft, backgroundColor: theme.colors.background },
            below ? { top: -6 } : { bottom: -6 },
          ]}
        />
        <MessageCard message={message} onButtonPress={onButtonPress} onDismiss={onDismiss} compact />
      </View>
    </Modal>
  )
}

const styles = createSafeStyleSheet({
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  centeredCard: { width: '100%', maxWidth: MAX_CARD_WIDTH },
  fullScreen: { flex: 1, justifyContent: 'center' },
  fullScreenCard: { shadowOpacity: 0, elevation: 0, paddingTop: 32 },
  bottom: { flex: 1, justifyContent: 'flex-end' },
  sheet: { width: '100%' },
  banner: { position: 'absolute', left: 12, right: 12 },
  tooltip: { position: 'absolute' },
  arrow: { position: 'absolute', width: 14, height: 14, transform: [{ rotate: '45deg' }] },
})
