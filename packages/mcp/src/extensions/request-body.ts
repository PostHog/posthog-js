/**
 * Parses a request's JSON body from a clone, reading at most `maxBytes`. Returns
 * `undefined` when the body is missing, larger than `maxBytes`, not JSON, or the
 * request is aborted, so the caller can pass the request on as it came in.
 */
export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown> {
  if (request.signal.aborted) {
    return undefined
  }
  const reader = request.clone().body?.getReader()
  if (!reader) {
    return undefined
  }
  // A tee branch's cancel settles only once the handler's branch ends too.
  const stop = () => void reader.cancel().catch(() => undefined)
  request.signal.addEventListener('abort', stop, { once: true })
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      size += chunk.value.byteLength
      if (size > maxBytes) {
        stop()
        return undefined
      }
      chunks.push(chunk.value)
    }
    const bytes = new Uint8Array(size)
    chunks.reduce((offset, part) => (bytes.set(part, offset), offset + part.byteLength), 0)
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown
  } catch {
    return undefined
  } finally {
    request.signal.removeEventListener('abort', stop)
  }
}

/** Whether a request declares a JSON body no larger than `maxBytes` (a missing length is allowed). */
export function declaresJsonBody(request: Request, maxBytes: number): boolean {
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? ''
  const length = request.headers.get('content-length')
  return (
    request.method === 'POST' &&
    request.body !== null &&
    contentType.includes('application/json') &&
    (length === null || Number(length) <= maxBytes)
  )
}
