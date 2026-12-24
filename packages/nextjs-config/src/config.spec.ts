import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import type { NextConfig } from 'next'
import * as utils from './utils'
import { PosthogWebpackPlugin, type PluginConfig } from '@posthog/webpack-plugin'
import { installedHogPath, MISSING_CREDENTIALS_WARNING } from '@posthog/plugin-utils'
import { withPostHogConfig } from './config'

vi.mock('next/package.json', () => ({ default: { version: '16.3.8' } }))

vi.mock('@posthog/webpack-plugin', async (importOriginal) => {
  const original = await importOriginal<typeof import('@posthog/webpack-plugin')>()
  return {
    ...original,
    PosthogWebpackPlugin: vi.fn(
      (...args: ConstructorParameters<typeof original.PosthogWebpackPlugin>) =>
        new original.PosthogWebpackPlugin(...args)
    ),
  }
})

const pluginConfig: PluginConfig = {
  personalApiKey: 'phx_test',
  projectId: '1',
  cliBinaryPath: 'hog',
  sourcemaps: {
    enabled: true,
    deleteAfterUpload: true,
  },
}

async function resolveNextConfig(
  userConfig: NextConfig,
  posthogConfig = pluginConfig,
  phase = 'phase-production-build'
): Promise<NextConfig> {
  const configFunction = withPostHogConfig(userConfig, posthogConfig)

  return configFunction(phase, { defaultConfig: {} })
}

function getPostHogPlugin(config: NextConfig, isServer: boolean): PosthogWebpackPlugin {
  const webpackConfig = config.webpack?.({ plugins: [] }, { isServer } as any)
  return webpackConfig.plugins.at(-1) as PosthogWebpackPlugin
}

function expectRuntimeRelease(releaseId: string | undefined) {
  expect(PosthogWebpackPlugin).toHaveBeenCalledTimes(2)
  for (const call of [1, 2]) {
    expect(PosthogWebpackPlugin).toHaveBeenNthCalledWith(call, expect.anything(), true, { mode: 'runtime', releaseId })
  }
}

