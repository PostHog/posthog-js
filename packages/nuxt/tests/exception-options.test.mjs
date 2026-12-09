import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { PostHog, enrichCurrentSpan } from 'posthog-node'

const require = createRequire(import.meta.url)

function loadRuntime(name, dependencies) {
  const source = readFileSync(new URL(`../src/runtime/${name}.ts`, import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  new Function('exports', 'require', compiled)(exports, (name) => dependencies[name] ?? require(name))
  return exports
}

const clientState = loadRuntime('server-client', {})
const server = loadRuntime('server', { './server-client': clientState })
const { setupPostHogNitroPlugin } = loadRuntime('nitro-plugin', {
  'posthog-node': { PostHog, enrichCurrentSpan },
  '@posthog/core/vendor/uuidv7': { uuidv7: () => 'anonymous-id' },
  './server-client': clientState,
})

const bodies = []
let onError
setupPostHogNitroPlugin({
  useRuntimeConfig: () => ({
    public: { posthog: { publicKey: 'phc_test', host: 'https://example.com' } },
    posthogServerConfig: {
      enableExceptionAutocapture: true,
      disableCompression: true,
      fetch: async (_url, options) => {
        bodies.push(JSON.parse(options.body))
        return new Response('{"results":{}}', { status: 200 })
      },
    },
  }),
  onError: (handler) => {
    onError = handler
  },
  onClose: () => {},
})

const client = server.getPostHogServerClient()
await client.registerOptions({ process_person_profile: true })
await onError(new Error('server failure'), { path: '/api/test', method: 'POST' })
await client.shutdown()

const exception = bodies.flatMap((body) => body.batch).find((event) => event.event === '$exception')
assert.ok(exception, 'the $exception event was sent')
assert.equal(exception.distinct_id, 'anonymous-id')
assert.equal(exception.options.process_person_profile, false)
console.log('ok exception-options.test.mjs')
