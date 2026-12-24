import { isHostOnDenyList as isHostOnDenyListCore } from '@posthog/core'
import type { NetworkRecordOptions } from '../types/network-recording'

export function isHostOnDenyList(url: string | URL | Request, options: NetworkRecordOptions) {
    return isHostOnDenyListCore(url, options.payloadHostDenyList ?? [])
}
