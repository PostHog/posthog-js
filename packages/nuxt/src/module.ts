import { defineNuxtModule, addPlugin, createResolver, addServerPlugin, addImportsDir, getNuxtVersion } from '@nuxt/kit'
import type { Nitro, NitroConfig } from 'nitropack/types'
import type { PostHogConfig } from 'posthog-js'
import type { PostHogOptions } from 'posthog-node'
import type {} from 'nuxt/app'
import {
  buildHogEnv,
  hogMissingCredentials,
  hogStdio,
  MISSING_CREDENTIALS_WARNING,
  resolveCliBinaryPath,
  sourcemapFailureMessage,
  spawnLocal,
  undeletedSourcemapsMessage,
} from '@posthog/plugin-utils'
import { sep } from 'node:path'
import { existsSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'

const DEFAULT_NUXT_HOST = 'https://us.i.posthog.com'

function normalizeApiKey(value?: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizePersonalApiKey(value?: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeHost(value?: unknown): string {
  const normalizedValue = typeof value === 'string' ? value.trim() : ''
  return normalizedValue || DEFAULT_NUXT_HOST
}

type LogLevel = 'debug' | 'info' | 'warn' | 'error'

interface SourcemapsConfig {
  enabled: boolean
  /**
   * A personal API key with the `error_tracking:write` scope. Optional: without one, hog uses the
   * CI job's OIDC token after `hog ci setup` (GitHub Actions, GitLab.com and Depot CI),
   * `HOG_PERSONAL_API_KEY`, or a `hog auth login` on the machine.
   */
  personalApiKey?: string
  projectId?: string
  releaseVersion?: string
  releaseName?: string
  build?: string | number
  logLevel?: LogLevel
  deleteAfterUpload?: boolean
  batchSize?: number
  /**
   * Fail the build when PostHog cannot process or upload the sourcemaps, for example because the
   * personal API key is invalid. Defaults to `true`; set it to `false` to log the error and continue the build.
   * A build that gives hog no credentials (no personal API key, no `hog auth login`, no CI trust policy that
   * covers the run) skips the upload and continues either way. That includes a CI run whose trust policy
   * stopped matching, which hog can't tell from a run the policy leaves out, such as a pull request.
   */
  failOnError?: boolean
}

export interface ModuleOptions {
  host: string
  publicKey: string
  debug?: boolean
  cliBinaryPath?: string
  /**
   * When the browser SDK loads. `'eager'` (default) bundles posthog-js into the entry chunk and initializes it before
   * hydration. `'lazy'` loads posthog-js in a separate chunk once the app is ready, so `usePostHog()` returns
   * `undefined` until then and autocapture and session recording start when it loads.
   */
  clientLoading?: 'eager' | 'lazy'
  clientConfig?: PostHogClientConfig
  serverConfig?: PostHogServerConfig
  sourcemaps: SourcemapsConfig | undefined
  /**
   * Turn the module off, for example in development: `disabled: process.env.NODE_ENV === 'development'`.
   * Nothing is initialized and no events, exceptions or sourcemaps are sent. The composables stay available:
   * `usePostHog()` and `getPostHogServerClient()` return `undefined`, and the feature flag composables hold `undefined`.
   */
  disabled?: boolean
}

declare module '@nuxt/schema' {
  interface NuxtConfig {
    posthogConfig?: Partial<ModuleOptions>
  }
  interface NuxtOptions {
    posthogConfig?: ModuleOptions
  }
}

export interface PostHogCommon {
  publicKey: string
  host: string
  debug?: boolean
}

export type PostHogServerConfig = PostHogOptions & { requestContext?: boolean }
export type PostHogClientConfig = Partial<PostHogConfig>

export default defineNuxtModule<ModuleOptions>({
  meta: {
    name: '@posthog/nuxt',
    configKey: 'posthogConfig',
    compatibility: {
      nuxt: '>=3.7.0',
    },
  },
  defaults: () => ({
    host: 'https://us.i.posthog.com',
    debug: false,
    clientConfig: {},
    serverConfig: {},
  }),

  setup(options, nuxt) {
    const resolver = createResolver(import.meta.url)
    const normalizedPublicKey = normalizeApiKey(options.publicKey)
    const normalizedHost = normalizeHost(options.host)
    // `nuxt prepare` runs on install, where a config error must not fail the install.
    const unsupported = nuxt.options._prepare
      ? []
      : findUnsupportedOptions(
          { clientConfig: options.clientConfig, serverConfig: options.serverConfig },
          'posthogConfig'
        )
    const functionOptions = unsupported.filter((option) => option.kind === 'function').map((option) => option.path)
    const nonPlainOptions = unsupported.filter((option) => option.kind !== 'function')
    if (functionOptions.length > 0 || nonPlainOptions.length > 0) {
      const problems: string[] = []
      if (functionOptions.length > 0) {
        problems.push(
          `[PostHog] ${functionOptions.join(', ')} cannot be a function. Nuxt serializes module options to JSON, so a function set in nuxt.config is dropped and never runs. Remove it from posthogConfig.`
        )
      }
      if (nonPlainOptions.length > 0) {
        const paths = nonPlainOptions.map((option) => `${option.path} (${option.kind})`).join(', ')
        problems.push(
          `[PostHog] ${paths} cannot be a class instance or other non-plain object. Nuxt serializes module options to JSON, which keeps only plain data, so a class instance loses its methods and a RegExp becomes an empty object. Pass plain objects. In autocapture.url_allowlist and autocapture.url_ignorelist, write the pattern as a string. Flags such as i are not kept, so put both cases of each letter in the pattern. For other options a string is an exact value, so a RegExp cannot be set in posthogConfig.`
        )
      }
      throw new Error(problems.join(' '))
    }
    if (options.disabled) {
      // Keep the composables so code that calls them still builds, but load neither SDK.
      addPlugin({ src: resolver.resolve('./runtime/vue-plugin-disabled'), mode: 'client' })
      addImportsDir(resolver.resolve('./runtime/composables'))
      return
    }
    // Pick the plugin at build time: a runtime branch would keep the static posthog-js import in the entry chunk.
    const clientPlugin = options.clientLoading === 'lazy' ? './runtime/vue-plugin-lazy' : './runtime/vue-plugin'
    addPlugin({ src: resolver.resolve(clientPlugin), mode: 'client' })
    const nitroPlugin = Number.parseInt(getNuxtVersion(nuxt), 10) >= 5 ? 'nitro-plugin-v3' : 'nitro-plugin-v2'
    addServerPlugin(resolver.resolve(`./runtime/${nitroPlugin}`))
    addImportsDir(resolver.resolve('./runtime/composables'))

    Object.assign(nuxt.options.runtimeConfig.public, {
      posthog: {
        publicKey: normalizedPublicKey,
        host: normalizedHost,
        debug: options.debug,
      },
      posthogClientConfig: options.clientConfig,
    })

    Object.assign(nuxt.options.runtimeConfig, {
      posthogServerConfig: options.serverConfig,
    })

    // `nuxt prepare` builds nothing, so a sourcemaps config error, such as a cliBinaryPath that points
    // at posthog-cli, fails the build instead of the install.
    if (!options.sourcemaps?.enabled || nuxt.options.dev || nuxt.options._prepare) {
      return
    }

    const sourcemapsConfig = options.sourcemaps
    assertNoRemovedSourcemapOptions(sourcemapsConfig)
    const deleteAfterUpload = sourcemapsConfig.deleteAfterUpload ?? true
    let publicDir: string | undefined
    let serverDir: string | undefined

    nuxt.hook('nitro:init', (nitro: Nitro) => {
      publicDir = nitro.options.output?.publicDir
      serverDir = nitro.options.output?.serverDir
    })

    nuxt.hook('nitro:config', (nitroConfig: NitroConfig) => {
      nitroConfig.rollupConfig = {
        ...(nitroConfig.rollupConfig || {}),
        output: {
          ...(nitroConfig.rollupConfig?.output || {}),
          sourcemapExcludeSources: false, // Make sure to set it (otherwise server sourcemaps will not be generated)
        },
      }
    })

    nuxt.hook('build:before', () => {
      nuxt.options.sourcemap = {
        client: 'hidden',
        server: 'hidden',
      }
    })

    let isBuildProcess = false
    let publicSourcemapsUploaded = false
    let publicSourcemapsError: unknown
    let serverSourcemapsError: unknown
    // Maps that were neither uploaded nor deleted, which would ship with the build.
    let undeletedSourcemapsError: unknown

    const hogEnvOptions = {
      host: normalizedHost,
      projectId: sourcemapsConfig.projectId,
      personalApiKey: normalizePersonalApiKey(sourcemapsConfig.personalApiKey),
      logLevel: sourcemapsConfig.logLevel,
    }

    const hogRunner = () => {
      const cliBinaryPath = resolveCliBinaryPath(options.cliBinaryPath || undefined)
      // Built on the first run, inside the hooks, so an error from it follows failOnError as an upload error does.
      let cliEnv: NodeJS.ProcessEnv | undefined
      return async (args: string[]) => {
        cliEnv ??= buildHogEnv(hogEnvOptions)
        await spawnLocal(cliBinaryPath, args, {
          env: cliEnv,
          cwd: process.cwd(),
          stdio: hogStdio(sourcemapsConfig.logLevel ?? 'info'),
        })
      }
    }

    const cliRunner = hogRunner()
    // hog prints why it stopped, so a skip for missing credentials only adds that the build continues.
    const logSourcemapsError = (context: string, error: unknown) => {
      if (hogMissingCredentials(error, hogEnvOptions)) {
        console.warn(`[PostHog] ${MISSING_CREDENTIALS_WARNING}`)
      } else {
        console.error(context, error)
      }
    }

    nuxt.hook('nitro:build:public-assets', async () => {
      isBuildProcess = true
      if (!publicDir) return
      // hog fails inject and upload when a directory has no sourcemaps, such as the public
      // directory of an API-only app, where posthog-cli uploaded nothing and succeeded.
      if (!(await hasSourcemaps(publicDir))) {
        publicSourcemapsUploaded = true
        return
      }
      try {
        // Inject public sourcemaps
        // This cannot be done in the close hook. https://github.com/PostHog/posthog/issues/30957#issuecomment-2824545454
        await cliRunner(getInjectArgs(publicDir, sourcemapsConfig))
        // Upload here in both deletion modes: this hook runs before Nitro writes the server
        // bundle, so a preset that nests the server directory inside the public one
        // (`cloudflare-pages`) never sends the server chunks through this upload as well.
        // With `deleteAfterUpload` the upload also has to run before Nitro generates its
        // asset manifest.
        await cliRunner(getUploadArgs(publicDir, sourcemapsConfig))
        publicSourcemapsUploaded = true
      } catch (error) {
        publicSourcemapsError = error
        logSourcemapsError('Failed to process public sourcemaps:', error)
        // Nitro lists the maps in its public-asset manifest after this hook, so they cannot be
        // deleted later without breaking the server (#4275). Delete them now so they don't ship.
        if (deleteAfterUpload) {
          const undeleted = await deleteSourcemaps(publicDir)
          undeletedSourcemapsError ??= undeleted
        }
      }
    })

    nuxt.hook('close', async () => {
      // We don't want to run this process during prepare and friends
      if (!isBuildProcess || !serverDir || !publicDir) return
      // Each directory is handled on its own: a failing server command must not skip the
      // public upload retry, which runs when the early upload failed and the maps were kept.
      try {
        // Nitro reports a serverDir for every build but only writes one when it builds a
        // server bundle. `ssr: false` still builds one, so read the directory on disk
        // instead of `nuxt.options.ssr` (#3005). Only injected directories are uploaded:
        // hog fails an upload of chunks that carry no chunk id.
        if (existsSync(serverDir) && (await hasSourcemaps(serverDir))) {
          await cliRunner(getInjectArgs(serverDir, sourcemapsConfig))
          await cliRunner(getUploadArgs(serverDir, sourcemapsConfig))
        }
      } catch (error) {
        serverSourcemapsError = error
        logSourcemapsError(`Failed to process or upload server sourcemaps (${serverDir}):`, error)
        // hog deletes maps only after it uploads them.
        if (deleteAfterUpload) {
          const undeleted = await deleteSourcemaps(serverDir)
          undeletedSourcemapsError ??= undeleted
        }
      }
      if (!publicSourcemapsUploaded && !deleteAfterUpload) {
        try {
          await cliRunner(getUploadArgs(publicDir, sourcemapsConfig))
          publicSourcemapsError = undefined
        } catch (error) {
          publicSourcemapsError = error
          logSourcemapsError(`Failed to upload public sourcemaps (${publicDir}):`, error)
        }
      }
    })

    const failOnError = sourcemapsConfig.failOnError ?? true
    // A throwing close hook skips the close hooks after it, such as the one that disposes Nitro's
    // storage, so the build fails once every close hook has run.
    nuxt.hooks.afterEach((event: { name: string }) => {
      if (event.name !== 'close') return
      const undeleted = undeletedSourcemapsError
      // A build can't log in, so missing credentials never fail it. Each directory's failure counts
      // on its own, so one that only lacked credentials can't hide another that failed.
      const failure = [serverSourcemapsError, publicSourcemapsError].find(
        (error) => error !== undefined && !hogMissingCredentials(error, hogEnvOptions)
      )
      undeletedSourcemapsError = serverSourcemapsError = publicSourcemapsError = undefined
      // Maps that were neither uploaded nor deleted would ship, so this fails even with failOnError: false.
      if (undeleted) throw undeleted
      if (!failOnError || failure === undefined) return
      throw new Error(sourcemapFailureMessage(failure), { cause: failure })
    })
  },
})

type UnsupportedOption = { path: string; kind: string }

function findUnsupportedOptions(value: unknown, path: string): UnsupportedOption[] {
  if (typeof value === 'function') return [{ path, kind: 'function' }]
  if (value === null || typeof value !== 'object') return []
  if (!Array.isArray(value)) {
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== null && Object.getPrototypeOf(prototype) !== null) {
      return [{ path, kind: value.constructor?.name || 'object' }]
    }
  }
  return Object.entries(value).flatMap(([key, child]) => findUnsupportedOptions(child, `${path}.${key}`))
}

// Maps named after a sibling file, outside node_modules, as hog's `--delete-after` finds them.
async function findSourcemaps(directory: string) {
  const files = await readdir(directory, { recursive: true })
  const fileSet = new Set(files)
  return files.filter(
    (file) => file.endsWith('.map') && fileSet.has(file.slice(0, -4)) && !file.split(sep).includes('node_modules')
  )
}

async function hasSourcemaps(directory: string) {
  try {
    return (await findSourcemaps(directory)).length > 0
  } catch {
    // An unreadable directory goes to hog, which reports why.
    return true
  }
}

// Deletes the maps hog didn't upload. Returns an error naming what it couldn't delete, because
// those maps would ship with the build.
async function deleteSourcemaps(directory: string) {
  try {
    const sourcemaps = await findSourcemaps(directory)
    const results = await Promise.allSettled(sourcemaps.map((file) => rm(`${directory}${sep}${file}`, { force: true })))
    const undeleted = results.flatMap((result, index) => {
      if (result.status === 'fulfilled') return []
      console.error(`Failed to delete sourcemap (${sourcemaps[index]}):`, result.reason)
      return [`${directory}${sep}${sourcemaps[index]}`]
    })
    console.warn(
      `Deleted ${results.length - undeleted.length} sourcemaps in ${directory} because they were not uploaded and deleteAfterUpload is enabled.`
    )
    if (undeleted.length > 0) {
      return new Error(undeletedSourcemapsMessage(undeleted))
    }
  } catch (error) {
    console.error(`Failed to delete sourcemaps (${directory}):`, error)
    return new Error(
      `PostHog sourcemaps were not uploaded, and ${directory} could not be read to delete them, so the build was stopped to avoid publishing them.`,
      { cause: error }
    )
  }
  return undefined
}

/** A JavaScript config can still pass options removed in 2.0.0, which would otherwise be ignored. */
function assertNoRemovedSourcemapOptions(sourcemapsConfig: SourcemapsConfig) {
  const replacements = { envId: 'projectId', version: 'releaseVersion', project: 'releaseName' }
  for (const [removed, replacement] of Object.entries(replacements)) {
    if (removed in sourcemapsConfig) {
      throw new Error(
        `[PostHog] sourcemaps.${removed} was removed in @posthog/nuxt 2.0.0. Rename it to sourcemaps.${replacement}.`
      )
    }
  }
}

function getReleaseArgs(sourcemapsConfig: SourcemapsConfig) {
  const processOptions: string[] = []

  const releaseName = sourcemapsConfig.releaseName
  if (releaseName) {
    processOptions.push('--release-name', releaseName)
  }

  const releaseVersion = sourcemapsConfig.releaseVersion
  if (releaseVersion) {
    processOptions.push('--release-version', releaseVersion)
  }

  if (sourcemapsConfig.build !== undefined && sourcemapsConfig.build !== '') {
    processOptions.push('--build', String(sourcemapsConfig.build))
  }

  return processOptions
}

// hog never reads node_modules folders, so the Nitro server's bundled dependencies stay out of
// both commands.
function getInjectArgs(directory: string, sourcemapsConfig: SourcemapsConfig) {
  return ['error-tracking', 'inject', directory, ...getReleaseArgs(sourcemapsConfig)]
}

function getUploadArgs(directory: string, sourcemapsConfig: SourcemapsConfig) {
  // Without the release flags the CLI derives a release from the checkout directory, so each
  // upload creates a second release next to the configured one.
  const processOptions: string[] = [
    'error-tracking',
    'upload',
    directory,
    '--kind',
    'js',
    ...getReleaseArgs(sourcemapsConfig),
  ]

  if (sourcemapsConfig.deleteAfterUpload ?? true) {
    processOptions.push('--delete-after')
  }

  if (sourcemapsConfig.batchSize) {
    processOptions.push('--batch-size', sourcemapsConfig.batchSize.toString())
  }

  return processOptions
}
