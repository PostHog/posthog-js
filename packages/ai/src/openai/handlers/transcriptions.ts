import type OpenAI from 'openai'
import type { APIPromise } from 'openai'
import type { Stream } from 'openai/streaming'
import { typedHandler, type Handler } from '../../instrument'
import { preserveProviderPromise } from '../../providerPromise'
import { sanitizeOpenAIResponse } from '../../sanitization'
import { monitoredStreamTee, sdkStreamFactory } from '../../stream'
import { extractAvailableToolCalls, extractPosthogParams, getModelParams, type MonitoringParams } from '../../utils'
import { captureAiGeneration } from '../capture'
import { captureAiGenerationAfterSuccess } from '../telemetry'
import type { RequestOptions } from '../types'
import type { OpenAIHandlerContext } from './context'

type TranscriptionCreateParams = OpenAI.Audio.Transcriptions.TranscriptionCreateParams
type TranscriptionCreateResponse = OpenAI.Audio.Transcriptions.TranscriptionCreateResponse
type TranscriptionStreamEvent = OpenAI.Audio.Transcriptions.TranscriptionStreamEvent

export function transcriptionsCreate(context: OpenAIHandlerContext): Handler {
  return typedHandler(
    (
      original: (
        body: TranscriptionCreateParams,
        options?: RequestOptions
      ) => APIPromise<TranscriptionCreateResponse | string | Stream<TranscriptionStreamEvent>>,
      target: object,
      [body, options]: [TranscriptionCreateParams & MonitoringParams, RequestOptions?]
    ): APIPromise<TranscriptionCreateResponse | string | Stream<TranscriptionStreamEvent>> => {
      const { providerParams: openAIParams, posthogParams } = extractPosthogParams<TranscriptionCreateParams>(body)
      const startTime = Date.now()

      const parentPromise = original.apply(target, [openAIParams, options])

      if (openAIParams.stream) {
        const wrappedPromise = parentPromise.then((value) => {
          if (typeof value === 'object' && Symbol.asyncIterator in value) {
            const source = value as Stream<TranscriptionStreamEvent>
            const [stream1, stream2] = monitoredStreamTee<TranscriptionStreamEvent, Stream<TranscriptionStreamEvent>>(
              source,
              sdkStreamFactory<TranscriptionStreamEvent, Stream<TranscriptionStreamEvent>>(source)
            )
            ;(async () => {
              let usage: {
                inputTokens?: number
                outputTokens?: number
                rawUsage?: unknown
              } = {}
              try {
                let finalContent: string = ''
                let firstTokenTime: number | undefined

                const doneEvent: OpenAI.Audio.Transcriptions.TranscriptionTextDoneEvent['type'] = 'transcript.text.done'
                for await (const chunk of stream1) {
                  if (firstTokenTime === undefined && chunk.type === 'transcript.text.delta') {
                    firstTokenTime = Date.now()
                  }

                  if (chunk.type === doneEvent && 'text' in chunk && chunk.text && chunk.text.length > 0) {
                    finalContent = chunk.text
                  }
                  if ('usage' in chunk && chunk.usage) {
                    usage = {
                      inputTokens: chunk.usage?.type === 'tokens' ? (chunk.usage.input_tokens ?? 0) : 0,
                      outputTokens: chunk.usage?.type === 'tokens' ? (chunk.usage.output_tokens ?? 0) : 0,
                      rawUsage: chunk.usage,
                    }
                  }
                }

                const latency = (Date.now() - startTime) / 1000
                const timeToFirstToken = firstTokenTime !== undefined ? (firstTokenTime - startTime) / 1000 : undefined
                const availableTools = extractAvailableToolCalls('openai', openAIParams)
                await captureAiGeneration(context.posthog, {
                  ...posthogParams,
                  model: openAIParams.model,
                  provider: context.provider,
                  input: openAIParams.prompt,
                  output: sanitizeOpenAIResponse(finalContent, context.posthog),
                  latency,
                  timeToFirstToken,
                  baseURL: context.baseURL(),
                  modelParameters: getModelParams(body),
                  httpStatus: 200,
                  usage,
                  tools: availableTools,
                })
              } catch (error: unknown) {
                await captureAiGeneration(context.posthog, {
                  ...posthogParams,
                  model: openAIParams.model,
                  provider: context.provider,
                  input: openAIParams.prompt,
                  output: [],
                  latency: (Date.now() - startTime) / 1000,
                  baseURL: context.baseURL(),
                  modelParameters: getModelParams(body),
                  usage,
                  error,
                })
                throw error
              }
            })().catch(() => {
              // Swallow: analytics must never crash the host process. The caller
              // already receives this error via their own tee of the stream.
            })

            return stream2
          }
          return value
        })

        return preserveProviderPromise(parentPromise as APIPromise<Stream<TranscriptionStreamEvent>>, wrappedPromise)
      } else {
        const wrappedPromise = parentPromise.then(
          async (result) => {
            if (result && typeof result === 'object' && 'text' in result) {
              const latency = (Date.now() - startTime) / 1000
              await captureAiGenerationAfterSuccess(context.posthog, {
                ...posthogParams,
                model: openAIParams.model,
                provider: context.provider,
                input: openAIParams.prompt,
                output: sanitizeOpenAIResponse(result.text, context.posthog),
                latency,
                baseURL: context.baseURL(),
                modelParameters: getModelParams(body),
                httpStatus: 200,
                usage: {
                  inputTokens: result.usage?.type === 'tokens' ? (result.usage.input_tokens ?? 0) : 0,
                  outputTokens: result.usage?.type === 'tokens' ? (result.usage.output_tokens ?? 0) : 0,
                  rawUsage: result.usage,
                },
              })
            }
            return result
          },
          async (error: unknown) => {
            await captureAiGeneration(context.posthog, {
              ...posthogParams,
              model: openAIParams.model,
              provider: context.provider,
              input: openAIParams.prompt,
              output: [],
              latency: (Date.now() - startTime) / 1000,
              baseURL: context.baseURL(),
              modelParameters: getModelParams(body),
              usage: {},
              error,
            })
            throw error
          }
        )

        return preserveProviderPromise(parentPromise as APIPromise<TranscriptionCreateResponse>, wrappedPromise)
      }
    }
  )
}
