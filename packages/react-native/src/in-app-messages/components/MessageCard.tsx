import React, { useState } from 'react'
import {
  Image,
  Linking,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
  useColorScheme,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native'
import { createSafeStyleSheet } from '../../surveys/safeStyleSheet'
import type { InAppMessage, InAppMessageButton, InAppMessagePage } from '../types'
import { isHttpUrl, parseSimpleMarkdown, resolveTheme, type ResolvedTheme } from '../utils'

export function useMessageTheme(message: InAppMessage | undefined): ResolvedTheme {
  return resolveTheme(message?.theme, useColorScheme())
}

const fontStyle = (theme: ResolvedTheme): TextStyle => (theme.fontFamily ? { fontFamily: theme.fontFamily } : {})

export function MessageBody({
  text,
  theme,
  numberOfLines,
}: {
  text: string
  theme: ResolvedTheme
  numberOfLines?: number
}): JSX.Element {
  const textStyle = [styles.body, { color: theme.colors.text }, fontStyle(theme)]
  return (
    <View>
      {text.split('\n').map((line, lineIndex) => (
        <Text key={lineIndex} style={textStyle} numberOfLines={numberOfLines}>
          {parseSimpleMarkdown(line).map((token, index) => {
            switch (token.type) {
              case 'bold':
                return (
                  <Text key={index} style={styles.bold}>
                    {token.text}
                  </Text>
                )
              case 'italic':
                return (
                  <Text key={index} style={styles.italic}>
                    {token.text}
                  </Text>
                )
              case 'link':
                return (
                  <Text
                    key={index}
                    style={styles.link}
                    accessibilityRole="link"
                    onPress={() => void Linking.openURL(token.href).catch(() => undefined)}
                  >
                    {token.text}
                  </Text>
                )
              default:
                return token.text
            }
          })}
        </Text>
      ))}
    </View>
  )
}

const ROW_ALIGNMENT = { left: 'flex-start', center: 'center', right: 'flex-end' } as const

export function MessageButtons({
  buttons,
  theme,
  onPress,
  alignment,
}: {
  buttons: InAppMessageButton[] | undefined
  theme: ResolvedTheme
  onPress: (button: InAppMessageButton) => void
  alignment?: InAppMessage['button_alignment']
}): JSX.Element | null {
  const aligned = alignment === 'left' || alignment === 'center' || alignment === 'right'
  const visible = (buttons || []).slice(0, 2)
  if (!visible.length) {
    return null
  }
  return (
    <View style={[styles.buttons, aligned && { justifyContent: ROW_ALIGNMENT[alignment] }]}>
      {visible.map((button, index) => {
        const primary = (button.style || (index === 0 ? 'primary' : 'secondary')) === 'primary'
        return (
          <TouchableOpacity
            key={button.id}
            testID={`ph-in-app-button-${button.id}`}
            accessibilityRole="button"
            onPress={() => onPress(button)}
            style={[
              styles.button,
              aligned && styles.buttonFitted,
              { borderRadius: Math.min(theme.cornerRadius, 24) },
              primary
                ? {
                    backgroundColor: theme.colors.button_background,
                    borderColor: theme.colors.button_background,
                  }
                : { backgroundColor: 'transparent', borderColor: theme.colors.text },
            ]}
          >
            <Text
              style={[
                styles.buttonLabel,
                { color: primary ? theme.colors.button_text : theme.colors.text },
                fontStyle(theme),
              ]}
            >
              {button.label}
            </Text>
          </TouchableOpacity>
        )
      })}
    </View>
  )
}

function PageView({
  page,
  theme,
  showImage,
  onButtonPress,
  alignment,
}: {
  page: InAppMessagePage
  theme: ResolvedTheme
  showImage: boolean
  onButtonPress: (button: InAppMessageButton) => void
  alignment?: InAppMessage['button_alignment']
}): JSX.Element {
  return (
    <View>
      {showImage && isHttpUrl(page.image_url) && (
        <Image
          source={{ uri: page.image_url }}
          style={[styles.image, { borderRadius: Math.max(theme.cornerRadius - 4, 0) }]}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
        />
      )}
      {!!page.title && (
        <Text style={[styles.title, { color: theme.colors.text }, fontStyle(theme)]} accessibilityRole="header">
          {page.title}
        </Text>
      )}
      {!!page.body && <MessageBody text={page.body} theme={theme} />}
      <MessageButtons buttons={page.buttons} theme={theme} onPress={onButtonPress} alignment={alignment} />
    </View>
  )
}

function Carousel({
  pages,
  theme,
  onButtonPress,
  alignment,
}: {
  pages: InAppMessagePage[]
  theme: ResolvedTheme
  onButtonPress: (button: InAppMessageButton) => void
  alignment?: InAppMessage['button_alignment']
}): JSX.Element {
  const [width, setWidth] = useState(0)
  const [index, setIndex] = useState(0)
  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(event) => width && setIndex(Math.round(event.nativeEvent.contentOffset.x / width))}
      >
        {pages.map((page, pageIndex) => (
          <View key={pageIndex} style={{ width }}>
            <PageView page={page} theme={theme} showImage onButtonPress={onButtonPress} alignment={alignment} />
          </View>
        ))}
      </ScrollView>
      <View style={styles.dots}>
        {pages.map((_, pageIndex) => (
          <View
            key={pageIndex}
            accessibilityLabel={`Page ${pageIndex + 1} of ${pages.length}`}
            style={[styles.dot, { backgroundColor: theme.colors.text, opacity: pageIndex === index ? 0.9 : 0.25 }]}
          />
        ))}
      </View>
    </View>
  )
}

