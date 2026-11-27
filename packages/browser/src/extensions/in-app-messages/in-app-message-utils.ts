import { isString, isUndefined } from '@posthog/core'
import { document } from '@posthog/browser-common/utils/globals'
import type { InAppMessage } from '../../posthog-in-app-messages-types'

/** Formats the built-in renderer pops up. Full screen and bottom sheet are drawn as a modal on web. Inline
 * messages are drawn in the app's slots instead. */
const POPUP_FORMATS: Record<string, true> = {
    modal: true,
    banner: true,
    bottom_sheet: true,
    full_screen: true,
    tooltip: true,
}

/** Whether a CSS selector matches an element on the page. An invalid selector matches nothing. */
export function anchorExists(selector: string | undefined): boolean {
    if (!selector || !document) {
        return false
    }
    try {
        return !!document.querySelector(selector)
    } catch {
        return false
    }
}

export const isHttpUrl = (url: unknown): url is string => isString(url) && /^https?:\/\//i.test(url)

export function doesMessageUrlMatch(message: InAppMessage, currentUrl: string | undefined): boolean {
    const display = message.display
    if (!display || display.trigger !== 'url') {
        return true
    }
    const target = display.url
    if (!target || !currentUrl) {
        return false
    }
    switch (display.url_match) {
        case 'exact':
            return currentUrl === target
        case 'regex':
            try {
                return new RegExp(target).test(currentUrl)
            } catch {
                return false
            }
        default:
            return currentUrl.indexOf(target) > -1
    }
}

const isExpired = (message: InAppMessage, now: number): boolean => {
    if (!message.expires_at) {
        return false
    }
    const expiresAt = Date.parse(message.expires_at)
    return !isNaN(expiresAt) && expiresAt <= now
}

/** Whether the message should pop up now, ignoring which popup is already on screen. */
export function isPopupCandidate(
    message: InAppMessage,
    seenIds: Record<string, true>,
    now: number,
    currentUrl: string | undefined
): boolean {
    const placement = message.placement || 'popup'
    return (
        placement !== 'inbox' &&
        !message.shown_at &&
        !seenIds[message.id] &&
        !!POPUP_FORMATS[message.format] &&
        !!message.pages?.length &&
        message.display?.trigger !== 'screen' &&
        (message.format !== 'tooltip' || anchorExists(message.anchor)) &&
        !isExpired(message, now) &&
        doesMessageUrlMatch(message, currentUrl)
    )
}

/** The newest inline message for a slot, if it is still live, meant for this page and not dismissed on this device. */
export function selectSlotMessage(
    messages: InAppMessage[],
    slotId: string,
    dismissedIds: Record<string, true>,
    now: number,
    currentUrl: string | undefined
): InAppMessage | undefined {
    return messages
        .filter(
            (message) =>
                message.format === 'inline' &&
                message.slot_id === slotId &&
                !dismissedIds[message.id] &&
                message.placement !== 'inbox' &&
                !!message.pages?.length &&
                !isExpired(message, now) &&
                doesMessageUrlMatch(message, currentUrl)
        )
        .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0))[0]
}

/** Popup messages to show, newest first. */
export function selectPopupMessages(
    messages: InAppMessage[],
    seenIds: Record<string, true>,
    now: number,
    currentUrl: string | undefined
): InAppMessage[] {
    return messages
        .filter((message) => isPopupCandidate(message, seenIds, now, currentUrl))
        .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0))
}

/** A run of body text in one style. */
export interface InAppBodyRun {
    text: string
    bold?: boolean
    italic?: boolean
    href?: string
}

// Kept in step with the other SDKs and the PostHog editor preview, so a body looks the same everywhere.
// It draws bold, italic, http(s) links and line breaks, shows the text of any other tag, and drops the content of
// tags that hold no text for people.
const TOKEN_PATTERN = /<!--[\s\S]*?(?:-->|$)|<(\/?)([A-Za-z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+|<)/g
const HREF_PATTERN = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i
const BLOCK_TAGS = new Set(['p', 'div', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre'])
const HIDDEN_TAGS = new Set(['script', 'style', 'template', 'title', 'head'])
const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }

// String.fromCodePoint is missing from the ES5 browsers this bundle supports.
function codePointToString(code: number): string {
    if (code <= 0 || code > 0x10ffff) {
        return ''
    }
    if (code <= 0xffff) {
        return String.fromCharCode(code)
    }
    const offset = code - 0x10000
    return String.fromCharCode(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff))
}

function decodeEntities(text: string): string {
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
        const lower = name.toLowerCase()
        const code = lower.startsWith('#x')
            ? parseInt(lower.slice(2), 16)
            : lower.startsWith('#')
              ? parseInt(lower.slice(1), 10)
              : NaN
        if (!Number.isNaN(code)) {
            return codePointToString(code)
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
