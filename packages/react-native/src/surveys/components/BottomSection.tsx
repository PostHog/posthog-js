import React from 'react'
import { Linking, Text, TouchableOpacity, View } from 'react-native'

import { createSafeStyleSheet } from '../safeStyleSheet'
import {
  getContrastingTextColor,
  getFontFamily,
  getMaxFontSizeMultiplier,
  SurveyAppearanceTheme,
} from '../surveys-utils'

export function BottomSection({
  text,
  submitDisabled,
  appearance,
  onSubmit,
  link,
  skipSubmitButton,
  onSkip,
}: {
  text: string
  submitDisabled: boolean
  appearance: SurveyAppearanceTheme
  onSubmit: () => void
  link?: string | null
  skipSubmitButton?: boolean
  onSkip?: () => void
}): JSX.Element {
  if (skipSubmitButton && !onSkip) {
    return <></>
  }

  return (
    <View style={styles.bottomSection}>
      {!skipSubmitButton && (
        <TouchableOpacity
          style={[
            styles.button,
            { backgroundColor: appearance.submitButtonColor },
            submitDisabled && styles.buttonDisabled,
          ]}
          disabled={submitDisabled}
          onPress={() => {
            onSubmit()
            if (link) {
              Linking.canOpenURL(link).then((supported) => {
                if (supported) {
                  Linking.openURL(link)
                }
              })
            }
          }}
        >
          <Text
            maxFontSizeMultiplier={getMaxFontSizeMultiplier(appearance, 'button')}
            style={[
              styles.buttonText,
              { color: appearance.submitButtonTextColor, fontFamily: getFontFamily(appearance) },
            ]}
          >
            {text}
          </Text>
        </TouchableOpacity>
      )}
      {onSkip && (
        <TouchableOpacity accessibilityRole="button" style={styles.skipButton} onPress={onSkip}>
          <Text
            maxFontSizeMultiplier={getMaxFontSizeMultiplier(appearance, 'button')}
            style={[
              styles.skipButtonText,
              {
                color: appearance.textColor ?? getContrastingTextColor(appearance.backgroundColor),
                fontFamily: getFontFamily(appearance),
              },
            ]}
          >
            {appearance.skipButtonText || 'Skip'}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  )
}

const styles = createSafeStyleSheet({
  bottomSection: {
    padding: 10,
  },
  button: {
    padding: 10,
    borderRadius: 5,
    alignItems: 'center',
  },
  buttonText: {
    fontSize: 16,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  skipButton: {
    alignSelf: 'center',
    marginTop: 8,
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  skipButtonText: {
    fontSize: 14,
    opacity: 0.7,
    textDecorationLine: 'underline',
  },
})
