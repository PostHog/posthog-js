// Portions of this file are derived from getsentry/sentry-react-native
// Copyright (c) 2017 Sentry
// Licensed under the MIT License: https://github.com/getsentry/sentry-react-native/blob/main/LICENSE.md

const fs = require('fs')
const path = require('path')

const {
  AndroidConfig,
  withAppBuildGradle,
  withBaseMod,
  withDangerousMod,
  withAndroidManifest,
  withGradleProperties,
  withInfoPlist,
  withXcodeProject,
} = require('@expo/config-plugins')

// com.posthog.android uploads R8 mapping files and injects a matching map-id so native
// crash stack traces can be deobfuscated. The injected version has to read every gradle
// property the plugin writes, or that half of the build ignores the option: 1.4.0 is the first
// version that reads posthog.dotenvFile. 1.6.0 is the first version that ignores
// posthog.releaseMode with a deprecation warning, so the R8 mapping always binds to the release.
// 1.9.0 is the first version that uploads with hog when it's installed.
const POSTHOG_ANDROID_GRADLE_PLUGIN_VERSION = '1.9.0'
// 1.8.0 adds the native-symbol conflict options written into the extension below.
const POSTHOG_ANDROID_GRADLE_PLUGIN_NATIVE_SYMBOLS_VERSION = [1, 8]

const resolvePostHogGradleScript = (execute: string): string =>
  `["node", "--print", "require('path').join(require('path').dirname(require.resolve('posthog-react-native')), '..', 'tooling', 'posthog.gradle')"].${execute}.text.trim()`

// Gradle runs this with the working directory of whatever started it (a daemon, or a tool launched
// outside the project), so node has to be started from rootDir to resolve posthog-react-native.
const resolvePostHogReactNativePackageJsonPath = resolvePostHogGradleScript('execute(null, rootDir)')
// Written by earlier versions; kept only so a project prebuilt with it is rewritten, not given a second line.
const legacyResolvePostHogReactNativePackageJsonPath = resolvePostHogGradleScript('execute()')

const kotlinApplyPostHogScript = [
  'apply(from = File(',
  "    ProcessBuilder(\"node\", \"--print\", \"require('path').join(require('path').dirname(require.resolve('posthog-react-native')), '..', 'tooling', 'posthog.gradle')\")",
  '        .directory(rootDir)',
  '        .redirectError(ProcessBuilder.Redirect.INHERIT)',
  '        .start().let { process ->',
  '            val scriptPath = process.inputStream.bufferedReader().use { it.readText() }.trim()',
  '            check(process.waitFor() == 0) { "PostHog: Could not resolve posthog.gradle" }',
  '            scriptPath',
  '        }',
  '))',
].join('\n')

const POSTHOG_ANDROID_SKIP_ON_CONFLICT_PROPERTY = 'posthogReactNativeSkipOnConflict'
const POSTHOG_ANDROID_FORCE_PROPERTY = 'posthogReactNativeForce'

const POSTHOG_HERMES_RELEASE_MODE_GRADLE_PROPERTY = 'posthog.hermesReleaseMode'

/**
 * How the release a build belongs to gets associated with the exceptions it reports. This steers
 * the Hermes source map upload only. iOS dSYMs and Android R8 mappings always bind to the release
 * their build creates.
 *
 * `event`, the default, uploads the maps release-independent and lets each event resolve its own
 * release from the app version and namespace the SDK already sends. `symbol-set` stamps the release
 * onto the uploaded maps instead, and an exception inherits the release of the maps its frames
 * resolved against.
 */
export type PostHogReleaseMode = 'symbol-set' | 'event'

// Exported so a test can hold the copies in posthog-xcode.sh, posthog.gradle and the generated
// dSYM phase to this list, because nothing else fails when they drift.
export const POSTHOG_RELEASE_MODES: PostHogReleaseMode[] = ['symbol-set', 'event']

// Empty/whitespace-only values (easy to produce from templated app.config values) count as unset
// and fall through to the next source. A configured mode is written into the bundle phase, and that
// beats POSTHOG_RELEASE_MODE at build time, so this reads the variable rather than leaving an Expo
// build with no way to opt out. Undefined means nothing configured a mode: the prebuild then writes
// nothing, and the build scripts apply the event default themselves, which they can soften to a
// bound upload when they fall back to a posthog-cli that predates the flag. An unrecognized value stops the
// prebuild rather than falling back, so a typo cannot silently leave a build binding its maps to a
// release it meant to keep independent.
export function resolveReleaseModeProp(releaseMode?: string, environmentMode?: string): PostHogReleaseMode | undefined {
  const trimmed = releaseMode?.trim() || environmentMode?.trim()
  if (!trimmed) {
    return undefined
  }
  if (!POSTHOG_RELEASE_MODES.includes(trimmed as PostHogReleaseMode)) {
    throw new Error(
      `[posthog-react-native] releaseMode must be one of ${POSTHOG_RELEASE_MODES.join(', ')}, was '${trimmed}'`
    )
  }
  return trimmed as PostHogReleaseMode
}

export function buildAndroidSkipOnConflictGradleLine(skipOnConflict: boolean): string | null {
  if (!skipOnConflict) {
    return null
  }
  return `project.ext.${POSTHOG_ANDROID_SKIP_ON_CONFLICT_PROPERTY} = true`
}

export function buildAndroidForceGradleLine(force: boolean): string | null {
  if (!force) {
    return null
  }
  return `project.ext.${POSTHOG_ANDROID_FORCE_PROPERTY} = true`
}

const androidConflictPropertyPattern = (property: string): RegExp =>
  new RegExp(`^(?:project\\.ext\\.${property}|extra\\["${property}"\\])\\s*=\\s*(true|false)\\r?\\n?`, 'm')

