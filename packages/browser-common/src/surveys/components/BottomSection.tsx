import type { SurveyAppearance } from '../../types/surveys'

import { useContext } from 'preact/hooks'
import { SurveyContext } from '../surveys-extension-utils'
import { PostHogLogo } from './PostHogLogo'

// Inline, because hosted and inline surveys render without the survey stylesheet.
const LINK_AS_BUTTON_STYLE = { display: 'inline-block', textAlign: 'center', textDecoration: 'none' }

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
    // Replay checks the marker even when a custom blockClass replaces ph-no-capture.
    const submitButton = skipSubmitButton ? null : link ? (
        <a
            className="form-submit ph-no-capture"
            data-ph-survey-link=""
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            style={LINK_AS_BUTTON_STYLE}
            onClick={submit}
            onAuxClick={(event) => {
                if (event.button === 1) {
                    submit()
                }
            }}
        >
            {text}
        </a>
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
