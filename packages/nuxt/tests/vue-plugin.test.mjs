import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
// vue comes with nuxt, so the test uses the same copy the module runs against.
const vue = createRequire(require.resolve('nuxt/package.json'))('vue')

function readSource(path) {
  return readFileSync(new URL(`../src/runtime/${path}`, import.meta.url), 'utf8')
}

// Runs a runtime file as CommonJS with its imports replaced by `modules`; relative runtime imports load recursively.
function loadRuntime(path, modules) {
  const source = readSource(path)
  assert.doesNotMatch(source, /\bwindow\b/)
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
  const exports = {}
  const localRequire = (specifier) => {
    if (specifier in modules) return modules[specifier]
    if (specifier.startsWith('.')) {
      const resolved = new URL(specifier, `file:///${dir}`).pathname.slice(1)
      return loadRuntime(`${resolved}.ts`, modules)
    }
    throw new Error(`Unexpected import ${specifier} from ${path}`)
  }
  new Function('exports', 'require', outputText)(exports, localRequire)
  return exports
}

function runtimeConfig(posthogClientConfig = {}) {
  return () => ({
    public: {
      posthog: { publicKey: 'test-token', host: 'https://us.i.posthog.com' },
      posthogClientConfig,
    },
  })
}

function fakePostHog() {
  const posthog = {
    __loaded: false,
    initCalls: [],
    captureExceptionCalls: [],
    flags: {},
    listeners: new Set(),
    init(...args) {
      posthog.__loaded = true
      posthog.initCalls.push(args)
    },
    debug() {},
    captureException(...args) {
      posthog.captureExceptionCalls.push(args)
    },
    isFeatureEnabled: (flag) => posthog.flags[flag],
    onFeatureFlags(callback) {
      posthog.listeners.add(callback)
      return () => posthog.listeners.delete(callback)
    },
    loadFlags(flags) {
      posthog.flags = flags
      posthog.listeners.forEach((callback) => callback())
    },
  }
  return posthog
}

function fakeNuxtApp() {
  const hooks = {}
  return {
    hooks,
    hook(name, handler) {
      ;(hooks[name] ||= []).push(handler)
    },
  }
}

function testEagerVueErrorHandlerCapturesInfoString() {
  const posthog = fakePostHog()
  const plugin = loadRuntime('vue-plugin.ts', {
    '#app': { defineNuxtPlugin: (plugin) => plugin, useRuntimeConfig: runtimeConfig({ capture_exceptions: true }) },
    'posthog-js': { default: posthog },
  }).default
  const nuxtApp = fakeNuxtApp()

  const provided = plugin.setup(nuxtApp)

  assert.equal(provided.provide.posthog(), posthog)
  const error = new Error('test Vue render error')
  nuxtApp.hooks['vue:error'][0](error, { component: 'instance' }, 'setup function')
  assert.deepEqual(posthog.captureExceptionCalls, [[error, { info: 'setup function' }]])
}

function loadLazyPlugin(posthog, clientConfig = { capture_exceptions: true }, posthogModule = { default: posthog }) {
  const readyCallbacks = []
  const plugin = loadRuntime('vue-plugin-lazy.ts', {
    '#app': {
      defineNuxtPlugin: (plugin) => plugin,
      onNuxtReady: (callback) => readyCallbacks.push(callback),
      useRuntimeConfig: runtimeConfig(clientConfig),
    },
    'posthog-js': posthogModule,
    vue,
  }).default
  const nuxtApp = fakeNuxtApp()
  const provided = plugin.setup(nuxtApp)
  assert.equal(readyCallbacks.length, 1)
  return { nuxtApp, provide: provided.provide, ready: () => readyCallbacks[0]() }
}

async function testLazyPluginInitializesWhenNuxtIsReady() {
  assert.doesNotMatch(readSource('vue-plugin-lazy.ts'), /^import posthog\b/m)

  const posthog = fakePostHog()
  const { nuxtApp, provide, ready } = loadLazyPlugin(posthog)
  // Errors before posthog-js loads are not captured, like the SDK's own exception autocapture.
  nuxtApp.hooks['vue:error'][0](new Error('before posthog-js loaded'), {}, 'render function')

  assert.equal(provide.posthog(), undefined)
  assert.equal(posthog.initCalls.length, 0)

  await ready()

  assert.equal(provide.posthog(), posthog)
  assert.deepEqual(posthog.initCalls, [
    ['test-token', { api_host: 'https://us.i.posthog.com', capture_exceptions: true }],
  ])
  assert.deepEqual(posthog.captureExceptionCalls, [])

  const lateError = new Error('after posthog-js loaded')
  nuxtApp.hooks['vue:error'][0](lateError, {}, 'setup function')
  assert.deepEqual(posthog.captureExceptionCalls, [[lateError, { info: 'setup function' }]])
}

