import { useEffect, useMemo, useState } from 'react'

import type { Survey } from '@posthog/core'
import type { Properties } from '@posthog/types'
import { matchActionStepProperties, matchPropertyFilters } from '@posthog/core/surveys'
import type { PostHog } from '../posthog-rn'

const SURVEY_SHOWN_EVENT_NAME = 'survey shown'

interface EventSurveyConfig {
  surveyId: string
  matches: (properties: Properties | undefined) => boolean
}

export function useActivatedSurveys(posthog: PostHog, surveys: Survey[]): ReadonlySet<string> {
  const [activatedSurveys, setActivatedSurveys] = useState<ReadonlySet<string>>(new Set())

  useEffect(() => {
    setActivatedSurveys(new Set())
    return posthog.on('surveysReset', () => setActivatedSurveys(new Set()))
  }, [posthog])

  const eventMap = useMemo(() => {
    const newEventMap = new Map<string, EventSurveyConfig[]>()

    const register = (eventName: string, config: EventSurveyConfig): void => {
      const configs = newEventMap.get(eventName) ?? []
      configs.push(config)
      newEventMap.set(eventName, configs)
    }

    for (const survey of surveys) {
      for (const event of survey.conditions?.events?.values ?? []) {
        register(event.name, {
          surveyId: survey.id,
          matches: (properties) => matchPropertyFilters(event.propertyFilters, properties),
        })
      }
      for (const action of survey.conditions?.actions?.values ?? []) {
        for (const step of action.steps ?? []) {
          // Native events cannot satisfy an action step that depends on a DOM element or page URL,
          // and event properties cannot satisfy person, cohort, group or element filters.
          const nativeStep =
            !step?.selector &&
            !step?.text &&
            !step?.href &&
            !step?.url &&
            (step?.properties ?? []).every(({ type }) => !type || type === 'event')
          if (step?.event && nativeStep) {
            register(step.event, {
              surveyId: survey.id,
              matches: (properties) => matchActionStepProperties(step.properties, properties),
            })
          }
        }
      }
    }
    return newEventMap
  }, [surveys])

  useEffect(() => {
    if (eventMap.size > 0) {
      const onEvent = (payload: { event: string; properties?: Record<string, unknown> }): void => {
        if (eventMap.has(payload.event)) {
          const configs = eventMap.get(payload.event) ?? []
          const matchingSurveyIds = configs
            .filter((config) => config.matches(payload.properties))
            .map((config) => config.surveyId)

          if (matchingSurveyIds.length > 0) {
            setActivatedSurveys((current) => new Set([...current, ...matchingSurveyIds]))
          }
        }
        if (payload.event === SURVEY_SHOWN_EVENT_NAME) {
          const surveyId = payload.properties?.$survey_id as string | undefined
          if (surveyId) {
            setActivatedSurveys((current) => {
              if (!current.has(surveyId)) {
                return current
              }
              const next = new Set(current)
              next.delete(surveyId)
              return next
            })
          }
        }
      }
      // identify() and autocapture() emit under their own types, not 'capture'.
      const unsubscribers = ['capture', 'identify', 'autocapture'].map((type) => posthog.on(type, onEvent))
      return () => unsubscribers.forEach((unsubscribe) => unsubscribe())
    }
  }, [eventMap, posthog])

  return activatedSurveys
}
