import type OpenAI from 'openai'
import type { APIPromise } from 'openai'
import type { Stream } from 'openai/streaming'
import type { ParsedResponse, ResponseRetrieveParamsBase } from 'openai/resources/responses/responses'
import type { ResponseCreateParamsWithTools } from 'openai/lib/ResponsesParser'
import { typedHandler, type InterceptorTable } from '../../instrument'
import { preserveProviderPromise } from '../../providerPromise'
import { monitoredStreamTee, sdkStreamFactory } from '../../stream'
import {
  extractPosthogParams,
  formatResponseOpenAI,
  type MonitoringEventPropertiesWithDefaults,
  type MonitoringParams,
} from '../../utils'
import {
  BackgroundResponseTracker,
  isPendingBackgroundResponse,
  wrapBackgroundResponseStream,
} from '../background-responses'
import { captureAiGeneration } from '../capture'
import { OpenAIResponsesStreamAccumulator } from '../stream-accumulators'
import {
  buildBackgroundResponseOptions,
  buildResponsesErrorOptions,
  buildResponsesSuccessOptions,
  captureAiGenerationAfterSuccess,
} from '../telemetry'
import type { RequestOptions } from '../types'
import { isTerminalResponse } from '../utils'
import type { OpenAIHandlerContext } from './context'

type Response = OpenAI.Responses.Response
type ResponseStreamEvent = OpenAI.Responses.ResponseStreamEvent
type ResponsesCreateParamsBase = OpenAI.Responses.ResponseCreateParams

interface BackgroundResponseState {
  openAIParams: ResponsesCreateParamsBase
  posthogParams: MonitoringEventPropertiesWithDefaults
}

// The SDK's `parse` calls `this._client.responses.create` before it returns. On a deprecated client class that create
// is instrumented too, so it passes through while a parse is starting, or the parse would capture twice. Global rather
// than module level, so a parse through a second wrap of that client is covered as well, even from the other build.
// Every `@posthog/ai` copy in the process reads it, other versions included, so changing its meaning means renaming it.
// Exists for src/openai/legacy.ts; remove with it.
const PARSE_STARTING = Symbol.for('@posthog/ai.responsesParseStarting')

function isParseStarting(): boolean {
  return Reflect.get(globalThis, PARSE_STARTING) === true
}

function setParseStarting(starting: boolean): void {
  Reflect.set(globalThis, PARSE_STARTING, starting)
}

