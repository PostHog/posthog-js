import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const modern = path.join(root, 'dist', 'modern')
const resolve = (conditions, specifier) =>
  execFileSync(process.execPath, [...conditions, '-p', `require.resolve(${JSON.stringify(specifier)})`], {
    cwd: root,
    encoding: 'utf8',
  }).trim()

test('exports the modern build to React Native', () => {
  assert.equal(resolve(['--conditions=react-native'], 'posthog-react-native'), path.join(modern, 'index.js'))
  assert.equal(resolve([], 'posthog-react-native'), path.join(root, 'dist', 'index.js'))
})

test('keeps tooling and type resolution independent of the native condition', () => {
  for (const [entry, file] of [
    ['metro', 'metroconfig'],
    ['expo', 'expoconfig'],
  ]) {
    for (const conditions of [[], ['--conditions=react-native']]) {
      assert.equal(
        resolve(conditions, 'posthog-react-native/' + entry),
        path.join(root, 'dist', 'tooling', file + '.js')
      )
    }
  }
  assert.equal(
    resolve(['--conditions=types', '--conditions=react-native'], 'posthog-react-native'),
    path.join(root, 'dist', 'index.d.ts')
  )
})

test('modern build contains the same modules', () => {
  const files = (dir) =>
    readdirSync(dir, { recursive: true })
      .filter((file) => file.endsWith('.js') && !file.startsWith(`modern${path.sep}`))
      .sort()
  assert.deepEqual(files(modern), files(path.join(root, 'dist')))
})

test('both entry points expose the same runtime exports including re-exports', (t) => {
  const require = createRequire(import.meta.url)
  const native = require.resolve('react-native')
  const previous = require.cache[native]
  t.after(() => {
    if (previous) require.cache[native] = previous
    else delete require.cache[native]
  })
  require.cache[native] = {
    loaded: true,
    exports: {
      Platform: { OS: 'ios', select: (options) => options.ios ?? options.default },
      StyleSheet: { create: (styles) => styles },
    },
  }

  const legacy = require('../dist/index.js')
  const modernEntry = require('../dist/modern/index.js')
  assert.deepEqual(Object.keys(modernEntry).sort(), Object.keys(legacy).sort())
  for (const entry of [legacy, modernEntry]) {
    assert.equal(typeof entry.PostHog, 'function')
    assert.equal(entry.default, entry.PostHog)
  }
})

test('modern output preserves classes and async methods', () => {
  const code = readFileSync(path.join(modern, 'posthog-rn.js'), 'utf8')
  assert.match(code, /class PostHog/)
  assert.match(code, /async ready/)
})

test('modern modules avoid Babel runtime and downlevel helpers', () => {
  for (const file of readdirSync(modern, { recursive: true }).filter((name) => name.endsWith('.js'))) {
    const code = readFileSync(path.join(modern, file), 'utf8')
    assert.doesNotMatch(
      code,
      /@babel\/runtime|\b_(?:asyncToGenerator|regenerator\w*|createClass|classCallCheck|slicedToArray|objectSpread)\d*\b/,
      file
    )
  }
})
