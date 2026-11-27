import type { InAppMessage, InAppMessageColors, InAppMessageTheme } from './types'

export type ColorScheme = 'light' | 'dark'

/** Must match the browser SDK and the workflow editor preview. */
export const DEFAULT_COLORS: Record<ColorScheme, Required<InAppMessageColors>> = {
  light: { background: '#ffffff', text: '#151515', button_background: '#151515', button_text: '#ffffff' },
  dark: { background: '#1f2024', text: '#f3f4f6', button_background: '#f3f4f6', button_text: '#151515' },
}
const DEFAULT_CORNER_RADIUS = 12

const POPUP_FORMATS: Record<string, true> = { modal: true, banner: true, bottom_sheet: true, full_screen: true }
const BLOCKED_SCHEMES: Record<string, true> = { javascript: true, data: true, file: true, vbscript: true, blob: true }

export const isHttpUrl = (url: unknown): url is string => typeof url === 'string' && /^https?:\/\//i.test(url)

/** A link with a scheme the app can open, excluding schemes that run script or read local files. */
export const isSafeDeepLink = (url: unknown): url is string => {
  if (typeof url !== 'string') {
    return false
  }
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(url.trim())
  return !!match && !BLOCKED_SCHEMES[match[1].toLowerCase()]
}

export const isExpired = (message: InAppMessage, now: number): boolean => {
  if (!message.expires_at) {
    return false
  }
  const expiresAt = Date.parse(message.expires_at)
  return !isNaN(expiresAt) && expiresAt <= now
}

/** Screen triggers match the last `posthog.screen()` name. URL triggers are for the web and never match here. */
export function doesMessageScreenMatch(message: InAppMessage, screenName: string | undefined): boolean {
  const trigger = message.display?.trigger
  if (trigger === 'url') {
    return false
  }
  if (trigger === 'screen') {
    return !!message.display?.screen_name && message.display.screen_name === screenName
  }
  return true
}

export interface PopupContext {
  /** Ids shown or dismissed on this device. */
  skippedIds: Record<string, true>
  now: number
  screenName: string | undefined
  /** Tooltip anchors currently mounted in the app. */
  anchors: Record<string, true>
}

/** Whether the message should pop up now, ignoring which popup is already on screen. */
export function isPopupCandidate(message: InAppMessage, context: PopupContext): boolean {
  const placement = message.placement || 'popup'
  const formatAllowed =
    !!POPUP_FORMATS[message.format] ||
    (message.format === 'tooltip' && !!message.anchor && !!context.anchors[message.anchor])
  return (
    placement !== 'inbox' &&
    !message.shown_at &&
    !context.skippedIds[message.id] &&
    formatAllowed &&
    !!message.pages?.length &&
    !isExpired(message, context.now) &&
    doesMessageScreenMatch(message, context.screenName)
  )
}

export const byNewest = (a: InAppMessage, b: InAppMessage): number =>
  (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0)

/** Popup messages to show, newest first. */
export function selectPopupMessages(messages: InAppMessage[], context: PopupContext): InAppMessage[] {
  return messages.filter((message) => isPopupCandidate(message, context)).sort(byNewest)
}

/** The newest live inline message for a slot. */
export function selectSlotMessage(
  messages: InAppMessage[],
  slotId: string,
  dismissedIds: Record<string, true>,
  now: number
): InAppMessage | undefined {
  return messages
    .filter(
      (message) =>
        message.format === 'inline' &&
        message.slot_id === slotId &&
        !dismissedIds[message.id] &&
        !!message.pages?.length &&
        !isExpired(message, now)
    )
    .sort(byNewest)[0]
}

/** Messages for the inbox list, newest first. */
export function selectInboxMessages(messages: InAppMessage[], now: number): InAppMessage[] {
  return messages
    .filter((message) => (message.placement === 'inbox' || message.placement === 'both') && !isExpired(message, now))
    .sort(byNewest)
}

export interface ResolvedTheme {
  scheme: ColorScheme
  colors: Required<InAppMessageColors>
  cornerRadius: number
  fontFamily: string | undefined
}

export function resolveTheme(
  theme: InAppMessageTheme | undefined,
  systemScheme: string | null | undefined
): ResolvedTheme {
  const requested = theme?.color_scheme || 'light'
  const scheme: ColorScheme = requested === 'auto' ? (systemScheme === 'dark' ? 'dark' : 'light') : requested
  return {
    scheme,
    colors: { ...DEFAULT_COLORS[scheme], ...theme?.[scheme] },
    cornerRadius: typeof theme?.corner_radius === 'number' ? theme.corner_radius : DEFAULT_CORNER_RADIUS,
    fontFamily: theme?.font_family || undefined,
  }
}

export type MarkdownToken =
  | { type: 'text' | 'bold' | 'italic'; text: string }
  | { type: 'link'; text: string; href: string }

// Same pattern as the browser SDK, so a body renders the same on both.
const MARKDOWN_PATTERN =
  /\*\*([^*]+)\*\*|(^|[^A-Za-z0-9_])_([^_]+)_(?![A-Za-z0-9_])|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g

/** Splits one line of body text into plain, bold, italic and http(s) link runs. */
export function parseSimpleMarkdown(line: string): MarkdownToken[] {
  const tokens: MarkdownToken[] = []
  const pushText = (text: string): void => {
    const last = tokens[tokens.length - 1]
    if (last?.type === 'text') {
      last.text += text
    } else if (text) {
      tokens.push({ type: 'text', text })
    }
  }
  let lastIndex = 0
  let match: RegExpExecArray | null
  MARKDOWN_PATTERN.lastIndex = 0
  while ((match = MARKDOWN_PATTERN.exec(line))) {
    pushText(line.slice(lastIndex, match.index))
    if (match[1]) {
      tokens.push({ type: 'bold', text: match[1] })
    } else if (match[3]) {
      pushText(match[2])
      tokens.push({ type: 'italic', text: match[3] })
    } else {
      tokens.push({ type: 'link', text: match[4], href: match[5] })
    }
    lastIndex = MARKDOWN_PATTERN.lastIndex
  }
  pushText(line.slice(lastIndex))
  return tokens
}
