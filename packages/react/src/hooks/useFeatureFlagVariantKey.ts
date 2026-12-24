import { useContext } from 'react'
import { PostHog, PostHogContext } from '../context'
import { useFlagValue } from './useFlagValue'

const readVariantKey = (client: PostHog, flag: string): string | boolean | undefined => client.getFeatureFlag(flag)

export function useFeatureFlagVariantKey(flag: string): string | boolean | undefined {
    const { client, bootstrap } = useContext(PostHogContext)

    const featureFlagVariantKey = useFlagValue(flag, readVariantKey)

    if (!client?.featureFlags?.hasLoadedFlags && bootstrap?.featureFlags) {
        return bootstrap.featureFlags[flag]
    }

    return featureFlagVariantKey
}