async function testLazyPluginLeavesAnAlreadyInitializedClientAlone() {
  const posthog = fakePostHog()
  posthog.__loaded = true
  const { nuxtApp, provide, ready } = loadLazyPlugin(posthog)

  await ready()
  nuxtApp.hooks['vue:error'][0](new Error('after ready'), {}, 'render function')

  assert.equal(provide.posthog(), undefined)
  assert.deepEqual(posthog.initCalls, [])
  assert.deepEqual(posthog.captureExceptionCalls, [])
}

async function testLazyPluginLogsWhenPostHogFailsToLoad() {
  const loadError = new Error('Failed to fetch dynamically imported module')
  // Getter so the transpiled `await import()` (a Promise around require) rejects like a failed chunk load.
  const failingModule = {
    get default() {
      throw loadError
    },
  }
  const error = console.error
  const errors = []
  console.error = (...args) => errors.push(args)
  try {
    const { nuxtApp, provide, ready } = loadLazyPlugin(fakePostHog(), { capture_exceptions: true }, failingModule)
    await ready()

    assert.equal(provide.posthog(), undefined)
    assert.deepEqual(errors, [['[PostHog] Failed to load posthog-js', loadError]])
    nuxtApp.hooks['vue:error'][0](new Error('after the failure'), {}, 'render function')
  } finally {
    console.error = error
  }
}

async function testLazyPluginLogsWhenInitThrows() {
  const posthog = fakePostHog()
  const initError = new Error('init failed')
  posthog.init = () => {
    throw initError
  }
  const error = console.error
  const errors = []
  console.error = (...args) => errors.push(args)
  try {
    const { provide, ready } = loadLazyPlugin(posthog)
    await ready()
    assert.equal(provide.posthog(), undefined)
    assert.deepEqual(errors, [['[PostHog] Failed to load posthog-js', initError]])
  } finally {
    console.error = error
  }
}

async function testFeatureFlagComposablePicksUpLateClient() {
  const posthog = fakePostHog()
  const client = vue.shallowRef()
  const { useFeatureFlagEnabled } = loadRuntime('composables/useFeatureFlagEnabled.ts', {
    '#app': { useNuxtApp: () => ({ $posthog: () => client.value }) },
    vue,
  })

  const scope = vue.effectScope()
  const enabled = scope.run(() => useFeatureFlagEnabled('beta'))
  assert.equal(enabled.value, undefined)

  posthog.flags = { beta: false }
  client.value = posthog
  await vue.nextTick()
  assert.equal(enabled.value, false)

  posthog.loadFlags({ beta: true })
  assert.equal(enabled.value, true)

  scope.stop()
  assert.equal(posthog.listeners.size, 0)
}

async function testFeatureFlagVariantAndPayloadPickUpLateClient() {
  const posthog = fakePostHog()
  posthog.getFeatureFlag = (flag) => posthog.flags[flag]
  posthog.getFeatureFlagResult = (flag) =>
    flag in posthog.flags ? { key: flag, payload: posthog.payloads?.[flag] } : undefined
  const client = vue.shallowRef()
  const modules = { '#app': { useNuxtApp: () => ({ $posthog: () => client.value }) }, vue }
  const { useFeatureFlagVariantKey } = loadRuntime('composables/useFeatureFlagVariantKey.ts', modules)
  const { useFeatureFlagPayload } = loadRuntime('composables/useFeatureFlagPayload.ts', modules)

  const scope = vue.effectScope()
  const [variant, payload] = scope.run(() => [useFeatureFlagVariantKey('exp'), useFeatureFlagPayload('exp')])
  assert.deepEqual([variant.value, payload.value], [undefined, undefined])

  client.value = posthog
  await vue.nextTick()
  posthog.payloads = { exp: { color: 'red' } }
  posthog.loadFlags({ exp: 'test' })
  assert.deepEqual([variant.value, payload.value], ['test', { color: 'red' }])

  scope.stop()
  assert.equal(posthog.listeners.size, 0)
}

