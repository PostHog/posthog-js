import { publicFlagDetail, readFlagRecords } from '@posthog/core'
import type { FlagsResponseFormat } from './feature-flags'
import { configVersion2FlagEvents } from './flag-events'

export { publicFlagDetail, readFlagRecords, typedFlagDetailOf } from '@posthog/core'

/**
 * Requests `/flags?v=4`, reads its typed records, and builds the flag events of the config version
 * 2 records among them. A client opts in by returning it from the flags extension's
 * `_responseFormat`.
 */
export const flagsResponseV4: FlagsResponseFormat = {
    version: 4,
    read: readFlagRecords,
    publicDetail: publicFlagDetail,
    flagEvents: configVersion2FlagEvents,
}
