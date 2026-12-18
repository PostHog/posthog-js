import nextPackage from 'next/package.json' with { type: 'json' }
import semver from 'semver'

import { resolveReleaseId as resolveReleaseIdWithCli, runSourcemapCli } from '@posthog/plugin-utils'
import type { SourcemapCliCommand } from '@posthog/plugin-utils'
import { ResolvedPluginConfig } from '@posthog/webpack-plugin'

export function getNextJsVersion(): string {
  return nextPackage.version
}

export function hasCompilerHook(): boolean {
  const nextJsVersion = getNextJsVersion()
  return semver.gte(nextJsVersion, '15.4.1')
}

export async function processSourceMaps(
  posthogOptions: ResolvedPluginConfig,
  directory: string,
  command: SourcemapCliCommand = 'process'
) {
  await runSourcemapCli(posthogOptions, { directory, command })
}

export async function resolveReleaseId(posthogOptions: ResolvedPluginConfig): Promise<string | undefined> {
  return resolveReleaseIdWithCli(posthogOptions)
}

/**
 * Where this Next version reads `outputFileTracingExcludes`: at the top level from 15, under
 * `experimental` from 13.2, and nowhere before that. A prerelease counts as its release, which
 * most 15 prereleases match.
 */
export function outputFileTracingExcludesLocation(): 'top-level' | 'experimental' | undefined {
  const nextJsVersion = getNextJsVersion()
  if (semver.gte(nextJsVersion, '15.0.0-0')) return 'top-level'
  if (semver.gte(nextJsVersion, '13.2.0-0')) return 'experimental'
  return undefined
}

export function supportsTurbopackDebugIds(): boolean {
  return semver.gte(getNextJsVersion(), '16.0.0')
}

// Helper to detect if Turbopack is enabled
export function isTurbopackEnabled(): boolean {
  // Next does not set WEBPACK for `next build --webpack`. The explicit flag must
  // override the Next 16 default, otherwise webpack skips chunk-ID injection.
  if (process.argv.includes('--webpack')) return false
  // Next sets TURBOPACK=1 for explicit selection, or "auto" for its default.
  if (process.env.TURBOPACK === '1' || process.env.TURBOPACK === 'auto') return true
  // Forked dev/build workers lose CLI arguments, but Next forwards TURBOPACK when selected.
  // A marked child without it is running webpack, regardless of the Next version default.
  if (process.env.NEXT_PRIVATE_WORKER === '1' || process.env.NEXT_PRIVATE_BUILD_WORKER === '1') return false
  return isTurbopackDefault() && process.env.WEBPACK !== '1'
}

function isTurbopackDefault(): boolean {
  const nextJsVersion = getNextJsVersion()
  return semver.gte(nextJsVersion, '16.0.0')
}
