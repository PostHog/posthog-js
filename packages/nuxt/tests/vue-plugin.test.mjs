import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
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
    flagsEndpointWasHit: false,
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
      posthog.flagsEndpointWasHit = true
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

async function testLazyPluginInitializesWhenNuxtIsReady() {
  assert.doesNotMatch(readSource('vue-plugin-lazy.ts'), /^import posthog\b/m)

  const posthog = fakePostHog()
  const readyCallbacks = []
  const plugin = loadRuntime('vue-plugin-lazy.ts', {
    '#app': {
      defineNuxtPlugin: (plugin) => plugin,
      onNuxtReady: (callback) => readyCallbacks.push(callback),
      useRuntimeConfig: runtimeConfig({ capture_exceptions: true }),
    },
    'posthog-js': { default: posthog },
    vue,
  }).default
  const nuxtApp = fakeNuxtApp()

  const provided = plugin.setup(nuxtApp)
  const earlyError = new Error('before posthog-js loaded')
  nuxtApp.hooks['vue:error'][0](earlyError, {}, 'render function')

  assert.equal(provided.provide.posthog(), undefined)
  assert.equal(posthog.initCalls.length, 0)
  assert.equal(readyCallbacks.length, 1)

  await readyCallbacks[0]()

  assert.equal(provided.provide.posthog(), posthog)
  assert.deepEqual(posthog.initCalls, [
    ['test-token', { api_host: 'https://us.i.posthog.com', capture_exceptions: true }],
  ])
  assert.deepEqual(posthog.captureExceptionCalls, [[earlyError, { info: 'render function' }]])

  const lateError = new Error('after posthog-js loaded')
  nuxtApp.hooks['vue:error'][0](lateError, {}, 'setup function')
  assert.deepEqual(posthog.captureExceptionCalls.at(-1), [lateError, { info: 'setup function' }])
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
  return { nuxtApp, provide: provided.provide, ready: () => readyCallbacks[0]() }
}

async function testLazyPluginQueuesCallsUntilPostHogLoads() {
  const posthog = fakePostHog()
  const calls = []
  for (const method of ['capture', 'identify', 'register', 'group']) {
    posthog[method] = (...args) => calls.push([method, ...args])
  }
  posthog.init = (...args) => {
    posthog.__loaded = true
    posthog.initCalls.push(args)
    calls.push(['init'])
  }
  const { provide, ready } = loadLazyPlugin(posthog)
  const queued = provide.posthogQueued()

  assert.notEqual(queued, posthog)
  assert.equal(queued.getFeatureFlag, undefined)
  queued.identify('user-1', { plan: 'pro' })
  queued.register({ app: 'nuxt' })
  queued.capture('clicked', { button: 'signup' })
  const explicit = new Date('2020-01-01T00:00:00Z')
  queued.capture('backfilled', {}, { timestamp: explicit })
  // A Date from another realm (for example a same-origin iframe) fails `instanceof Date` here.
  const otherRealmDate = vm.runInNewContext("new Date('2019-01-01T00:00:00Z')")
  queued.capture('other realm', {}, { timestamp: otherRealmDate })
  explicit.setUTCFullYear(2021)
  assert.equal(calls.length, 0)

  await ready()

  assert.deepEqual(
    calls.map(([method, ...args]) => [method, args[0]]),
    [
      ['init', undefined],
      ['identify', 'user-1'],
      ['register', { app: 'nuxt' }],
      ['capture', 'clicked'],
      ['capture', 'backfilled'],
      ['capture', 'other realm'],
    ]
  )
  assert.ok(calls[3][3].timestamp instanceof Date)
  assert.deepEqual(calls[4][3].timestamp, new Date('2020-01-01T00:00:00Z'))
  assert.equal(calls[5][3].timestamp.getTime(), Date.UTC(2019, 0, 1))

  // A handle kept from before load forwards straight to the client.
  queued.capture('after load')
  assert.deepEqual(calls.at(-1), ['capture', 'after load'])
}

async function testLazyPluginCapsQueuedCalls() {
  const posthog = fakePostHog()
  const warn = console.warn
  const warnings = []
  console.warn = (...args) => warnings.push(args)
  try {
    const { nuxtApp, ready } = loadLazyPlugin(posthog)
    for (let i = 0; i < 150; i++) {
      nuxtApp.hooks['vue:error'][0](new Error(`error ${i}`), {}, 'render function')
    }
    await ready()
  } finally {
    console.warn = warn
  }

  assert.equal(posthog.captureExceptionCalls.length, 100)
  assert.equal(warnings.length, 1)
}

