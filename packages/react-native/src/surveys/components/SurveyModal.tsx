import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Keyboard, KeyboardAvoidingView, Modal, Platform, View, useWindowDimensions } from 'react-native'

import { Cancel } from './Cancel'
import { ConfirmationMessage } from './ConfirmationMessage'
import { IntroMessage } from './IntroMessage'
import { createSafeStyleSheet } from '../safeStyleSheet'
import { SurveyAppearanceTheme, resolveSurveyAlignment, shouldShowConfirmationMessage } from '../surveys-utils'
import { Survey, type SurveyResponses } from '@posthog/core'
import { useOptionalSafeAreaInsets } from '../../optional/OptionalReactNativeSafeArea'
import { Questions } from './Surveys'
import type { SurveyProgress } from '../survey-progress'
import type { PostHog } from '../../posthog-rn'

export type SurveyModalProps = {
  survey: Survey
  client?: PostHog
  initialProgress?: SurveyProgress
  onProgressChange?: (progress: SurveyProgress, completed: boolean) => boolean
  surveyLanguage: string | null
  appearance: SurveyAppearanceTheme
  onShow: () => void
  onClose: (submitted: boolean, responses: SurveyResponses) => void
  androidKeyboardBehavior?: 'padding' | 'height'
}

// No extra buffer — let the modal extend right up to the safe-area / keyboard
// edges. Insets already keep it clear of the status bar and home indicator.
const VIEWPORT_BUFFER = 0

// Matches RN Modal's fade animation duration (Android only).
const MODAL_FADE_DURATION_MS = 250

// iOS normally notifies the parent via Modal.onDismiss, but Fabric can fail to fire it
// (https://github.com/facebook/react-native/issues/48245). When that happens the parent never
// clears the active survey, so this transparent full-screen Modal stays mounted and swallows
// every touch — the app appears frozen. This is the safety-net delay after which we notify the
// parent ourselves if onDismiss still hasn't fired. Longer than the dismiss animation so the
// real onDismiss stays the primary path on the happy path.
const IOS_DISMISS_FALLBACK_MS = 1000

function shouldShowIntro(appearance: SurveyAppearanceTheme, progress?: SurveyProgress): boolean {
  if (Object.keys(progress?.responses ?? {}).length > 0) return false
  return (
    Boolean(appearance.displayIntroScreen) && Boolean(appearance.introScreenHeader || appearance.introScreenDescription)
  )
}

