import { isUndefined } from '@posthog/core'
import { document } from './globals'

export const parseCookieValue = (rawCookie: string | null | undefined, name: string): string | null | undefined => {
    if (isUndefined(rawCookie)) {
        return undefined
    }
    if (!rawCookie) {
        return null
    }
    const nameEQ = name + '='
    if (rawCookie.indexOf(nameEQ) === -1) {
        return null
    }
    const cookies = rawCookie.split(';')
    for (let i = 0; i < cookies.length; i++) {
        let cookie = cookies[i]!
        while (cookie.charAt(0) === ' ') {
            cookie = cookie.substring(1, cookie.length)
        }
        if (cookie.indexOf(nameEQ) === 0) {
            try {
                return decodeURIComponent(cookie.substring(nameEQ.length, cookie.length))
            } catch {
                return null
            }
        }
    }
    return null
}

export const getCookieValue = (name: string): string | null | undefined => {
    if (!document) {
        return
    }

    let rawCookie: string
    try {
        rawCookie = document.cookie
    } catch {
        return null
    }
    return parseCookieValue(rawCookie, name)
}