async function testLazyPluginKeepsConsentAndIdentityCallsBeyondTheCap() {
  const posthog = fakePostHog()
  const consent = []
  posthog.capture = () => {}
  posthog.identify = (id) => consent.push(`identify ${id}`)
  posthog.reset = () => consent.push('reset')
  posthog.opt_out_capturing = () => consent.push('opt_out')
  posthog.stopSessionRecording = () => consent.push('stop_recording')
  posthog.group = (type, key) => consent.push(`group ${type} ${key}`)
  posthog.resetGroups = () => consent.push('reset_groups')
  const warn = console.warn
  console.warn = () => {}
  try {
    const { provide, ready } = loadLazyPlugin(posthog)
    const queued = provide.posthogQueued()
    queued.identify('alice')
    for (let i = 0; i < 150; i++) {
      queued.capture(`event ${i}`)
    }
    queued.reset()
    queued.opt_out_capturing()
    queued.stopSessionRecording()
    queued.group('org', 'b')
    queued.resetGroups()
    await ready()
  } finally {
    console.warn = warn
  }

  assert.deepEqual(consent, ['identify alice', 'reset', 'opt_out', 'stop_recording', 'group org b', 'reset_groups'])
}

async function testLazyPluginReplaysCallsQueuedDuringReplay() {
  const posthog = fakePostHog()
  const calls = []
  const { provide, ready } = loadLazyPlugin(posthog)
  const queued = provide.posthogQueued()
  posthog.capture = (event) => {
    calls.push(event)
    if (event === 'first') queued.capture('from callback')
  }
  queued.capture('first')
  queued.capture('second')

  await ready()

  assert.deepEqual(calls, ['first', 'second', 'from callback'])
}

async function testLazyPluginSnapshotsQueuedCaptureProperties() {
  const posthog = fakePostHog()
  const captured = []
  const identified = []
  posthog.capture = (event, properties) => captured.push(properties)
  posthog.identify = (id, properties) => identified.push([id, properties])
  const { provide, ready } = loadLazyPlugin(posthog)
  const cart = { quantity: 1, items: [{ sku: 'a' }] }
  const reactiveCart = vue.reactive({ items: [{ sku: 'a' }] })
  const profile = { name: 'Alice' }
  provide.posthogQueued().capture('cart_updated', cart)
  provide.posthogQueued().capture('reactive_cart_updated', reactiveCart)
  provide.posthogQueued().identify('alice', profile)
  const nestedCart = vue.reactive({ items: [{ sku: 'a' }] })
  provide.posthogQueued().capture('nested_cart_updated', { cart: nestedCart })
  nestedCart.items[0].sku = 'b'
  const withRef = vue.reactive({ quantity: vue.ref(1) })
  const sparse = []
  sparse[2] = 'sku'
  const numericKey = []
  numericKey['1e9'] = 'not an index'
  const jsonBag = JSON.parse('{"__proto__": {"injected": true}, "plain": 1}')
  const when = new Date('2020-01-01T00:00:00Z')
  const changedLater = new Date('2020-01-01T00:00:00Z')
  class Money {
    constructor(cents) {
      this.cents = cents
    }
    toJSON() {
      return `${this.cents / 100} USD`
    }
  }
  const price = new Money(150)
  const vueKeyBag = { sku: 'a', __v_raw: {} }
  provide.posthogQueued().capture('edge_cases', {
    withRef,
    sparse,
    jsonBag,
    when,
    price,
    changedLater,
    vueKeyBag,
    numericKey,
  })
  withRef.quantity = 2
  changedLater.setUTCFullYear(2021)
  cart.quantity = 2
  cart.items[0].sku = 'b'
  reactiveCart.items[0].sku = 'b'
  profile.name = 'Bob'

  await ready()

  assert.deepEqual(captured, [
    { quantity: 1, items: [{ sku: 'a' }] },
    { items: [{ sku: 'a' }] },
    { cart: { items: [{ sku: 'a' }] } },
    {
      withRef: { quantity: 1 },
      sparse,
      jsonBag,
      when,
      price,
      changedLater: new Date('2020-01-01T00:00:00Z'),
      vueKeyBag: { sku: 'a', __v_raw: {} },
      numericKey: [],
    },
  ])
  const edgeCases = captured[3]
  assert.equal(edgeCases.sparse.length, 3)
  assert.ok(!(0 in edgeCases.sparse))
  assert.ok(Object.hasOwn(edgeCases.jsonBag, '__proto__'))
  assert.deepEqual(edgeCases.jsonBag['__proto__'], { injected: true })
  assert.equal(Object.getPrototypeOf(edgeCases.jsonBag), Object.prototype)
  assert.equal(edgeCases.price, price)
  assert.equal(JSON.stringify(edgeCases.price), '"1.5 USD"')
  assert.deepEqual(identified, [['alice', { name: 'Alice' }]])
}

