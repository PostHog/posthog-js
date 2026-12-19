/** Gzips with the browser's CompressionStream; returns `undefined` when unavailable or invalid. */
export const nativeGzip = async (payload: string): Promise<Blob | undefined> => {
    try {
        if (typeof globalThis.CompressionStream !== 'function') {
            return undefined
        }
        const input = new TextEncoder().encode(payload)
        const stream = new globalThis.CompressionStream('gzip')
        const writer = stream.writable.getWriter()
        const write = writer
            .write(input)
            .then(() => writer.close())
            .catch(async (error) => {
                await writer.abort(error).catch(() => {})
                throw error
            })
        const [blob] = await Promise.all([new Response(stream.readable).blob(), write])
        if (blob.size < 18) return undefined
        const [headerBuffer, sizeBuffer] = await Promise.all([
            blob.slice(0, 3).arrayBuffer(),
            blob.slice(blob.size - 4).arrayBuffer(),
        ])
        const header = new Uint8Array(headerBuffer)
        return header[0] === 0x1f &&
            header[1] === 0x8b &&
            header[2] === 0x08 &&
            new DataView(sizeBuffer).getUint32(0, true) === input.length >>> 0
            ? blob
            : undefined
    } catch {
        return undefined
    }
}
