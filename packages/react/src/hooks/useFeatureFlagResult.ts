import type { FeatureFlagResult } from 'posthog-js'
import { useContext } from 'react'
import { PostHog, PostHogContext } from '../context'
import { isUndefined } from '../utils/type-utils'
import { useFlagValue } from './useFlagValue'

const readResult = (client: PostHog, flag: string): FeatureFlagResult | undefined => client.getFeatureFlagResult(flag)

export function useFeatureFlagResult(flag: string): FeatureFlagResult | undefined {
    const { client, bootstrap } = useContext(PostHogContext)

    const result = useFlagValue(flag, readResult)

    if (!client?.featureFlags?.hasLoadedFlags && bootstrap?.featureFlags) {
        const bootstrappedValue = bootstrap.featureFlags[flag]
        if (isUndefined(bootstrappedValue)) {
            return undefined
        }
        return {
            key: flag,
            enabled: typeof bootstrappedValue === 'string' ? true : !!bootstrappedValue,
            variant: typeof bootstrappedValue === 'string' ? bootstrappedValue : undefined,
            payload: bootstrap.featureFlagPayloads?.[flag],
        }
    }

    return result
}
