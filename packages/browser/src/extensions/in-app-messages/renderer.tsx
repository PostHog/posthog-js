import { h, render } from 'preact'
import { isNumber, isUndefined } from '@posthog/core'
import { useEffect, useRef, useState } from 'preact/hooks'
import { document, window } from '@posthog/browser-common/utils/globals'
import { addEventListener } from '@posthog/browser-common/utils/general-utils'
import { prepareStylesheet } from '@posthog/browser-common/utils/stylesheet-loader'
import { cancelSVG } from '@posthog/browser-common/surveys/icons'
import { getNativeMutationObserverImplementation } from '@posthog/browser-common/utils/prototype-utils'
import { assignableWindow } from '../../utils/globals'
import type { PostHog } from '../../posthog-core'
import type {
    InAppMessage,
    InAppMessageColors,
    InAppMessagePage,
    InAppMessageRenderHandlers,
    RenderedInAppMessage,
} from '../../posthog-in-app-messages-types'
import { isHttpUrl, parseSimpleMarkdown } from './in-app-message-utils'
import styles from './in-app-messages.css'

const DEFAULT_COLORS: Record<'light' | 'dark', Required<InAppMessageColors>> = {
    light: { background: '#ffffff', text: '#151515', button_background: '#151515', button_text: '#ffffff' },
    dark: { background: '#1f2024', text: '#f3f4f6', button_background: '#f3f4f6', button_text: '#151515' },
}
const DEFAULT_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
const DEFAULT_CORNER_RADIUS = 12

function usePrefersDark(): boolean {
    const query = window?.matchMedia?.('(prefers-color-scheme: dark)')
    const [prefersDark, setPrefersDark] = useState(!!query?.matches)
    useEffect(() => {
        if (!query) {
            return
        }
        const onChange = () => setPrefersDark(query.matches)
        addEventListener(query as unknown as Element, 'change', onChange)
        return () => query.removeEventListener?.('change', onChange)
    }, [])
    return prefersDark
}

function themeStyle(message: InAppMessage, prefersDark: boolean): Record<string, string> {
    const theme = message.theme || {}
    const requested = theme.color_scheme || 'light'
    const scheme = requested === 'auto' ? (prefersDark ? 'dark' : 'light') : requested
    const colors = { ...DEFAULT_COLORS[scheme], ...theme[scheme] }
    const radius = isNumber(theme.corner_radius) ? theme.corner_radius : DEFAULT_CORNER_RADIUS
    return {
        '--ph-iam-bg': colors.background,
        '--ph-iam-text': colors.text,
        '--ph-iam-button-bg': colors.button_background,
        '--ph-iam-button-text': colors.button_text,
        '--ph-iam-radius': `${radius}px`,
        '--ph-iam-font': theme.font_family || DEFAULT_FONT,
        'color-scheme': scheme,
    }
}

function Body({ text }: { text: string }): h.JSX.Element {
    return (
        <div class="ph-iam-body">
            {text.split('\n').map((line, lineIndex) => (
                <p key={lineIndex}>
                    {parseSimpleMarkdown(line).map((token, index) => {
                        switch (token.type) {
                            case 'bold':
                                return <strong key={index}>{token.text}</strong>
                            case 'italic':
                                return <em key={index}>{token.text}</em>
                            case 'link':
                                return (
                                    <a key={index} href={token.href} target="_blank" rel="noopener noreferrer">
                                        {token.text}
                                    </a>
                                )
                            default:
                                return token.text
                        }
                    })}
                </p>
            ))}
        </div>
    )
}