export function responsesHandlers(
  context: OpenAIHandlerContext
): Pick<InterceptorTable, 'responses.create' | 'responses.retrieve' | 'responses.cancel' | 'responses.parse'> {
  const backgroundResponses = new BackgroundResponseTracker<BackgroundResponseState>()

  const captureBackgroundResponse = async (result: Response, state: BackgroundResponseState): Promise<void> => {
    const { openAIParams, posthogParams } = state
    await captureAiGenerationAfterSuccess(
      context.posthog,
      buildBackgroundResponseOptions(
        {
          client: context.posthog,
          provider: context.provider,
          baseURL: context.baseURL(),
          params: openAIParams,
          monitoring: posthogParams,
          modelParametersSource: openAIParams,
        },
        result
      )
    )
  }

  const create = typedHandler(
    (
      original: (
        body: ResponsesCreateParamsBase,
        options?: RequestOptions
      ) => APIPromise<Response | Stream<ResponseStreamEvent>>,
      target: object,
      [body, options]: [ResponsesCreateParamsBase & MonitoringParams, RequestOptions?]
    ): APIPromise<Response | Stream<ResponseStreamEvent>> => {
      const { providerParams: openAIParams, posthogParams } = extractPosthogParams(body)
      if (isParseStarting()) {
        return original.apply(target, [openAIParams, options])
      }
      const startTime = Date.now()

      const parentPromise = original.apply(target, [openAIParams, options])

      if (openAIParams.stream) {
        const wrappedPromise = parentPromise.then((value) => {
          if (Symbol.asyncIterator in value) {
            const source = value as Stream<ResponseStreamEvent>
            const [stream1, stream2] = monitoredStreamTee<ResponseStreamEvent, Stream<ResponseStreamEvent>>(
              source,
              sdkStreamFactory<ResponseStreamEvent, Stream<ResponseStreamEvent>>(source)
            )
            ;(async () => {
              const accumulator = new OpenAIResponsesStreamAccumulator()
              try {
                for await (const chunk of stream1) {
                  accumulator.consume(chunk)
                  if (
                    openAIParams.background === true &&
                    'response' in chunk &&
                    chunk.response &&
                    !backgroundResponses.get(chunk.response.id)
                  ) {
                    backgroundResponses.set(chunk.response.id, { openAIParams, posthogParams })
                  }
                }

                const accumulated = accumulator.result()
                if (openAIParams.background === true) {
                  if (accumulated.terminalResponse) {
                    const state = backgroundResponses.take(accumulated.terminalResponse.id)
                    if (state) {
                      await captureBackgroundResponse(accumulated.terminalResponse, state).catch(() => undefined)
                    }
                  }
                  return
                }

                const response: Parameters<typeof buildResponsesSuccessOptions>[1]['response'] =
                  accumulated.terminalResponse ?? {
                    id: accumulated.completionId ?? '',
                    model: accumulated.model ?? openAIParams.model,
                    service_tier: accumulated.serviceTier,
                  }
                await captureAiGeneration(
                  context.posthog,
                  buildResponsesSuccessOptions(
                    {
                      client: context.posthog,
                      provider: context.provider,
                      baseURL: context.baseURL(),
                      params: openAIParams,
                      monitoring: posthogParams,
                      modelParametersSource: body,
                    },
                    {
                      response,
                      output: accumulated.output,
                      latency: (Date.now() - startTime) / 1000,
                      timeToFirstToken:
                        accumulated.firstTokenTime === undefined
                          ? undefined
                          : (accumulated.firstTokenTime - startTime) / 1000,
                      usage: accumulated.usage,
                      includeTools: true,
                    }
                  )
                )
              } catch (error: unknown) {
                const accumulated = accumulator.result()
                if (
                  openAIParams.background === true &&
                  accumulated.completionId &&
                  backgroundResponses.get(accumulated.completionId)
                ) {
                  throw error
                }

                await captureAiGeneration(
                  context.posthog,
                  buildResponsesErrorOptions(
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
            buildResponsesErrorOptions(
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
            if ('output' in result) {
              if (isPendingBackgroundResponse(openAIParams, result)) {
                backgroundResponses.set(result.id, { openAIParams, posthogParams })
                return result
              }

              await captureAiGenerationAfterSuccess(
                context.posthog,
                buildResponsesSuccessOptions(
                  {
                    client: context.posthog,
                    provider: context.provider,
                    baseURL: context.baseURL(),
                    params: openAIParams,
                    monitoring: posthogParams,
                    modelParametersSource: body,
                  },
                  {
                    response: result,
                    output: formatResponseOpenAI({ output: result.output }),
                    latency: (Date.now() - startTime) / 1000,
                    includeTools: true,
                    includeRequestId: true,
                  }
                )
              )
            }
            return result
          },
          async (error: unknown) => {
            await captureAiGeneration(
              context.posthog,
              buildResponsesErrorOptions(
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

  const retrieve = typedHandler(
    (
      original: (
        responseID: string,
        query?: ResponseRetrieveParamsBase,
        options?: RequestOptions
      ) => APIPromise<Response | Stream<ResponseStreamEvent>>,
      target: object,
      [responseID, query = {}, options]: [string, ResponseRetrieveParamsBase?, RequestOptions?]
    ): APIPromise<Response | Stream<ResponseStreamEvent>> => {
      const parentPromise = original.apply(target, [responseID, query, options])

      // Preserve the upstream promise and stream unchanged for responses that
      // were not created through this client.
      if (!backgroundResponses.get(responseID)) {
        return parentPromise
      }

      if (query.stream) {
        return parentPromise._thenUnwrap((result) => {
          if ('controller' in result) {
            return wrapBackgroundResponseStream(result, responseID, backgroundResponses, (response, state) =>
              captureBackgroundResponse(response, state)
            )
          }
          return result
        })
      }

      return parentPromise._thenUnwrap(async (result) => {
        if (!('output' in result) || !isTerminalResponse(result)) {
          return result
        }

        // Removing the context before capture makes concurrent or repeated
        // terminal polls idempotent.
        const state = backgroundResponses.take(responseID)
        if (state) {
          await captureBackgroundResponse(result, state).catch(() => undefined)
        }
        return result
      }) as unknown as APIPromise<Response>
    }
  )

  const cancel = typedHandler(
    (
      original: (responseID: string, options?: RequestOptions) => APIPromise<Response>,
      target: object,
      [responseID, options]: [string, RequestOptions?]
    ): APIPromise<Response> => {
      const parentPromise = original.apply(target, [responseID, options])

      // Avoid wrapping calls that do not belong to a background response created
      // through this client, preserving the upstream APIPromise unchanged.
      if (!backgroundResponses.get(responseID)) {
        return parentPromise
      }

      return parentPromise._thenUnwrap(async (result) => {
        if (!isTerminalResponse(result)) {
          return result
        }

        const state = backgroundResponses.take(responseID)
        if (state) {
          await captureBackgroundResponse(result, state).catch(() => undefined)
        }
        return result
      }) as unknown as APIPromise<Response>
    }
  )

  const parse = typedHandler(
    (
      original: (body: ResponseCreateParamsWithTools, options?: RequestOptions) => APIPromise<ParsedResponse<unknown>>,
      target: object,
      [body, options]: [ResponseCreateParamsWithTools & MonitoringParams, RequestOptions?]
    ): APIPromise<ParsedResponse<unknown>> => {
      const { providerParams: openAIParams, posthogParams } = extractPosthogParams(body)
      const startTime = Date.now()

      const wasParseStarting = isParseStarting()
      setParseStarting(true)
      let parentPromise: APIPromise<ParsedResponse<unknown>>
      try {
        parentPromise = original.apply(target, [openAIParams, options])
      } finally {
        setParseStarting(wasParseStarting)
      }

      const wrappedPromise = parentPromise.then(
        async (result) => {
          if (isPendingBackgroundResponse(openAIParams, result)) {
            backgroundResponses.set(result.id, { openAIParams, posthogParams })
            return result
          }

          await captureAiGeneration(
            context.posthog,
            buildResponsesSuccessOptions(
              {
                client: context.posthog,
                provider: context.provider,
                baseURL: context.baseURL(),
                params: openAIParams,
                monitoring: posthogParams,
                modelParametersSource: body,
              },
              {
                response: result,
                output: result.output,
                latency: (Date.now() - startTime) / 1000,
                includeRequestId: true,
              }
            )
          )
          return result
        },
        async (error: unknown) => {
          await captureAiGeneration(
            context.posthog,
            buildResponsesErrorOptions(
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
  )

  return {
    'responses.create': create,
    'responses.retrieve': retrieve,
    'responses.cancel': cancel,
    'responses.parse': parse,
  }
}
