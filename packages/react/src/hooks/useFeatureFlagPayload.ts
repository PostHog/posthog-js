import type { JsonType } from 'posthog-js'
import { useContext } from 'react'
import { PostHog, PostHogContext } from '../context'
import { useFlagValue } from './useFlagValue'

const readPayload = (client: PostHog, flag: string): JsonType =>
    client.getFeatureFlagResult(flag, { send_event: false })?.payload

export function useFeatureFlagPayload(flag: string): JsonType {
    const { client, bootstrap } = useContext(PostHogContext)

    const featureFlagPayload = useFlagValue(flag, readPayload)

    // if the client is not loaded yet, use the bootstrapped value
    if (!client?.featureFlags?.hasLoadedFlags && bootstrap?.featureFlagPayloads) {
        return bootstrap.featureFlagPayloads[flag]
    }

    return featureFlagPayload
}