function PageContent({
    page,
    titleId,
    handlers,
    buttonAlignment,
}: {
    page: InAppMessagePage
    titleId: string
    handlers: InAppMessageRenderHandlers
    buttonAlignment: InAppMessage['button_alignment']
}): h.JSX.Element {
    const buttons = (page.buttons || []).slice(0, 2)
    return (
        <div class="ph-iam-text">
            {page.title && (
                <h2 class="ph-iam-title" id={titleId}>
                    {page.title}
                </h2>
            )}
            {page.body && <Body text={page.body} />}
            {buttons.length > 0 && (
                <div class={`ph-iam-buttons ph-iam-buttons--${buttonAlignment || 'full'}`}>
                    {buttons.map((button, index) => (
                        <button
                            key={button.id}
                            type="button"
                            class={`ph-iam-button ph-iam-button--${button.style || (index === 0 ? 'primary' : 'secondary')}`}
                            onClick={() => handlers.onButtonClick(button)}
                        >
                            {button.label}
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}

const TOOLTIP_GAP = 10
const TOOLTIP_WIDTH = 320

/** Where the tooltip goes: below the anchor, or above it when the anchor sits low in the window. */
function tooltipPosition(anchor: Element | null): { top: number; left: number; above: boolean } | null {
    if (!anchor || !window) {
        return null
    }
    const rect = anchor.getBoundingClientRect()
    const above = rect.bottom + 200 > window.innerHeight && rect.top > 200
    const left = Math.max(
        8,
        Math.min(rect.left + rect.width / 2 - TOOLTIP_WIDTH / 2, window.innerWidth - TOOLTIP_WIDTH - 8)
    )
    return { top: above ? rect.top - TOOLTIP_GAP : rect.bottom + TOOLTIP_GAP, left, above }
}

function TooltipView({
    message,
    handlers,
    style,
    titleId,
}: {
    message: InAppMessage
    handlers: InAppMessageRenderHandlers
    style: Record<string, string>
    titleId: string
}): h.JSX.Element | null {
    const findAnchor = (): Element | null => {
        try {
            return message.anchor ? document?.querySelector(message.anchor) || null : null
        } catch {
            return null
        }
    }
    const [position, setPosition] = useState(() => tooltipPosition(findAnchor()))
    useEffect(() => {
        let frame: number | undefined
        const update = () => setPosition(tooltipPosition(findAnchor()))
        // Route changes and layout shifts move or remove the anchor without a scroll or resize.
        const onMutation = () => {
            if (isUndefined(frame)) {
                frame = requestAnimationFrame(() => {
                    frame = undefined
                    update()
                })
            }
        }
        addEventListener(window, 'scroll', update, { capture: true, passive: true })
        addEventListener(window, 'resize', update, { passive: true })
        const NativeMutationObserver = getNativeMutationObserverImplementation(assignableWindow)
        const observer = NativeMutationObserver ? new NativeMutationObserver(onMutation) : undefined
        if (document?.body) {
            observer?.observe(document.body, { childList: true, subtree: true })
        }
        return () => {
            window?.removeEventListener('scroll', update, true)
            window?.removeEventListener('resize', update)
            observer?.disconnect()
            if (!isUndefined(frame)) {
                cancelAnimationFrame(frame)
            }
        }
    }, [])
    useEffect(() => {
        if (!position) {
            handlers.onAnchorLost?.()
        }
    }, [!position])
    if (!position) {
        return null
    }
    const page = message.pages[0]
    return (
        <div class="ph-iam-root" style={style}>
            <div
                class={`ph-iam-tooltip ph-iam-tooltip--${position.above ? 'above' : 'below'}`}
                role="dialog"
                aria-labelledby={page.title ? titleId : undefined}
                style={{ top: `${position.top}px`, left: `${position.left}px`, width: `${TOOLTIP_WIDTH}px` }}
            >
                <PageContent
                    page={page}
                    titleId={titleId}
                    handlers={handlers}
                    buttonAlignment={message.button_alignment}
                />
                {message.dismissible !== false && <CloseButton onClick={handlers.onDismiss} />}
            </div>
        </div>
    )
}

function CloseButton({ onClick }: { onClick: () => void }): h.JSX.Element {
    return (
        <button type="button" class="ph-iam-close" aria-label="Close" onClick={onClick}>
            {/* The shared icon carries its own "Close survey" label, which screen readers would read instead. */}
            <span aria-hidden="true">{cancelSVG()}</span>
        </button>
    )
}

export function InAppMessageView({
    message,
    handlers,
}: {
    message: InAppMessage
    handlers: InAppMessageRenderHandlers
}): h.JSX.Element {
    const [pageIndex, setPageIndex] = useState(0)
    const prefersDark = usePrefersDark()
    const dialogRef = useRef<HTMLDivElement>(null)
    const dismissible = message.dismissible !== false
    const pages = message.pages
    const page = pages[pageIndex] || pages[0]
    const titleId = `ph-iam-title-${message.id}`
    const isBanner = message.format === 'banner'

    useEffect(() => {
        dialogRef.current?.focus()
        // An inline card sits in the page, so Escape belongs to the app around it.
        if (!dismissible || message.format === 'inline') {
            return
        }
        const onKeyDown = (event: Event) => {
            if ((event as KeyboardEvent).key === 'Escape') {
                handlers.onDismiss()
            }
        }
        addEventListener(document, 'keydown', onKeyDown)
        return () => document?.removeEventListener('keydown', onKeyDown)
    }, [])

    const style = themeStyle(message, prefersDark)

    if (message.format === 'tooltip') {
        return <TooltipView message={message} handlers={handlers} style={style} titleId={titleId} />
    }

    if (message.format === 'inline') {
        return (
            <div class="ph-iam-root" style={style}>
                <div class="ph-iam-inline" role="region" aria-labelledby={page.title ? titleId : undefined}>
                    <PageContent
                        page={pages[0]}
                        titleId={titleId}
                        handlers={handlers}
                        buttonAlignment={message.button_alignment}
                    />
                    {dismissible && <CloseButton onClick={handlers.onDismiss} />}
                </div>
            </div>
        )
    }

    if (isBanner) {
        return (
            <div class="ph-iam-root" style={style}>
                <div
                    class={`ph-iam-banner ph-iam-banner--${message.position === 'bottom' ? 'bottom' : 'top'}`}
                    role="region"
                    aria-labelledby={page.title ? titleId : undefined}
                >
                    <PageContent
                        page={pages[0]}
                        titleId={titleId}
                        handlers={handlers}
                        buttonAlignment={message.button_alignment}
                    />
                    {dismissible && <CloseButton onClick={handlers.onDismiss} />}
                </div>
            </div>
        )
    }

    return (
        <div class="ph-iam-root" style={style}>
            <div
                class="ph-iam-backdrop"
                onClick={(event) => {
                    if (dismissible && event.target === event.currentTarget) {
                        handlers.onDismiss()
                    }
                }}
            >
                <div
                    class="ph-iam-modal"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby={page.title ? titleId : undefined}
                    tabIndex={-1}
                    ref={dialogRef}
                >
                    {isHttpUrl(page.image_url) && <img class="ph-iam-image" src={page.image_url} alt="" />}
                    <div class="ph-iam-content">
                        <PageContent
                            page={page}
                            titleId={titleId}
                            handlers={handlers}
                            buttonAlignment={message.button_alignment}
                        />
                        {pages.length > 1 && (
                            <div class="ph-iam-nav">
                                <button
                                    type="button"
                                    class="ph-iam-arrow"
                                    aria-label="Previous"
                                    disabled={pageIndex === 0}
                                    onClick={() => setPageIndex(pageIndex - 1)}
                                >
                                    ‹
                                </button>
                                <div class="ph-iam-dots">
                                    {pages.map((_, index) => (
                                        <button
                                            key={index}
                                            type="button"
                                            class={`ph-iam-dot${index === pageIndex ? ' ph-iam-dot--active' : ''}`}
                                            aria-label={`Page ${index + 1} of ${pages.length}`}
                                            aria-current={index === pageIndex}
                                            onClick={() => setPageIndex(index)}
                                        />
                                    ))}
                                </div>
                                <button
                                    type="button"
                                    class="ph-iam-arrow"
                                    aria-label="Next"
                                    disabled={pageIndex === pages.length - 1}
                                    onClick={() => setPageIndex(pageIndex + 1)}
                                >
                                    ›
                                </button>
                            </div>
                        )}
                    </div>
                    {dismissible && <CloseButton onClick={handlers.onDismiss} />}
                </div>
            </div>
        </div>
    )
}

function mountInShadow(
    posthog: PostHog,
    parent: Element,
    message: InAppMessage,
    handlers: InAppMessageRenderHandlers
): RenderedInAppMessage {
    const host = document!.createElement('div')
    host.className = 'ph-in-app-message'
    host.setAttribute('data-message-id', message.id)
    const shadow = host.attachShadow({ mode: 'open' })
    const stylesheet = prepareStylesheet(document!, typeof styles === 'string' ? styles : '', posthog)
    if (stylesheet) {
        shadow.appendChild(stylesheet)
    }
    const mount = document!.createElement('div')
    shadow.appendChild(mount)
    parent.appendChild(host)
    render(<InAppMessageView message={message} handlers={handlers} />, mount)
    return {
        close: () => {
            render(null, mount)
            host.parentNode?.removeChild(host)
        },
    }
}

/** Draws an inline message inside a slot element the app placed, such as `<div data-ph-in-app-slot="home_top">`. */
export function renderInAppSlot(
    posthog: PostHog,
    slot: Element,
    message: InAppMessage,
    handlers: InAppMessageRenderHandlers
): RenderedInAppMessage {
    return mountInShadow(posthog, slot, message, handlers)
}

/** Draws one popup message in its own shadow root so page styles can't reach it. */
export function renderInAppMessage(
    posthog: PostHog,
    message: InAppMessage,
    handlers: InAppMessageRenderHandlers
): RenderedInAppMessage {
    if (!document?.body) {
        throw new Error('document.body is not available')
    }
    return mountInShadow(posthog, document.body, message, handlers)
}
