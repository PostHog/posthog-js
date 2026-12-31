import { createPostHog } from '../src/composition/npm'

/** Sends configuration, flags and one event to the given host (or the page's own host). */
export const sendReferrerRequests = async (apiHost = location.origin): Promise<void> => {
    const client = await createPostHog({
        projectToken: 'ph_referrer',
        apiHost,
        storage: false,
        disableBotDetection: true,
        capturePageview: false,
        logs: false,
        surveys: false,
        autocapture: false,
        analytics: { flushInterval: 0 },
    })
    client.capture('flushed')
    await client.flush()
    client.capture('unloaded')
    globalThis.dispatchEvent(new Event('pagehide'))
}

declare global {
    interface Window {
        sendReferrerRequests: typeof sendReferrerRequests
    }
}
