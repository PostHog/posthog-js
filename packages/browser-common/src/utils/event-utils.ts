import { getTimezone } from './timezone'
export { getTimezone } from './timezone'
import { convertToURL, getQueryParam } from './request-utils'
import {
    MASKED,
    maskQueryParams,
    PERSONAL_DATA_CAMPAIGN_PARAMS,
    PERSONAL_DATA_URL_PARAMS,
    SNAPCHAT_CLICK_ID_ALIASES,
} from './url-masking'
export { MASKED, PERSONAL_DATA_CAMPAIGN_PARAMS, PERSONAL_DATA_URL_PARAMS } from './url-masking'
import {
    hasOwnProperty,
    isNull,
    isNumber,
    isString,
    isUndefined,
    stripLeadingDollar,
    stripUrlHash,
} from '@posthog/core'
import type { Properties } from '@posthog/types'
import Config from '../config'
import { SDK_DIST_CHANNEL } from '../constants'
import { each, eachArray, extend, stripEmptyProperties } from './general-utils'
import { document, location, userAgent, window } from './globals'
import type { BrowserDetectionHints, BrowserDetectionOptions } from '@posthog/core'
import {
    detectBrowser,
    detectBrowserVersion,
    detectDevice,
    detectDeviceType,
    detectOS,
    detectWebviewApp,
} from '@posthog/core'
import { getCookieValue } from './cookie-utils'

// CAMPAIGN_PARAMS and EVENT_TO_PERSON_PROPERTIES should be kept in sync with
// https://github.com/PostHog/posthog/blob/master/plugin-server/src/utils/db/utils.ts#L60

// Other spellings of a campaign param. A value found under an alias is stored
// under the canonical name.
export const CAMPAIGN_PARAM_ALIASES: Record<string, string[]> = {
    sccid: SNAPCHAT_CLICK_ID_ALIASES,
}

export const CAMPAIGN_PARAMS = /* @__PURE__ */ (() => [
    'utm_source',
    'utm_medium',
    'utm_campaign',
    'utm_content',
    'utm_term',
    'gad_source', // google ads source
    'mc_cid', // mailchimp campaign id
    ...PERSONAL_DATA_CAMPAIGN_PARAMS,
])()

export const EVENT_TO_PERSON_PROPERTIES = [
    // mobile params
    '$app_build',
    '$app_name',
    '$app_namespace',
    '$app_version',
    // web params
    '$browser',
    '$browser_version',
    '$device_type',
    '$current_url',
    '$pathname',
    '$os',
    '$os_name', // $os_name is a special case, it's treated as an alias of $os!
    '$os_version',
    '$referring_domain',
    '$referrer',
    '$screen_height',
    '$screen_width',
    '$viewport_height',
    '$viewport_width',
    '$raw_user_agent',
]

// Campaign params that can be read from the cookie store
export const COOKIE_CAMPAIGN_PARAMS = [
    'li_fat_id', // linkedin
]

export function getCampaignParams(
    customTrackedParams?: string[],
    maskPersonalDataProperties?: boolean,
    customPersonalDataProperties?: string[] | undefined
): Record<string, string> {
    if (!document) {
        return {}
    }

    const paramsToMask = maskPersonalDataProperties
        ? [...PERSONAL_DATA_URL_PARAMS, ...(customPersonalDataProperties || [])]
        : []

    // Initially get campaign params from the URL
    const urlCampaignParams = _getCampaignParamsFromUrl(
        maskQueryParams(document.URL, paramsToMask, MASKED),
        customTrackedParams
    )

    // But we can also get some of them from the cookie store
    // For example: https://learn.microsoft.com/en-us/linkedin/marketing/conversions/enabling-first-party-cookies?view=li-lms-2025-05#reading-li_fat_id-from-cookies
    const cookieCampaignParams = _getCampaignParamsFromCookie()

    // Prefer the values found in the urlCampaignParams if possible
    // `extend` will override the values if found in the second argument
    return extend(cookieCampaignParams, urlCampaignParams)
}

