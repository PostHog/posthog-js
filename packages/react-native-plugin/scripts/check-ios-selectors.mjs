// The iOS TurboModule category suppresses -Wprotocol, so Clang does not check the Swift
// implementation against the codegen spec. This check derives each spec method's selector and
// asserts that the Swift @objc selectors and the old-architecture RCT_EXTERN_METHODs export it.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(path.join(packageRoot, file), 'utf8')

const spec = read('src/NativePosthogReactNativePlugin.ts')
const swift = read('ios/PosthogReactNativePlugin.swift')
const objc = read('ios/PosthogReactNativePlugin.mm')

// Codegen names a promise method's selector after the method, then each later argument:
// its parameters, then resolve and reject.
const specSelectors = [...spec.matchAll(/^\s+(\w+)\(([^)]*)\): Promise</gm)].map(([, name, params]) => {
  const labels = params
    .split(',')
    .map((param) => param.trim().split(/[?:]/)[0])
    .filter(Boolean)
  return `${name}:${[...labels, 'resolve', 'reject']
    .slice(1)
    .map((label) => `${label}:`)
    .join('')}`
})
assert.ok(specSelectors.length > 0, 'Could not find any promise methods in the codegen spec')

const swiftSelectors = new Set([...swift.matchAll(/@objc\((\w+:[\w:]*)\)/g)].map(([, selector]) => selector))
const objcSelectors = new Set(
  objc
    .split('RCT_EXTERN_METHOD(')
    .slice(1)
    .map((block) => [...block.split(/\)\s*\n\s*\n/)[0].matchAll(/(\w+):\(/g)].map(([, label]) => `${label}:`).join(''))
)

for (const selector of specSelectors) {
  assert.ok(swiftSelectors.has(selector), `ios/PosthogReactNativePlugin.swift lacks @objc(${selector})`)
  assert.ok(objcSelectors.has(selector), `ios/PosthogReactNativePlugin.mm lacks RCT_EXTERN_METHOD(${selector})`)
}
