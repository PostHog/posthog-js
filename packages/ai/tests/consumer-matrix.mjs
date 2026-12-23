import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const tests = dirname(fileURLToPath(import.meta.url))
const root = resolve(tests, '../../..')

/**
 * `name` picks `fixtures/<name>-consumer` and the `<NAME>_CONSUMER_OFFLINE` switch.
 * `sources(version)` names the fixture's `.ts` files to type-check as ESM and CJS for that version.
 */
export function runConsumerMatrix({
  name,
  packageName,
  versions,
  label = name,
  extraDependencies = {},
  sources = () => ['client'],
}) {
  const fixture = join(tests, 'fixtures', `${name}-consumer`)
  const offline = process.env[`${name.toUpperCase()}_CONSUMER_OFFLINE`] === '1'
  const directory = mkdtempSync(join(tmpdir(), `posthog-${name}-consumers-`))
  const packageManager = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).packageManager
  // pnpm injects NODE_PATH and an ESM resolve hook into scripts; they would let consumers resolve packages that must stay absent.
  const env = { ...process.env, CI: '1', PREK: '0', NODE_PATH: '', NODE_OPTIONS: '' }
  const pnpmEntry = process.env.npm_execpath
  console.log(`Consumer artifacts: ${directory}`)

  function run(command, args, cwd, log) {
    const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 180000 })
    writeFileSync(join(directory, log), (result.stdout ?? '') + (result.stderr ?? '') + (result.error?.message ?? ''))
    assert.equal(result.status, 0, `${command} ${args.join(' ')} failed; see ${join(directory, log)}`)
    return result.stdout
  }
  function pnpm(args, cwd, log) {
    const script = pnpmEntry && /\.[cm]?js$/.test(pnpmEntry)
    return run(script ? process.execPath : pnpmEntry || 'pnpm', script ? [pnpmEntry, ...args] : args, cwd, log)
  }

  const tarballs = join(directory, 'tarballs')
  mkdirSync(tarballs)
  const dependencies = {}
  for (const [index, workspacePackage] of ['types', 'core', 'node', 'ai'].entries()) {
    const cwd = join(root, 'packages', workspacePackage)
    const manifest = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
    const tarball = join(tarballs, `${index}.tgz`)
    pnpm(['pack', '--out', tarball], cwd, `pack-${workspacePackage}.log`)
    dependencies[manifest.name] = `file:${tarball}`
  }

  for (const version of versions) {
    const consumer = join(directory, version)
    mkdirSync(consumer)
    writeFileSync(
      join(consumer, 'package.json'),
      JSON.stringify(
        {
          private: true,
          packageManager,
          type: 'module',
          dependencies: { ...dependencies, [packageName]: version, ...extraDependencies },
          devDependencies: { typescript: '5.8.2', '@types/node': '22.19.1', '@types/express': '5.0.6' },
        },
        null,
        2
      )
    )
    writeFileSync(
      join(consumer, 'pnpm-workspace.yaml'),
      `minimumReleaseAge: 10080\nautoInstallPeers: false\noverrides: ${JSON.stringify(dependencies)}\n`
    )
    pnpm(['install', '--ignore-scripts', ...(offline ? ['--offline'] : [])], consumer, `install-${version}.log`)
    for (const dependency of Object.keys(dependencies))
      assert.ok(realpathSync(join(consumer, 'node_modules', dependency)).startsWith(realpathSync(consumer)))
    assert.equal(
      JSON.parse(readFileSync(join(consumer, 'node_modules', packageName, 'package.json'), 'utf8')).version,
      version
    )
    cpSync(join(fixture, 'runtime.mjs'), join(consumer, 'runtime.mjs'))
    const stems = sources(version)
    for (const extension of ['mts', 'cts']) {
      for (const stem of stems) cpSync(join(fixture, `${stem}.ts`), join(consumer, `${stem}.${extension}`))
      writeFileSync(
        join(consumer, `tsconfig.${extension}.json`),
        JSON.stringify({
          compilerOptions: {
            strict: true,
            skipLibCheck: false,
            noEmit: true,
            target: 'ES2022',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            types: ['node'],
          },
          files: stems.map((stem) => `${stem}.${extension}`),
        })
      )
      run(
        process.execPath,
        [join(consumer, 'node_modules/typescript/bin/tsc'), '-p', `tsconfig.${extension}.json`, '--pretty', 'false'],
        consumer,
        `types-${version}-${extension}.log`
      )
    }
    console.log(run(process.execPath, ['runtime.mjs', version], consumer, `runtime-${version}.log`).trim())
  }
  console.log(
    `Strict installed-consumer declarations and local runtime checks passed for ${label} ${versions.join(', ')}`
  )
}
