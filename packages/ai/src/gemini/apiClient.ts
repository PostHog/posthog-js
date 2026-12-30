import * as genai from '@google/genai'
import { isObject } from '../typeGuards'

export interface GeminiClientInternals {
  supportsContinuation: boolean
  timeout?: number
}

// @google/genai 2.32 added automatic continuation (and this export). Its streams queue cancellation behind a
// pending network read, so only they need a request abort signal. Older SDKs keep their own timeout behaviour.
// Nothing on the client instance tells 2.32 from 2.31, so the check reads the installed module instead.
const supportsContinuation = 'ContinuationInterruptedError' in genai

export function readGeminiClientInternals(client: object): GeminiClientInternals {
  const apiClient = 'apiClient' in client && isObject(client.apiClient) ? client.apiClient : undefined
  const clientOptions = isObject(apiClient?.clientOptions) ? apiClient.clientOptions : undefined
  const httpOptions = isObject(clientOptions?.httpOptions) ? clientOptions.httpOptions : undefined
  const timeout = httpOptions?.timeout
  return {
    supportsContinuation,
    timeout: typeof timeout === 'number' ? timeout : undefined,
  }
}