const withAndroidPlugin = (config: any, skipOnConflict = false, force = false) => {
  return withAppBuildGradle(config, (config: any) => {
    const language = config.modResults.language
    if (language !== 'groovy' && language !== 'kt') {
      console.warn('Cannot configure PostHog in the app gradle because its language is unsupported')
      return config
    }

    const applyFrom =
      language === 'kt' ? kotlinApplyPostHogScript : `apply from: new File(${resolvePostHogReactNativePackageJsonPath})`
    const legacyApplyFrom = `apply from: new File(${legacyResolvePostHogReactNativePackageJsonPath})`
    const buildGradle = (config.modResults.contents as string).replace(legacyApplyFrom, applyFrom)
    const conflictLines = (
      language === 'kt'
        ? [
            skipOnConflict ? `extra["${POSTHOG_ANDROID_SKIP_ON_CONFLICT_PROPERTY}"] = true` : null,
            force ? `extra["${POSTHOG_ANDROID_FORCE_PROPERTY}"] = true` : null,
          ]
        : [buildAndroidSkipOnConflictGradleLine(skipOnConflict), buildAndroidForceGradleLine(force)]
    )
      .filter((line): line is string => line !== null)
      .join('\n')
    const applyBlock = conflictLines ? `${conflictLines}\n${applyFrom}` : applyFrom
    const conflictPatterns = [
      androidConflictPropertyPattern(POSTHOG_ANDROID_SKIP_ON_CONFLICT_PROPERTY),
      androidConflictPropertyPattern(POSTHOG_ANDROID_FORCE_PROPERTY),
    ]

    if (buildGradle.includes(applyFrom)) {
      let contents = conflictPatterns.reduce((gradle, pattern) => gradle.replace(pattern, ''), buildGradle)
      if (conflictLines) {
        contents = contents.replace(applyFrom, `${conflictLines}\n${applyFrom}`)
      }
      config.modResults.contents = contents
      return config
    }

    // Find the 'android {' block and insert the line directly above it
    const pattern = /^android\s*\{/m

    if (buildGradle.match(pattern)) {
      config.modResults.contents = buildGradle.replace(pattern, `${applyBlock}\n\nandroid {`)
    } else {
      console.warn('PostHog: Could not find "android {" block in build.gradle')
    }

    return config
  })
}

// Index of the `}` matching the `{` at openBraceIndex, or -1 if unbalanced. Manual scan
// (not regex) to avoid ReDoS; counts all braces, fine for the generated gradle we target.
function matchingBraceIndex(s: string, openBraceIndex: number): number {
  let depth = 0
  for (let i = openBraceIndex; i < s.length; i++) {
    if (s[i] === '{') {
      depth++
    } else if (s[i] === '}') {
      depth--
      if (depth === 0) {
        return i
      }
    }
  }
  return -1
}

// Published to Maven Central (not the Gradle Plugin Portal), so we use the legacy buildscript
// classpath + apply route. Idempotent. `classpathPresent` tells the caller to only `apply
// plugin` when the classpath is in the file, else the build can't resolve it.
export function addPostHogAndroidGradlePluginClasspath(projectBuildGradle: string): {
  contents: string
  classpathPresent: boolean
} {
  if (projectBuildGradle.includes('posthog-android-gradle-plugin')) {
    return { contents: bumpPostHogAndroidGradlePluginClasspath(projectBuildGradle), classpathPresent: true }
  }

  const classpathLine = `        classpath("com.posthog:posthog-android-gradle-plugin:${POSTHOG_ANDROID_GRADLE_PLUGIN_VERSION}")`

  // First `dependencies {` inside the `buildscript {}` block. Bounding to the buildscript body
  // avoids a backtracking regex (ReDoS) and mis-placing into a later block (e.g. allprojects).
  const buildscriptMatch = /buildscript\s*\{/.exec(projectBuildGradle)
  const buildscriptOpenBrace = buildscriptMatch ? buildscriptMatch.index + buildscriptMatch[0].length - 1 : -1
  const buildscriptEnd = buildscriptOpenBrace === -1 ? -1 : matchingBraceIndex(projectBuildGradle, buildscriptOpenBrace)
  const buildscriptBody = buildscriptEnd === -1 ? '' : projectBuildGradle.slice(buildscriptOpenBrace, buildscriptEnd)
  const dependenciesMatch = buildscriptBody ? /dependencies\s*\{/.exec(buildscriptBody) : null

  if (!dependenciesMatch) {
    console.warn(
      'PostHog: Could not find a buildscript dependencies block in the project build.gradle; ' +
        'skipping the com.posthog.android classpath. Native symbols will not be uploaded.'
    )
    return { contents: projectBuildGradle, classpathPresent: false }
  }

  const insertAt = buildscriptOpenBrace + dependenciesMatch.index + dependenciesMatch[0].length
  return {
    contents: `${projectBuildGradle.slice(0, insertAt)}\n${classpathLine}${projectBuildGradle.slice(insertAt)}`,
    classpathPresent: true,
  }
}

// Only a literal version older than the native-symbols one is bumped; newer or
// variable-driven versions are the app's own choice, so those only get a warning.
function bumpPostHogAndroidGradlePluginClasspath(projectBuildGradle: string): string {
  const [minMajor, minMinor] = POSTHOG_ANDROID_GRADLE_PLUGIN_NATIVE_SYMBOLS_VERSION
  if (!/com\.posthog:posthog-android-gradle-plugin:\d+\.\d+\.\d+/.test(projectBuildGradle)) {
    console.warn(
      'PostHog: Could not read the com.posthog:posthog-android-gradle-plugin version in the project build.gradle. ' +
        `uploadNativeSymbols needs ${minMajor}.${minMinor}.0 or later, or the build fails.`
    )
  }
  return projectBuildGradle.replace(
    /(com\.posthog:posthog-android-gradle-plugin:)(\d+)\.(\d+)\.\d+/g,
    (match: string, prefix: string, major: string, minor: string) => {
      const older = Number(major) < minMajor || (Number(major) === minMajor && Number(minor) < minMinor)
      return older ? `${prefix}${POSTHOG_ANDROID_GRADLE_PLUGIN_VERSION}` : match
    }
  )
}

// Applies the com.posthog.android plugin in the app module. Idempotent.
export function applyPostHogAndroidGradlePlugin(appBuildGradle: string): string {
  if (/apply plugin: ["']com\.posthog\.android["']/.test(appBuildGradle)) {
    return appBuildGradle
  }

  const applyLine = 'apply plugin: "com.posthog.android"'

  // Apply right after com.android.application so the plugin can hook AGP variants.
  const appPluginPattern = /^([ \t]*apply plugin: ["']com\.android\.application["'].*)$/m
  if (appPluginPattern.test(appBuildGradle)) {
    return appBuildGradle.replace(appPluginPattern, `$1\n${applyLine}`)
  }

  // Fallback: insert directly above the android { } block.
  const androidBlockPattern = /^android\s*\{/m
  if (androidBlockPattern.test(appBuildGradle)) {
    return appBuildGradle.replace(androidBlockPattern, `${applyLine}\n\nandroid {`)
  }

  console.warn('PostHog: Could not find where to apply com.posthog.android in the app build.gradle')
  return appBuildGradle
}

const POSTHOG_NATIVE_SYMBOLS_MARKER = 'posthog-native-symbols'
const POSTHOG_NATIVE_SYMBOLS_BEGIN = `// @generated begin ${POSTHOG_NATIVE_SYMBOLS_MARKER} - posthog-react-native (DO NOT MODIFY)`
const POSTHOG_NATIVE_SYMBOLS_END = `// @generated end ${POSTHOG_NATIVE_SYMBOLS_MARKER}`

// Owns only the line break before it (CRLF-tolerant), so removal restores the original file.
const POSTHOG_NATIVE_SYMBOLS_BLOCK_PATTERN = new RegExp(
  `\\r?\\n[ \\t]*${escapeRegExp(POSTHOG_NATIVE_SYMBOLS_BEGIN)}[\\s\\S]*?${escapeRegExp(
    POSTHOG_NATIVE_SYMBOLS_END
  )}[ \\t]*`,
  'g'
)

// Strips the managed block, so turning uploadNativeSymbols off stops the `.so` (and source) upload.
export function removePostHogAndroidNativeSymbolsExtension(appBuildGradle: string): string {
  return appBuildGradle.replace(POSTHOG_NATIVE_SYMBOLS_BLOCK_PATTERN, '')
}

// Enables the com.posthog.android `.so` debug-symbol upload for NDK crashes, right after the
// plugin's apply line. Replaces its own managed block so changed upload options are picked up.
export function setPostHogAndroidNativeSymbolsExtension(
  appBuildGradle: string,
  includeSource: boolean,
  skipOnConflict = false,
  force = false
): string {
  const contents = removePostHogAndroidNativeSymbolsExtension(appBuildGradle)
  const applyPattern = /^([ \t]*apply plugin: ["']com\.posthog\.android["'].*)$/m
  if (!applyPattern.test(contents)) {
    return appBuildGradle
  }
  const block = [
    POSTHOG_NATIVE_SYMBOLS_BEGIN,
    'posthog {',
    '    uploadNativeSymbols = true',
    `    includeNativeSymbolSources = ${includeSource}`,
    ...(skipOnConflict ? ['    skipOnConflict = true'] : []),
    ...(force ? ['    force = true'] : []),
    '}',
    POSTHOG_NATIVE_SYMBOLS_END,
  ].join('\n')
  return contents.replace(applyPattern, `$1\n${block}`)
}

function configureKotlinNativeSymbols(
  appBuildGradle: string,
  includeSource: boolean,
  skipOnConflict: boolean,
  force: boolean
): string {
  const contents = removePostHogAndroidNativeSymbolsExtension(appBuildGradle)
  const applyPattern = /^([ \t]*apply\(plugin\s*=\s*"com\.posthog\.android"\).*)$/m
  const androidPattern = /^android\s*\{/m
  const block = [
    POSTHOG_NATIVE_SYMBOLS_BEGIN,
    // Imperatively applied plugins do not provide Kotlin DSL extension accessors.
    'extensions.getByName("posthog").withGroovyBuilder {',
    '    setProperty("uploadNativeSymbols", true)',
    `    setProperty("includeNativeSymbolSources", ${includeSource})`,
    ...(skipOnConflict ? ['    setProperty("skipOnConflict", true)'] : []),
    ...(force ? ['    setProperty("force", true)'] : []),
    '}',
    POSTHOG_NATIVE_SYMBOLS_END,
  ].join('\n')
  const alreadyApplied = /^[ \t]*id\("com\.posthog\.android"\)(?![^\r\n]*\bapply\s+false\b)/m.test(contents)
  if ((applyPattern.test(contents) || alreadyApplied) && appBuildGradle.match(POSTHOG_NATIVE_SYMBOLS_BLOCK_PATTERN)) {
    return appBuildGradle.replace(POSTHOG_NATIVE_SYMBOLS_BLOCK_PATTERN, `\n${block}`)
  }
  if (applyPattern.test(contents)) {
    return contents.replace(applyPattern, `$1\n${block}`)
  }
  if (androidPattern.test(contents)) {
    const applyLine = alreadyApplied ? '' : 'apply(plugin = "com.posthog.android")\n'
    return contents.replace(androidPattern, `${applyLine}${block}\n\nandroid {`)
  }
  console.warn('PostHog: Could not find where to apply com.posthog.android in the app build.gradle.kts')
  return appBuildGradle
}

// Expo's standard mods run their action before the previously registered action. This wrapper
// deliberately runs its action after the rest of the project Gradle mod chain, so it can safely
// coordinate the project classpath and app plugin edits without relying on mod-key order.
const withFinalizedProjectBuildGradle = (config: any, action: (config: any) => any) => {
  return withBaseMod(config, {
    platform: 'android',
    mod: 'projectBuildGradle',
    skipEmptyMod: false,
    async action(config: any) {
      const { nextMod, ...modRequest } = config.modRequest
      const results = await nextMod({ ...config, modRequest })
      return action(results)
    },
  })
}

const withAndroidNativeSymbolsPlugin = (
  config: any,
  includeSource: boolean,
  skipOnConflict: boolean,
  force: boolean
) => {
  return withFinalizedProjectBuildGradle(config, async (config: any) => {
    if (!['groovy', 'kt'].includes(config.modResults.language)) {
      console.warn(
        'Cannot configure the PostHog Android Gradle plugin because the project gradle language is unsupported'
      )
      return config
    }

    const result = addPostHogAndroidGradlePluginClasspath(config.modResults.contents)
    if (result.contents !== config.modResults.contents) {
      // Persist the classpath before applying the app plugin so a failed second write cannot
      // leave an apply line without its matching classpath.
      await fs.promises.writeFile(config.modResults.path, result.contents)
      config.modResults.contents = result.contents
    }
    if (!result.classpathPresent) {
      // No classpath (or no buildscript dependencies block) → applying would break the build.
      return config
    }

    const appBuildGradle = await AndroidConfig.Paths.getAppBuildGradleAsync(config.modRequest.projectRoot)
    if (!['groovy', 'kt'].includes(appBuildGradle.language)) {
      console.warn('Cannot configure the PostHog Android Gradle plugin because the app gradle language is unsupported')
      return config
    }

    const contents =
      appBuildGradle.language === 'kt'
        ? configureKotlinNativeSymbols(appBuildGradle.contents, includeSource, skipOnConflict, force)
        : setPostHogAndroidNativeSymbolsExtension(
            applyPostHogAndroidGradlePlugin(appBuildGradle.contents),
            includeSource,
            skipOnConflict,
            force
          )
    if (contents !== appBuildGradle.contents) {
      await fs.promises.writeFile(appBuildGradle.path, contents)
    }
    return config
  })
}

const withoutAndroidNativeSymbolsExtension = (config: any) => {
  return withAppBuildGradle(config, (config: any) => {
    if (['groovy', 'kt'].includes(config.modResults.language)) {
      config.modResults.contents = removePostHogAndroidNativeSymbolsExtension(config.modResults.contents)
    }
    return config
  })
}

const POSTHOG_NEW_INTENT_MARKER = 'posthog-new-intent'
const POSTHOG_NEW_INTENT_BEGIN = `// @generated begin ${POSTHOG_NEW_INTENT_MARKER} - posthog-react-native (DO NOT MODIFY)`
const POSTHOG_NEW_INTENT_END = `// @generated end ${POSTHOG_NEW_INTENT_MARKER}`

// `android.content.Intent` is spelled out to keep the block self-contained: adding an import is a
// second, riskier edit, and the templates we patch do not already import Intent.
const NEW_INTENT_DOC = `  /**
   * Records the intent that reopened the app so getIntent() stays correct.
   *
   * Works around a React Native defect that drops notification taps and deep links arriving while
   * the React context is still starting. Managed by the posthog-react-native Expo config plugin;
   * remove it with { patchMainActivityNewIntent: false } in app.json.
   * https://posthog.com/docs/workflows/push-notifications/react-native
   */`

const NEW_INTENT_KOTLIN_BODY = `  override fun onNewIntent(intent: android.content.Intent) {
    setIntent(intent)
    super.onNewIntent(intent)
  }`

const NEW_INTENT_JAVA_BODY = `  @Override
  public void onNewIntent(android.content.Intent intent) {
    setIntent(intent);
    super.onNewIntent(intent);
  }`

function newIntentOverrideBlock(language: string): string {
  const body = language === 'java' ? NEW_INTENT_JAVA_BODY : NEW_INTENT_KOTLIN_BODY
  return `\n  ${POSTHOG_NEW_INTENT_BEGIN}\n${NEW_INTENT_DOC}\n${body}\n  ${POSTHOG_NEW_INTENT_END}\n`
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Lazy body match so two blocks (only reachable from a hand-edited file) are removed separately
// rather than swallowing everything between them. The `\r?` on both ends keeps the block removable
// after an editor or a Windows checkout has normalized the file to CRLF.
const POSTHOG_NEW_INTENT_BLOCK_PATTERN = new RegExp(
  `\\r?\\n?[ \\t]*${escapeRegExp(POSTHOG_NEW_INTENT_BEGIN)}[\\s\\S]*?${escapeRegExp(
    POSTHOG_NEW_INTENT_END
  )}[ \\t]*\\r?\\n`,
  'g'
)

// Index just past the string or character literal opening at `start`, or -1 when it never closes.
// Covers `"..."` and `'...'` with backslash escapes (which end at a newline in both languages),
// `"""..."""` raw strings and text blocks, and Kotlin `${...}` templates, whose contents are code
// that may nest further literals.
function literalEnd(s: string, start: number, language: string): number {
  const quote = s[start]
  const raw = quote === '"' && s.startsWith('"""', start)
  let i = start + (raw ? 3 : 1)
  while (i < s.length) {
    const c = s[i]
    if (raw) {
      if (s.startsWith('"""', i)) {
        // Kotlin closes on the last three of a longer run of quotes.
        while (s[i] === '"') {
          i++
        }
        return i
      }
    } else if (c === '\n') {
      return -1
    } else if (c === quote) {
      return i + 1
    }
    if (c === '\\' && (!raw || language === 'java')) {
      i += 2
      continue
    }
    if (language === 'kt' && quote === '"' && c === '$' && s[i + 1] === '{') {
      const close = matchingBraceIndexInSource(s, i + 1, language)
      if (close === -1) {
        return -1
      }
      i = close + 1
      continue
    }
    i++
  }
  return -1
}

// Index of the `}` matching the `{` at openBraceIndex in Kotlin or Java source, or -1 if
// unbalanced. Braces inside literals and comments are not structural: a `"}"` field before an
// existing onNewIntent must not end the class early, which would hide that override from the
// scoped check below and make us insert a duplicate the file no longer compiles with.
function matchingBraceIndexInSource(s: string, openBraceIndex: number, language: string): number {
  let depth = 0
  let i = openBraceIndex
  while (i < s.length) {
    const c = s[i]
    if (c === '/' && s[i + 1] === '/') {
      const end = s.indexOf('\n', i)
      i = end === -1 ? s.length : end
      continue
    }
    if (c === '/' && s[i + 1] === '*') {
      // Kotlin nests block comments, Java does not: taking the first `*/` in Kotlin would end the
      // comment early and let a commented-out `}` close the class, hiding a real override below it.
      let depthOfComment = 1
      i += 2
      while (i < s.length && depthOfComment > 0) {
        if (language === 'kt' && s[i] === '/' && s[i + 1] === '*') {
          depthOfComment++
          i += 2
          continue
        }
        if (s[i] === '*' && s[i + 1] === '/') {
          depthOfComment--
          i += 2
          continue
        }
        i++
      }
      if (depthOfComment > 0) {
        return -1
      }
      continue
    }
    if (c === '"' || c === "'") {
      const end = literalEnd(s, i, language)
      if (end === -1) {
        return -1
      }
      i = end
      continue
    }
    if (c === '{') {
      depth++
    } else if (c === '}') {
      depth--
      if (depth === 0) {
        return i
      }
    }
    i++
  }
  return -1
}

// A copy of `source` with the inside of every comment and string/char literal replaced by spaces,
// keeping length and line breaks so indexes still line up with the original. One pass, so the class
// declaration, the brace scan and the existing-override check all agree on what is code: a
// commented-out `class MainActivity`, a `"}"` field, or an `onNewIntent` inside a comment are all
// invisible to every one of them. Kotlin nests block comments and Java does not.
function maskCommentsAndLiterals(source: string, language: string): string {
  const out = source.split('')
  const blank = (from: number, to: number) => {
    for (let j = from; j < to && j < out.length; j++) {
      if (out[j] !== '\n') {
        out[j] = ' '
      }
    }
  }

  let i = 0
  while (i < source.length) {
    const c = source[i]
    if (c === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i)
      const stop = end === -1 ? source.length : end
      blank(i, stop)
      i = stop
      continue
    }
    if (c === '/' && source[i + 1] === '*') {
      let depth = 1
      let j = i + 2
      while (j < source.length && depth > 0) {
        if (language === 'kt' && source[j] === '/' && source[j + 1] === '*') {
          depth++
          j += 2
          continue
        }
        if (source[j] === '*' && source[j + 1] === '/') {
          depth--
          j += 2
          continue
        }
        j++
      }
      blank(i, j)
      i = j
      continue
    }
    if (c === '"' || c === "'") {
      const end = literalEnd(source, i, language)
      if (end === -1) {
        // Unterminated literal: blank the rest so nothing after it reads as code.
        blank(i, source.length)
        return out.join('')
      }
      blank(i, end)
      i = end
      continue
    }
    i++
  }
  return out.join('')
}

// The span of MainActivity's body, or undefined when the file does not look like the templates we
// patch: a supertype list is all we expect between the class name and the opening brace.
function mainActivityBody(contents: string, language: string): { open: number; close: number } | undefined {
  const code = maskCommentsAndLiterals(contents, language)
  const declaration = /\bclass\s+MainActivity\b/.exec(code)
  if (!declaration) {
    return undefined
  }
  const searchFrom = declaration.index + declaration[0].length
  const open = code.indexOf('{', searchFrom)
  if (open === -1 || !/^[^;{}]*$/.test(code.slice(searchFrom, open))) {
    return undefined
  }
  // Unbalanced braces mean we cannot tell where the body ends, so the file is not ours to edit.
  let depth = 0
  let close = -1
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') {
      depth++
    } else if (code[i] === '}') {
      depth--
      if (depth === 0) {
        close = i
        break
      }
    }
  }
  return close === -1 ? undefined : { open, close }
}

/**
 * Adds (or, when disabled, removes) the managed `onNewIntent` override in MainActivity.
 *
 * Idempotent: the block is delimited by generated markers and rewritten in place, so repeated
 * prebuilds never stack copies. An app that already overrides `onNewIntent` keeps its own — a
 * second override would not compile, and the one-line `setIntent(intent)` belongs at the top of
 * theirs instead.
 */
export function updateMainActivityNewIntentOverride(contents: string, language: string, enabled: boolean): string {
  const withoutManagedBlock = contents.replace(POSTHOG_NEW_INTENT_BLOCK_PATTERN, '')
  if (!enabled) {
    return withoutManagedBlock
  }

  const body = mainActivityBody(withoutManagedBlock, language)
  if (!body) {
    console.warn(
      '[posthog-react-native] Could not find the MainActivity class body; skipping the onNewIntent ' +
        'override. Notification taps delivered while the React context is starting will be lost.'
    )
    return withoutManagedBlock
  }

  // Scoped to MainActivity's own body, and matching a declaration rather than the bare token: an
  // onNewIntent on a helper class in the same file, or named in a comment or a string, must not
  // turn the fix off — but every real override of it in either language matches.
  const codeOnly = maskCommentsAndLiterals(withoutManagedBlock, language)
  if (/\b(fun|void)\s+onNewIntent\s*\(/.test(codeOnly.slice(body.open, body.close))) {
    console.warn(
      '[posthog-react-native] MainActivity already overrides onNewIntent; leaving it alone. ' +
        'Add `setIntent(intent)` as its first statement so a notification tap that arrives before ' +
        'the React context is ready is not lost, or set `{ patchMainActivityNewIntent: false }` ' +
        'on the plugin to silence this.'
    )
    return withoutManagedBlock
  }

  return (
    withoutManagedBlock.slice(0, body.open + 1) +
    newIntentOverrideBlock(language) +
    withoutManagedBlock.slice(body.open + 1)
  )
}

// Expo's own `mainActivity` mod resolves the file with a glob over android/app/src/main/java only,
// and asserts, so registering it turns sources under src/main/kotlin — or no MainActivity at all —
// into a hard prebuild failure whose message never mentions PostHog. Look the file up ourselves
// instead. Dangerous mods run before the standard android chain, so another plugin's
// withMainActivity still reads (and re-writes) our edit.
const MAIN_ACTIVITY_SOURCE_ROOTS = ['android/app/src/main/java', 'android/app/src/main/kotlin']

function findMainActivityPath(projectRoot: string): string | undefined {
  const walk = (dir: string): string | undefined => {
    if (!fs.existsSync(dir)) {
      return undefined
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const candidate = path.join(dir, entry.name)
      if (!entry.isDirectory()) {
        if (/^MainActivity\.(kt|java)$/.test(entry.name)) {
          return candidate
        }
        continue
      }
      const hit = walk(candidate)
      if (hit) {
        return hit
      }
    }
    return undefined
  }

  for (const sourceRoot of MAIN_ACTIVITY_SOURCE_ROOTS) {
    const hit = walk(path.join(projectRoot, sourceRoot))
    if (hit) {
      return hit
    }
  }
  return undefined
}

const withMainActivityNewIntent = (config: any, enabled: boolean) => {
  return withDangerousMod(config, [
    'android',
    async (config: any) => {
      const mainActivityPath = findMainActivityPath(config.modRequest.projectRoot)
      if (!mainActivityPath) {
        console.warn(
          '[posthog-react-native] Could not find MainActivity under android/app/src/main/{java,kotlin}; ' +
            'skipping the onNewIntent override. Notification taps delivered while the React context is ' +
            'starting will be lost.'
        )
        return config
      }

      const contents = await fs.promises.readFile(mainActivityPath, 'utf8')
      const updated = updateMainActivityNewIntentOverride(
        contents,
        mainActivityPath.endsWith('.java') ? 'java' : 'kt',
        enabled
      )
      if (updated !== contents) {
        await fs.promises.writeFile(mainActivityPath, updated)
      }
      // Only when the block is new, so a re-run of an already-patched project stays quiet.
      if (!contents.includes(POSTHOG_NEW_INTENT_BEGIN) && updated.includes(POSTHOG_NEW_INTENT_BEGIN)) {
        console.warn(
          `[posthog-react-native] Added an onNewIntent override to ${path.relative(
            config.modRequest.projectRoot,
            mainActivityPath
          )} so a notification tap that arrives before the React context is ready is not lost. ` +
            'Set `{ patchMainActivityNewIntent: false }` on the plugin in app.json to opt out.'
        )
      }
      return config
    },
  ])
}

type BuildPhase = { shellScript: string }

export function modifyExistingXcodeBuildScript(
  script: BuildPhase | undefined,
  skipOnConflict = false,
  releaseMode?: PostHogReleaseMode,
  force = false
): void {
  if (!script?.shellScript) {
    console.warn(
      "[posthog-react-native] Could not find the 'Bundle React Native code and images' build phase; " +
        'skipping sourcemap upload setup.'
    )
    return
  }

  if (!script.shellScript.match(/(packager|scripts)\/react-native-xcode\.sh\b/)) {
    return
  }

  if (script.shellScript.includes('posthog-xcode.sh')) {
    const code = migrateLegacyPostHogWrapperInvocation(JSON.parse(script.shellScript))
    script.shellScript = JSON.stringify(updatePostHogBundlePhaseExports(code, skipOnConflict, releaseMode, force))
    return
  }

  if (script.shellScript.includes('posthog-react-native')) {
    return
  }

  const code = JSON.parse(script.shellScript)
  script.shellScript = JSON.stringify(
    addPostHogWithBundledScriptsToBundleShellScript(code, skipOnConflict, releaseMode, force)
  )
}

// Invoked directly so another wrapper receives this script—not /bin/sh—as $1.
// package.json declares it as a bin target so package managers preserve its executable bit.
// The command substitution is double-quoted so a project path containing
// spaces is not split into multiple words by the shell.
const LEGACY_POSTHOG_REACT_NATIVE_XCODE_PATH =
  "`\"$NODE_BINARY\" --print \"require('path').join(require('path').dirname(require.resolve('posthog-react-native')), '..', 'tooling', 'posthog-xcode.sh')\"`"

const POSTHOG_REACT_NATIVE_XCODE_PATH = `"${LEGACY_POSTHOG_REACT_NATIVE_XCODE_PATH}"`

const POSTHOG_SKIP_ON_CONFLICT_EXPORT = 'export POSTHOG_SKIP_ON_CONFLICT=1'
const POSTHOG_FORCE_EXPORT = 'export POSTHOG_FORCE=1'
const POSTHOG_RELEASE_MODE_EXPORT_PREFIX = 'export POSTHOG_RELEASE_MODE='

// Exported before the wrapped command so posthog-xcode.sh — and any outer wrapper that re-invokes
// it — sees them. The scripts pass the mode to hog as --release-mode, and posthog-cli reads
// POSTHOG_RELEASE_MODE itself, so one export covers the hermes clone and upload alike.
function buildBundlePhaseExports(skipOnConflict: boolean, releaseMode?: PostHogReleaseMode, force = false): string[] {
  const exports: string[] = []
  if (skipOnConflict) {
    exports.push(POSTHOG_SKIP_ON_CONFLICT_EXPORT)
  }
  if (force) {
    exports.push(POSTHOG_FORCE_EXPORT)
  }
  if (releaseMode) {
    exports.push(`${POSTHOG_RELEASE_MODE_EXPORT_PREFIX}${releaseMode}`)
  }
  return exports
}

const REACT_NATIVE_XCODE_LINE =
  /^([ \t]*)(?![A-Za-z_][A-Za-z0-9_]*=)([^\n]*(?:packager|scripts)\/react-native-xcode\.sh\b[^\n]*)$/m

function migrateLegacyPostHogWrapperInvocation(script: string): string {
  const legacy = escapeRegExp(LEGACY_POSTHOG_REACT_NATIVE_XCODE_PATH)
  const quoted = escapeRegExp(POSTHOG_REACT_NATIVE_XCODE_PATH)
  return script
    .replace(new RegExp(`/bin/sh ${quoted}`, 'g'), () => POSTHOG_REACT_NATIVE_XCODE_PATH)
    .replace(new RegExp(`/bin/sh ${legacy}`, 'g'), () => POSTHOG_REACT_NATIVE_XCODE_PATH)
    .replace(new RegExp(`(?<!")${legacy}(?!")`, 'g'), () => POSTHOG_REACT_NATIVE_XCODE_PATH)
}

// Rewrites the managed exports on an already-wrapped bundle phase, so changing an option in
// app.json takes effect without a clean prebuild.
function updatePostHogBundlePhaseExports(
  script: string,
  skipOnConflict: boolean,
  releaseMode?: PostHogReleaseMode,
  force = false
): string {
  const skipArg = '--posthog-skip-on-conflict --'
  const lines = script
    .replace(new RegExp(`\\s*${skipArg}\\s*`, 'g'), ' ')
    .split('\n')
    .filter((line) => line.trim() !== POSTHOG_SKIP_ON_CONFLICT_EXPORT)
    .filter((line) => line.trim() !== POSTHOG_FORCE_EXPORT)
    .filter((line) => !line.trim().startsWith(POSTHOG_RELEASE_MODE_EXPORT_PREFIX))

  const exports = buildBundlePhaseExports(skipOnConflict, releaseMode, force)
  if (exports.length > 0) {
    const commandIndex = lines.findIndex((line) => line.includes(POSTHOG_REACT_NATIVE_XCODE_PATH))
    if (commandIndex !== -1) {
      const indent = lines[commandIndex].match(/^[ \t]*/)?.[0] ?? ''
      lines.splice(commandIndex, 0, ...exports.map((line) => `${indent}${line}`))
    }
  }

  return lines.join('\n')
}

export function addPostHogWithBundledScriptsToBundleShellScript(
  script: string,
  skipOnConflict = false,
  releaseMode?: PostHogReleaseMode,
  force = false
): string {
  // Capture the full RN script invocation. Expo uses a backtick-wrapped
  // node --print command, so matching only up to react-native-xcode.sh cuts the
  // command substitution in half and leaves the generated shell invalid.
  return script.replace(REACT_NATIVE_XCODE_LINE, (_match: string, indent: string, rnCommand: string) => {
    const exports = buildBundlePhaseExports(skipOnConflict, releaseMode, force)
      .map((line) => `${indent}${line}\n`)
      .join('')
    return `${exports}${indent}${POSTHOG_REACT_NATIVE_XCODE_PATH} ${rnCommand}`
  })
}

const POSTHOG_DSYM_BUILD_PHASE_NAME = 'Upload PostHog Debug Symbols'
const POSTHOG_DSYM_INPUT_PATH =
  '"$(DWARF_DSYM_FOLDER_PATH)/$(DWARF_DSYM_FILE_NAME)/Contents/Resources/DWARF/$(EXECUTABLE_NAME)"'

// Shell script for the dSYM upload build phase. It locates and runs posthog-ios's
// upload-symbols.sh (CocoaPods or SwiftPM) rather than re-implementing dSYM upload.
// `includeSource` (iOS only) opts into POSTHOG_INCLUDE_SOURCE to also upload native source.
export function buildDsymUploadShellScript(includeSource = false, skipOnConflict = false, force = false): string {
  return composeDsymUploadShellScript(includeSource, skipOnConflict, force)
}

// The phase as SDKs without release-mode support wrote it: the same script with no release-mode
// block. isPluginGeneratedDsymUploadBuildPhase compares against this exact text, so a change here
// makes the plugin stop recognizing the phases it wrote before, and stop refreshing them.
function composeDsymUploadShellScript(includeSource: boolean, skipOnConflict: boolean, force: boolean): string {
  const lines = [
    '# Upload iOS dSYMs to PostHog so native crashes can be symbolicated.',
    '# upload-symbols.sh ships inside the posthog-ios dependency.',
  ]

  if (includeSource) {
    lines.push(
      '# Also upload native source files for source-code context around crashes.',
      'export POSTHOG_INCLUDE_SOURCE=1'
    )
  }

  if (skipOnConflict) {
    lines.push(
      '# Skip dSYMs that already exist in PostHog with different content instead of failing the build.',
      'export POSTHOG_SKIP_ON_CONFLICT=1'
    )
  }

  if (force) {
    lines.push(
      '# Overwrite dSYMs that already exist in PostHog with different content instead of failing the build.',
      'export POSTHOG_FORCE=1'
    )
  }

  lines.push(
    'PODS_SCRIPT="${PODS_ROOT}/PostHog/build-tools/upload-symbols.sh"',
    'SPM_SCRIPT="${BUILD_DIR%/Build/*}/SourcePackages/checkouts/posthog-ios/build-tools/upload-symbols.sh"',
    'if [ -f "$PODS_SCRIPT" ]; then',
    '  /bin/sh "$PODS_SCRIPT"',
    'elif [ -f "$SPM_SCRIPT" ]; then',
    '  /bin/sh "$SPM_SCRIPT"',
    'else',
    '  echo "warning: PostHog upload-symbols.sh not found in Pods or SwiftPM checkouts; skipping dSYM upload."',
    'fi'
  )

  return lines.join('\n')
}

// The release-mode block exactly as 4.64.0 through 4.66.x wrote it into the dSYM phase. Its
// POSTHOG_NO_RELEASE_BIND export still steers the posthog-ios this plugin pins, so a phase carrying
// the block must stay recognized and get rewritten to the block-free script. Verbatim on purpose.
function legacyDsymReleaseModeLines(releaseMode?: PostHogReleaseMode): string[] {
  return [
    releaseMode
      ? `POSTHOG_RESOLVED_RELEASE_MODE="${releaseMode}"`
      : 'POSTHOG_RESOLVED_RELEASE_MODE="${POSTHOG_RELEASE_MODE:-}"',
    'case "$POSTHOG_RESOLVED_RELEASE_MODE" in',
    '  ""|symbol-set) ;;',
    '  event)',
    '    # Upload dSYMs without binding them to a release, so each crash resolves its own from the',
    '    # app version and namespace the SDK sends. posthog-ios versions whose upload-symbols.sh',
    '    # does not read this variable ignore it and keep binding the dSYMs.',
    '    export POSTHOG_NO_RELEASE_BIND=1',
    '    ;;',
    '  *)',
    "    echo \"error: posthog release mode must be 'symbol-set' or 'event', was '$POSTHOG_RESOLVED_RELEASE_MODE'\"",
    '    exit 1',
    '    ;;',
    'esac',
  ]
}

// The phase as the release-mode era wrote it: the current script with the mode block ahead of the
// upload lines. Derived from composeDsymUploadShellScript, so the shared lines stay a compatibility
// contract: a change to them needs the old text kept as a variant, or these phases go unrecognized.
// The verbatim fixtures in expoconfig.spec.ts hold this derivation to the published 4.66.3 text.
function buildLegacyReleaseModeDsymUploadShellScript(
  includeSource: boolean,
  skipOnConflict: boolean,
  releaseMode?: PostHogReleaseMode
): string {
  // 4.64.0 through 4.66.x predate the force option, so no phase of this era carries POSTHOG_FORCE.
  const lines = composeDsymUploadShellScript(includeSource, skipOnConflict, false).split('\n')
  const uploadIndex = lines.findIndex((line) => line.startsWith('PODS_SCRIPT='))
  lines.splice(uploadIndex, 0, ...legacyDsymReleaseModeLines(releaseMode))
  return lines.join('\n')
}

// xcode's addBuildPhase stores shellScript quote-escaped with literal newlines; in-place
// refreshes must match or the stored pbxproj representation churns.
function encodePbxShellScript(script: string): string {
  return '"' + script.replace(/"/g, '\\"') + '"'
}

// Undoes any quoted pbxproj encoding of shellScript. Handles both the literal-newline
// form xcode's addBuildPhase writes and the \n-escaped form Xcode itself writes, so a
// pristine phase is recognized regardless of which tool last serialized the project.
function decodePbxShellScript(stored: string): string {
  if (!stored.startsWith('"') || !stored.endsWith('"')) {
    return stored
  }
  return stored.slice(1, -1).replace(/\\(.)/g, (_match, ch) => (ch === 'n' ? '\n' : ch === 't' ? '\t' : ch))
}

function isPluginGeneratedDsymUploadBuildPhase(phase: any): boolean {
  if (typeof phase?.shellScript !== 'string') {
    return false
  }
  const stored = decodePbxShellScript(phase.shellScript)
  return [false, true].some((source) =>
    [false, true].some(
      (skip) =>
        [false, true].some((force) => stored === buildDsymUploadShellScript(source, skip, force)) ||
        [undefined, ...POSTHOG_RELEASE_MODES].some(
          (mode) => stored === buildLegacyReleaseModeDsymUploadShellScript(source, skip, mode)
        )
    )
  )
}

export function moveDsymUploadBuildPhaseToEnd(xcodeProject: any): void {
  const existing = xcodeProject.pbxItemByComment(POSTHOG_DSYM_BUILD_PHASE_NAME, 'PBXShellScriptBuildPhase')
  if (!isPluginGeneratedDsymUploadBuildPhase(existing)) {
    return
  }

  const buildPhases = xcodeProject.getFirstTarget?.().firstTarget?.buildPhases
  if (Array.isArray(buildPhases)) {
    const phaseIndex = buildPhases.findIndex((phase: any) => phase.comment === POSTHOG_DSYM_BUILD_PHASE_NAME)
    if (phaseIndex !== -1 && phaseIndex !== buildPhases.length - 1) {
      buildPhases.push(...buildPhases.splice(phaseIndex, 1))
    }
  }
}

// Keeps the upload phase last and declares the main DWARF as an input, matching the native iOS
// setup guide. Both are required: the input makes Xcode wait for dSYM generation, while placing
// the phase after extension embedding avoids dependency cycles in apps with app extensions.
// Re-runs refresh only a still-plugin-generated phase, also one an older SDK wrote, so user
// customizations remain untouched.
export function addDsymUploadBuildPhase(
  xcodeProject: any,
  includeSource = false,
  skipOnConflict = false,
  force = false
): void {
  const existing = xcodeProject.pbxItemByComment(POSTHOG_DSYM_BUILD_PHASE_NAME, 'PBXShellScriptBuildPhase')
  if (existing) {
    if (isPluginGeneratedDsymUploadBuildPhase(existing)) {
      existing.shellScript = encodePbxShellScript(buildDsymUploadShellScript(includeSource, skipOnConflict, force))
      existing.inputPaths = Array.from(
        new Set([...(Array.isArray(existing.inputPaths) ? existing.inputPaths : []), POSTHOG_DSYM_INPUT_PATH])
      )
    }
  } else {
    xcodeProject.addBuildPhase([], 'PBXShellScriptBuildPhase', POSTHOG_DSYM_BUILD_PHASE_NAME, null, {
      inputPaths: [POSTHOG_DSYM_INPUT_PATH],
      shellPath: '/bin/sh',
      shellScript: buildDsymUploadShellScript(includeSource, skipOnConflict, force),
    })
  }

  moveDsymUploadBuildPhaseToEnd(xcodeProject)
}

export function disableUserScriptSandboxing(xcodeProject: any): void {
  // hog and posthog-cli read .git/ for release auto-detection, which the Xcode 14+ user script
  // sandbox blocks. Applies to all configs in the main app's .xcodeproj (Pods project is
  // separate and untouched).
  const configurations = xcodeProject.pbxXCBuildConfigurationSection()
  for (const key in configurations) {
    const configuration = configurations[key]
    if (configuration && configuration.buildSettings) {
      configuration.buildSettings.ENABLE_USER_SCRIPT_SANDBOXING = '"NO"'
    }
  }
}

// posthog-cli reads the first and hog the second. Setting both keeps posthog-xcode.sh from warning
// that a setting the plugin owns is a posthog-cli variable to rename.
const POSTHOG_DOTENV_BUILD_SETTINGS = ['POSTHOG_CLI_DOTENV_FILE', 'HOG_DOTENV_FILE']
const POSTHOG_DOTENV_GRADLE_PROPERTY = 'posthog.dotenvFile'

// Strips a leading ./ so relative props join cleanly onto their per-platform prefix.
function normalizeDotenvFileProp(dotenvFile: string): string {
  return dotenvFile.replace(/^\.\//, '')
}

// Empty/whitespace-only values (easy to produce from templated app.config values)
// count as unset — mirrors the trim guard in posthog.gradle.
export function resolveDotenvFileProp(dotenvFile?: string): string | undefined {
  const trimmed = dotenvFile?.trim()
  return trimmed ? trimmed : undefined
}

// Posix root or a Windows drive prefix — enough without pulling in `path`,
// whose isAbsolute is platform-bound while prebuild can run anywhere.
function isAbsoluteDotenvPath(dotenvFile: string): boolean {
  return dotenvFile.startsWith('/') || /^[A-Za-z]:[\\/]/.test(dotenvFile)
}

// pbxproj stores build-setting values quoted; escape so paths with quotes or
// backslashes survive serialization. $(SRCROOT) is the generated ios/ dir, so
// project-root-relative props live one level up.
export function buildIosDotenvFileBuildSetting(dotenvFile: string): string {
  const value = isAbsoluteDotenvPath(dotenvFile) ? dotenvFile : `$(SRCROOT)/../${normalizeDotenvFileProp(dotenvFile)}`
  return '"' + value.replace(/(["\\])/g, '\\$1') + '"'
}

// Xcode exports build settings as env vars to every Run Script phase, so the
// settings feed both the bundle-phase hermes upload and the dSYM upload phase;
// posthog-cli (>= 0.8.4) reads POSTHOG_CLI_DOTENV_FILE and hog HOG_DOTENV_FILE.
// Removing the prop removes the settings again so changes take effect without
// a clean prebuild.
export function applyDotenvFileBuildSetting(xcodeProject: any, dotenvFile?: string): void {
  const configurations = xcodeProject.pbxXCBuildConfigurationSection()
  for (const key in configurations) {
    const configuration = configurations[key]
    if (configuration && configuration.buildSettings) {
      for (const setting of POSTHOG_DOTENV_BUILD_SETTINGS) {
        if (dotenvFile) {
          configuration.buildSettings[setting] = buildIosDotenvFileBuildSetting(dotenvFile)
        } else {
          delete configuration.buildSettings[setting]
        }
      }
    }
  }
}

type GradlePropertiesItem = { type: string; key?: string; value?: string }

// gradle.properties lives in android/, so a project-root-relative prop becomes ../<path>.
export function buildAndroidDotenvFileGradleValue(dotenvFile: string): string {
  return isAbsoluteDotenvPath(dotenvFile) ? dotenvFile : `../${normalizeDotenvFileProp(dotenvFile)}`
}

// Managed posthog.dotenvFile entry in android/gradle.properties, consumed by
// both gradle hooks (the SDK's posthog.gradle hermes upload and the
// com.posthog.android mapping upload). Added when the prop is set, removed
// when it isn't.
export function updateDotenvFileGradleProperties(
  properties: GradlePropertiesItem[],
  dotenvFile?: string
): GradlePropertiesItem[] {
  const rest = properties.filter((item) => !(item.type === 'property' && item.key === POSTHOG_DOTENV_GRADLE_PROPERTY))
  if (!dotenvFile) {
    return rest
  }
  rest.push({
    type: 'property',
    key: POSTHOG_DOTENV_GRADLE_PROPERTY,
    value: buildAndroidDotenvFileGradleValue(dotenvFile),
  })
  return rest
}

// Managed posthog.hermesReleaseMode entry in android/gradle.properties, read by the SDK's
// posthog.gradle hermes upload. The key is deliberately not posthog.releaseMode:
// com.posthog.android below 1.6.0 reads that one for the R8 mapping upload, and the mode must not
// reach it. A posthog.releaseMode entry is deprecated user-owned config, so the prebuild leaves it
// alone. posthog.gradle reads it as a fallback with a warning, and com.posthog.android 1.6.0
// warns about it and ignores it.
export function updateHermesReleaseModeGradleProperties(
  properties: GradlePropertiesItem[],
  releaseMode?: PostHogReleaseMode
): GradlePropertiesItem[] {
  const rest = properties.filter(
    (item) => !(item.type === 'property' && item.key === POSTHOG_HERMES_RELEASE_MODE_GRADLE_PROPERTY)
  )
  if (!releaseMode) {
    return rest
  }
  rest.push({ type: 'property', key: POSTHOG_HERMES_RELEASE_MODE_GRADLE_PROPERTY, value: releaseMode })
  return rest
}

const withPostHogGradleProperties = (config: any, dotenvFile?: string, releaseMode?: PostHogReleaseMode) => {
  return withGradleProperties(config, (config: any) => {
    config.modResults = updateDotenvFileGradleProperties(config.modResults, dotenvFile)
    config.modResults = updateHermesReleaseModeGradleProperties(config.modResults, releaseMode)
    return config
  })
}

/** Settings for {@link PostHogPluginProps.earlyNativeSetup}. */
export type PostHogEarlyNativeSetupProps = {
  /** Your PostHog project token, which starts with `phc_`. Use the one you pass to `posthog-react-native`. */
  projectToken: string
  /** Your PostHog host. Default: `https://us.i.posthog.com`. */
  host?: string
}

const EARLY_SETUP_KEY_PREFIX = 'com.posthog.posthog.'

const EARLY_SETUP_HOST_KEY = `${EARLY_SETUP_KEY_PREFIX}POSTHOG_HOST`

function earlyNativeSetupEntries(props: PostHogEarlyNativeSetupProps): [string, string][] {
  const projectToken = props.projectToken.trim()
  // The token ships inside the app, so a personal API key must never get there. Not echoed, since
  // build logs are often shared.
  if (projectToken.startsWith('phx_')) {
    throw new Error(
      '[posthog-react-native] earlyNativeSetup.projectToken is a personal API key ("phx_..."). Use the project token ("phc_...").'
    )
  }
  const entries: [string, string][] = [[`${EARLY_SETUP_KEY_PREFIX}PROJECT_TOKEN`, projectToken]]
  if (props.host?.trim()) {
    entries.push([EARLY_SETUP_HOST_KEY, props.host.trim()])
  }
  return entries
}

/** Writes the Info.plist keys `@posthog/react-native-plugin` reads to set PostHog up at launch. */
export function applyEarlyNativeSetupInfoPlist(
  infoPlist: Record<string, unknown>,
  props: PostHogEarlyNativeSetupProps
) {
  const entries = earlyNativeSetupEntries(props)
  // A host an earlier prebuild wrote would otherwise outlive its removal from the config.
  delete infoPlist[EARLY_SETUP_HOST_KEY]
  for (const [key, value] of entries) {
    infoPlist[key] = value
  }
  return infoPlist
}

/** Writes the AndroidManifest `<meta-data>` `@posthog/react-native-plugin` reads to set PostHog up at launch. */
export function applyEarlyNativeSetupAndroidManifest(manifest: any, props: PostHogEarlyNativeSetupProps) {
  const entries = earlyNativeSetupEntries(props)
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest)
  // A host an earlier prebuild wrote would otherwise outlive its removal from the config.
  AndroidConfig.Manifest.removeMetaDataItemFromMainApplication(application, EARLY_SETUP_HOST_KEY)
  for (const [key, value] of entries) {
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(application, key, value)
  }
  return manifest
}

const withEarlyNativeSetup = (config: any, props?: PostHogEarlyNativeSetupProps) => {
  if (!props?.projectToken?.trim()) {
    return config
  }
  config = withInfoPlist(config, (config: any) => {
    applyEarlyNativeSetupInfoPlist(config.modResults, props)
    return config
  })
  return withAndroidManifest(config, (config: any) => {
    applyEarlyNativeSetupAndroidManifest(config.modResults, props)
    return config
  })
}

type PostHogPluginProps = {
  /**
   * Sets up the native PostHog SDK at app launch, before JS runs, so events native code captures
   * early, such as iOS App Intents and Android App Functions, aren't dropped. Needs
   * `@posthog/react-native-plugin`. Writes `com.posthog.posthog.*` keys into Info.plist and
   * AndroidManifest.xml.
   *
   * Default: not set, so native is set up when JS starts.
   *
   * Removing this option leaves the keys in native folders an earlier prebuild generated, so run
   * `npx expo prebuild --clean` afterwards.
   *
   * ```json
   * ["posthog-react-native/expo", { "earlyNativeSetup": { "projectToken": "phc_..." } }]
   * ```
   */
  earlyNativeSetup?: PostHogEarlyNativeSetupProps

  /**
   * Whether to disable Xcode's user script sandboxing (ENABLE_USER_SCRIPT_SANDBOXING=NO).
   *
   * hog and posthog-cli read .git/ during sourcemap uploads for release auto-detection;
   * sandboxing (on by default in Xcode 14+) blocks that, so uploads lose git info
   * or fail silently.
   *
   * Default: true (disable sandboxing so uploads "just work").
   * Set to false if your org requires sandboxing stays on —
   * you'll lose automatic git metadata on sourcemap uploads on iOS builds only.
   *
   * Note that this setting is recommended in the Expo docs:
   * https://docs.expo.dev/brownfield/integrated-approach/#configuring-your-xcode-project
   */
  disableSandboxing?: boolean

  /**
   * Whether to upload native debug symbols so native crashes can be symbolicated.
   *
   * When enabled, the plugin wires the native symbol-upload tooling that the
   * native PostHog SDKs already ship:
   *  - iOS: a build phase that runs posthog-ios's `upload-symbols.sh`
   *    (`posthog-cli dsym upload`).
   *  - Android: the official `com.posthog.android` Gradle plugin, which uploads
   *    ProGuard/R8 mapping files and injects the matching map-id into the app, and
   *    uploads native (`.so`) debug symbols for NDK crashes (`uploadNativeSymbols`).
   *
   * Pass `{ includeSource: true }` to also upload native source files so PostHog
   * can show source-code context around native crashes (on Android, C/C++ sources via
   * `includeNativeSymbolSources`). Note it uploads your source code to PostHog, hence opt-in.
   *
   * Default: false. Pair this with `errorTracking.autocapture.nativeCrashes` (and
   * `androidNdkCrashes` for Android NDK crashes) at runtime — without uploaded
   * symbols, native stack traces won't be symbolicated.
   * Requires `posthog-cli` to be available and authenticated during release builds.
   */
  uploadNativeSymbols?: boolean | { includeSource?: boolean }

  /**
   * Whether to skip uploads whose content already exists in PostHog instead of failing the build.
   *
   * Appends `--skip-on-conflict` to the Hermes source map upload (`hog error-tracking upload`, or
   * `posthog-cli hermes upload` without hog) on iOS and Android. When
   * `uploadNativeSymbols` is enabled, also sets `POSTHOG_SKIP_ON_CONFLICT=1` in the iOS dSYM
   * upload build phase; posthog-ios's `upload-symbols.sh` forwards it as `--skip-on-conflict`
   * to `posthog-cli dsym upload` on posthog-ios >= 3.64.7 (with posthog-cli >= 0.7.12) and
   * ignores it on older versions, where dSYM conflicts keep failing the build. On Android,
   * also sets the Gradle plugin's shared default for native symbol and ProGuard mapping uploads
   * (>= 1.8.0). Explicit upload task settings can override it.
   *
   * Mutually exclusive with `force`: hog and posthog-cli reject the two flags together, so enabling
   * both stops the prebuild.
   *
   * Default: false.
   */
  skipOnConflict?: boolean

  /**
   * Whether to overwrite uploads whose content already exists in PostHog instead of failing the
   * build.
   *
   * Appends `--force` to the Hermes source map upload (`hog error-tracking upload`, or
   * `posthog-cli hermes upload` without hog) on iOS and Android. When
   * `uploadNativeSymbols` is enabled, also sets `POSTHOG_FORCE=1` in the iOS dSYM upload build
   * phase; posthog-ios's `upload-symbols.sh` forwards it as `--force` to `posthog-cli dsym upload`
   * on versions that read the variable and ignores it on older ones, where dSYM conflicts keep
   * failing the build. On Android, also sets the Gradle plugin's shared default for native
   * symbol and ProGuard mapping uploads (>= 1.8.0). Explicit upload task settings can override it.
   * `uploadNativeSymbols: { includeSource: true }` already overwrites native symbols unless
   * `skipOnConflict` is enabled.
   *
   * Mutually exclusive with `skipOnConflict`: hog and posthog-cli reject the two flags together, so
   * enabling both stops the prebuild.
   *
   * Default: false.
   */
  force?: boolean

  /**
   * Path to a dotenv file with CLI credentials (API key, project id, optional
   * host), relative to the project root — or absolute. hog reads the `HOG_*`
   * names (`HOG_PERSONAL_API_KEY`, `HOG_PROJECT_ID`, `HOG_HOST`) and posthog-cli
   * the `POSTHOG_CLI_*` ones. When the file has no `HOG_PERSONAL_API_KEY`, the
   * Hermes upload hands its `POSTHOG_CLI_*` values to hog, with a warning to
   * rename them.
   *
   * The path reaches every upload hook: on iOS as the POSTHOG_CLI_DOTENV_FILE
   * and HOG_DOTENV_FILE build settings (Xcode exports them to the bundle and
   * dSYM script phases), on Android as a `posthog.dotenvFile` entry in
   * android/gradle.properties read by the SDK's `posthog.gradle` hermes upload
   * and, on gradle plugin >= 1.4.0, by the `com.posthog.android` mapping upload. Process env always wins inside
   * the CLI; a missing file is a warning, not a build failure.
   *
   * hog reads the path as HOG_DOTENV_FILE. Without hog, the Hermes upload
   * requires posthog-cli >= 0.8.4. Older CLIs ignore the variable and fall
   * back to their other credential sources. With `disableSandboxing: false`,
   * Xcode's script sandbox can block reading the file, which is a hard CLI
   * error (an unreadable-but-present file does not fall through).
   */
  dotenvFile?: string

  /**
   * How the release a build belongs to gets associated with the exceptions it reports.
   *
   * This steers the Hermes source map upload only. iOS dSYMs and Android R8 mappings always bind to
   * the release their build creates. The R8 half of that needs the `com.posthog.android` gradle
   * plugin >= 1.6.0, which ignores the deprecated `posthog.releaseMode` key. With
   * `uploadNativeSymbols` on, a fresh prebuild injects `POSTHOG_ANDROID_GRADLE_PLUGIN_VERSION`, and
   * an existing literal classpath below `POSTHOG_ANDROID_GRADLE_PLUGIN_NATIVE_SYMBOLS_VERSION` is
   * bumped to that injected version. Variable-driven classpaths and existing classpaths with
   * `uploadNativeSymbols` off are kept: bump older versions by hand or prebuild with `--clean`.
   *
   * `event` (the default; still EXPERIMENTAL while the rollout settles) uploads the maps
   * release-independent, and each event resolves its own release from the `$app_namespace` /
   * `$app_version` / `$app_build` the SDK sends. Use it when two releases can ship identical
   * JavaScript: the map id comes from content, so in `symbol-set` mode both releases report
   * whichever one uploaded first.
   *
   * Event mode's release link depends on those coordinates reaching each exception. The SDK reads
   * them from the optional `expo-application` or `react-native-device-info` module, and a plain
   * `customAppProperties` object replaces the defaults rather than merging. An install with neither
   * module — or a `customAppProperties` that drops the keys — still symbolicates, but its JavaScript
   * exceptions carry no release. Keep a metadata module (or those keys) to attribute event-mode
   * exceptions to a release; `symbol-set` instead stamps the release onto the uploaded maps from the
   * build settings and does not need them.
   *
   * When this prop is absent, the prebuild reads `POSTHOG_RELEASE_MODE`; set the variable before
   * you run the prebuild. A configured mode is written into the build files and beats the variable
   * at build time. With neither configured, the prebuild writes nothing, and `POSTHOG_RELEASE_MODE`
   * still works at build time. Without any of them, hog takes the mode from `HOG_RELEASE_MODE` or
   * `posthog.json` and otherwise uses `event`, and posthog-cli gets the `event` default.
   *
   * The build scripts run hog when it is installed, and pass it `--release-mode` only for a mode
   * configured here or in `POSTHOG_RELEASE_MODE`. Without hog, event mode needs posthog-cli >= 0.16.0, which carries
   * `--release-mode` on the `hermes` commands. A configured `event` fails the build on an older one and names the upgrade. The
   * unconfigured default softens instead: the build warns and uploads the maps bound to the
   * release, as it did before the default changed. That floor lives in posthog-xcode.sh and
   * posthog.gradle: update them and this line together.
   */
  releaseMode?: PostHogReleaseMode

  /**
   * Whether to give Android's `MainActivity` an `onNewIntent` override that calls
   * `setIntent(intent)` before delegating to React Native.
   *
   * Works around a React Native defect. When Android reopens an app whose process it had killed
   * while the task stayed in recents, the tap arrives before the React context is ready and is then
   * invisible to the whole process — PostHog captures no `$push_notification_opened`, Firebase
   * Messaging's `getInitialNotification()` returns null, and deep links are lost. Recording the
   * intent first makes `getIntent()` correct for every library in the app.
   *
   * Default: true. The plugin leaves a `MainActivity` that already overrides `onNewIntent`
   * untouched and warns instead — add `setIntent(intent)` as the first statement of your own
   * override. Set to false to skip the injection entirely (and remove one a previous prebuild
   * wrote); bare React Native apps that do not run `expo prebuild` need the same override by hand.
   */
  patchMainActivityNewIntent?: boolean
}

// Normalizes the uploadNativeSymbols prop (boolean | { includeSource }) into a
// flat shape.
export function resolveNativeSymbolUpload(prop: PostHogPluginProps['uploadNativeSymbols']): {
  enabled: boolean
  includeSource: boolean
} {
  if (prop === true) {
    return { enabled: true, includeSource: false }
  }
  if (prop && typeof prop === 'object') {
    return { enabled: true, includeSource: prop.includeSource === true }
  }
  return { enabled: false, includeSource: false }
}

// Expo's standard mods run their action before the previously registered action. This wrapper
// deliberately runs its action after the rest of the Xcode mod chain, so later config plugins
// cannot leave a newly created extension-embedding phase after the PostHog upload phase.
const withFinalizedXcodeProject = (config: any, action: (config: any) => any) => {
  return withBaseMod(config, {
    platform: 'ios',
    mod: 'xcodeproj',
    async action(config: any) {
      const { nextMod, ...modRequest } = config.modRequest
      const results = await nextMod({ ...config, modRequest })
      return action(results)
    },
  })
}

const withIosPlugin = (config: any, props: PostHogPluginProps = {}) => {
  const nativeSymbols = resolveNativeSymbolUpload(props.uploadNativeSymbols)

  config = withXcodeProject(config, (config: any) => {
    const xcodeProject = config.modResults

    const bundleReactNativePhase = xcodeProject.pbxItemByComment(
      'Bundle React Native code and images',
      'PBXShellScriptBuildPhase'
    )

    modifyExistingXcodeBuildScript(
      bundleReactNativePhase,
      props.skipOnConflict === true,
      props.releaseMode,
      props.force === true
    )

    if (nativeSymbols.enabled) {
      addDsymUploadBuildPhase(
        xcodeProject,
        nativeSymbols.includeSource,
        props.skipOnConflict === true,
        props.force === true
      )
    }

    applyDotenvFileBuildSetting(xcodeProject, props.dotenvFile)

    if (props.disableSandboxing !== false) {
      disableUserScriptSandboxing(xcodeProject)
      console.warn(
        '[posthog-react-native] Setting ENABLE_USER_SCRIPT_SANDBOXING=NO on all Xcode ' +
          'build configurations so sourcemap uploads can resolve git metadata. ' +
          'If your org requires sandboxing to stay enabled, set `{ disableSandboxing: false }` ' +
          'on the plugin in app.json — note that stock Expo projects may fail to build under ' +
          'sandboxing until every script build phase declares its input/output files.'
      )
    }

    return config
  })

  if (nativeSymbols.enabled) {
    config = withFinalizedXcodeProject(config, (config: any) => {
      moveDsymUploadBuildPhaseToEnd(config.modResults)
      return config
    })
  }

  return config
}

const withPostHogPlugin = (config: any, rawProps: PostHogPluginProps = {}) => {
  // hog and posthog-cli declare --skip-on-conflict and --force mutually exclusive. Stop the prebuild
  // rather than writing build files the build then fails on.
  if (rawProps.skipOnConflict === true && rawProps.force === true) {
    throw new Error(
      '[posthog-react-native] skipOnConflict and force cannot both be enabled: hog and posthog-cli accept only one of --skip-on-conflict and --force'
    )
  }
  const props = {
    ...rawProps,
    dotenvFile: resolveDotenvFileProp(rawProps.dotenvFile),
    releaseMode: resolveReleaseModeProp(rawProps.releaseMode, process.env.POSTHOG_RELEASE_MODE),
  }
  const nativeSymbols = resolveNativeSymbolUpload(props.uploadNativeSymbols)
  config = nativeSymbols.enabled
    ? withAndroidNativeSymbolsPlugin(
        config,
        nativeSymbols.includeSource,
        props.skipOnConflict === true,
        props.force === true
      )
    : withoutAndroidNativeSymbolsExtension(config)
  config = withAndroidPlugin(config, props.skipOnConflict === true, props.force === true)
  // Runs unconditionally so removing the prop also removes the managed entry.
  config = withPostHogGradleProperties(config, props.dotenvFile, props.releaseMode)
  config = withMainActivityNewIntent(config, props.patchMainActivityNewIntent !== false)
  config = withEarlyNativeSetup(config, props.earlyNativeSetup)
  return withIosPlugin(config, props)
}

const postHogPlugin = (config: any, props: PostHogPluginProps = {}): any => {
  return withPostHogPlugin(config, props)
}

// Re-export the plugin function as the default export while keeping the
// named exports above callable from tests.
module.exports = postHogPlugin
module.exports.modifyExistingXcodeBuildScript = modifyExistingXcodeBuildScript
module.exports.addPostHogWithBundledScriptsToBundleShellScript = addPostHogWithBundledScriptsToBundleShellScript
module.exports.disableUserScriptSandboxing = disableUserScriptSandboxing
module.exports.buildDsymUploadShellScript = buildDsymUploadShellScript
module.exports.addDsymUploadBuildPhase = addDsymUploadBuildPhase
module.exports.moveDsymUploadBuildPhaseToEnd = moveDsymUploadBuildPhaseToEnd
module.exports.resolveNativeSymbolUpload = resolveNativeSymbolUpload
module.exports.buildAndroidSkipOnConflictGradleLine = buildAndroidSkipOnConflictGradleLine
module.exports.buildAndroidForceGradleLine = buildAndroidForceGradleLine
module.exports.addPostHogAndroidGradlePluginClasspath = addPostHogAndroidGradlePluginClasspath
module.exports.applyPostHogAndroidGradlePlugin = applyPostHogAndroidGradlePlugin
module.exports.setPostHogAndroidNativeSymbolsExtension = setPostHogAndroidNativeSymbolsExtension
module.exports.removePostHogAndroidNativeSymbolsExtension = removePostHogAndroidNativeSymbolsExtension
module.exports.buildIosDotenvFileBuildSetting = buildIosDotenvFileBuildSetting
module.exports.applyDotenvFileBuildSetting = applyDotenvFileBuildSetting
module.exports.resolveDotenvFileProp = resolveDotenvFileProp
module.exports.buildAndroidDotenvFileGradleValue = buildAndroidDotenvFileGradleValue
module.exports.updateDotenvFileGradleProperties = updateDotenvFileGradleProperties
module.exports.POSTHOG_RELEASE_MODES = POSTHOG_RELEASE_MODES
module.exports.resolveReleaseModeProp = resolveReleaseModeProp
module.exports.updateHermesReleaseModeGradleProperties = updateHermesReleaseModeGradleProperties
module.exports.updateMainActivityNewIntentOverride = updateMainActivityNewIntentOverride
module.exports.applyEarlyNativeSetupInfoPlist = applyEarlyNativeSetupInfoPlist
module.exports.applyEarlyNativeSetupAndroidManifest = applyEarlyNativeSetupAndroidManifest