export function CloseButton({ theme, onPress }: { theme: ResolvedTheme; onPress: () => void }): JSX.Element {
  return (
    <TouchableOpacity
      testID="ph-in-app-close"
      style={styles.close}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Close"
      hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
    >
      <Text style={[styles.closeGlyph, { color: theme.colors.text }]}>✕</Text>
    </TouchableOpacity>
  )
}

/** One message drawn as a card: image, title, body, buttons, and a carousel when it has several pages. */
export function MessageCard({
  message,
  onButtonPress,
  onDismiss,
  compact = false,
  style,
}: {
  message: InAppMessage
  onButtonPress: (button: InAppMessageButton) => void
  onDismiss?: () => void
  /** Banners and tooltips draw only the first page, without its image. */
  compact?: boolean
  style?: StyleProp<ViewStyle>
}): JSX.Element {
  const theme = useMessageTheme(message)
  const pages = message.pages || []
  const dismissible = message.dismissible !== false && !!onDismiss
  return (
    <View
      testID={`ph-in-app-message-${message.id}`}
      style={[
        styles.card,
        { backgroundColor: theme.colors.background, borderRadius: theme.cornerRadius },
        dismissible && styles.cardWithClose,
        style,
      ]}
    >
      {pages.length > 1 && !compact ? (
        <Carousel pages={pages} theme={theme} onButtonPress={onButtonPress} alignment={message.button_alignment} />
      ) : pages[0] ? (
        <PageView
          page={pages[0]}
          theme={theme}
          showImage={!compact}
          onButtonPress={onButtonPress}
          alignment={message.button_alignment}
        />
      ) : null}
      {dismissible && <CloseButton theme={theme} onPress={onDismiss} />}
    </View>
  )
}

const styles = createSafeStyleSheet({
  card: {
    padding: 20,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  cardWithClose: { paddingRight: 40 },
  image: { width: '100%', height: 160, marginBottom: 12 },
  title: { fontSize: 18, fontWeight: '600', marginBottom: 6 },
  body: { fontSize: 15, lineHeight: 21, marginBottom: 2 },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  link: { textDecorationLine: 'underline' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10, marginHorizontal: -4 },
  button: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderWidth: 1,
    flexGrow: 1,
    alignItems: 'center',
    marginHorizontal: 4,
    marginTop: 4,
  },
  buttonFitted: { flexGrow: 0 },
  buttonLabel: { fontSize: 15, fontWeight: '600' },
  dots: { flexDirection: 'row', justifyContent: 'center', marginTop: 12 },
  dot: { width: 7, height: 7, borderRadius: 4, marginHorizontal: 3 },
  close: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeGlyph: { fontSize: 16, fontWeight: '600' },
})