async function testLazyPluginStopsQueueingWhenInitThrows() {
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
    provide.posthogQueued().captureException(new Error('before init'))

    await ready()

    assert.equal(provide.posthog(), undefined)
    assert.deepEqual(errors, [['[PostHog] Failed to load posthog-js', initError]])
    provide.posthogQueued().captureException(new Error('after init'))
    assert.equal(posthog.captureExceptionCalls.length, 0)
  } finally {
    console.error = error
  }
}

async function testLazyPluginKeepsCallsWhoseArgumentsCannotBeCopied() {
  const posthog = fakePostHog()
  const calls = []
  const timestamps = []
  posthog.identify = (id) => calls.push(`identify ${id}`)
  posthog.capture = (event, _properties, options) => {
    calls.push(event)
    if (event === 'next') timestamps.push(options.timestamp)
  }
  const warn = console.warn
  const warnings = []
  console.warn = (...args) => warnings.push(args)
  try {
    const { provide, ready } = loadLazyPlugin(posthog)
    const throwing = {
      get broken() {
        throw new Error('getter failed')
      },
    }
    assert.doesNotThrow(() => provide.posthogQueued().identify('bob', throwing))
    const before = Date.now()
    provide.posthogQueued().capture('next', throwing)
    const after = Date.now()
    const throwingOptions = {
      get timestamp() {
        throw new Error('options getter failed')
      },
    }
    assert.doesNotThrow(() => provide.posthogQueued().capture('bad options', {}, throwingOptions))
    await new Promise((resolve) => setTimeout(resolve, 20))
    await ready()
    assert.ok(timestamps[0].getTime() >= before && timestamps[0].getTime() <= after)
  } finally {
    console.warn = warn
  }

  assert.deepEqual(calls, ['identify bob', 'next', 'bad options'])
  assert.equal(warnings.length, 3)
}

async function testLazyPluginKeepsOrderWhenReadingArgumentsQueuesACall() {
  const posthog = fakePostHog()
  const calls = []
  posthog.identify = (id) => calls.push(`identify ${id}`)
  posthog.capture = (event) => calls.push(event)
  const { provide, ready } = loadLazyPlugin(posthog)
  const queued = provide.posthogQueued()
  const profile = {
    get plan() {
      queued.capture('from getter')
      return 'pro'
    },
  }
  queued.identify('alice', profile)

  await ready()

  assert.deepEqual(calls, ['identify alice', 'from getter'])
}

async function testLazyPluginKeepsFlushingAfterAFailingCall() {
  const posthog = fakePostHog()
  posthog.register = () => {
    throw new Error('register failed')
  }
  const error = console.error
  console.error = () => {}
  try {
    const { provide, ready } = loadLazyPlugin(posthog)
    provide.posthogQueued().register({ app: 'nuxt' })
    provide.posthogQueued().captureException(new Error('after register'))
    await ready()
  } finally {
    console.error = error
  }

  assert.equal(posthog.captureExceptionCalls.length, 1)
}

async function testLazyPluginStopsQueueingWhenPostHogFailsToLoad() {
  const loadError = new Error('Failed to fetch dynamically imported module')
  // Getter so the transpiled `await import()` (a Promise around require) rejects like a failed chunk load.
  const failingModule = {
    get default() {
      throw loadError
    },
  }
  const error = console.error
  const warn = console.warn
  const errors = []
  const warnings = []
  console.error = (...args) => errors.push(args)
  console.warn = (...args) => warnings.push(args)
  try {
    const { nuxtApp, provide, ready } = loadLazyPlugin(fakePostHog(), { capture_exceptions: true }, failingModule)
    provide.posthogQueued().capture('before failure')

    await ready()

    assert.equal(provide.posthog(), undefined)
    assert.deepEqual(errors, [['[PostHog] Failed to load posthog-js', loadError]])
    for (let i = 0; i < 150; i++) {
      provide.posthogQueued().capture(`after failure ${i}`)
      nuxtApp.hooks['vue:error'][0](new Error(`error ${i}`), {}, 'render function')
    }
    assert.equal(warnings.length, 0)
  } finally {
    console.error = error
    console.warn = warn
  }
}

