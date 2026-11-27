import { isString } from '@posthog/core'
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

export type MarkdownToken =
    | { type: 'text' | 'bold' | 'italic'; text: string }
    | { type: 'link'; text: string; href: string }

// The italic branch keeps the character before `_` so snake_case words stay plain text without a lookbehind,
// which older Safari versions cannot parse.
const MARKDOWN_PATTERN =
    /\*\*([^*]+)\*\*|(^|[^A-Za-z0-9_])_([^_]+)_(?![A-Za-z0-9_])|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g

/** Splits one line of body text into plain, bold, italic and http(s) link runs. */
export function parseSimpleMarkdown(line: string): MarkdownToken[] {
    const tokens: MarkdownToken[] = []
    const pushText = (text: string) => {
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