describe('withPostHogConfig webpack sourcemaps', () => {
  const originalArgv = process.argv

  beforeEach(() => {
    vi.stubEnv('WEBPACK', '1')
    vi.stubEnv('TURBOPACK', '')
    vi.stubEnv('POSTHOG_RELEASE_ID', '')
    vi.stubEnv('NEXT_PRIVATE_WORKER', undefined)
    vi.stubEnv('NEXT_PRIVATE_BUILD_WORKER', undefined)
    vi.spyOn(utils, 'resolveReleaseId').mockResolvedValue('webpack-release')
  })

  afterEach(() => {
    process.argv = originalArgv
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('uses webpack instrumentation for Next 16 --webpack, without the Turbopack upload hook', async () => {
    process.argv = ['node', 'next', 'build', '--webpack']
    vi.stubEnv('WEBPACK', undefined)
    vi.stubEnv('TURBOPACK', undefined)
    const userHook = vi.fn()
    const userWebpack = vi.fn((config) => config)
    const config = await resolveNextConfig({
      webpack: userWebpack,
      compiler: { runAfterProductionCompile: userHook },
    })

    expect(utils.getNextJsVersion()).toBe('16.3.8')
    expect(config.turbopack).toBeUndefined()
    expect(config.compiler?.runAfterProductionCompile).toBe(userHook)
    expect(config.env).toEqual({ POSTHOG_RELEASE_ID: 'webpack-release' })
    expect(utils.resolveReleaseId).toHaveBeenCalledTimes(1)
    getPostHogPlugin(config, false)
    getPostHogPlugin(config, true)
    expect(userWebpack).toHaveBeenCalledTimes(2)
    expectRuntimeRelease('webpack-release')
  })

  it.each([
    ['NEXT_PRIVATE_WORKER', 'phase-development-server'],
    ['NEXT_PRIVATE_BUILD_WORKER', 'phase-production-build'],
  ])('installs webpack instrumentation in %s without inherited CLI flags', async (marker, phase) => {
    process.argv = ['node', 'next-worker.js']
    vi.stubEnv('WEBPACK', undefined)
    vi.stubEnv('TURBOPACK', undefined)
    vi.stubEnv(marker, '1')
    const userHook = vi.fn()
    const config = await resolveNextConfig({ compiler: { runAfterProductionCompile: userHook } }, pluginConfig, phase)

    expect(config.turbopack).toBeUndefined()
    expect(config.compiler?.runAfterProductionCompile).toBe(userHook)
    getPostHogPlugin(config, false)
    getPostHogPlugin(config, true)
    if (phase === 'phase-production-build') {
      expect(config.env).toEqual({ POSTHOG_RELEASE_ID: 'webpack-release' })
      expectRuntimeRelease('webpack-release')
      expect(utils.resolveReleaseId).toHaveBeenCalledTimes(1)
    } else {
      expect(config.env).toBeUndefined()
      expectRuntimeRelease(undefined)
      expect(utils.resolveReleaseId).not.toHaveBeenCalled()
    }
  })

  it('selects the integration once rather than redetecting it in each hook builder', async () => {
    const detectBundler = vi.spyOn(utils, 'isTurbopackEnabled')
    const config = await resolveNextConfig({})
    getPostHogPlugin(config, false)
    getPostHogPlugin(config, true)
    expect(detectBundler).toHaveBeenCalledTimes(1)
  })

  it('resolves one release for compiled client code and externalized server SDKs', async () => {
    const configFunction = withPostHogConfig({}, pluginConfig)
    const first = await configFunction('phase-production-build', { defaultConfig: {} })
    const second = await configFunction('phase-production-build', { defaultConfig: {} })

    expect(first.env).toEqual({ POSTHOG_RELEASE_ID: 'webpack-release' })
    expect(second.env).toEqual(first.env)
    expect(utils.resolveReleaseId).toHaveBeenCalledTimes(1)
    expect(first.turbopack).toBeUndefined()
    getPostHogPlugin(first, false)
    getPostHogPlugin(first, true)
    expectRuntimeRelease('webpack-release')
    expect(process.env.POSTHOG_RELEASE_ID).toBe('')
  })

  it.each([
    [{ EXISTING: 'value', POSTHOG_RELEASE_ID: ' configured-release ' }, 'configured-release'],
    [{ EXISTING: 'value', POSTHOG_RELEASE_ID: ' ' }, 'environment-release'],
  ])('uses an explicit release without resolving another one', async (env, expected) => {
    vi.stubEnv('POSTHOG_RELEASE_ID', ' environment-release ')
    const config = await resolveNextConfig({ env })

    expect(config.env).toEqual({ EXISTING: 'value', POSTHOG_RELEASE_ID: expected })
    expect(utils.resolveReleaseId).not.toHaveBeenCalled()
    getPostHogPlugin(config, false)
    getPostHogPlugin(config, true)
    expectRuntimeRelease(expected)
  })

  it('leaves symbol-set mode on its existing path', async () => {
    const config = await resolveNextConfig(
      {},
      {
        ...pluginConfig,
        sourcemaps: { releaseMode: 'symbol-set' },
      }
    )

    expect(config.env).toBeUndefined()
    expect(utils.resolveReleaseId).not.toHaveBeenCalled()
    getPostHogPlugin(config, false)
    expect(PosthogWebpackPlugin).toHaveBeenCalledWith(expect.anything(), true, {
      mode: 'runtime',
      releaseId: undefined,
    })
  })

  it('does not resolve a release or add a plugin when source maps are disabled', async () => {
    const userWebpack = vi.fn((config) => config)
    const userCompiler = { runAfterProductionCompile: vi.fn() }
    const config = await resolveNextConfig(
      { webpack: userWebpack, compiler: userCompiler },
      { ...pluginConfig, sourcemaps: { enabled: false } }
    )

    expect(config.webpack).toBe(userWebpack)
    expect(config.compiler).toBe(userCompiler)
    expect(config.env).toBeUndefined()
    expect(utils.resolveReleaseId).not.toHaveBeenCalled()
    config.webpack?.({ plugins: [] }, {} as any)
    expect(PosthogWebpackPlugin).not.toHaveBeenCalled()
  })

  it.each(['phase-development-server', 'phase-production-server'])(
    'does not resolve a release during %s',
    async (phase) => {
      const configFunction = withPostHogConfig({}, pluginConfig)
      await configFunction(phase, { defaultConfig: {} })
      expect(utils.resolveReleaseId).not.toHaveBeenCalled()
    }
  )

  it.each(['missing', 'failed'])('continues without late injection when release resolution is %s', async (result) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    if (result === 'failed') vi.mocked(utils.resolveReleaseId).mockRejectedValue(new Error('offline'))
    else vi.mocked(utils.resolveReleaseId).mockResolvedValue(undefined)

    const config = await resolveNextConfig(
      {},
      { ...pluginConfig, sourcemaps: { ...pluginConfig.sourcemaps, failOnError: false } }
    )

    expect(config.env).toBeUndefined()
    getPostHogPlugin(config, false)
    getPostHogPlugin(config, true)
    expectRuntimeRelease(undefined)
    if (result === 'failed') expect(warn).toHaveBeenCalled()
  })

  it('fails the build by default when release resolution fails', async () => {
    vi.mocked(utils.resolveReleaseId).mockRejectedValue(new Error('offline'))

    await expect(resolveNextConfig({})).rejects.toThrow('offline')
  })

  it('deletes server sourcemaps and excludes them from output file tracing', async () => {
    const config = await resolveNextConfig({})

    expect(config.outputFileTracingExcludes).toEqual({
      '*': ['.next/server/**/*.map'],
    })
    expect(getPostHogPlugin(config, true).resolvedConfig.sourcemaps.deleteAfterUpload).toBe(true)
  })

  it('preserves output file tracing exclusions and uses a custom distDir', async () => {
    const config = await resolveNextConfig({
      distDir: 'build',
      outputFileTracingExcludes: {
        '*': ['./existing/**/*'],
        '/api/test': ['./api-only/**/*'],
      },
    })

    expect(config.outputFileTracingExcludes).toEqual({
      '*': ['./existing/**/*', 'build/server/**/*.map'],
      '/api/test': ['./api-only/**/*'],
    })
  })

  it('excludes server sourcemaps under experimental on Next 13.2 to 14, keeping the user settings', async () => {
    // Those versions ignore the top-level key, and before 14.1 a `*` route key misses every route.
    vi.spyOn(utils, 'outputFileTracingExcludesLocation').mockReturnValue('experimental')

    const config = await resolveNextConfig({
      experimental: {
        serverActions: { bodySizeLimit: '2mb' },
        outputFileTracingExcludes: { '**': ['./existing/**/*'] },
      } as NextConfig['experimental'],
    })

    expect(config.experimental).toEqual({
      serverActions: { bodySizeLimit: '2mb' },
      outputFileTracingExcludes: { '**': ['./existing/**/*', '.next/server/**/*.map'] },
    })
    expect(config).not.toHaveProperty('outputFileTracingExcludes')
  })

  it('sets no trace exclusion on a Next version without one', async () => {
    vi.spyOn(utils, 'outputFileTracingExcludesLocation').mockReturnValue(undefined)

    const config = await resolveNextConfig({})

    expect(config).not.toHaveProperty('outputFileTracingExcludes')
    expect(config.experimental).toBeUndefined()
  })

  it('keeps server sourcemaps when deleteAfterUpload is disabled', async () => {
    const outputFileTracingExcludes = {
      '*': ['./existing/**/*'],
    }
    const config = await resolveNextConfig(
      { outputFileTracingExcludes },
      {
        ...pluginConfig,
        sourcemaps: {
          ...pluginConfig.sourcemaps,
          deleteAfterUpload: false,
        },
      }
    )

    expect(config.outputFileTracingExcludes).toBe(outputFileTracingExcludes)
    expect(getPostHogPlugin(config, true).resolvedConfig.sourcemaps.deleteAfterUpload).toBe(false)
  })
})

describe('withPostHogConfig Turbopack sourcemap hook', () => {
  let distDir: string

  beforeEach(async () => {
    vi.stubEnv('TURBOPACK', '1')
    vi.stubEnv('NEXT_PRIVATE_WORKER', undefined)
    vi.stubEnv('NEXT_PRIVATE_BUILD_WORKER', undefined)
    vi.stubEnv('POSTHOG_RELEASE_ID', '')
    distDir = await fs.mkdtemp(path.join(os.tmpdir(), 'posthog-next-hook-'))
    await fs.mkdir(path.join(distDir, 'static'))
    await fs.mkdir(path.join(distDir, 'server/chunks/ssr'), { recursive: true })
    for (const directory of ['server/chunks', 'server/chunks/ssr']) {
      await fs.writeFile(
        path.join(distDir, directory, '[turbopack]_runtime.js'),
        'const loaded = true;\n//# sourceMappingURL=[turbopack]_runtime.js.map\n'
      )
    }
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    await fs.rm(distDir, { recursive: true, force: true })
  })

  it.each([true, false])(
    'runs the user hook before upload and only strips deleted maps (delete=%s)',
    async (deleteAfterUpload) => {
      const files = {
        'deleted.js': 'a();\n//# sourceMappingURL=deleted.js.map\n',
        'retained.js': 'b();\n//# sourceMappingURL=retained.js.map\n',
        'missing.js': 'c();\n//# sourceMappingURL=missing.js.map\n',
        'remote.js': 'd();\n//# sourceMappingURL=https://cdn.example.com/remote.map\n',
        'inline.js': 'e();\n//# sourceMappingURL=data:application/json;base64,e30=\n',
      }
      for (const [file, code] of Object.entries(files)) await fs.writeFile(path.join(distDir, 'static', file), code)
      await fs.writeFile(path.join(distDir, 'static/deleted.js.map'), '{}')
      await fs.writeFile(path.join(distDir, 'static/retained.js.map'), '{}')
      const order: string[] = []
      const userHook = vi.fn(async () => {
        order.push('user')
      })
      const processMaps = vi.spyOn(utils, 'processSourceMaps').mockImplementation(async () => {
        order.push('upload')
        expect(await fs.readFile(path.join(distDir, 'static/deleted.js'), 'utf8')).toBe(files['deleted.js'])
        if (deleteAfterUpload) await fs.rm(path.join(distDir, 'static/deleted.js.map'))
      })
      const config = await resolveNextConfig(
        { compiler: { runAfterProductionCompile: userHook } },
        {
          ...pluginConfig,
          sourcemaps: { enabled: true, deleteAfterUpload, releaseMode: 'symbol-set' },
        }
      )
      await config.compiler!.runAfterProductionCompile!({ distDir, projectDir: distDir })
      expect(order).toEqual(['user', 'upload'])
      expect(userHook).toHaveBeenCalledWith({ distDir, projectDir: distDir })
      expect(processMaps).toHaveBeenCalledTimes(1)
      expect(processMaps).toHaveBeenCalledWith(expect.anything(), distDir, 'process')
      for (const [file, code] of Object.entries(files)) {
        const stripped = deleteAfterUpload && (file === 'deleted.js' || file === 'missing.js')
        expect(await fs.readFile(path.join(distDir, 'static', file), 'utf8')).toBe(
          stripped ? code.split('\n')[0] + '\n' : code
        )
      }
    }
  )

  it.each(['NEXT_PRIVATE_WORKER', 'NEXT_PRIVATE_BUILD_WORKER'])(
    'retains native Turbopack instrumentation in %s when TURBOPACK is forwarded',
    async (marker) => {
      vi.stubEnv(marker, '1')
      vi.stubEnv('TURBOPACK', 'auto')
      vi.spyOn(utils, 'resolveReleaseId').mockResolvedValue('turbopack-release')
      const processMaps = vi.spyOn(utils, 'processSourceMaps').mockResolvedValue(undefined)
      const userWebpack = vi.fn((config) => config)
      const config = await resolveNextConfig({ webpack: userWebpack })

      expect(config.webpack).toBe(userWebpack)
      expect(config.turbopack).toEqual({ debugIds: true })
      expect(config.env).toEqual({ POSTHOG_RELEASE_ID: 'turbopack-release' })
      await config.compiler!.runAfterProductionCompile!({ distDir, projectDir: distDir })
      expect(processMaps).toHaveBeenCalledWith(expect.anything(), distDir, 'upload')
      expect(PosthogWebpackPlugin).not.toHaveBeenCalled()
    }
  )

  it('composes compiler hooks without mutating or repeatedly wrapping the user config', async () => {
    vi.spyOn(utils, 'resolveReleaseId').mockResolvedValue('turbopack-release')
    const processMaps = vi.spyOn(utils, 'processSourceMaps').mockResolvedValue(undefined)
    const userHook = vi.fn()
    const userCompiler = Object.freeze({ removeConsole: true, runAfterProductionCompile: userHook })
    const configFunction = withPostHogConfig({ compiler: userCompiler }, pluginConfig)

    for (let i = 0; i < 2; i++) {
      const config = await configFunction('phase-production-build', { defaultConfig: {} })
      expect(config.compiler).not.toBe(userCompiler)
      expect(config.compiler?.removeConsole).toBe(true)
      await config.compiler!.runAfterProductionCompile!({ distDir, projectDir: distDir })
    }
    expect(userCompiler.runAfterProductionCompile).toBe(userHook)
    expect(userHook).toHaveBeenCalledTimes(2)
    expect(processMaps).toHaveBeenCalledTimes(2)
  })

  it('uses the hog plugin-utils installs instead of a workspace binary for release resolution and upload', async () => {
    vi.spyOn(utils, 'supportsTurbopackDebugIds').mockReturnValue(true)
    const resolveRelease = vi.spyOn(utils, 'resolveReleaseId').mockResolvedValue('release-id')
    const processMaps = vi.spyOn(utils, 'processSourceMaps').mockResolvedValue(undefined)
    const workspaceBinDir = path.join(distDir, 'node_modules/.bin')
    await fs.mkdir(workspaceBinDir, { recursive: true })
    await fs.writeFile(path.join(workspaceBinDir, 'hog'), 'outdated workspace CLI')
    vi.spyOn(process, 'cwd').mockReturnValue(distDir)
    vi.stubEnv('PATH', workspaceBinDir)
    const ownCliPath = installedHogPath()

    const config = await resolveNextConfig({}, { ...pluginConfig, cliBinaryPath: undefined })
    await config.compiler!.runAfterProductionCompile!({ distDir, projectDir: distDir })

    expect(resolveRelease).toHaveBeenCalledWith(expect.objectContaining({ cliBinaryPath: ownCliPath }))
    expect(processMaps).toHaveBeenCalledWith(expect.objectContaining({ cliBinaryPath: ownCliPath }), distDir, 'upload')
  })

  it('enables native debug IDs and embeds one automatically resolved release id', async () => {
    vi.spyOn(utils, 'supportsTurbopackDebugIds').mockReturnValue(true)
    const resolveRelease = vi.spyOn(utils, 'resolveReleaseId').mockResolvedValue('resolved-release-id')
    const configFunction = withPostHogConfig({ turbopack: { root: '/project' } }, pluginConfig)

    const first = await configFunction('phase-production-build', { defaultConfig: {} })
    const second = await configFunction('phase-production-build', { defaultConfig: {} })

    expect(first.turbopack).toEqual({ root: '/project', debugIds: true })
    expect(first.env).toEqual({ POSTHOG_RELEASE_ID: 'resolved-release-id' })
    expect(second.env).toEqual({ POSTHOG_RELEASE_ID: 'resolved-release-id' })
    expect(resolveRelease).toHaveBeenCalledTimes(1)
  })

  it('prefers an explicit release id and preserves the user environment', async () => {
    vi.spyOn(utils, 'supportsTurbopackDebugIds').mockReturnValue(true)
    const resolveRelease = vi.spyOn(utils, 'resolveReleaseId')

    const config = await resolveNextConfig({
      env: { EXISTING: 'value', POSTHOG_RELEASE_ID: '  configured-release-id  ' },
    })

    expect(config.env).toEqual({ EXISTING: 'value', POSTHOG_RELEASE_ID: 'configured-release-id' })
    expect(resolveRelease).not.toHaveBeenCalled()
  })

  it('prefers the build environment release id when the config does not set one', async () => {
    vi.spyOn(utils, 'supportsTurbopackDebugIds').mockReturnValue(true)
    vi.stubEnv('POSTHOG_RELEASE_ID', '  build-release-id  ')
    const resolveRelease = vi.spyOn(utils, 'resolveReleaseId')

    const config = await resolveNextConfig({ env: { EXISTING: 'value', POSTHOG_RELEASE_ID: '  ' } })

    expect(config.env).toEqual({ EXISTING: 'value', POSTHOG_RELEASE_ID: 'build-release-id' })
    expect(resolveRelease).not.toHaveBeenCalled()
  })

  it('inserts the release in server bootstraps before upload without altering other chunks', async () => {
    const releaseId = 'release-"\\\\\nwith-newline'
    vi.spyOn(utils, 'resolveReleaseId').mockResolvedValue(releaseId)
    const serverChunk = path.join(distDir, 'server/chunks/[root-of-the-server]__hash._.js')
    const browserChunk = path.join(distDir, 'static/hashed.js')
    await fs.writeFile(serverChunk, 'const server = true;\n//# debugId=server\n')
    await fs.writeFile(browserChunk, 'const browser = true;\n//# debugId=browser\n')
    const originalRuntime = await fs.readFile(path.join(distDir, 'server/chunks/[turbopack]_runtime.js'), 'utf8')
    let uploadedRuntime: string | undefined
    vi.spyOn(utils, 'processSourceMaps').mockImplementation(async () => {
      uploadedRuntime = await fs.readFile(path.join(distDir, 'server/chunks/[turbopack]_runtime.js'), 'utf8')
    })
    const config = await resolveNextConfig({})
    await config.compiler!.runAfterProductionCompile!({ distDir, projectDir: distDir })
    await config.compiler!.runAfterProductionCompile!({ distDir, projectDir: distDir })

    for (const directory of ['server/chunks', 'server/chunks/ssr']) {
      const runtime = await fs.readFile(path.join(distDir, directory, '[turbopack]_runtime.js'), 'utf8')
      expect(runtime).toContain(originalRuntime.split('//# sourceMappingURL')[0])
      expect(runtime.endsWith('//# sourceMappingURL=[turbopack]_runtime.js.map\n')).toBe(true)
      expect(runtime.match(/posthog-server-release/g)).toHaveLength(1)
      expect(runInNewContext(runtime + '\nglobalThis._posthogReleaseId', { globalThis: {} })).toBe(releaseId)
      expect(
        runInNewContext(runtime + '\nglobalThis._posthogReleaseId', { globalThis: { _posthogReleaseId: 'existing' } })
      ).toBe('existing')
    }
    expect(uploadedRuntime).toContain('posthog-server-release')
    expect(await fs.readFile(serverChunk, 'utf8')).toBe('const server = true;\n//# debugId=server\n')
    expect(await fs.readFile(browserChunk, 'utf8')).toBe('const browser = true;\n//# debugId=browser\n')
  })

  it.each([true, false])('honours failOnError=%s when Turbopack release resolution fails', async (failOnError) => {
    vi.spyOn(utils, 'supportsTurbopackDebugIds').mockReturnValue(true)
    vi.spyOn(utils, 'resolveReleaseId').mockRejectedValue(new Error('offline'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const config = resolveNextConfig({}, { ...pluginConfig, sourcemaps: { ...pluginConfig.sourcemaps, failOnError } })

    if (failOnError) {
      await expect(config).rejects.toThrow('offline')
    } else {
      expect((await config).env).toBeUndefined()
      expect(warn).toHaveBeenCalled()
    }
  })

  it.each([
    { failOnError: true, deleteAfterUpload: true, nativeDebugIds: true },
    { failOnError: false, deleteAfterUpload: true, nativeDebugIds: true },
    { failOnError: false, deleteAfterUpload: true, nativeDebugIds: false },
    { failOnError: false, deleteAfterUpload: false, nativeDebugIds: true },
  ])(
    'deletes unuploaded maps before applying %o to a failed upload',
    async ({ failOnError, deleteAfterUpload, nativeDebugIds }) => {
      vi.spyOn(utils, 'supportsTurbopackDebugIds').mockReturnValue(nativeDebugIds)
      vi.spyOn(utils, 'resolveReleaseId').mockResolvedValue(undefined)
      vi.spyOn(utils, 'processSourceMaps').mockRejectedValue(new Error('bad key'))
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const source = 'a();\n//# sourceMappingURL=app.js.map\n'
      await fs.writeFile(path.join(distDir, 'static/app.js'), source)
      await fs.writeFile(path.join(distDir, 'static/app.js.map'), '{}')
      await fs.writeFile(path.join(distDir, 'server/app.js.map'), '{}')
      const config = await resolveNextConfig(
        {},
        { ...pluginConfig, sourcemaps: { ...pluginConfig.sourcemaps, deleteAfterUpload, failOnError } }
      )

      const hook = config.compiler!.runAfterProductionCompile!({ distDir, projectDir: distDir })

      if (failOnError) {
        await expect(hook).rejects.toThrow(
          'PostHog sourcemap processing failed (set sourcemaps.failOnError to false to continue the build): bad key'
        )
      } else {
        await expect(hook).resolves.toBeUndefined()
        expect(logError).toHaveBeenCalledWith(expect.any(String), 'bad key')
      }
      for (const map of ['static/app.js.map', 'server/app.js.map']) {
        const access = fs.access(path.join(distDir, map))
        await (deleteAfterUpload ? expect(access).rejects.toThrow() : expect(access).resolves.toBeUndefined())
      }
      expect(await fs.readFile(path.join(distDir, 'static/app.js'), 'utf8')).toBe(
        deleteAfterUpload && !nativeDebugIds ? 'a();\n' : source
      )
    }
  )

  describe('when hog exits 3', () => {
    beforeEach(() => {
      vi.stubEnv('HOG_PERSONAL_API_KEY', '')
      vi.spyOn(utils, 'supportsTurbopackDebugIds').mockReturnValue(true)
      vi.spyOn(utils, 'resolveReleaseId').mockResolvedValue(undefined)
      vi.spyOn(utils, 'processSourceMaps').mockRejectedValue(
        Object.assign(new Error('Command failed with code 3'), { exitCode: 3 })
      )
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    afterEach(() => {
      vi.unstubAllEnvs()
    })

    const runHook = async (sourcemaps: Partial<PluginConfig['sourcemaps']>, personalApiKey?: string) => {
      await fs.writeFile(path.join(distDir, 'static/app.js.map'), '{}')
      const config = await resolveNextConfig(
        {},
        { ...pluginConfig, personalApiKey, sourcemaps: { ...pluginConfig.sourcemaps, ...sourcemaps } }
      )
      return config.compiler!.runAfterProductionCompile!({ distDir, projectDir: distDir })
    }

    it('deletes unuploaded maps and keeps building without credentials, even with failOnError', async () => {
      await expect(runHook({ failOnError: true })).resolves.toBeUndefined()

      await expect(fs.access(path.join(distDir, 'static/app.js.map'))).rejects.toThrow()
      expect(console.warn).toHaveBeenCalledWith(`[@posthog/nextjs-config] ${MISSING_CREDENTIALS_WARNING}`)
      expect(console.error).not.toHaveBeenCalled()
    })

    it('fails with failOnError when the build gave hog a key, since the key needs fixing', async () => {
      await expect(runHook({ failOnError: true }, 'phx_test')).rejects.toThrow('PostHog sourcemap processing failed')

      await expect(fs.access(path.join(distDir, 'static/app.js.map'))).rejects.toThrow()
    })
  })

  async function turbopackHookWithCacheReadError(upload: 'fails' | 'succeeds', code: string, distDirOverride?: string) {
    vi.spyOn(utils, 'supportsTurbopackDebugIds').mockReturnValue(true)
    vi.spyOn(utils, 'resolveReleaseId').mockResolvedValue(undefined)
    if (upload === 'fails') vi.spyOn(utils, 'processSourceMaps').mockRejectedValue(new Error('bad key'))
    else vi.spyOn(utils, 'processSourceMaps').mockResolvedValue(undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    await fs.writeFile(path.join(distDir, 'static/app.js.map'), '{}')
    await fs.mkdir(path.join(distDir, 'cache'))
    const readdir = fs.readdir
    vi.spyOn(fs, 'readdir').mockImplementation(((dir: string, options: any) =>
      dir === path.join(distDir, 'cache')
        ? Promise.reject(Object.assign(new Error(`cache: ${code}`), { code }))
        : readdir(dir, options)) as typeof fs.readdir)
    const config = await resolveNextConfig(
      {},
      { ...pluginConfig, sourcemaps: { ...pluginConfig.sourcemaps, failOnError: false } }
    )
    const hook = config.compiler!.runAfterProductionCompile!({
      distDir: distDirOverride ?? distDir,
      projectDir: distDir,
    })
    return { hook, logError }
  }

  it('fails the build when a folder cannot be read while deleting maps left by a failed upload', async () => {
    const { hook } = await turbopackHookWithCacheReadError('fails', 'EACCES')

    await expect(hook).rejects.toThrow('cache: EACCES')
    await expect(fs.access(path.join(distDir, 'static/app.js.map'))).rejects.toThrow()
  })

  it('logs and continues when a folder cannot be read while deleting uploaded maps', async () => {
    const { hook, logError } = await turbopackHookWithCacheReadError('succeeds', 'EACCES')

    await expect(hook).resolves.toBeUndefined()
    expect(logError).toHaveBeenCalledWith(
      '[@posthog/nextjs-config] PostHog sourcemaps uploaded, but could not be deleted:',
      'cache: EACCES'
    )
    await expect(fs.access(path.join(distDir, 'static/app.js.map'))).rejects.toThrow()
  })

  it.each(['fails', 'succeeds'] as const)(
    'ignores a folder that disappears while deleting maps when the upload %s',
    async (upload) => {
      const { hook, logError } = await turbopackHookWithCacheReadError(upload, 'ENOENT')

      await expect(hook).resolves.toBeUndefined()
      expect(logError).not.toHaveBeenCalledWith(expect.stringContaining('could not be deleted'), expect.anything())
      await expect(fs.access(path.join(distDir, 'static/app.js.map'))).rejects.toThrow()
    }
  )

  it.each(['fails', 'succeeds'] as const)('continues when distDir does not exist and the upload %s', async (upload) => {
    const { hook, logError } = await turbopackHookWithCacheReadError(upload, 'EACCES', path.join(distDir, 'missing'))

    await expect(hook).resolves.toBeUndefined()
    expect(logError).not.toHaveBeenCalledWith(expect.stringContaining('could not be deleted'), expect.anything())
  })

  it('fails the build when an uploaded map that was found cannot be removed', async () => {
    vi.spyOn(utils, 'supportsTurbopackDebugIds').mockReturnValue(true)
    vi.spyOn(utils, 'resolveReleaseId').mockResolvedValue(undefined)
    vi.spyOn(utils, 'processSourceMaps').mockResolvedValue(undefined)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await fs.writeFile(path.join(distDir, 'static/app.js.map'), '{}')
    vi.spyOn(fs, 'rm').mockRejectedValue(Object.assign(new Error('read-only file system'), { code: 'EROFS' }))
    const config = await resolveNextConfig({})

    await expect(config.compiler!.runAfterProductionCompile!({ distDir, projectDir: distDir })).rejects.toThrow(
      'read-only file system'
    )
  })

  it('uploads native debug ID maps without rewriting JavaScript', async () => {
    vi.spyOn(utils, 'supportsTurbopackDebugIds').mockReturnValue(true)
    vi.spyOn(utils, 'resolveReleaseId').mockResolvedValue(undefined)
    const source = 'a();\n//# debugId=00000000-0000-4000-8000-000000000001\n//# sourceMappingURL=app.js.map\n'
    await fs.writeFile(path.join(distDir, 'static/app.js'), source)
    await fs.writeFile(path.join(distDir, 'static/app.js.map'), '{}')
    await fs.writeFile(path.join(distDir, 'server/app.js.map'), '{}')
    const processMaps = vi.spyOn(utils, 'processSourceMaps').mockImplementation(async () => undefined)
    const config = await resolveNextConfig({})

    await config.compiler!.runAfterProductionCompile!({ distDir, projectDir: distDir })

    expect(processMaps).toHaveBeenCalledWith(
      expect.objectContaining({ cliBinaryPath: pluginConfig.cliBinaryPath }),
      distDir,
      'upload'
    )
    expect(await fs.readFile(path.join(distDir, 'static/app.js'), 'utf8')).toBe(source)
    await expect(fs.access(path.join(distDir, 'static/app.js.map'))).rejects.toThrow()
    await expect(fs.access(path.join(distDir, 'server/app.js.map'))).rejects.toThrow()
  })
})
