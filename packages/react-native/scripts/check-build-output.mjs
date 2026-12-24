import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const packageRoot = path.resolve(fileURLToPath(new URL('../', import.meta.url)))
const packageRootPosix = packageRoot.split(path.sep).join('/')
const dist = path.join(packageRoot, 'dist')

test('built JavaScript omits development JSX metadata and build paths', () => {
  const files = readdirSync(dist, { recursive: true }).filter((file) => file.endsWith('.js'))
  assert.ok(files.length > 0, 'Expected built JavaScript files in dist/')

  for (const file of files) {
    const code = readFileSync(path.join(dist, file), 'utf8')
    assert.doesNotMatch(code, /\b_jsxFileName\b/, `${file}: contains development _jsxFileName`)
    assert.doesNotMatch(code, /\bjsxDEV\b/, `${file}: contains development jsxDEV`)
    assert.ok(!code.includes(packageRoot) && !code.includes(packageRootPosix), `${file}: contains absolute build path`)
  }
})