function testUseQueuedPostHogFallsBack() {
  const posthog = fakePostHog()
  const load = (nuxtApp) =>
    loadRuntime('composables/useQueuedPostHog.ts', { '#app': { useNuxtApp: () => nuxtApp }, vue }).useQueuedPostHog()

  assert.equal(load({ $posthog: () => posthog }), posthog)

  const error = console.error
  const errors = []
  console.error = (...args) => errors.push(args)
  try {
    load({ ssrContext: {} }).capture('server side')
    assert.equal(errors.length, 0)
    load({}).capture('before the plugin ran')
    assert.equal(errors.length, 1)
    assert.match(errors[0][0], /dependsOn: \['posthog-client'\]/)
  } finally {
    console.error = error
  }
}

async function testFeatureFlagComposablePicksUpLateClient() {
  const posthog = fakePostHog()
  const client = vue.shallowRef()
  const { useFeatureFlagEnabled } = loadRuntime('composables/useFeatureFlagEnabled.ts', {
    '#app': { useNuxtApp: () => ({ $posthog: () => client.value }), useRuntimeConfig: runtimeConfig() },
    vue,
  })

  const scope = vue.effectScope()
  const enabled = scope.run(() => useFeatureFlagEnabled('beta'))
  assert.equal(enabled.value, undefined)

  posthog.flags = { beta: false }
  posthog.flagsEndpointWasHit = true
  client.value = posthog
  await vue.nextTick()
  assert.equal(enabled.value, false)

  posthog.loadFlags({ beta: true })
  assert.equal(enabled.value, true)

  scope.stop()
  assert.equal(posthog.listeners.size, 0)
}

function testFeatureFlagComposablesPreferClientValuesOverBootstrap() {
  const posthog = fakePostHog()
  posthog.flags = Object.assign(Object.create(null), { persisted: true })
  const { useFeatureFlagEnabled } = loadRuntime('composables/useFeatureFlagEnabled.ts', {
    '#app': {
      useNuxtApp: () => ({ $posthog: () => posthog }),
      useRuntimeConfig: runtimeConfig({ bootstrap: { distinctID: 'user-1', featureFlags: { beta: true } } }),
    },
    vue,
  })

  const scope = vue.effectScope()
  const [persisted, beta, inherited] = scope.run(() => [
    useFeatureFlagEnabled('persisted'),
    useFeatureFlagEnabled('beta'),
    useFeatureFlagEnabled('constructor'),
  ])

  assert.deepEqual([persisted.value, beta.value, inherited.value], [true, true, undefined])
  scope.stop()
}

function testFeatureFlagPayloadKeepsTheClientResultWithoutPayload() {
  const posthog = fakePostHog()
  posthog.getFeatureFlag = (flag) => (flag === 'exp' ? 'b' : undefined)
  posthog.getFeatureFlagResult = (flag) =>
    flag === 'exp' ? { key: 'exp', variant: 'b', payload: undefined } : undefined
  const modules = {
    '#app': {
      useNuxtApp: () => ({ $posthog: () => posthog }),
      useRuntimeConfig: runtimeConfig({
        bootstrap: {
          featureFlags: { exp: 'a', other: 'a' },
          featureFlagPayloads: { exp: { for: 'a' }, other: { for: 'a' } },
        },
      }),
    },
    vue,
  }
  const { useFeatureFlagVariantKey } = loadRuntime('composables/useFeatureFlagVariantKey.ts', modules)
  const { useFeatureFlagPayload } = loadRuntime('composables/useFeatureFlagPayload.ts', modules)

  const scope = vue.effectScope()
  const [variant, payload, otherPayload] = scope.run(() => [
    useFeatureFlagVariantKey('exp'),
    useFeatureFlagPayload('exp'),
    useFeatureFlagPayload('other'),
  ])

  assert.deepEqual([variant.value, payload.value, otherPayload.value], ['b', undefined, { for: 'a' }])
  scope.stop()
}

function testFeatureFlagComposableOutsideScopeDoesNotSubscribe() {
  const posthog = fakePostHog()
  posthog.flags = { beta: true }
  posthog.flagsEndpointWasHit = true
  // Nuxt runs route middleware in the app-wide scope, so that scope must not count as caller-owned.
  const appScope = vue.effectScope()
  const { useFeatureFlagEnabled } = loadRuntime('composables/useFeatureFlagEnabled.ts', {
    '#app': { useNuxtApp: () => ({ $posthog: () => posthog, _scope: appScope }), useRuntimeConfig: runtimeConfig() },
    vue,
  })

  const outsideScope = useFeatureFlagEnabled('beta')
  const inMiddleware = appScope.run(() => useFeatureFlagEnabled('beta'))

  assert.deepEqual([outsideScope.value, inMiddleware.value], [true, true])
  assert.equal(posthog.listeners.size, 0)
  appScope.stop()
}

