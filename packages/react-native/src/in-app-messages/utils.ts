import { isUndefined } from '@posthog/core'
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

/** A run of body text in one style. */
export interface InAppBodyRun {
  text: string
  bold?: boolean
  italic?: boolean
  href?: string
}

// Kept in step with the browser and Flutter SDKs and the PostHog editor preview, so a body looks the same everywhere.
// It draws bold, italic, http(s) links and line breaks, shows the text of any other tag, and drops the content of
// tags that hold no text for people.
const TOKEN_PATTERN = /<!--[\s\S]*?(?:-->|$)|<(\/?)([A-Za-z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+|<)/g
const HREF_PATTERN = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i
const BLOCK_TAGS = new Set(['p', 'div', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre'])
const HIDDEN_TAGS = new Set(['script', 'style', 'template', 'title', 'head'])
const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    const lower = name.toLowerCase()
    const code = lower.startsWith('#x')
      ? parseInt(lower.slice(2), 16)
      : lower.startsWith('#')
        ? parseInt(lower.slice(1), 10)
        : NaN
    if (!Number.isNaN(code)) {
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    return NAMED_ENTITIES[lower] ?? entity
  })
}

function webHref(attributes: string): string | undefined {
  const match = HREF_PATTERN.exec(attributes)
  const href = decodeEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim()
  return /^https?:\/\/\S+$/i.test(href) ? href : undefined
}

/** Splits body HTML into lines of styled runs. It never builds DOM from the body, so no markup can run. */
export function parseInAppBodyHtml(html: string): InAppBodyRun[][] {
  const lines: InAppBodyRun[][] = [[]]
  const blockStarts: number[] = []
  const links: (string | undefined)[] = []
  let bold = 0
  let italic = 0
  let endsWithBlockBreak = false
  const line = (): InAppBodyRun[] => lines[lines.length - 1]
  const newLine = (): void => {
    lines.push([])
  }

  const tokens = new RegExp(TOKEN_PATTERN.source, 'g')
  let match: RegExpExecArray | null
  while ((match = tokens.exec(html))) {
    const [token, closing, rawName, attributes, text] = match
    if (!isUndefined(text)) {
      const value = decodeEntities(text).replace(/[\t\n\r ]+/g, ' ')
      // Whitespace between blocks is layout in the source, not text.
      if (!value || (value === ' ' && !line().length)) {
        continue
      }
      const run: InAppBodyRun = { text: value }
      if (bold) {
        run.bold = true
      }
      if (italic) {
        run.italic = true
      }
      const href = links[links.length - 1]
      if (href) {
        run.href = href
      }
      const last = line()[line().length - 1]
      if (last && last.bold === run.bold && last.italic === run.italic && last.href === run.href) {
        last.text += run.text
      } else {
        line().push(run)
      }
      endsWithBlockBreak = false
      continue
    }
    if (isUndefined(rawName)) {
      continue
    }
    const name = rawName.toLowerCase()
    if (HIDDEN_TAGS.has(name) && !closing) {
      const end = html.toLowerCase().indexOf(`</${name}`, match.index + token.length)
      tokens.lastIndex = end < 0 ? html.length : end
      continue
    }
    if (name === 'br') {
      newLine()
      endsWithBlockBreak = false
    } else if (name === 'strong' || name === 'b') {
      bold = Math.max(0, bold + (closing ? -1 : 1))
    } else if (name === 'em' || name === 'i') {
      italic = Math.max(0, italic + (closing ? -1 : 1))
    } else if (name === 'a') {
      if (closing) {
        links.pop()
      } else {
        links.push(webHref(attributes))
      }
    } else if (BLOCK_TAGS.has(name)) {
      if (!closing) {
        if (line().length) {
          newLine()
        }
        blockStarts.push(lines.length - 1)
      } else {
        const start = blockStarts.pop()
        // An empty paragraph is a blank line; a list that already ended its last line adds none.
        if (line().length || start === lines.length - 1) {
          newLine()
          endsWithBlockBreak = true
        }
      }
    }
  }
  if (endsWithBlockBreak && lines.length > 1 && !line().length) {
    lines.pop()
  }
  return lines
}
