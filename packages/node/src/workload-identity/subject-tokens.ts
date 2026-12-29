import type { SubjectTokenSource } from './types'

const GCP_IDENTITY_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience='
const GCP_TIMEOUT_MS = 10_000
const GCP_FAILURE =
  'the Google Cloud metadata server could not issue an identity token, which usually means the code is not ' +
  'running on Google Cloud or the workload has no service account attached'

/** A built-in token source failed. Unlike an error from the caller's own source, its message is safe to report. */
export class SubjectTokenUnavailableError extends Error {}

/**
 * Loads a Node.js built-in at call time, so the edge entrypoint, which exports the sources too, has no static
 * import of a module its runtime may lack.
 */
function nodeBuiltin<T>(id: string, source: string): T {
  const runtime = globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }
  const builtin = runtime.process?.getBuiltinModule?.(id)
  if (!builtin) {
    throw new SubjectTokenUnavailableError(`${source} needs ${id}, which this runtime does not have`)
  }
  return builtin as T
}

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | undefined)?.code
  return typeof code === 'string' ? code : undefined
}

/**
 * A token source that reads the platform's OIDC token from the file at `path`, for `workloadIdentity`.
 *
 * It reads the file on every exchange and trims surrounding whitespace, so a token the platform rotates in place is
 * always current. It ignores the audience, because the platform writes the token with the audience set in the
 * deployment, such as a Kubernetes projected volume's `audience`.
 *
 * @example
 * ```ts
 * import { PostHog, fileSubjectToken } from 'posthog-node'
 *
 * const client = new PostHog('phc_...', {
 *   host: 'https://us.i.posthog.com',
 *   workloadIdentity: {
 *     projectId: 12345,
 *     subjectToken: fileSubjectToken('/var/run/secrets/posthog/token'),
 *   },
 * })
 * ```
 *
 * @param path - The token file, such as `/var/run/secrets/posthog/token`
 */
export function fileSubjectToken(path: string): SubjectTokenSource {
  return async () => {
    const fs = nodeBuiltin<typeof import('node:fs/promises')>('node:fs/promises', 'fileSubjectToken')
    let token: string
    try {
      token = (await fs.readFile(path, 'utf8')).trim()
    } catch (error) {
      throw new SubjectTokenUnavailableError(
        errorCode(error) === 'ENOENT'
          ? `subject token file ${path} does not exist; the token volume may not be mounted, or the path may be wrong`
          : `could not read subject token file ${path}: ${error instanceof Error ? error.message : 'unknown error'}`
      )
    }
    if (!token) {
      throw new SubjectTokenUnavailableError(
        `subject token file ${path} is empty; the platform has not written a token there`
      )
    }
    return token
  }
}

/**
 * A token source that gets an identity token for the workload's default service account from the Google Cloud
 * metadata server, for `workloadIdentity`. It works on Compute Engine, Cloud Run, Cloud Functions and GKE.
 *
 * @example
 * ```ts
 * import { PostHog, gcpSubjectToken } from 'posthog-node'
 *
 * const client = new PostHog('phc_...', {
 *   host: 'https://us.i.posthog.com',
 *   workloadIdentity: { projectId: 12345, subjectToken: gcpSubjectToken() },
 * })
 * ```
 */
export function gcpSubjectToken(): SubjectTokenSource {
  return async (audience, signal) => {
    const http = nodeBuiltin<typeof import('node:http')>('node:http', 'gcpSubjectToken')
    let reply: { status: number; body: string }
    try {
      reply = await getMetadata(http, GCP_IDENTITY_URL + encodeURIComponent(audience), signal)
    } catch (error) {
      throw new SubjectTokenUnavailableError(`${GCP_FAILURE}: ${errorCode(error) ?? 'the request failed'}`)
    }
    if (reply.status < 200 || reply.status > 299) {
      throw new SubjectTokenUnavailableError(`${GCP_FAILURE} (HTTP ${reply.status})`)
    }
    const token = reply.body.trim()
    if (!token) {
      throw new SubjectTokenUnavailableError(`${GCP_FAILURE}: the response was empty`)
    }
    return token
  }
}

/**
 * `node:http` rather than `fetch`: the metadata server is reachable only directly, and an agent of its own ignores
 * the proxies that the environment or a global dispatcher sets. It doesn't follow redirects either, so the
 * `Metadata-Flavor` header never reaches another host.
 */
function getMetadata(
  http: typeof import('node:http'),
  url: string,
  signal?: AbortSignal
): Promise<{ status: number; body: string }> {
  const timeout = AbortSignal.timeout(GCP_TIMEOUT_MS)
  return new Promise((resolve, reject) => {
    const options = {
      agent: new http.Agent(),
      headers: { 'Metadata-Flavor': 'Google' },
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    }
    const request = http.get(url, options, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => (body += chunk))
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }))
      response.on('error', reject)
    })
    request.on('error', reject)
  })
}
