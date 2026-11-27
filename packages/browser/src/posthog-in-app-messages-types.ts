export type InAppMessageFormat = 'modal' | 'banner' | 'bottom_sheet' | 'full_screen' | 'tooltip' | 'inline'

export type InAppMessageButtonAction = 'dismiss' | 'url' | 'deep_link'

export interface InAppMessageButton {
    id: string
    label: string
    action: InAppMessageButtonAction
    url?: string
    style?: 'primary' | 'secondary'
}

export interface InAppMessagePage {
    title?: string
    /** HTML using only p, br, strong, b, em, i and a tags, with http or https links. */
    body?: string
    image_url?: string
    buttons?: InAppMessageButton[]
}

export interface InAppMessageColors {
    background?: string
    text?: string
    button_background?: string
    button_text?: string
}

export interface InAppMessageTheme {
    color_scheme?: 'light' | 'dark' | 'auto'
    light?: InAppMessageColors
    dark?: InAppMessageColors
    corner_radius?: number
    font_family?: string
}

export interface InAppMessageDisplay {
    trigger?: 'next_open' | 'screen' | 'url'
    screen_name?: string
    url?: string
    url_match?: 'contains' | 'exact' | 'regex'
    delay_seconds?: number
}

export interface InAppMessageAttribution {
    workflow_id?: string
    action_id?: string
    invocation_id?: string
    parent_run_id?: string
}

export interface InAppMessage {
    id: string
    created_at: string
    expires_at?: string | null
    shown_at: string | null
    read_at: string | null
    clicked_at: string | null
    format: InAppMessageFormat
    position?: 'top' | 'bottom'
    slot_id?: string
    anchor?: string
    pages: InAppMessagePage[]
    /** Absent means full width. */
    button_alignment?: 'full' | 'left' | 'center' | 'right'
    dismissible?: boolean
    placement?: 'popup' | 'inbox' | 'both'
    theme?: InAppMessageTheme
    display?: InAppMessageDisplay
    attribution?: InAppMessageAttribution
}

export type InAppMessageServerEvent = 'shown' | 'clicked' | 'dismissed' | 'read'

/** Return `false` to stop the SDK from drawing the message, so the app can draw it itself. */
export type InAppMessageCallback = (message: InAppMessage) => boolean | void

export interface InAppMessageRenderHandlers {
    onButtonClick: (button: InAppMessageButton) => void
    onDismiss: () => void
    /** A tooltip's anchor left the page, so the tooltip closed without the person dismissing it. */
    onAnchorLost?: () => void
}

export interface RenderedInAppMessage {
    close: () => void
}
