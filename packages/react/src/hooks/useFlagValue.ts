import { useContext, useEffect, useState } from 'react'
import { PostHog, PostHogContext } from '../context'

/**
 * Internal hook shared by the per-flag hooks. Reads a value for `flag` and keeps it up to date.
 *
 * A new `flag` or client is read in the same render, so hooks used together for one flag never
 * mix the values of two flags.
 *
 * @param read Must be a stable function that does not return a function.
 */
export function useFlagValue<T>(flag: string, read: (client: PostHog, flag: string) => T): T {
    const { client } = useContext(PostHogContext)

    const [value, setValue] = useState<T>(() => read(client, flag))
    const [source, setSource] = useState({ client, flag })

    let currentValue = value
    if (source.client !== client || source.flag !== flag) {
        currentValue = read(client, flag)
        setSource({ client, flag })
        setValue(currentValue)
    }

    useEffect(() => {
        return client.onFeatureFlags(() => {
            setValue(read(client, flag))
        })
    }, [client, flag, read])

    return currentValue
}
