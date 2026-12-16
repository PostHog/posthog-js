import type { ReadableSpan } from './types'

// OpenTelemetry's ExportResultCode values. Kept local so loading the published subpath does not
// require the exporter package's transitive dependencies.
export const EXPORT_SUCCESS = 0
export const EXPORT_FAILED = 1

export type ExportResult = { code: number; error?: Error }
export type ExportResultCallback = (result: ExportResult) => void

export function exportSequentially(
  chunks: ReadableSpan[][],
  send: (chunk: ReadableSpan[], done: ExportResultCallback) => void,
  done: ExportResultCallback
): void {
  let finished = false
  const finish: ExportResultCallback = (result) => {
    if (!finished) {
      finished = true
      done(result)
    }
  }
  const sendFrom = (index: number): void => {
    if (index >= chunks.length) {
      finish({ code: EXPORT_SUCCESS })
      return
    }
    try {
      send(chunks[index], (result) => {
        if (result.code !== EXPORT_SUCCESS) {
          finish(result)
          return
        }
        sendFrom(index + 1)
      })
    } catch (error) {
      finish({ code: EXPORT_FAILED, error: error as Error })
    }
  }
  sendFrom(0)
}