function testFeatureFlagComposableOutsideScopeDoesNotSubscribe() {
  const posthog = fakePostHog()
  posthog.flags = { beta: true }
  // Nuxt runs route middleware in the app-wide scope, so that scope must not count as caller-owned.
  const appScope = vue.effectScope()
  const { useFeatureFlagEnabled } = loadRuntime('composables/useFeatureFlagEnabled.ts', {
    '#app': { useNuxtApp: () => ({ $posthog: () => posthog, _scope: appScope }) },
    vue,
  })

  const outsideScope = useFeatureFlagEnabled('beta')
  const inMiddleware = appScope.run(() => useFeatureFlagEnabled('beta'))

  assert.deepEqual([outsideScope.value, inMiddleware.value], [true, true])
  assert.equal(posthog.listeners.size, 0)
  appScope.stop()
}

function mountInScope(appScope, setup) {
  const node = () => ({ children: [], parent: null })
  const { createApp } = vue.createRenderer({
    createElement: node,
    createText: node,
    createComment: node,
    insert: (child, parent) => {
      child.parent = parent
      parent.children.push(child)
    },
    remove: (child) => child.parent?.children.splice(child.parent.children.indexOf(child), 1),
    parentNode: (child) => child.parent,
    nextSibling: () => null,
    setText: () => {},
    setElementText: () => {},
    patchProp: () => {},
  })
  // Nuxt 3.8–3.11 runs `defineNuxtComponent` setup inside the app-wide scope.
  const app = createApp({ setup: () => appScope.run(setup) && (() => null) })
  app.mount(node())
  return app
}

function testFeatureFlagComposableInComponentSetupInAppScopeSubscribes() {
  const posthog = fakePostHog()
  posthog.flags = { beta: false }
  const appScope = vue.effectScope()
  const { useFeatureFlagEnabled } = loadRuntime('composables/useFeatureFlagEnabled.ts', {
    '#app': { useNuxtApp: () => ({ $posthog: () => posthog, _scope: appScope }) },
    vue,
  })

  let enabled
  const app = mountInScope(appScope, () => (enabled = useFeatureFlagEnabled('beta')))
  posthog.loadFlags({ beta: true })
  assert.equal(enabled.value, true)

  app.unmount()
  assert.equal(posthog.listeners.size, 0)
  appScope.stop()
}

function testFeatureFlagComposableReadsEagerClientSynchronously() {
  const posthog = fakePostHog()
  posthog.flags = { beta: true }
  const { useFeatureFlagEnabled } = loadRuntime('composables/useFeatureFlagEnabled.ts', {
    '#app': { useNuxtApp: () => ({ $posthog: () => posthog }) },
    vue,
  })

  const scope = vue.effectScope()
  const enabled = scope.run(() => useFeatureFlagEnabled('beta'))

  assert.equal(enabled.value, true)
  scope.stop()
}
function testDisabledPluginProvidesNoClient() {
  // No 'posthog-js' entry: loadRuntime throws if the plugin imports the SDK.
  const plugin = loadRuntime('vue-plugin-disabled.ts', {
    '#app': { defineNuxtPlugin: (plugin) => plugin },
  }).default
  const nuxtApp = fakeNuxtApp()

  const provided = plugin.setup(nuxtApp)

  assert.equal(plugin.name, 'posthog-client')
  assert.equal(provided.provide.posthog(), undefined)
  assert.deepEqual(nuxtApp.hooks, {})

  const { useFeatureFlagEnabled } = loadRuntime('composables/useFeatureFlagEnabled.ts', {
    '#app': { useNuxtApp: () => ({ $posthog: provided.provide.posthog }) },
    vue,
  })
  const scope = vue.effectScope()
  const enabled = scope.run(() => useFeatureFlagEnabled('beta'))
  assert.equal(enabled.value, undefined)
  scope.stop()
}

testEagerVueErrorHandlerCapturesInfoString()
testDisabledPluginProvidesNoClient()
await testLazyPluginInitializesWhenNuxtIsReady()
await testLazyPluginLeavesAnAlreadyInitializedClientAlone()
await testLazyPluginLogsWhenPostHogFailsToLoad()
await testLazyPluginLogsWhenInitThrows()
await testFeatureFlagComposablePicksUpLateClient()
await testFeatureFlagVariantAndPayloadPickUpLateClient()
testFeatureFlagComposableOutsideScopeDoesNotSubscribe()
testFeatureFlagComposableInComponentSetupInAppScopeSubscribes()
testFeatureFlagComposableReadsEagerClientSynchronously()
