import type OpenAI from 'openai'
import type { APIPromise } from 'openai'
import { typedHandler, type Handler } from '../../instrument'
import { preserveProviderPromise } from '../../providerPromise'
import { extractPosthogParams, type MonitoringParams } from '../../utils'
import { captureAiGeneration } from '../capture'
import { buildEmbeddingErrorOptions, buildEmbeddingSuccessOptions } from '../telemetry'
import type { RequestOptions } from '../types'
import type { Base64EmbeddingResponse } from '../utils'
import type { OpenAIHandlerContext } from './context'

type CreateEmbeddingResponse = OpenAI.CreateEmbeddingResponse
type EmbeddingCreateParams = OpenAI.EmbeddingCreateParams

export function embeddingsCreate(context: OpenAIHandlerContext): Handler {
  return typedHandler(
    (
      original: (
        body: EmbeddingCreateParams,
        options?: RequestOptions
      ) => APIPromise<CreateEmbeddingResponse | Base64EmbeddingResponse>,
      target: object,
      [body, options]: [EmbeddingCreateParams & MonitoringParams, RequestOptions?]
    ): APIPromise<CreateEmbeddingResponse | Base64EmbeddingResponse> => {
      const { providerParams: openAIParams, posthogParams } = extractPosthogParams(body)
      const startTime = Date.now()

      const parentPromise = original.apply(target, [openAIParams, options])

      const wrappedPromise = parentPromise.then(
        async (result) => {
          await captureAiGeneration(
            context.posthog,
            buildEmbeddingSuccessOptions(
              {
                client: context.posthog,
                provider: context.provider,
                baseURL: context.baseURL(),
                params: openAIParams,
                monitoring: posthogParams,
                modelParametersSource: body,
              },
              result.usage,
              (Date.now() - startTime) / 1000
            )
          )
          return result
        },
        async (error: unknown) => {
          await captureAiGeneration(
            context.posthog,
            buildEmbeddingErrorOptions(
              {
                client: context.posthog,
                provider: context.provider,
                baseURL: context.baseURL(),
                params: openAIParams,
                monitoring: posthogParams,
                modelParametersSource: body,
              },
              error,
              (Date.now() - startTime) / 1000
            )
          )
          throw error
        }
      )

      return preserveProviderPromise(parentPromise, wrappedPromise)
    }
  )
}