function testFeatureFlagComposableReadsEagerClientSynchronously() {
  const posthog = fakePostHog()
  posthog.flags = { beta: true }
  posthog.flagsEndpointWasHit = true
  const { useFeatureFlagEnabled } = loadRuntime('composables/useFeatureFlagEnabled.ts', {
    '#app': { useNuxtApp: () => ({ $posthog: () => posthog }), useRuntimeConfig: runtimeConfig() },
    vue,
  })

  const scope = vue.effectScope()
  const enabled = scope.run(() => useFeatureFlagEnabled('beta'))

  assert.equal(enabled.value, true)
  scope.stop()
}

async function testFeatureFlagComposablesFallBackToBootstrapUntilFlagsLoad() {
  const posthog = fakePostHog()
  posthog.getFeatureFlag = (flag) => posthog.flags[flag]
  posthog.getFeatureFlagResult = (flag) =>
    flag in posthog.flags ? { key: flag, payload: posthog.payloads?.[flag] } : undefined
  const client = vue.shallowRef()
  const modules = {
    '#app': {
      useNuxtApp: () => ({ $posthog: () => client.value }),
      useRuntimeConfig: runtimeConfig({
        bootstrap: {
          featureFlags: { beta: 'variant-a', exp: 'control' },
          featureFlagPayloads: { exp: { color: 'blue' } },
        },
      }),
    },
    vue,
  }
  const { useFeatureFlagEnabled } = loadRuntime('composables/useFeatureFlagEnabled.ts', modules)
  const { useFeatureFlagVariantKey } = loadRuntime('composables/useFeatureFlagVariantKey.ts', modules)
  const { useFeatureFlagPayload } = loadRuntime('composables/useFeatureFlagPayload.ts', modules)

  const scope = vue.effectScope()
  const [enabled, variant, payload, missing] = scope.run(() => [
    useFeatureFlagEnabled('beta'),
    useFeatureFlagVariantKey('exp'),
    useFeatureFlagPayload('exp'),
    useFeatureFlagEnabled('not-bootstrapped'),
  ])
  assert.deepEqual(
    [enabled.value, variant.value, payload.value, missing.value],
    [true, 'control', { color: 'blue' }, undefined]
  )

  // A client that has not processed flags yet keeps the bootstrapped values.
  client.value = posthog
  await vue.nextTick()
  assert.deepEqual([enabled.value, variant.value, payload.value], [true, 'control', { color: 'blue' }])

  posthog.payloads = { exp: { color: 'red' } }
  posthog.loadFlags({ beta: false, exp: 'test' })
  assert.deepEqual([enabled.value, variant.value, payload.value], [false, 'test', { color: 'red' }])

  // A flag missing from the response stays unavailable instead of returning to its bootstrapped value.
  posthog.payloads = {}
  posthog.loadFlags({ beta: false })
  assert.deepEqual([variant.value, payload.value], [undefined, undefined])

  scope.stop()
}

testEagerVueErrorHandlerCapturesInfoString()
await testLazyPluginInitializesWhenNuxtIsReady()
await testLazyPluginQueuesCallsUntilPostHogLoads()
await testLazyPluginCapsQueuedCalls()
await testLazyPluginKeepsConsentAndIdentityCallsBeyondTheCap()
await testLazyPluginReplaysCallsQueuedDuringReplay()
await testLazyPluginSnapshotsQueuedCaptureProperties()
await testLazyPluginStopsQueueingWhenInitThrows()
await testLazyPluginKeepsCallsWhoseArgumentsCannotBeCopied()
await testLazyPluginKeepsOrderWhenReadingArgumentsQueuesACall()
await testLazyPluginKeepsFlushingAfterAFailingCall()
await testLazyPluginStopsQueueingWhenPostHogFailsToLoad()
testUseQueuedPostHogFallsBack()
await testFeatureFlagComposablePicksUpLateClient()
testFeatureFlagComposablesPreferClientValuesOverBootstrap()
testFeatureFlagPayloadKeepsTheClientResultWithoutPayload()
testFeatureFlagComposableOutsideScopeDoesNotSubscribe()
testFeatureFlagComposableReadsEagerClientSynchronously()
await testFeatureFlagComposablesFallBackToBootstrapUntilFlagsLoad()