export function SurveyModal(props: SurveyModalProps): JSX.Element | null {
  const { survey, surveyLanguage, appearance, onShow, onClose: onCloseProp, androidKeyboardBehavior = 'height' } = props
  const [isSurveySent, setIsSurveySent] = useState(false)
  // The intro screen is a leading page mirroring the trailing confirmation message. Dismissing it
  // only flips local state — no response is recorded and no survey event is sent. It has no
  // default header, so an intro with no copy at all is skipped instead of drawing an empty box.
  const [showIntro, setShowIntro] = useState(() => shouldShowIntro(appearance, props.initialProgress))
  const [responses, setResponses] = useState<SurveyResponses>(props.initialProgress?.responses ?? {})
  const [isVisible, setIsVisible] = useState(true)
  // Two-step hide for RN Fabric snapshot recycling — see
  // https://github.com/facebook/react-native/issues/48245
  const [contentMounted, setContentMounted] = useState(true)
  const isClosingRef = useRef(false)
  const closeNotifiedRef = useRef(false)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const notifyParentClosed = useCallback(() => {
    if (closeNotifiedRef.current) return
    closeNotifiedRef.current = true
    onCloseProp(isSurveySent, responses)
  }, [isSurveySent, onCloseProp, responses])
  const onClose = useCallback(() => {
    if (isClosingRef.current) return
    isClosingRef.current = true
    setContentMounted(false)
    requestAnimationFrame(() => {
      setIsVisible(false)
      // Always schedule a fallback to notify the parent. On Android the Modal has no onDismiss,
      // so this is the only notification path (after the fade). On iOS onDismiss is the primary
      // path, but it can silently fail to fire — this timer guarantees the parent still unmounts
      // the Modal so it can never stay up intercepting touches. notifyParentClosed is idempotent,
      // so whichever fires first wins and the other becomes a no-op.
      const fallbackDelay = Platform.OS === 'ios' ? IOS_DISMISS_FALLBACK_MS : MODAL_FADE_DURATION_MS
      closeTimerRef.current = setTimeout(notifyParentClosed, fallbackDelay)
    })
  }, [notifyParentClosed])

  // Clear the pending fallback timer on unmount so it can't fire after the survey is gone.
  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current)
      }
    }
  }, [])
  const insets = useOptionalSafeAreaInsets()
  const { height: windowHeight } = useWindowDimensions()
  const [keyboardHeight, setKeyboardHeight] = useState(0)
  const { vertical, horizontal } = resolveSurveyAlignment(appearance.position)
  const isBottom = vertical === 'flex-end'

  const shouldShowConfirmation = shouldShowConfirmationMessage(appearance)

  useEffect(() => {
    if (isVisible) {
      onShow()
    }
  }, [isVisible, onShow])

  // The survey is over and it has no confirmation message, so close the modal. Without this the
  // modal stays up as an empty box with only the close button in it.
  useEffect(() => {
    if (isSurveySent && !shouldShowConfirmation) {
      onClose()
    }
  }, [isSurveySent, shouldShowConfirmation, onClose])

  // Track keyboard height so we can cap the modal to the visible viewport.
  // KAV alone lifts the modal but doesn't shrink it — a tall modal would
  // still bleed past the screen top.
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'
    const showSub = Keyboard.addListener(showEvent, (e) => setKeyboardHeight(e.endCoordinates.height))
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0))
    return () => {
      showSub.remove()
      hideSub.remove()
    }
  }, [])

  const maxModalHeight = Math.max(windowHeight - keyboardHeight - insets.top - insets.bottom - VIEWPORT_BUFFER, 200)

  const keyboardBehavior = Platform.OS === 'ios' ? 'padding' : androidKeyboardBehavior

  return (
    <Modal
      visible={isVisible}
      animationType="fade"
      transparent
      onRequestClose={onClose}
      onDismiss={Platform.OS === 'ios' ? notifyParentClosed : undefined}
      statusBarTranslucent={true}
    >
      {contentMounted && (
        <KeyboardAvoidingView behavior={keyboardBehavior} style={styles.fill}>
          <View style={[styles.fill, styles.backdrop, { justifyContent: vertical }]} onTouchStart={Keyboard.dismiss}>
            <View style={[styles.modalRow, { justifyContent: horizontal }]}>
              <View style={styles.modalContent} pointerEvents="box-none">
                <View
                  onTouchStart={(event) => event.stopPropagation()}
                  style={[
                    styles.modalContentInner,
                    {
                      borderColor: appearance.borderColor,
                      backgroundColor: appearance.backgroundColor,
                      marginTop: vertical === 'flex-start' ? insets.top + 10 : 0,
                      // When keyboard is up, sit flush against it (no extra gap).
                      // When keyboard is down, leave room for the home indicator.
                      marginBottom: isBottom ? (keyboardHeight > 0 ? 0 : insets.bottom + 10) : 0,
                      marginHorizontal: 10,
                      maxHeight: maxModalHeight,
                    },
                  ]}
                >
                  <View style={styles.topIconContainer}>
                    <Cancel onPress={onClose} appearance={appearance} />
                  </View>
                  {isSurveySent ? (
                    shouldShowConfirmation ? (
                      <ConfirmationMessage
                        appearance={appearance}
                        header={appearance.thankYouMessageHeader}
                        description={appearance.thankYouMessageDescription}
                        contentType={appearance.thankYouMessageDescriptionContentType}
                        onClose={onClose}
                        isModal={true}
                      />
                    ) : null
                  ) : showIntro ? (
                    <IntroMessage
                      appearance={appearance}
                      header={appearance.introScreenHeader}
                      description={appearance.introScreenDescription}
                      contentType={appearance.introScreenDescriptionContentType}
                      onStart={() => setShowIntro(false)}
                    />
                  ) : (
                    <Questions
                      client={props.client}
                      initialProgress={props.initialProgress}
                      onProgressChange={props.onProgressChange}
                      survey={survey}
                      surveyLanguage={surveyLanguage}
                      appearance={appearance}
                      onResponsesChange={setResponses}
                      onSubmit={() => setIsSurveySent(true)}
                      hasCloseButton
                    />
                  )}
                </View>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      )}
    </Modal>
  )
}

const styles = createSafeStyleSheet({
  fill: {
    flex: 1,
  },
  backdrop: {
    backgroundColor: 'rgba(0, 0, 0, 0.32)',
  },
  modalRow: {
    flexDirection: 'row',
  },
  modalContent: {
    width: '90%',
    maxWidth: 400,
  },
  modalContentInner: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 20,
  },
  topIconContainer: {
    // Keep the close button inside the modal so it can never bleed off-screen
    // when the modal lifts above the keyboard.
    position: 'absolute',
    right: 8,
    top: 8,
    zIndex: 1,
  },
})
