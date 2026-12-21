import type { SurveyAppearance } from '../../types/surveys'

import { useContext } from 'preact/hooks'
import { window } from '../../utils/globals'
import { SurveyContext } from '../surveys-extension-utils'
import { PostHogLogo } from './PostHogLogo'

// The hosted template does not load the SDK survey stylesheet.
const LINK_AS_BUTTON_STYLE = { display: 'inline-block', textAlign: 'center', textDecoration: 'none' }

function SurveyLink({ link, text, submit }: { link: string; text: string; submit: () => void }) {
    // Only the sandboxed hosted template disables Replay for the entire document.
    // On customer pages a recorder can load or change after the survey renders.
    const hosted = window?.origin === 'null' && window.document.body?.classList.contains('PostHogHostedSurvey')
    const activate = () => {
        if (!hosted) {
            // Never attach the destination to a page that Replay could capture.
            const anchor = document.createElement('a')
            anchor.href = link
            anchor.target = '_blank'
            anchor.rel = 'noopener noreferrer'
            anchor.click()
        }
        submit()
    }
    const props = {
        className: 'form-submit ph-no-capture',
        onClick: activate,
        onAuxClick: (event: MouseEvent) => {
            if (event.button === 1) {
                activate()
            }
        },
    }
    return hosted ? (
        <a {...props} href={link} target="_blank" rel="noopener noreferrer" style={LINK_AS_BUTTON_STYLE}>
            {text}
        </a>
    ) : (
        <button {...props} type="button">
            {text}
        </button>
    )
}

export function BottomSection({
    text,
    submitDisabled,
    appearance,
    onSubmit,
    link,
    onPreviewSubmit,
    skipSubmitButton,
    canGoBack,
    onBack,
    onSkip,
    onPreviewSkip,
}: {
    text: string
    submitDisabled: boolean
    appearance: SurveyAppearance
    onSubmit: () => void
    link?: (string | null) | undefined
    onPreviewSubmit?: (() => void) | undefined
    skipSubmitButton?: boolean | undefined
    canGoBack?: boolean | undefined
    onBack?: (() => void) | undefined
    onSkip?: (() => void) | undefined
    onPreviewSkip?: (() => void) | undefined
}) {
    const { isPreviewMode } = useContext(SurveyContext)
    const showBackButton = !!canGoBack && !!onBack
    const submit = () => (isPreviewMode ? onPreviewSubmit?.() : onSubmit())
    const submitButton = skipSubmitButton ? null : link ? (
        <SurveyLink link={link} text={text} submit={submit} />
    ) : (
        <button className="form-submit" disabled={submitDisabled} type="button" onClick={submit}>
            {text}
        </button>
    )
    return (
        <div className="bottom-section">
            {showBackButton ? (
                <div className="form-buttons form-buttons-with-back">
                    <button className="form-back" type="button" aria-label="Go to previous question" onClick={onBack}>
                        {appearance.backButtonText || 'Back'}
                    </button>
                    {submitButton}
                </div>
            ) : (
                submitButton
            )}
            {onSkip && (
                <button
                    className="form-skip"
                    type="button"
                    onClick={() => (isPreviewMode ? onPreviewSkip?.() : onSkip())}
                >
                    {appearance.skipButtonText || 'Skip'}
                </button>
            )}
            {!appearance.whiteLabel && <PostHogLogo urlParams={{ utm_source: 'survey-footer' }} />}
        </div>
    )
}
