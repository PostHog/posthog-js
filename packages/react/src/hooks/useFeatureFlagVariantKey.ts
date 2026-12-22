import { useContext, useEffect, useState } from 'react'
import { PostHogContext } from '../context'

export function useFeatureFlagVariantKey(flag: string): string | boolean | undefined {
    const { client, bootstrap } = useContext(PostHogContext)

    const [featureFlagVariantKey, setFeatureFlagVariantKey] = useState<string | boolean | undefined>(() =>
        client.getFeatureFlag(flag)
    )

    // Read a new flag in the same render, so callers never get the previous flag's value
    const [source, setSource] = useState({ client, flag })
    let currentVariantKey = featureFlagVariantKey
    if (source.client !== client || source.flag !== flag) {
        currentVariantKey = client.getFeatureFlag(flag)
        setSource({ client, flag })
        setFeatureFlagVariantKey(currentVariantKey)
    }

    useEffect(() => {
        return client.onFeatureFlags(() => {
            setFeatureFlagVariantKey(client.getFeatureFlag(flag))
        })
    }, [client, flag])

    if (!client?.featureFlags?.hasLoadedFlags && bootstrap?.featureFlags) {
        return bootstrap.featureFlags[flag]
    }

    return currentVariantKey
}
