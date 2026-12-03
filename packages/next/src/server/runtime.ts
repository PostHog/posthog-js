export function isNodeRuntime(): boolean {
    if (typeof process === 'undefined') {
        return false
    }
    // Next.js sets NEXT_RUNTIME to `edge` or `nodejs` inside instrumentation.
    // In tests or older environments it may be undefined; treat that as Node.
    const runtime = process.env?.NEXT_RUNTIME
    return !runtime || runtime === 'nodejs'
}
