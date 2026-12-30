import type OpenAI from 'openai'
import type { APIPromise } from 'openai'
import type { Stream } from 'openai/streaming'
import { typedHandler, type Handler } from '../../instrument'
import { preserveProviderPromise } from '../../providerPromise'
import { monitoredStreamTee, sdkStreamFactory } from '../../stream'
import { extractPosthogParams, formatResponseOpenAI, type MonitoringParams } from '../../utils'
import { captureAiGeneration } from '../capture'
import { OpenAIChatStreamAccumulator } from '../stream-accumulators'
import {
  buildChatErrorOptions,
  buildChatSuccessOptions,
  buildChatUsage,
  captureAiGenerationAfterSuccess,
} from '../telemetry'
import type { RequestOptions } from '../types'
import { extractRequestId } from '../utils'
import type { OpenAIHandlerContext } from './context'

type ChatCompletion = OpenAI.ChatCompletion
type ChatCompletionChunk = OpenAI.ChatCompletionChunk
type ChatCompletionCreateParamsBase = OpenAI.Chat.Completions.ChatCompletionCreateParams

export function chatCompletionsCreate(context: OpenAIHandlerContext): Handler {
  return typedHandler(
    (
      original: (
        body: ChatCompletionCreateParamsBase,
        options?: RequestOptions
      ) => APIPromise<ChatCompletion | Stream<ChatCompletionChunk>>,
      target: object,
      [body, options]: [ChatCompletionCreateParamsBase & MonitoringParams, RequestOptions?]
    ): APIPromise<ChatCompletion | Stream<ChatCompletionChunk>> => {
      const { providerParams: openAIParams, posthogParams } = extractPosthogParams(body)
      const startTime = Date.now()

      const parentPromise = original.apply(target, [openAIParams, options])

      if (openAIParams.stream) {
        const wrappedPromise = parentPromise.then((value) => {
          if (Symbol.asyncIterator in value) {
            const source = value as Stream<ChatCompletionChunk>
            const [stream1, stream2] = monitoredStreamTee<ChatCompletionChunk, Stream<ChatCompletionChunk>>(
              source,
              sdkStreamFactory<ChatCompletionChunk, Stream<ChatCompletionChunk>>(source)
            )
            ;(async () => {
              const accumulator = new OpenAIChatStreamAccumulator()
              try {
                for await (const chunk of stream1) {
                  accumulator.consume(chunk)
                }
                const accumulated = accumulator.result()
                await captureAiGeneration(
                  context.posthog,
                  buildChatSuccessOptions(
                    {
                      client: context.posthog,
                      provider: context.provider,
                      baseURL: context.baseURL(),
                      params: openAIParams,
                      monitoring: posthogParams,
                      modelParametersSource: body,
                    },
                    {
                      ...accumulated,
                      latency: (Date.now() - startTime) / 1000,
                      timeToFirstToken:
                        accumulated.firstTokenTime === undefined
                          ? undefined
                          : (accumulated.firstTokenTime - startTime) / 1000,
                    }
                  )
                )
              } catch (error: unknown) {
                const accumulated = accumulator.result()
                await captureAiGeneration(
                  context.posthog,
                  buildChatErrorOptions(
                    {
                      client: context.posthog,
                      provider: context.provider,
                      baseURL: context.baseURL(),
                      params: openAIParams,
                      monitoring: posthogParams,
                      modelParametersSource: body,
                    },
                    error,
                    {
                      completionId: accumulated.completionId,
                      systemFingerprint: accumulated.systemFingerprint,
                      usage: accumulated.usage,
                      latency: (Date.now() - startTime) / 1000,
                    }
                  )
                )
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

        const capturedPromise = wrappedPromise.catch(async (error: unknown) => {
          await captureAiGeneration(
            context.posthog,
            buildChatErrorOptions(
              {
                client: context.posthog,
                provider: context.provider,
                baseURL: context.baseURL(),
                params: openAIParams,
                monitoring: posthogParams,
                modelParametersSource: body,
              },
              error,
              { latency: (Date.now() - startTime) / 1000 }
            )
          )
          throw error
        })

        return preserveProviderPromise(parentPromise, capturedPromise)
      } else {
        const wrappedPromise = parentPromise.then(
          async (result) => {
            if ('choices' in result) {
              await captureAiGenerationAfterSuccess(
                context.posthog,
                buildChatSuccessOptions(
                  {
                    client: context.posthog,
                    provider: context.provider,
                    baseURL: context.baseURL(),
                    params: openAIParams,
                    monitoring: posthogParams,
                    modelParametersSource: body,
                  },
                  {
                    output: formatResponseOpenAI(result),
                    model: result.model,
                    serviceTier: result.service_tier ?? undefined,
                    latency: (Date.now() - startTime) / 1000,
                    usage: buildChatUsage(result.usage, result),
                    stopReason: result.choices[0]?.finish_reason ?? undefined,
                    completionId: result.id,
                    systemFingerprint: result.system_fingerprint,
                    requestId: extractRequestId(result),
                  }
                )
              )
            }
            return result
          },
          async (error: unknown) => {
            await captureAiGeneration(
              context.posthog,
              buildChatErrorOptions(
                {
                  client: context.posthog,
                  provider: context.provider,
                  baseURL: context.baseURL(),
                  params: openAIParams,
                  monitoring: posthogParams,
                  modelParametersSource: body,
                },
                error,
                { latency: (Date.now() - startTime) / 1000 }
              )
            )
            throw error
          }
        )

        return preserveProviderPromise(parentPromise, wrappedPromise)
      }
    }
  )
}
