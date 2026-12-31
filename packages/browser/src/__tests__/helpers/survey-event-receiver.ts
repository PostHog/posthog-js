import { SurveyEventReceiver } from '@posthog/browser-common/survey-event-receiver'
import type { assignableWindow } from '../../utils/globals'

type Extensions = NonNullable<typeof assignableWindow.__PosthogExtensions__>

/** What surveys.js registers next to `generateSurveys`, for tests that mock the bundle. */
export const createSurveyEventReceiver: Extensions['createSurveyEventReceiver'] = (client, surveys, options) =>
    new SurveyEventReceiver(client, surveys, undefined, options?.onActivationChanged, options?.logger)