function _getCampaignParamsFromUrl(url: string, customParams?: string[]): Record<string, string> {
    const campaign_keywords = CAMPAIGN_PARAMS.concat(customParams || [])

    const params: Record<string, any> = {}
    each(campaign_keywords, function (kwkey) {
        let kw = getQueryParam(url, kwkey)
        if (!kw && hasOwnProperty.call(CAMPAIGN_PARAM_ALIASES, kwkey)) {
            eachArray(CAMPAIGN_PARAM_ALIASES[kwkey], function (alias) {
                kw = kw || getQueryParam(url, alias)
            })
        }
        params[kwkey] = kw ? kw : null
    })

    return params
}

function _getCampaignParamsFromCookie(): Record<string, string> {
    const params: Record<string, any> = {}
    each(COOKIE_CAMPAIGN_PARAMS, function (kwkey) {
        const kw = getCookieValue(kwkey)
        params[kwkey] = kw ? kw : null
    })

    return params
}

// Match on the referrer's host only, so a path or query that mentions a search engine
// (e.g. https://github.com/google/zx) is not read as a search referral.
const SEARCH_ENGINES: [string, RegExp][] = [
    // A Google host ends in google.<tld>, google.co.<cc> or google.com.<cc>, so hosts such as
    // google.com.evil.io or google.github.io are not read as Google.
    ['google', /^https?:\/\/([^/?#]*\.)?google\.([a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})([/?#:]|$)/i],
    ['bing', /^https?:\/\/([^/?#]*\.)?bing\.com([/?#:]|$)/i],
    ['yahoo', /^https?:\/\/([^/?#]*\.)?yahoo\.com([/?#:]|$)/i],
    ['duckduckgo', /^https?:\/\/([^/?#]*\.)?duckduckgo\.com([/?#:]|$)/i],
]

function _getSearchEngine(referrer: string): string | null {
    if (!referrer) {
        return null
    }
    for (const [engine, regex] of SEARCH_ENGINES) {
        if (regex.test(referrer)) {
            return engine
        }
    }
    return null
}

function _getSearchInfoFromReferrer(referrer: string): Record<string, any> {
    const search = _getSearchEngine(referrer)
    const param = search != 'yahoo' ? 'q' : 'p'
    const ret: Record<string, any> = {}

    if (!isNull(search)) {
        ret['$search_engine'] = search

        const keyword = getQueryParam(referrer, param)
        if (keyword.length) {
            ret['ph_keyword'] = keyword
        }
    }

    return ret
}

export function getSearchInfo(): Record<string, any> {
    const referrer = document?.referrer
    if (!referrer) {
        return {}
    }
    return _getSearchInfoFromReferrer(referrer)
}

export function getBrowserLanguage(): string | undefined {
    return (
        navigator.language || // Any modern browser
        (navigator as Record<string, any>).userLanguage // IE11
    )
}

export function getBrowserLanguagePrefix(): string | undefined {
    const lang = getBrowserLanguage()
    return typeof lang === 'string' ? lang.split('-')[0] : undefined
}

const DIRECT = '$direct'

export function getReferrer(): string {
    return document?.referrer || DIRECT
}

export function getReferringDomain(): string {
    if (!document?.referrer) {
        return DIRECT
    }
    return convertToURL(document.referrer)?.host || DIRECT
}

export function getReferrerInfo(): Record<string, any> {
    return {
        $referrer: getReferrer(),
        $referring_domain: getReferringDomain(),
    }
}

export function getPersonInfo(
    maskPersonalDataProperties?: boolean,
    customPersonalDataProperties?: string[],
    disableCaptureUrlHashes: boolean = false
) {
    const paramsToMask = maskPersonalDataProperties
        ? [...PERSONAL_DATA_URL_PARAMS, ...(customPersonalDataProperties || [])]
        : []
    const href = disableCaptureUrlHashes ? stripUrlHash(location?.href) : location?.href
    const url = href?.substring(0, 1000)
    // we're being a bit more economical with bytes here because this is stored in the cookie
    return {
        r: getReferrer().substring(0, 1000),
        u: url ? maskQueryParams(url, paramsToMask, MASKED) : undefined,
    }
}

export function getPersonPropsFromInfo(
    info: Record<string, any>,
    disableCaptureUrlHashes: boolean = false,
    maskPersonalDataProperties?: boolean,
    customPersonalDataProperties?: string[]
): Record<string, any> {
    const { r: referrer, u } = info
    const strippedUrl = disableCaptureUrlHashes ? stripUrlHash(u) : u
    // The stored URL may come from an older SDK version that masked fewer params,
    // so mask it again before deriving any property from it.
    const url =
        strippedUrl && maskPersonalDataProperties
            ? maskQueryParams(
                  strippedUrl,
                  [...PERSONAL_DATA_URL_PARAMS, ...(customPersonalDataProperties || [])],
                  MASKED
              )
            : strippedUrl
    const referring_domain = referrer == null ? undefined : referrer == DIRECT ? DIRECT : convertToURL(referrer)?.host

    const props: Record<string, string | undefined> = {
        $referrer: referrer,
        $referring_domain: referring_domain,
    }
    if (url) {
        props['$current_url'] = url
        const location = convertToURL(url)
        props['$host'] = location?.host
        props['$pathname'] = location?.pathname
        extend(props, _getCampaignParamsFromUrl(url))
    }
    if (referrer) {
        const searchInfo = _getSearchInfoFromReferrer(referrer)
        extend(props, searchInfo)
    }
    return props
}

export function getInitialPersonPropsFromInfo(
    info: Record<string, any>,
    disableCaptureUrlHashes: boolean = false,
    maskPersonalDataProperties?: boolean,
    customPersonalDataProperties?: string[]
): Record<string, any> {
    const personProps = getPersonPropsFromInfo(
        info,
        disableCaptureUrlHashes,
        maskPersonalDataProperties,
        customPersonalDataProperties
    )
    const props: Record<string, any> = {}
    each(personProps, function (val: any, key: string) {
        props[`$initial_${stripLeadingDollar(key)}`] = val
    })
    return props
}

export function getTimezoneOffset(): number | undefined {
    try {
        return new Date().getTimezoneOffset()
    } catch {
        return undefined
    }
}

// Gathers signals that aren't in the UA string. Desktop / Android Brave is
// Chromium-based and exposes `navigator.brave` rather than a UA marker. (Brave
// on iOS is picked up via the `Brave/` UA marker by `detectBrowser` itself, so
// no hint is needed there.)
export function getBrowserDetectionHints(): BrowserDetectionHints {
    const nav = typeof navigator !== 'undefined' ? (navigator as Record<string, any>) : undefined
    return nav?.brave ? { brave: true } : {}
}

interface StaticEventPropertiesCache {
    userAgent: string
    vendor: string | undefined
    brave: boolean
    detectGoogleSearchApp: boolean | undefined
    userAgentDataPlatform: string | undefined
    maxTouchPoints: number | undefined
    screenWidth: number | undefined
    screenHeight: number | undefined
    devicePixelRatio: number | undefined
    properties: Properties
}

let cachedStaticEventProperties: StaticEventPropertiesCache | undefined

function getStaticEventProperties(
    ua: string,
    vendor: string | undefined,
    brave: boolean,
    detectGoogleSearchApp: boolean | undefined,
    userAgentDataPlatform: string | undefined,
    maxTouchPoints: number | undefined,
    screenWidth: number | undefined,
    screenHeight: number | undefined,
    devicePixelRatio: number | undefined
): Properties {
    if (
        cachedStaticEventProperties &&
        cachedStaticEventProperties.userAgent === ua &&
        cachedStaticEventProperties.vendor === vendor &&
        cachedStaticEventProperties.brave === brave &&
        cachedStaticEventProperties.detectGoogleSearchApp === detectGoogleSearchApp &&
        cachedStaticEventProperties.userAgentDataPlatform === userAgentDataPlatform &&
        cachedStaticEventProperties.maxTouchPoints === maxTouchPoints &&
        cachedStaticEventProperties.screenWidth === screenWidth &&
        cachedStaticEventProperties.screenHeight === screenHeight &&
        cachedStaticEventProperties.devicePixelRatio === devicePixelRatio
    ) {
        return cachedStaticEventProperties.properties
    }

    const [os_name, os_version] = detectOS(ua)
    const [webviewApp, webviewAppVersion] = detectWebviewApp(ua)
    const browserHints: BrowserDetectionHints = brave ? { brave: true } : {}
    const browserOptions: BrowserDetectionOptions = {}
    if (!isUndefined(detectGoogleSearchApp)) {
        browserOptions.detectGoogleSearchApp = detectGoogleSearchApp
    }

    type DeviceDetectionOptions = NonNullable<Parameters<typeof detectDeviceType>[1]>
    const deviceOptions: DeviceDetectionOptions = {}
    if (!isUndefined(userAgentDataPlatform)) {
        deviceOptions.userAgentDataPlatform = userAgentDataPlatform
    }
    if (!isUndefined(maxTouchPoints)) {
        deviceOptions.maxTouchPoints = maxTouchPoints
    }
    if (!isUndefined(screenWidth)) {
        deviceOptions.screenWidth = screenWidth
    }
    if (!isUndefined(screenHeight)) {
        deviceOptions.screenHeight = screenHeight
    }
    if (!isUndefined(devicePixelRatio)) {
        deviceOptions.devicePixelRatio = devicePixelRatio
    }

    const properties = extend(
        stripEmptyProperties({
            $os: os_name,
            $os_version: os_version,
            $browser: detectBrowser(ua, vendor, browserHints, browserOptions),
            $webview_app: webviewApp,
            $webview_app_version: webviewAppVersion,
            $device: detectDevice(ua),
            $device_type: detectDeviceType(ua, deviceOptions),
        }),
        {
            $raw_user_agent: ua.length > 1000 ? ua.substring(0, 997) + '...' : ua,
            $browser_version: detectBrowserVersion(ua, vendor, browserHints, browserOptions),
        }
    )

    cachedStaticEventProperties = {
        userAgent: ua,
        vendor,
        brave,
        detectGoogleSearchApp,
        userAgentDataPlatform,
        maxTouchPoints,
        screenWidth,
        screenHeight,
        devicePixelRatio,
        properties,
    }

    return properties
}

export function getEventProperties(
    maskPersonalDataProperties?: boolean,
    customPersonalDataProperties?: string[],
    detectGoogleSearchApp?: boolean,
    disableCaptureUrlHashes: boolean = false
): Properties {
    if (!userAgent) {
        return {}
    }
    const paramsToMask = maskPersonalDataProperties
        ? [...PERSONAL_DATA_URL_PARAMS, ...(customPersonalDataProperties || [])]
        : []

    const nav = typeof navigator !== 'undefined' ? navigator : undefined
    const vendor = nav?.vendor
    const brave = !!(nav && (nav as Record<string, any>).brave)
    const userAgentDataPlatform = nav?.userAgentData?.platform
    const maxTouchPoints = nav?.maxTouchPoints
    const screenWidth = window?.screen?.width
    const screenHeight = window?.screen?.height
    const devicePixelRatio = window?.devicePixelRatio

    const staticProperties = getStaticEventProperties(
        userAgent,
        vendor,
        brave,
        detectGoogleSearchApp,
        userAgentDataPlatform,
        maxTouchPoints,
        screenWidth,
        screenHeight,
        devicePixelRatio
    )

    const timezone = getTimezone()
    const timezoneOffset = getTimezoneOffset()

    const properties = extend({}, staticProperties, {
        $timezone: isString(timezone) && timezone.length > 0 ? timezone : undefined,
        $timezone_offset: isNumber(timezoneOffset) ? timezoneOffset : undefined,
        $current_url: maskQueryParams(
            disableCaptureUrlHashes ? stripUrlHash(location?.href) : location?.href,
            paramsToMask,
            MASKED
        ),
        $host: location?.host,
        $pathname: location?.pathname,
        $browser_language: getBrowserLanguage(),
        $browser_language_prefix: getBrowserLanguagePrefix(),
        $screen_height: screenHeight,
        $screen_width: screenWidth,
        $viewport_height: window?.innerHeight,
        $viewport_width: window?.innerWidth,
        $lib: Config.LIB_NAME,
        $lib_version: Config.LIB_VERSION,
        $insert_id: Math.random().toString(36).substring(2, 10) + Math.random().toString(36).substring(2, 10),
        $time: Date.now() / 1000, // epoch time in seconds
    })

    if (Config.SDK_DIST_CHANNEL) {
        properties[SDK_DIST_CHANNEL] = Config.SDK_DIST_CHANNEL
    }

    return properties
}
