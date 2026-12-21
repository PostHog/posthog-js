// Re-export shared bot detection logic from @posthog/core
import { isArray, isBlockedUA as isBlockedUACore, isUndefined } from '@posthog/core'
export { DEFAULT_BLOCKED_UA_STRS, isBlockedUA } from '@posthog/core'

// There's more in the type, but this is all we use. It's currently experimental, see
// https://developer.mozilla.org/en-US/docs/Web/API/Navigator/userAgentData
// if you're reading this in the future, when it's no longer experimental, please remove this type and use an official one.
// Be extremely defensive here to ensure backwards and *forwards* compatibility, and remove this defensiveness in the
// future when it is safe to do so.
export interface NavigatorUAData {
    brands?: {
        brand: string
        version: string
    }[]
    platform?: string
    getHighEntropyValues?: (hints: string[]) => Promise<{ model?: string }>
}
declare global {
    interface Navigator {
        userAgentData?: NavigatorUAData
    }
}

interface BotCheckCache {
    ua: string | undefined
    brands: (string | undefined)[]
    webdriver: boolean
    customBlockedUserAgents: string[]
    result: boolean
}

let cachedBotCheck: BotCheckCache | undefined

function stringArraysEqual(cached: readonly string[], current: readonly string[] | undefined): boolean {
    const currentLength = isArray(current) ? current.length : 0
    if (cached.length !== currentLength) {
        return false
    }
    for (let i = 0; i < currentLength; i++) {
        if (cached[i] !== current![i]) {
            return false
        }
    }
    return true
}

function brandsEqual(
    cachedBrands: readonly (string | undefined)[],
    currentBrands: NavigatorUAData['brands'] | undefined
): boolean {
    const currentLength = isArray(currentBrands) ? currentBrands.length : 0
    if (cachedBrands.length !== currentLength) {
        return false
    }
    for (let i = 0; i < currentLength; i++) {
        if (cachedBrands[i] !== currentBrands![i]?.brand) {
            return false
        }
    }
    return true
}

export const isLikelyBot = function (navigator: Navigator | undefined, customBlockedUserAgents: string[]): boolean {
    if (!navigator) {
        return false
    }
    const ua = navigator.userAgent
    const webdriver = !!navigator.webdriver

    let rawBrands: NavigatorUAData['brands'] | undefined
    let candidateBrands: unknown
    let canCache = isUndefined(customBlockedUserAgents) || isArray(customBlockedUserAgents)
    try {
        // oxlint-disable-next-line compat/compat
        const uaData = navigator?.userAgentData as NavigatorUAData | undefined
        candidateBrands = uaData?.brands
        if (isArray(candidateBrands)) {
            rawBrands = candidateBrands
        } else if (candidateBrands) {
            canCache = false
        }
        if (
            canCache &&
            cachedBotCheck &&
            cachedBotCheck.ua === ua &&
            cachedBotCheck.webdriver === webdriver &&
            stringArraysEqual(cachedBotCheck.customBlockedUserAgents, customBlockedUserAgents) &&
            brandsEqual(cachedBotCheck.brands, rawBrands)
        ) {
            return cachedBotCheck.result
        }
    } catch {
        // ignore the error, we were using experimental browser features
        canCache = false
    }

    let result = false
    if (ua && isBlockedUACore(ua, customBlockedUserAgents)) {
        result = true
    } else {
        try {
            if (
                candidateBrands &&
                (candidateBrands as NonNullable<NavigatorUAData['brands']>).some((brandObj) =>
                    isBlockedUACore(brandObj?.brand, customBlockedUserAgents)
                )
            ) {
                result = true
            }
        } catch {
            // ignore the error, we were using experimental browser features
            canCache = false
        }
        if (!result) {
            result = webdriver
        }
    }

    if (canCache) {
        const brandSnapshot: (string | undefined)[] = []
        try {
            if (rawBrands) {
                for (let i = 0; i < rawBrands.length; i++) {
                    brandSnapshot.push(rawBrands[i]?.brand)
                }
            }
            cachedBotCheck = {
                ua,
                brands: brandSnapshot,
                webdriver,
                customBlockedUserAgents: isArray(customBlockedUserAgents) ? customBlockedUserAgents.slice() : [],
                result,
            }
        } catch {
            // ignore the error, we were using experimental browser features
        }
    }

    return result

    // There's some more enhancements we could make in this area, e.g. it's possible to check if Chrome dev tools are
    // open, which will detect some bots that are trying to mask themselves and might get past the checks above.
    // However, this would give false positives for actual humans who have dev tools open.

    // We could also use navigator.userAgentData.getHighEntropyValues() to detect bots — it doesn't
    // prompt; access is gated by the `ch-ua-high-entropy-values` Permissions-Policy and a blocked
    // call rejects with NotAllowedError.
    // See https://developer.mozilla.org/en-US/docs/Web/API/NavigatorUAData/getHighEntropyValues
}
