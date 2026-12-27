// Regression test for PostHog/posthog-js#3005 — Nuxt module used to fail
// sourcemap upload when `ssr: false` because the `close` hook injected against
// nitro's reported `serverDir` even when no server bundle was produced
// (e.g. `nuxt generate`), causing the CLI to exit 1.
// The branch now follows the directory on disk, because a `ssr: false` SPA still
// gets a Nitro server bundle: its chunks must be injected before they are uploaded,
// and only injected directories may be uploaded.
// Also covers PostHog/posthog-js#4275: public sourcemaps must be uploaded and
// deleted before Nitro generates its public-asset manifest.
//
// Portability: avoids `import('../src/module.ts')` so the test doesn't depend
// on Node's TypeScript type stripping. Instead reads module.ts
// as text and rewrites the TS-specific bits into a runnable function, the
// same approach used by vue-plugin.test.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import {
  buildHogEnv,
  hogMissingCredentials,
  MISSING_CREDENTIALS_WARNING,
  sourcemapFailureMessage,
  undeletedSourcemapsMessage,
} from '@posthog/plugin-utils'

// Normalize CRLF → LF so the single-line and end-of-line regexes below work
// identically on Windows and POSIX checkouts.
const source = readFileSync(new URL('../src/module.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

const executableSource = source
  // Strip every static import — all type-only or replaced by injected stubs below.
  .replace(/^import [^'"]*'[^']+'$/gm, '')
  // Strip `declare module '...' { ... }` augmentation blocks (type-only).
  .replace(/^declare module [^{]*\{[\s\S]+?^\}\n/gm, '')
  // Strip `interface Foo { ... }` and `export interface Foo { ... }` blocks.
  .replace(/^(?:export )?interface \w+ \{[\s\S]+?^\}\n/gm, '')
  // Strip `type X = ...` and `export type X = ...` single-line aliases.
  .replace(/^(?:export )?type \w+ = .*\n/gm, '')
  // Strip the generic on defineNuxtModule.
  .replace('defineNuxtModule<ModuleOptions>', 'defineNuxtModule')
  // Strip the specific TS annotations actually used in module.ts.
  .replace(/value\?: unknown/g, 'value')
  .replace('(nitro: Nitro)', '(nitro)')
  .replace('(nitroConfig: NitroConfig)', '(nitroConfig)')
  .replace(/\(directory: string, sourcemapsConfig: SourcemapsConfig\)/g, '(directory, sourcemapsConfig)')
  .replace(/\(sourcemapsConfig: SourcemapsConfig\)/g, '(sourcemapsConfig)')
  .replace(/\(args: string\[\]\)/g, '(args)')
  .replace(/\(directory: string\)/g, '(directory)')
  .replace('(value: unknown, path: string): UnsupportedOption[]', '(value, path)')
  .replace('const problems: string[] = []', 'const problems = []')
  .replace(/(let \w*[sS]ourcemapsError): unknown/g, '$1')
  .replace('(event: { name: string })', '(event)')
  .replace('(context: string, error: unknown)', '(context, error)')
  .replace(/\): string \{/g, ') {')
  .replace(/\): boolean \{/g, ') {')
  .replace(/let (outputDir|publicDir|serverDir): string \| undefined/g, 'let $1')
  .replace('let cliEnv: NodeJS.ProcessEnv | undefined', 'let cliEnv')
  .replace(/const processOptions: string\[\] = /g, 'const processOptions = ')
  // `import.meta.url` is not available inside `new Function`; the value is
  // only fed to stubbed createResolver/fileURLToPath which ignore it.
  .replace(/import\.meta\.url/g, "'file:///fake/module.ts'")
  // Turn the module's `export default` into a value the wrapper returns.
  .replace('export default defineNuxtModule(', 'return defineNuxtModule(')

// Maps paired with an emitted file are deleted; an orphan map and node_modules are left alone.
const publicFiles = [
  '_nuxt/entry.js',
  '_nuxt/entry.js.map',
  '_nuxt/entry.css',
  '_nuxt/entry.css.map',
  'orphan.map',
  'node_modules/dep.js',
  'node_modules/dep.js.map',
]

// `true` fails every attempt with exit 1, 'once' only the first, 'needs-person' every attempt with
// exit 3 (hog without credentials), and an array gives each attempt's exit code, 0 succeeding.
function failUpload(mode, attempt, message) {
  const exitCode = Array.isArray(mode)
    ? (mode[attempt] ?? 0)
    : mode === 'needs-person'
      ? 3
      : mode === 'once'
        ? Number(attempt === 0)
        : Number(Boolean(mode))
  if (exitCode !== 0) throw Object.assign(new Error(message), { exitCode })
}

function loadModule({
  files = publicFiles,
  failPublicUpload = false,
  failServerUpload = false,
  failDelete,
  nuxtVersion = '4.1.2',
  existingDirs = [],
  publicDir = '/build/.output/public',
  serverDir = '/build/.output/server',
  spawnCalls = [],
  env = {},
} = {}) {
  const deletedFiles = []
  const logs = { error: [], warn: [] }
  let publicUploadAttempts = 0
  const pluginCalls = []
  const serverPluginCalls = []
  const stubs = {
    defineNuxtModule: (config) => config,
    addPlugin: (plugin) => pluginCalls.push(plugin),
    addServerPlugin: (plugin) => serverPluginCalls.push(plugin),
    addImportsDir: () => {},
    createResolver: () => ({ resolve: (p) => p }),
    getNuxtVersion: () => nuxtVersion,
    buildHogEnv: (options) => buildHogEnv(options, env),
    resolveCliBinaryPath: (configured) => configured ?? '/fake/hog',
    hogStdio: () => 'inherit',
    // The real check, without the environment of whoever runs the test.
    hogMissingCredentials: (error, config) => hogMissingCredentials(error, config, {}),
    MISSING_CREDENTIALS_WARNING,
    sourcemapFailureMessage,
    undeletedSourcemapsMessage,
    spawnLocal: async (bin, args, { env }) => {
      spawnCalls.push({ bin, args: [...args], env })
      if (args.includes('upload') && args.includes(publicDir)) {
        failUpload(failPublicUpload, publicUploadAttempts++, 'public upload failed')
      }
      if (args.includes('upload') && args.includes(serverDir)) {
        failUpload(failServerUpload, 0, 'server upload failed')
      }
      return { code: 0 }
    },
    existsSync: (path) => existingDirs.includes(path),
    readdir: async (_directory, options) => (options?.recursive ? files : files.filter((file) => !file.includes('/'))),
    rm: async (path) => {
      if (path === failDelete) throw new Error('EACCES')
      await new Promise((resolve) => setTimeout(resolve, 5))
      deletedFiles.push(path)
    },
    sep: '/',
    fileURLToPath: (u) => u,
    dirname: (p) => p,
    console: { error: (...args) => logs.error.push(args), warn: (...args) => logs.warn.push(args) },
  }
  const factory = new Function(...Object.keys(stubs), executableSource)
  const mod = factory(...Object.values(stubs))
  return { mod, spawnCalls, deletedFiles, logs, pluginCalls, serverPluginCalls }
}

async function runRegistration({ nuxtVersion, compatibilityVersion, clientLoading }) {
  const { mod, pluginCalls, serverPluginCalls } = loadModule({ nuxtVersion })
  const nuxt = {
    options: {
      dev: true,
      future: { compatibilityVersion },
      runtimeConfig: { public: {} },
    },
    hook() {},
  }

  await mod.setup(
    {
      host: 'https://us.i.posthog.com',
      publicKey: 'phc_test',
      clientLoading,
      clientConfig: {},
      serverConfig: {},
    },
    nuxt
  )

  return { pluginCalls, serverPluginCalls }
}

for (const { nuxtVersion, compatibilityVersion, expectedServerPlugin } of [
  { nuxtVersion: '3.7.0', expectedServerPlugin: './runtime/nitro-plugin-v2' },
  { nuxtVersion: '4.1.2', expectedServerPlugin: './runtime/nitro-plugin-v2' },
  { nuxtVersion: '4.1.2', compatibilityVersion: 5, expectedServerPlugin: './runtime/nitro-plugin-v2' },
  { nuxtVersion: '5.0.0-0', expectedServerPlugin: './runtime/nitro-plugin-v3' },
  { nuxtVersion: '5.0.0-29762631.396a4ae3', expectedServerPlugin: './runtime/nitro-plugin-v3' },
]) {
  const { pluginCalls, serverPluginCalls } = await runRegistration({ nuxtVersion, compatibilityVersion })
  assert.deepEqual(pluginCalls, [{ src: './runtime/vue-plugin', mode: 'client' }])
  assert.deepEqual(serverPluginCalls, [expectedServerPlugin])
}

for (const [clientLoading, expectedClientPlugin] of [
  ['eager', './runtime/vue-plugin'],
  ['lazy', './runtime/vue-plugin-lazy'],
]) {
  const { pluginCalls } = await runRegistration({ nuxtVersion: '4.1.2', clientLoading })
  assert.deepEqual(pluginCalls, [{ src: expectedClientPlugin, mode: 'client' }])
}

// `disabled` keeps the composables but registers neither SDK and uploads no sourcemaps.
{
  const spawnCalls = []
  const { mod, pluginCalls, serverPluginCalls } = loadModule({ spawnCalls })
  const hooks = []
  const nuxt = {
    options: { dev: false, runtimeConfig: { public: {} } },
    hook: (name) => hooks.push(name),
    hooks: { afterEach: () => hooks.push('afterEach') },
  }
  await mod.setup(
    {
      host: 'https://us.i.posthog.com',
      publicKey: 'phc_test',
      disabled: true,
      clientConfig: {},
      serverConfig: {},
      sourcemaps: { enabled: true, projectId: '123' },
    },
    nuxt
  )
  assert.deepEqual(pluginCalls, [{ src: './runtime/vue-plugin-disabled', mode: 'client' }])
  assert.deepEqual(serverPluginCalls, [])
  assert.deepEqual(hooks, [])
  assert.deepEqual(spawnCalls, [])
  assert.equal(nuxt.options.runtimeConfig.public.posthog, undefined)
}

function setupWithConfig({ clientConfig = {}, serverConfig = {}, prepare = false, dev = true, sourcemaps }) {
  const { mod } = loadModule()
  const nuxt = {
    options: { dev, _prepare: prepare, runtimeConfig: { public: {} } },
    hook() {},
    hooks: { afterEach() {} },
  }
  mod.setup({ host: 'https://us.i.posthog.com', publicKey: 'phc_test', clientConfig, serverConfig, sourcemaps }, nuxt)
  return nuxt.options.runtimeConfig
}

for (const { config, expectedPath } of [
  { config: { serverConfig: { before_send: () => null } }, expectedPath: 'posthogConfig.serverConfig.before_send' },
  { config: { serverConfig: { beforeSend: [() => null] } }, expectedPath: 'posthogConfig.serverConfig.beforeSend.0' },
  { config: { clientConfig: { before_send: () => null } }, expectedPath: 'posthogConfig.clientConfig.before_send' },
  {
    config: { clientConfig: { session_recording: { maskTextFn: (text) => text } } },
    expectedPath: 'posthogConfig.clientConfig.session_recording.maskTextFn',
  },
]) {
  assert.throws(
    () => setupWithConfig(config),
    (error) => error.message.includes(expectedPath),
    `a function at ${expectedPath} fails the module setup`
  )
}
assert.throws(
  () => setupWithConfig({ clientConfig: { loaded: () => {} }, serverConfig: { before_send: () => null } }),
  /posthogConfig\.clientConfig\.loaded, posthogConfig\.serverConfig\.before_send/
)
// `nuxt prepare` runs on install, where a config error must not fail the install.
assert.doesNotThrow(() => setupWithConfig({ serverConfig: { before_send: () => null }, prepare: true }))
const removedSourcemapsOption = { enabled: true, projectId: '123', envId: '123' }
assert.throws(
  () => setupWithConfig({ dev: false, sourcemaps: removedSourcemapsOption }),
  /sourcemaps\.envId was removed/
)
assert.doesNotThrow(() => setupWithConfig({ dev: false, prepare: true, sourcemaps: removedSourcemapsOption }))

class ServerPolicy {
  flushAt = 1
  before_send() {
    return null
  }
}
assert.throws(
  () => setupWithConfig({ serverConfig: new ServerPolicy() }),
  (error) => error.message.includes('posthogConfig.serverConfig') && error.message.includes('ServerPolicy'),
  'a class instance in serverConfig fails the module setup'
)
assert.throws(
  () => setupWithConfig({ clientConfig: { autocapture: { url_allowlist: [/x/] } } }),
  (error) =>
    error.message.includes('posthogConfig.clientConfig.autocapture.url_allowlist.0') &&
    error.message.includes('RegExp'),
  'a RegExp in clientConfig fails the module setup'
)
assert.throws(
  () => setupWithConfig({ clientConfig: { session_recording: { nested: { seen: new Map() } } } }),
  (error) => error.message.includes('posthogConfig.clientConfig.session_recording.nested.seen (Map)'),
  'a nested Map in clientConfig fails the module setup'
)
assert.throws(
  () => setupWithConfig({ serverConfig: { since: new Date(0) } }),
  (error) => error.message.includes('posthogConfig.serverConfig.since (Date)'),
  'a Date in serverConfig fails the module setup'
)
assert.throws(
  () =>
    setupWithConfig({
      serverConfig: {
        custom: new (class {
          x = 1
        })(),
      },
    }),
  (error) => error.message.includes('posthogConfig.serverConfig.custom (object)') && !error.message.includes('()'),
  'an anonymous class instance is labelled object'
)
assert.doesNotThrow(
  () => setupWithConfig({ clientConfig: vm.runInNewContext('({ capture_pageview: false })') }),
  'a plain object from another realm is accepted'
)
assert.throws(
  () => setupWithConfig({ clientConfig: { session_recording: { blockClass: /x/ } } }),
  (error) =>
    error.message.includes('posthogConfig.clientConfig.session_recording.blockClass (RegExp)') &&
    error.message.includes('autocapture.url_allowlist') &&
    error.message.includes('url_ignorelist') &&
    error.message.includes('Flags such as i are not kept'),
  'the non-plain message names where a string pattern works and that flags are lost'
)
assert.throws(
  () => setupWithConfig({ clientConfig: { nested: { child: Object.create({ x: 1 }) } } }),
  (error) => error.message.includes('posthogConfig.clientConfig.nested.child (Object)'),
  'an object inheriting from a plain object is rejected'
)
assert.throws(
  () =>
    setupWithConfig({
      clientConfig: { autocapture: { url_allowlist: [/x/] } },
      serverConfig: { before_send: () => null },
    }),
  (error) =>
    error.message.includes('posthogConfig.serverConfig.before_send cannot be a function') &&
    error.message.includes('posthogConfig.clientConfig.autocapture.url_allowlist.0 (RegExp)'),
  'a function and a RegExp are both reported'
)
assert.doesNotThrow(() => setupWithConfig({ clientConfig: { url_allowlist: [/x/] }, prepare: true }))
assert.doesNotThrow(() =>
  setupWithConfig({
    clientConfig: { a: { b: [1, 'two', null, { c: true }] }, bare: Object.assign(Object.create(null), { d: 1 }) },
    serverConfig: { list: [[1], []], empty: {} },
  })
)
assert.deepEqual(
  setupWithConfig({
    clientConfig: { capture_pageview: false, ui_host: null },
    serverConfig: { flushAt: 1, requestContext: true },
  }),
  {
    public: {
      posthog: { publicKey: 'phc_test', host: 'https://us.i.posthog.com', debug: undefined },
      posthogClientConfig: { capture_pageview: false, ui_host: null },
    },
    posthogServerConfig: { flushAt: 1, requestContext: true },
  }
)

async function runLifecycle({
  ssr,
  deleteAfterUpload,
  failPublicUpload = false,
  failServerUpload = false,
  failDelete,
  serverBundleOnDisk = true,
  outputDir = '/build/.output',
  publicDir = '/build/.output/public',
  serverDir = '/build/.output/server',
  sourcemaps = {},
  inheritedSourcemaps = {},
  files,
  spawnCalls,
  env,
}) {
  const {
    mod,
    spawnCalls: calls,
    deletedFiles,
    logs,
  } = loadModule({
    files,
    spawnCalls,
    failPublicUpload,
    failServerUpload,
    failDelete,
    publicDir,
    serverDir,
    existingDirs: serverBundleOnDisk ? [serverDir] : [],
    env,
  })
  const hooks = {}
  const afterEachHooks = []
  const nuxt = {
    options: {
      dev: false,
      ssr,
      sourcemap: {},
      runtimeConfig: { public: {} },
    },
    hook(name, cb) {
      ;(hooks[name] ||= []).push(cb)
    },
    hooks: { afterEach: (cb) => afterEachHooks.push(cb) },
  }

  await mod.setup(
    {
      host: 'https://us.i.posthog.com',
      publicKey: 'phc_test',
      debug: false,
      clientConfig: {},
      serverConfig: {},
      cliBinaryPath: '/fake/hog',
      sourcemaps: Object.assign(Object.create(inheritedSourcemaps), {
        enabled: true,
        personalApiKey: 'phx_test',
        projectId: '123',
        deleteAfterUpload,
        ...sourcemaps,
      }),
    },
    nuxt
  )

  // Nitro reports the same output dirs for every mode. Whether a server bundle exists
  // is decided by `serverBundleOnDisk`, the same way the module reads it from disk.
  for (const cb of hooks['nitro:init'] || []) {
    await cb({
      options: {
        output: {
          dir: outputDir,
          publicDir,
          serverDir,
        },
      },
    })
  }
  for (const cb of hooks['nitro:config'] || []) await cb({})
  for (const cb of hooks['build:before'] || []) await cb()
  for (const cb of hooks['nitro:build:public-assets'] || []) await cb()
  // Registered after the module, like Nitro's close forwarding. Like hookable, a throwing close
  // hook stops the hooks after it, and afterEach callbacks run once the whole chain settles.
  let laterCloseHookRan = false
  nuxt.hook('close', async () => {
    laterCloseHookRan = true
  })
  let closeError
  try {
    for (const cb of hooks['close'] || []) await cb()
  } catch (error) {
    closeError = error
  }
  try {
    for (const cb of afterEachHooks) cb({ name: 'close' })
  } catch (error) {
    closeError ??= error
  }

  return Object.assign(calls, { deletedFiles, logs, closeError, laterCloseHookRan })
}

function findCall(calls, op, directory) {
  return calls.find((c) => c.args[0] === 'error-tracking' && c.args[1] === op && c.args[2] === directory)
}

// A Nitro server bundle is injected and uploaded whenever it is on disk, in SSR mode
// and in SPA (`ssr: false`) mode alike. `nuxt generate` writes no server bundle, so
// nothing there is injected or uploaded.
const cases = [
  { name: 'spa with server bundle', ssr: false, serverBundleOnDisk: true, expectServer: true },
  { name: 'ssr', ssr: true, serverBundleOnDisk: true, expectServer: true },
  { name: 'static generate', ssr: false, serverBundleOnDisk: false, expectServer: false },
]

for (const { name, ssr, serverBundleOnDisk, expectServer } of cases) {
  const calls = await runLifecycle({ ssr, serverBundleOnDisk })
  const dump = JSON.stringify(calls.map((c) => c.args))
  const injectCall = findCall(calls, 'inject', '/build/.output/server')
  const serverUploadCall = findCall(calls, 'upload', '/build/.output/server')

  const publicUploadCall = findCall(calls, 'upload', '/build/.output/public')
  assert.ok(publicUploadCall, `${name}: expected early public sourcemap upload. Got: ${dump}`)
  assert.ok(publicUploadCall.args.includes('--delete-after'), `${name}: expected public sourcemap deletion`)
  assert.equal(
    calls.filter((c) => c.args.includes('upload') && c.args.includes('/build/.output/public')).length,
    1,
    `${name}: expected the public directory to be uploaded once. Got: ${dump}`
  )
  assert.equal(
    findCall(calls, 'upload', '/build/.output'),
    undefined,
    `${name}: expected no upload of the whole output directory, which holds uninjected chunks. Got: ${dump}`
  )

  if (expectServer) {
    assert.ok(injectCall, `${name}: expected server inject. Got: ${dump}`)
    assert.ok(serverUploadCall, `${name}: expected server upload. Got: ${dump}`)
    assert.ok(
      calls.indexOf(injectCall) < calls.indexOf(serverUploadCall),
      `${name}: expected the server chunks to be injected before they are uploaded. Got: ${dump}`
    )
    assert.ok(
      calls.indexOf(publicUploadCall) < calls.indexOf(injectCall),
      `${name}: expected the public upload before any server command. Got: ${dump}`
    )
  } else {
    assert.equal(injectCall, undefined, `${name}: expected no server inject. Got: ${dump}`)
    assert.equal(serverUploadCall, undefined, `${name}: expected no server upload. Got: ${dump}`)
  }
}

// Every command must carry the configured release, or the CLI derives a second release
// from the checkout directory name.
const releaseCalls = await runLifecycle({
  ssr: true,
  sourcemaps: { releaseName: 'my-app', releaseVersion: '1.2.3', build: 42 },
})
for (const call of releaseCalls) {
  const dump = JSON.stringify(call.args)
  assert.deepEqual(
    [
      call.args[call.args.indexOf('--release-name') + 1],
      call.args[call.args.indexOf('--release-version') + 1],
      call.args[call.args.indexOf('--build') + 1],
    ],
    ['my-app', '1.2.3', '42'],
    `expected the configured release on every CLI call. Got: ${dump}`
  )
}

// The removed sourcemap options must stop the build before any upload. Ignoring `envId` would
// upload to whatever project HOG_PROJECT_ID points at.
for (const [option, replacement] of [
  ['envId', 'projectId'],
  ['version', 'releaseVersion'],
  ['project', 'releaseName'],
]) {
  for (const [source, config] of [
    ['own', { sourcemaps: { [option]: 'old-value' } }],
    ['inherited', { inheritedSourcemaps: { [option]: 'old-value' } }],
  ]) {
    const spawnCalls = []
    let setupError
    try {
      await runLifecycle({ ssr: true, ...config, spawnCalls })
    } catch (error) {
      setupError = error
    }
    assert.match(
      String(setupError?.message),
      new RegExp(`sourcemaps\\.${option}.*sourcemaps\\.${replacement}`),
      `${source} ${option}: expected setup to fail and name the replacement`
    )
    assert.deepEqual(spawnCalls, [], `${source} ${option}: expected no hog runs`)
  }
}

// hog fails inject and upload on a directory with no sourcemaps, such as an API-only app's
// public directory, so the module skips those directories rather than failing the build.
const noMapCalls = await runLifecycle({ ssr: true, files: ['index.html', 'robots.txt'] })
assert.deepEqual(
  noMapCalls.map((c) => c.args),
  [],
  `no sourcemaps: expected no hog runs. Got: ${JSON.stringify(noMapCalls.map((c) => c.args))}`
)
assert.equal(noMapCalls.closeError, undefined, 'no sourcemaps: expected the build to pass')

const retainedMapCalls = await runLifecycle({ ssr: true, deleteAfterUpload: false })
const retainedMapDump = JSON.stringify(retainedMapCalls.map((c) => c.args))
const retainedPublicUpload = findCall(retainedMapCalls, 'upload', '/build/.output/public')
assert.ok(retainedPublicUpload, `deleteAfterUpload:false: expected a public upload. Got: ${retainedMapDump}`)
assert.ok(
  !retainedPublicUpload.args.includes('--delete-after'),
  `deleteAfterUpload:false: expected sourcemaps to be retained. Got: ${retainedMapDump}`
)
assert.equal(
  retainedMapCalls.filter((c) => c.args.includes('upload') && c.args.includes('/build/.output/public')).length,
  1,
  `deleteAfterUpload:false: expected the public directory to be uploaded once. Got: ${retainedMapDump}`
)

// A preset can nest the server directory inside the public one (`cloudflare-pages` writes
// `dist/_worker.js` under `dist/`). The public upload runs in the early hook, before Nitro
// writes the server bundle, so the server chunks go through the server commands only.
const nestedCalls = await runLifecycle({
  ssr: false,
  deleteAfterUpload: false,
  outputDir: '/build/dist',
  publicDir: '/build/dist',
  serverDir: '/build/dist/_worker.js',
})
const nestedDump = JSON.stringify(nestedCalls.map((c) => c.args))
const nestedPublicUploads = nestedCalls.filter((c) => c.args.includes('upload') && c.args.includes('/build/dist'))
assert.equal(
  nestedPublicUploads.length,
  1,
  `nested output: expected the public directory to be uploaded once. Got: ${nestedDump}`
)
const nestedServerInject = findCall(nestedCalls, 'inject', '/build/dist/_worker.js')
assert.ok(
  nestedCalls.indexOf(nestedPublicUploads[0]) < nestedCalls.indexOf(nestedServerInject),
  `nested output: expected the public upload to run before the server bundle is injected. Got: ${nestedDump}`
)

// With deleteAfterUpload, a failed public upload deletes the maps before Nitro lists them in
// its asset manifest, so they don't ship. There is nothing left for the close hook to retry.
const failedPublicUploadCalls = await runLifecycle({ ssr: true, failPublicUpload: true })
const failedPublicUploadDump = JSON.stringify(failedPublicUploadCalls.map((c) => c.args))
assert.equal(
  failedPublicUploadCalls.filter((c) => c.args.includes('upload') && c.args.includes('/build/.output/public')).length,
  1,
  `failed public upload: expected no retry in the close hook. Got: ${failedPublicUploadDump}`
)
assert.deepEqual(failedPublicUploadCalls.deletedFiles, [
  '/build/.output/public/_nuxt/entry.js.map',
  '/build/.output/public/_nuxt/entry.css.map',
])

// A failed deletion must not let the hook return while other deletions are still running:
// Nitro writes its asset manifest right after it.
const failedDeleteCalls = await runLifecycle({
  ssr: true,
  failPublicUpload: true,
  failDelete: '/build/.output/public/_nuxt/entry.js.map',
})
assert.deepEqual(failedDeleteCalls.deletedFiles, ['/build/.output/public/_nuxt/entry.css.map'])

// Without deleteAfterUpload, the maps stay and the close hook retries the upload.
const retainedFailedCalls = await runLifecycle({ ssr: true, deleteAfterUpload: false, failPublicUpload: true })
const retainedFailedDump = JSON.stringify(retainedFailedCalls.map((c) => c.args))
const retainedPublicUploads = retainedFailedCalls.filter(
  (c) => c.args.includes('upload') && c.args.includes('/build/.output/public')
)
assert.equal(
  retainedPublicUploads.length,
  2,
  `deleteAfterUpload:false failed public upload: expected a retry in the close hook. Got: ${retainedFailedDump}`
)
assert.ok(
  !retainedPublicUploads[1].args.includes('--delete-after'),
  `deleteAfterUpload:false failed public upload: expected the retry to retain maps. Got: ${retainedFailedDump}`
)
assert.deepEqual(retainedFailedCalls.deletedFiles, [])

// A failing server command must not take the public upload down with it. When the early
// upload failed too, the close hook holds the only client sourcemap upload of the build.
const failedServerUploadCalls = await runLifecycle({
  ssr: true,
  deleteAfterUpload: false,
  failPublicUpload: true,
  failServerUpload: true,
})
const failedServerUploadDump = JSON.stringify(failedServerUploadCalls.map((c) => c.args))
assert.equal(
  failedServerUploadCalls.filter((c) => c.args.includes('upload') && c.args.includes('/build/.output/public')).length,
  2,
  `failed server upload: expected the public upload retry to still run. Got: ${failedServerUploadDump}`
)

// By default the build fails once the close hooks have run, after the maps that weren't uploaded were
// deleted and the remaining uploads were attempted. With failOnError: false, the same failures leave
// the build passing.
for (const failure of [{ failPublicUpload: true }, { failServerUpload: true }]) {
  const failed = await runLifecycle({ ssr: true, ...failure })
  const dump = JSON.stringify(failed.map((c) => c.args))
  assert.match(
    String(failed.closeError),
    /set sourcemaps\.failOnError to false to continue the build\): (public|server) upload failed/
  )
  assert.ok(failed.laterCloseHookRan, 'expected later close hooks to run before the build fails')
  assert.ok(findCall(failed, 'upload', '/build/.output/server'), `expected the server upload. Got: ${dump}`)
  const failedDir = failure.failPublicUpload ? '/build/.output/public' : '/build/.output/server'
  assert.deepEqual(failed.deletedFiles, [`${failedDir}/_nuxt/entry.js.map`, `${failedDir}/_nuxt/entry.css.map`])
  assert.equal(
    (await runLifecycle({ ssr: true, ...failure, sourcemaps: { failOnError: false } })).closeError,
    undefined
  )
}

// A build that sets only posthog-cli's dry run uploads nothing, and failOnError decides whether it fails.
const legacyDryRun = { POSTHOG_CLI_DRY_RUN: '1' }
const legacyDryRunFailed = await runLifecycle({ ssr: true, env: legacyDryRun })
assert.match(String(legacyDryRunFailed.closeError), /Rename it to HOG_DRY_RUN/)
assert.equal(findCall(legacyDryRunFailed, 'upload', '/build/.output/public'), undefined)
const legacyDryRunContinued = await runLifecycle({ ssr: true, env: legacyDryRun, sourcemaps: { failOnError: false } })
assert.equal(legacyDryRunContinued.closeError, undefined)
assert.ok(legacyDryRunContinued.logs.error.some((args) => String(args).includes('Rename it to HOG_DRY_RUN')))

// A build can't log in, so when the build gives hog no credentials (exit 3 without a key) the build
// passes even with failOnError on, and the maps that weren't uploaded are deleted so they don't ship.
const keyless = { personalApiKey: undefined }
const noCredentials = await runLifecycle({
  ssr: true,
  failPublicUpload: 'needs-person',
  failServerUpload: 'needs-person',
  sourcemaps: keyless,
})
assert.equal(noCredentials.closeError, undefined, 'no credentials: expected the build to pass')
assert.deepEqual(noCredentials.deletedFiles.sort(), [
  '/build/.output/public/_nuxt/entry.css.map',
  '/build/.output/public/_nuxt/entry.js.map',
  '/build/.output/server/_nuxt/entry.css.map',
  '/build/.output/server/_nuxt/entry.js.map',
])
// A build that passes logs no errors: hog prints why it stopped, and the module says the build continues.
assert.deepEqual(noCredentials.logs.error, [])
assert.ok(noCredentials.logs.warn.some(([line]) => String(line).includes(MISSING_CREDENTIALS_WARNING)))

// With a key, exit 3 means the key needs fixing, such as a missing scope, so failOnError decides.
const rejectedKey = await runLifecycle({ ssr: true, failPublicUpload: 'needs-person' })
assert.match(String(rejectedKey.closeError), /continue the build\): public upload failed/)

// Maps that were neither uploaded nor deleted would ship, so a failed deletion fails the build
// even when only credentials were missing, and even with failOnError: false.
for (const failOnError of [true, false]) {
  const undeleted = await runLifecycle({
    ssr: true,
    failPublicUpload: 'needs-person',
    failServerUpload: 'needs-person',
    failDelete: '/build/.output/public/_nuxt/entry.js.map',
    sourcemaps: { ...keyless, failOnError },
  })
  // A failed public deletion doesn't stop the server maps from being deleted.
  assert.ok(undeleted.deletedFiles.includes('/build/.output/server/_nuxt/entry.js.map'))
  assert.match(
    String(undeleted.closeError),
    /could not be deleted, so the build was stopped to avoid publishing them: \/build\/\.output\/public\/_nuxt\/entry\.js\.map/
  )
  assert.ok(undeleted.laterCloseHookRan, 'expected later close hooks to run before the build fails')
}

// Each failed upload counts on its own: one that only lacked credentials doesn't hide another that failed.
const publicFailedServerKeyless = await runLifecycle({
  ssr: true,
  failPublicUpload: true,
  failServerUpload: 'needs-person',
  sourcemaps: keyless,
})
assert.match(String(publicFailedServerKeyless.closeError), /continue the build\): public upload failed/)

// The retry's result replaces the first attempt's: a retry that fails fails the build.
const retryFailedAfterNoCredentials = await runLifecycle({
  ssr: true,
  deleteAfterUpload: false,
  failPublicUpload: [3, 1],
  sourcemaps: keyless,
})
assert.match(String(retryFailedAfterNoCredentials.closeError), /continue the build\): public upload failed/)

// With the maps kept, the close-hook retry decides: a successful retry passes the build.
const retried = await runLifecycle({
  ssr: true,
  deleteAfterUpload: false,
  failPublicUpload: 'once',
})
assert.equal(retried.closeError, undefined)
const retryFailed = await runLifecycle({
  ssr: true,
  deleteAfterUpload: false,
  failPublicUpload: true,
})
assert.match(String(retryFailed.closeError), /continue the build\): public upload failed/)

// Without a personal API key, hog must be left to log in with the CI job's OIDC token, which a
// HOG_PERSONAL_API_KEY would override. The SDK's ingestion host becomes the app host those logins
// are for.
const keylessCalls = await runLifecycle({ ssr: true, sourcemaps: { personalApiKey: undefined } })
for (const call of keylessCalls) {
  assert.equal(call.env.HOG_PERSONAL_API_KEY, undefined, `expected no key. Got: ${JSON.stringify(call.args)}`)
  assert.equal(call.env.HOG_PROJECT_ID, '123')
  assert.equal(call.env.HOG_HOST, 'https://us.posthog.com')
}

const keyedCalls = await runLifecycle({ ssr: true })
assert.ok(keyedCalls.length > 0)
for (const call of keyedCalls) {
  assert.equal(call.env.HOG_PERSONAL_API_KEY, 'phx_test')
  assert.equal(call.env.HOG_HOST, 'https://us.posthog.com')
}

console.log('ok sourcemaps-ssr.test.mjs')
