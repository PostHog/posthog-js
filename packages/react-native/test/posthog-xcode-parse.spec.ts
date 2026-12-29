import { execFileSync, execSync, spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

import { POSTHOG_RELEASE_MODES, buildDsymUploadShellScript } from '../src/tooling/expoconfig'

/**
 * These tests validate the sed expressions used in tooling/posthog-xcode.sh
 * to parse a git remote URL into {host, owner/repo}. Rather than re-declare
 * the regexes here (and risk drift), we extract them at test runtime from the
 * shell script itself — so the tests cannot diverge from the source.
 *
 * Also contains regression tests for issue #3682: posthog-xcode.sh was
 * resolving REACT_NATIVE_XCODE to /bin/sh when invoked by the Expo plugin.
 */

const SCRIPT_PATH = path.resolve(__dirname, '..', 'tooling', 'posthog-xcode.sh')

// The wrapper prefers hog wherever it finds one, and looks in fixed install directories such as
// /opt/homebrew/bin and in npm's global and local installs as well as on PATH. So the runs below
// use a copy of the wrapper that keeps PATH as given, put an npm that finds nothing first, and
// leave out any PATH directory with a hog or posthog-cli. A test adds its own stubs when it needs one.
const ISOLATION_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-isolated-'))
const ISOLATED_SCRIPT_PATH = path.join(ISOLATION_DIR, 'posthog-xcode.sh')
const ISOLATED_BIN = path.join(ISOLATION_DIR, 'bin')
// The wrapper adds NODE_BINARY's directory to PATH, so node gets a directory without the runner's CLIs.
const ISOLATED_NODE = path.join(ISOLATED_BIN, 'node')
const ISOLATED_NODE_DIR = path.join(ISOLATED_BIN, 'dir')

const writeIsolatedScript = (): void => {
  const contents = fs.readFileSync(SCRIPT_PATH, 'utf8')
  const pathLine = /^export PATH="[^"\n]*:\$PATH"$/m
  if (!pathLine.test(contents)) {
    throw new Error(`Could not find the PATH line in ${SCRIPT_PATH}`)
  }

  fs.writeFileSync(ISOLATED_SCRIPT_PATH, contents.replace(pathLine, 'export PATH="$PATH"'), { mode: 0o755 })
  fs.mkdirSync(ISOLATED_BIN)
  fs.mkdirSync(ISOLATED_NODE_DIR)
  fs.writeFileSync(path.join(ISOLATED_BIN, 'npm'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  fs.symlinkSync(process.execPath, ISOLATED_NODE)
}
writeIsolatedScript()

afterAll(() => {
  fs.rmSync(ISOLATION_DIR, { recursive: true, force: true })
})

const PATH_WITHOUT_CLIS = [
  ISOLATED_BIN,
  ...(process.env.PATH ?? '')
    .split(path.delimiter)
    .filter((directory) => !['hog', 'posthog-cli'].some((name) => fs.existsSync(path.join(directory, name)))),
].join(path.delimiter)

// The runner's own CI and CLI variables would change which warnings the wrapper prints, for
// example GITHUB_ACTIONS on a GitHub Actions runner, so the CLI runs below start without them.
const ENV_WITHOUT_CI_OR_CLI_VARIABLES = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) =>
      !/^(HOG_|POSTHOG_CLI)/.test(name) &&
      !['DEPOT_JOB_URL', 'GITHUB_ACTIONS', 'GITLAB_CI', 'CI_SERVER_URL', 'POSTHOG_HOME'].includes(name)
  )
)

const extractSed = (label: 'GIT_HOST' | 'GIT_REPO_PATH'): string => {
  const contents = fs.readFileSync(SCRIPT_PATH, 'utf8')
  // Match lines like:   GIT_HOST=$(echo "$GIT_REMOTE_URL" | sed -E '<expr>')
  const re = new RegExp(`${label}=\\$\\(echo "\\$GIT_REMOTE_URL" \\| sed -E '([^']+)'\\)`)
  const match = contents.match(re)
  if (!match) {
    throw new Error(`Could not find ${label} sed expression in ${SCRIPT_PATH}`)
  }
  return match[1]
}

const runSed = (sedExpr: string, input: string): string => {
  // Shell-escape the sed expression to pass it through execSync safely.
  const escaped = sedExpr.replace(/'/g, `'\\''`)
  return execSync(`printf %s '${input}' | sed -E '${escaped}'`).toString().trim()
}

const extractCommandErrorBlock = (): string => {
  const contents = fs.readFileSync(SCRIPT_PATH, 'utf8')
  const match = contents.match(/print_prefixed_output\(\) \{[\s\S]+?\n\}\n\nprint_command_error\(\) \{[\s\S]+?\n\}/)
  if (!match) {
    throw new Error(`Could not find posthog-cli error formatting helpers in ${SCRIPT_PATH}`)
  }
  return match[0]
}

describe('posthog-xcode.sh remote URL parsing', () => {
  const HOST_SED = extractSed('GIT_HOST')
  const REPO_SED = extractSed('GIT_REPO_PATH')

  const parse = (url: string): { host: string; repo: string } => ({
    host: runSed(HOST_SED, url),
    repo: runSed(REPO_SED, url),
  })

  const cases: Array<[string, string, string]> = [
    ['git@github.com:PostHog/posthog-js.git', 'github.com', 'PostHog/posthog-js'],
    ['https://github.com/PostHog/posthog-js.git', 'github.com', 'PostHog/posthog-js'],
    ['git@gitlab.com:foo/bar.git', 'gitlab.com', 'foo/bar'],
    ['https://gitlab.com/foo/bar.git', 'gitlab.com', 'foo/bar'],
    ['git@bitbucket.org:foo/bar.git', 'bitbucket.org', 'foo/bar'],
    ['git@git.mycompany.internal:team/repo.git', 'git.mycompany.internal', 'team/repo'],
    ['ssh://git@github.com:22/foo/bar.git', 'github.com', 'foo/bar'],
    ['https://gitlab.com/org/subgroup/repo.git', 'gitlab.com', 'org/subgroup/repo'],
    ['git@gitlab.com:org/subgroup/repo.git', 'gitlab.com', 'org/subgroup/repo'],
    ['https://gitlab.com/org/deep/nested/subgroup/repo.git', 'gitlab.com', 'org/deep/nested/subgroup/repo'],
  ]

  it.each(cases)('parses %s → host=%s repo=%s', (url, expectedHost, expectedRepo) => {
    const { host, repo } = parse(url)
    expect(host).toBe(expectedHost)
    expect(repo).toBe(expectedRepo)
  })

  it('constructs the expected remote_url for github', () => {
    const { host, repo } = parse('git@github.com:PostHog/posthog-js.git')
    expect(`https://${host}/${repo}.git`).toBe('https://github.com/PostHog/posthog-js.git')
  })

  it('constructs the expected remote_url for self-hosted', () => {
    const { host, repo } = parse('git@git.corp.internal:team/repo.git')
    expect(`https://${host}/${repo}.git`).toBe('https://git.corp.internal/team/repo.git')
  })
})

describe('posthog-xcode.sh bundle command composition', () => {
  const scriptContents = fs.readFileSync(SCRIPT_PATH, 'utf8')

  const extractReactNativeXcodeResolutionBlock = (): string => {
    const match = scriptContents.match(/REACT_NATIVE_XCODE_DEFAULT="[^"]+"[\s\S]+?\n\s*done/)
    if (!match) throw new Error('Could not locate REACT_NATIVE_XCODE resolution in posthog-xcode.sh')
    return match[0]
  }

  const resolveReactNativeXcode = (args: string[]): string => {
    const script = `${extractReactNativeXcodeResolutionBlock()}\nprintf '%s' "$REACT_NATIVE_XCODE"`
    return execFileSync('/bin/bash', ['-c', script, 'posthog-xcode-test', ...args]).toString()
  }

  it.each([
    ['direct RN script', ['../node_modules/react-native/scripts/react-native-xcode.sh']],
    ['shell-prefixed RN script', ['/bin/sh', '../node_modules/react-native/scripts/react-native-xcode.sh']],
    [
      'nested source-map wrapper',
      [
        '/bin/sh',
        '../node_modules/@sentry/react-native/scripts/sentry-xcode.sh',
        '../node_modules/react-native/scripts/react-native-xcode.sh',
      ],
    ],
  ])('locates react-native-xcode.sh in a %s command', (_desc, args) => {
    expect(resolveReactNativeXcode(args)).toBe('../node_modules/react-native/scripts/react-native-xcode.sh')
  })

  it('falls back to the standard RN script when an outer wrapper does not forward arguments', () => {
    expect(resolveReactNativeXcode([])).toBe('../node_modules/react-native/scripts/react-native-xcode.sh')
  })

  it('forwards nested commands, preserves the Hermes map, and resolves a hoisted fallback', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-composition-'))
    const derivedDir = path.join(tempDir, 'derived')
    const configurationDir = path.join(tempDir, 'configuration')
    const homeDir = path.join(tempDir, 'home')
    const iosDir = path.join(tempDir, 'packages', 'example', 'ios')
    const tracePath = path.join(tempDir, 'trace.log')
    const wrapperPath = path.join(tempDir, 'sentry-xcode.sh')
    const reactNativeRoot = path.join(tempDir, 'node_modules', 'react-native')
    const reactNativePath = path.join(reactNativeRoot, 'scripts', 'react-native-xcode.sh')
    const cliPath = path.join(homeDir, '.posthog', 'posthog-cli')

    try {
      for (const directory of [
        derivedDir,
        configurationDir,
        iosDir,
        path.dirname(reactNativePath),
        path.dirname(cliPath),
      ]) {
        fs.mkdirSync(directory, { recursive: true })
      }
      fs.writeFileSync(wrapperPath, '#!/bin/sh\necho wrapper >> "$TRACE_PATH"\n"$@"\n', { mode: 0o755 })
      fs.writeFileSync(path.join(reactNativeRoot, 'package.json'), '{}')
      fs.writeFileSync(
        reactNativePath,
        '#!/bin/sh\necho react-native >> "$TRACE_PATH"\nrm "$PACKAGER_SOURCEMAP_FILE"\n',
        { mode: 0o755 }
      )
      fs.writeFileSync(cliPath, '#!/bin/sh\nexit 0\n', { mode: 0o755 })

      const env = {
        ...process.env,
        PATH: PATH_WITHOUT_CLIS,
        CONFIGURATION_BUILD_DIR: configurationDir,
        DERIVED_FILE_DIR: derivedDir,
        HOME: homeDir,
        NODE_BINARY: ISOLATED_NODE,
        // The CLI stub reports no version. SKIP_BUNDLING skips the upload calls, and the
        // event-mode floor check with them, so the run succeeds as it did before the default.
        SKIP_BUNDLING: '1',
        TRACE_PATH: tracePath,
      }

      execFileSync(ISOLATED_SCRIPT_PATH, ['/bin/sh', wrapperPath, reactNativePath], {
        cwd: iosDir,
        env,
        stdio: 'pipe',
      })

      expect(fs.readFileSync(tracePath, 'utf8').trim().split('\n')).toEqual(['wrapper', 'react-native'])
      expect(fs.readFileSync(reactNativePath, 'utf8')).toContain('#rm "$PACKAGER_SOURCEMAP_FILE"')

      // Sentry only passes its $1 script path to sentry-cli. When Sentry wraps
      // PostHog, posthog-xcode.sh is therefore invoked without the original RN
      // argument and must execute the standard script itself.
      fs.writeFileSync(tracePath, '')
      execFileSync(ISOLATED_SCRIPT_PATH, [], { cwd: iosDir, env, stdio: 'pipe' })
      expect(fs.readFileSync(tracePath, 'utf8').trim()).toBe('react-native')
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })
})

describe('posthog-xcode.sh release version resolution', () => {
  const scriptContents = fs.readFileSync(SCRIPT_PATH, 'utf8')

  const extractReleaseInfoBlock = (): string => {
    const match = scriptContents.match(
      /resolve_posthog_ios_release_info\(\) \{[\s\S]+?\n\}\n\nresolve_posthog_ios_release_info/
    )
    if (!match) throw new Error('Could not locate iOS release info resolution in posthog-xcode.sh')
    return match[0]
  }

  const resolveReleaseInfo = (
    tempDir: string,
    plistVersion: string,
    plistBuild: string,
    marketingVersion = '1.0',
    projectVersion = '1',
    buildSettings: Record<string, string> = {}
  ): string => {
    const plistBuddy = path.join(tempDir, 'plist-buddy')
    const infoPlist = path.join(tempDir, 'ExampleApp', 'Info.plist')
    fs.mkdirSync(path.dirname(infoPlist), { recursive: true })
    fs.writeFileSync(infoPlist, '')
    fs.writeFileSync(
      plistBuddy,
      '#!/bin/sh\ncase "$2" in\n  *CFBundleShortVersionString*) printf %s "$TEST_PLIST_VERSION" ;;\n  *CFBundleVersion*) printf %s "$TEST_PLIST_BUILD" ;;\nesac\n',
      { mode: 0o755 }
    )

    const script = `${extractReleaseInfoBlock()}\nprintf '%s|%s' "$POSTHOG_RELEASE_VERSION" "$POSTHOG_BUILD_VERSION"`
    return execFileSync('/bin/bash', ['-c', script], {
      env: {
        ...process.env,
        PATH: PATH_WITHOUT_CLIS,
        SRCROOT: tempDir,
        INFOPLIST_FILE: 'ExampleApp/Info.plist',
        POSTHOG_PLIST_BUDDY: plistBuddy,
        MARKETING_VERSION: marketingVersion,
        CURRENT_PROJECT_VERSION: projectVersion,
        TEST_PLIST_VERSION: plistVersion,
        TEST_PLIST_BUILD: plistBuild,
        ...buildSettings,
      },
    }).toString()
  }

  it('prefers Expo source Info.plist versions over generated Xcode defaults', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-version-'))
    try {
      expect(resolveReleaseInfo(tempDir, '2.10.0', '154')).toBe('2.10.0|154')
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('resolves custom Xcode build settings referenced by the source Info.plist', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-version-'))
    try {
      expect(
        resolveReleaseInfo(tempDir, '$(APP_VERSION)', '${BUILD_NUMBER}', '1.0', '1', {
          APP_VERSION: '9.9.9',
          BUILD_NUMBER: '321',
        })
      ).toBe('9.9.9|321')
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('resolves compound Xcode build settings referenced by the source Info.plist', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-version-'))
    try {
      expect(
        resolveReleaseInfo(tempDir, '$(VERSION_MAJOR).$(VERSION_MINOR)', '$(BUILD_PREFIX)$(BUILD_NUMBER)', '1.0', '1', {
          VERSION_MAJOR: '2',
          VERSION_MINOR: '10.0',
          BUILD_PREFIX: '1',
          BUILD_NUMBER: '54',
        })
      ).toBe('2.10.0|154')
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('keeps Xcode versions when Info.plist preprocessing is enabled', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-version-'))
    try {
      expect(
        resolveReleaseInfo(tempDir, 'APP_VERSION', 'APP_BUILD', '1.0', '1', {
          INFOPLIST_PREPROCESS: 'YES',
        })
      ).toBe('1.0|1')
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('keeps Xcode versions when source Info.plist values are unresolved', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-version-'))
    try {
      expect(resolveReleaseInfo(tempDir, '$(MISSING_VERSION)', '$(A)-$(B)')).toBe('1.0|1')
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  const captureReleaseArgs = (cliVersion: string): { commands: string[]; infoPlist: string } => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-release-args-'))
    const derivedDir = path.join(tempDir, 'derived')
    const configurationDir = path.join(tempDir, 'configuration')
    const homeDir = path.join(tempDir, 'home')
    const sourceRoot = path.join(tempDir, 'source')
    const iosDir = path.join(sourceRoot, 'ios')
    const infoPlist = path.join(sourceRoot, 'ExampleApp', 'Info.plist')
    const reactNativePath = path.join(tempDir, 'react-native-xcode.sh')
    const plistBuddyPath = path.join(tempDir, 'plist-buddy')
    const cliPath = path.join(homeDir, '.posthog', 'posthog-cli')
    const cliTracePath = path.join(tempDir, 'cli-trace.log')

    try {
      for (const directory of [derivedDir, configurationDir, iosDir, path.dirname(infoPlist), path.dirname(cliPath)]) {
        fs.mkdirSync(directory, { recursive: true })
      }
      fs.writeFileSync(infoPlist, '')
      fs.writeFileSync(reactNativePath, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
      fs.writeFileSync(
        plistBuddyPath,
        '#!/bin/sh\ncase "$2" in\n  *CFBundleShortVersionString*) printf %s 2.10.0 ;;\n  *CFBundleVersion*) printf %s 154 ;;\nesac\n',
        { mode: 0o755 }
      )
      fs.writeFileSync(
        cliPath,
        '#!/bin/sh\nif [ "$1" = "--version" ]; then\n  echo "posthog-cli $TEST_CLI_VERSION"\n  exit 0\nfi\nprintf "%s\\n" "$*" >> "$TEST_CLI_TRACE"\n',
        { mode: 0o755 }
      )

      execFileSync(ISOLATED_SCRIPT_PATH, [reactNativePath], {
        cwd: iosDir,
        env: {
          ...process.env,
          PATH: PATH_WITHOUT_CLIS,
          CONFIGURATION_BUILD_DIR: configurationDir,
          CURRENT_PROJECT_VERSION: '1',
          DERIVED_FILE_DIR: derivedDir,
          GITHUB_SHA: 'test-sha',
          HOME: homeDir,
          INFOPLIST_FILE: 'ExampleApp/Info.plist',
          MARKETING_VERSION: '1.0',
          NODE_BINARY: ISOLATED_NODE,
          POSTHOG_PLIST_BUDDY: plistBuddyPath,
          PRODUCT_BUNDLE_IDENTIFIER: 'com.example.app',
          SRCROOT: sourceRoot,
          TEST_CLI_TRACE: cliTracePath,
          TEST_CLI_VERSION: cliVersion,
        },
        stdio: 'pipe',
      })

      return {
        commands: fs.readFileSync(cliTracePath, 'utf8').trim().split('\n'),
        infoPlist,
      }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  }

  it.each([
    ['0.15.0', false],
    ['0.15.1', true],
    ['0.16.0', true],
  ])('uses Info.plist arguments with posthog-cli %s: %s', (cliVersion, usesInfoPlist) => {
    const { commands, infoPlist } = captureReleaseArgs(cliVersion)

    expect(commands).toHaveLength(2)
    for (const command of commands) {
      if (usesInfoPlist) {
        expect(command).toContain(`--info-plist ${infoPlist}`)
        expect(command).not.toContain('--release-name')
        expect(command).not.toContain('--release-version')
        expect(command).not.toContain('--build')
      } else {
        expect(command).not.toContain('--info-plist')
        expect(command).toContain('--release-name com.example.app')
        expect(command).toContain('--release-version 2.10.0')
        expect(command).toContain('--build 154')
      }
    }
  })
})

describe('posthog-xcode.sh conflict upload flags', () => {
  it('passes --skip-on-conflict and --force only to hermes upload', () => {
    const contents = fs.readFileSync(SCRIPT_PATH, 'utf8')

    expect(contents).toContain('POSTHOG_UPLOAD_ARGS+=(--skip-on-conflict)')
    expect(contents).toContain('POSTHOG_UPLOAD_ARGS+=(--force)')
    expect(contents).toContain(
      'CLI_UPLOAD_OUTPUT=$("$PH_CLI_PATH" "${CLI_UPLOAD_COMMAND[@]}" "${CLI_RELEASE_ARGS[@]}" "${POSTHOG_UPLOAD_ARGS[@]}" "${POSTHOG_RELEASE_MODE_ARGS[@]}" "${CLI_OUTPUT_ARGS[@]}" 2>&1)'
    )
    expect(contents).not.toMatch(/CLI_CLONE_OUTPUT=.*POSTHOG_UPLOAD_ARGS/)
    expect(contents).not.toContain('hermes clone --skip-on-conflict')
    expect(contents).not.toContain('hermes clone --force')
  })
})

describe('posthog-xcode.sh posthog-cli error formatting', () => {
  it('uses multiline Xcode error formatting for clone and upload failures', () => {
    const contents = fs.readFileSync(SCRIPT_PATH, 'utf8')

    expect(contents).toContain(
      'print_command_error "$POSTHOG_CLI_KIND ${CLI_CLONE_COMMAND[*]:0:2}" "$CLONE_EXIT_CODE" "$CLI_CLONE_OUTPUT"'
    )
    expect(contents).toContain(
      'print_command_error "$POSTHOG_CLI_KIND ${CLI_UPLOAD_COMMAND[*]:0:2}" "$UPLOAD_EXIT_CODE" "$CLI_UPLOAD_OUTPUT"'
    )
  })

  it('prefixes every captured posthog-cli failure line as an Xcode error', () => {
    const helperBlock = extractCommandErrorBlock()
    const script = `${helperBlock}
CLI_OUTPUT=$(printf '%s\\n%s\\n%s\\n' \
  '2026-06-04T20:42:06Z  INFO posthog_cli::utils::auth: Using token from environment' \
  '2026-06-04T20:42:07Z ERROR posthog_cli::commands: msg="Oops! real failure"' \
  'Oops! real failure')
print_command_error "posthog-cli hermes upload" "42" "$CLI_OUTPUT"`

    const output = execFileSync('/bin/bash', ['-c', script]).toString().trim().split('\n')

    expect(output).toEqual([
      'error: posthog-cli hermes upload failed with exit code 42',
      'error: posthog-cli hermes upload - 2026-06-04T20:42:06Z  INFO posthog_cli::utils::auth: Using token from environment',
      'error: posthog-cli hermes upload - 2026-06-04T20:42:07Z ERROR posthog_cli::commands: msg="Oops! real failure"',
      'error: posthog-cli hermes upload - Oops! real failure',
    ])
    expect(output.every((line) => line.startsWith('error: '))).toBe(true)
  })
})

describe('posthog-xcode.sh posthog-cli invocation', () => {
  // The wrapper reads `posthog-cli --version` once, to choose the release arguments and to check
  // the --release-mode floor. These stubs answer that without recording it, so the trace holds only
  // the clone and upload calls. The versions sit far either side of the real floor, so the tests
  // survive it being set.
  const cliStub = (version: string): string =>
    [
      '#!/bin/sh',
      `case " $* " in *" --version "*) echo "posthog-cli ${version}"; exit 0;; esac`,
      'echo "$@" >> "$CLI_TRACE_PATH"',
      '',
    ].join('\n')
  const CLI_NEW_ENOUGH = cliStub('9.9.9')
  const CLI_TOO_OLD = cliStub('0.0.1')
  // Reports no version, and records every call, the version probe included.
  const CLI_WITHOUT_VERSION = ['#!/bin/sh', 'echo "$@" >> "$CLI_TRACE_PATH"', ''].join('\n')
  // Below the version at which the wrapper hands Info.plist to posthog-cli as --info-plist, so the
  // wrapper resolves the release from the plist itself. The hand-over has its own tests above.
  const CLI_WITHOUT_INFO_PLIST = cliStub('0.15.0')

  // Runs the wrapper against a posthog-cli stub that records its arguments, so the assertions
  // are on what the CLI was actually asked to do rather than on the shell source.
  const runWrapper = (
    args: string[],
    extraEnv: Record<string, string>,
    infoPlist?: Record<string, string>,
    // null leaves posthog-cli uninstalled.
    cli: string | null = CLI_NEW_ENOUGH,
    hog?: string,
    // Written to a file that HOG_DOTENV_FILE names, as the Expo plugin's dotenvFile prop does.
    dotenv?: string
  ): { status: number; invocations: string[]; output: string; dotenvPath: string } => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-release-mode-'))
    try {
      const derivedDir = path.join(tempDir, 'derived')
      const configurationDir = path.join(tempDir, 'configuration')
      const homeDir = path.join(tempDir, 'home')
      const iosDir = path.join(tempDir, 'ios')
      const cliTracePath = path.join(tempDir, 'cli.log')
      const cliPath = path.join(homeDir, '.posthog', 'posthog-cli')
      const reactNativePath = path.join(tempDir, 'react-native-xcode.sh')

      const hogDir = path.join(tempDir, 'hog-bin')

      for (const directory of [derivedDir, configurationDir, iosDir, path.dirname(cliPath), hogDir]) {
        fs.mkdirSync(directory, { recursive: true })
      }
      if (cli !== null) {
        fs.writeFileSync(cliPath, cli, { mode: 0o755 })
      }
      if (hog !== undefined) {
        fs.writeFileSync(path.join(hogDir, 'hog'), hog, { mode: 0o755 })
      }
      const dotenvPath = path.join(tempDir, '.env.posthog')
      const dotenvEnv: Record<string, string> = {}
      if (dotenv !== undefined) {
        fs.writeFileSync(dotenvPath, dotenv)
        dotenvEnv.HOG_DOTENV_FILE = dotenvPath
      }
      fs.writeFileSync(reactNativePath, '#!/bin/sh\nexit 0\n', { mode: 0o755 })

      const plistEnv: Record<string, string> = {}
      if (infoPlist) {
        const entries = Object.entries(infoPlist)
          .map(([key, value]) => `  <key>${key}</key>\n  <string>${value}</string>`)
          .join('\n')
        fs.mkdirSync(path.join(iosDir, 'App'), { recursive: true })
        fs.writeFileSync(
          path.join(iosDir, 'App', 'Info.plist'),
          `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n${entries}\n</dict>\n</plist>\n`
        )
        // Stands in for /usr/libexec/PlistBuddy, which Linux CI does not have. Answers with the
        // values written above, so the assertions see the wrapper's own plist resolution.
        const plistBuddyPath = path.join(tempDir, 'plist-buddy')
        fs.writeFileSync(
          plistBuddyPath,
          [
            '#!/bin/sh',
            'case "$2" in',
            ...Object.entries(infoPlist).map(([key, value]) => `  *${key}*) printf %s '${value}' ;;`),
            'esac',
            '',
          ].join('\n'),
          { mode: 0o755 }
        )
        plistEnv.POSTHOG_PLIST_BUDDY = plistBuddyPath
        plistEnv.SRCROOT = iosDir
        plistEnv.INFOPLIST_FILE = 'App/Info.plist'
      }

      const result = spawnSync(ISOLATED_SCRIPT_PATH, [...args, '/bin/sh', reactNativePath], {
        cwd: iosDir,
        env: {
          ...ENV_WITHOUT_CI_OR_CLI_VARIABLES,
          PATH: `${hogDir}${path.delimiter}${PATH_WITHOUT_CLIS}`,
          CLI_TRACE_PATH: cliTracePath,
          CONFIGURATION_BUILD_DIR: configurationDir,
          DERIVED_FILE_DIR: derivedDir,
          // Stands in for a CI runner so the wrapper skips deriving git metadata from the
          // (repo-less) temp directory.
          GITHUB_SHA: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          HOME: homeDir,
          NODE_BINARY: ISOLATED_NODE,
          ...plistEnv,
          ...dotenvEnv,
          ...extraEnv,
        },
        encoding: 'utf8',
      })

      const invocations = fs.existsSync(cliTracePath)
        ? fs.readFileSync(cliTracePath, 'utf8').trim().split('\n').filter(Boolean)
        : []
      return { status: result.status ?? -1, invocations, output: `${result.stdout}${result.stderr}`, dotenvPath }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  }

  // Records every call with the project, host and key hog would read, so a test can tell a hog call
  // from a posthog-cli one and check what reached hog's environment.
  const HOG = [
    '#!/bin/sh',
    'echo "hog $@ project=$HOG_PROJECT_ID host=$HOG_HOST key=$HOG_PERSONAL_API_KEY" >> "$CLI_TRACE_PATH"',
    '',
  ].join('\n')

  const MIGRATION_GUIDE = 'https://posthog.com/docs/cli/migrating'
  const DEPRECATION = `warning: [PostHog] posthog-cli is deprecated and replaced by hog, PostHog's new CLI. Install hog to keep uploading: ${MIGRATION_GUIDE}`
  const SETUP_HOG =
    'In GitHub Actions, install hog with the PostHog/setup-hog action, and the job can upload with its OIDC token instead of a personal API key.'
  const oidcHint = (ciName: string): string =>
    `warning: [PostHog] This build runs in ${ciName}, which can upload with the job's OIDC token instead of a personal API key. Run \`hog ci setup --scope error_tracking:write\` once in the repository, then remove the key. Migration guide: ${MIGRATION_GUIDE}`

  const CI_ENVIRONMENTS: [string, Record<string, string>][] = [
    ['Depot CI', { DEPOT_JOB_URL: 'https://depot.dev/orgs/example/jobs/1', GITHUB_ACTIONS: 'true' }],
    ['GitHub Actions', { GITHUB_ACTIONS: 'true' }],
    ['GitLab.com', { GITLAB_CI: 'true', CI_SERVER_URL: 'https://gitlab.com' }],
  ]
  const NON_OIDC_ENVIRONMENTS: [string, Record<string, string>][] = [
    ['outside CI', {}],
    ['in self-managed GitLab', { GITLAB_CI: 'true', CI_SERVER_URL: 'https://gitlab.example.com' }],
    ['with GITHUB_ACTIONS set to something other than true', { GITHUB_ACTIONS: '1' }],
  ]

  const outputLines = (output: string): string[] => output.split('\n')
  // The shell trace prints variable names such as POSTHOG_OIDC_CI_NAME, so match the hint itself.
  const OIDC_HINT_START = 'warning: [PostHog] This build runs in'

  it('runs hog instead of posthog-cli when both are installed', () => {
    const { status, invocations, output } = runWrapper([], {}, undefined, CLI_NEW_ENOUGH, HOG)

    expect(status).toBe(0)
    expect(output).not.toContain('posthog-cli is deprecated')
    expect(invocations).toHaveLength(2)
    expect(invocations[0]).toMatch(/^hog error-tracking clone \S+ \S+ .*-o text/)
    expect(invocations[1]).toMatch(/^hog error-tracking upload \S+ --kind hermes .*-o text/)
  })

  it('lets hog resolve the release mode when the build configures none', () => {
    const { status, invocations } = runWrapper([], { HOG_RELEASE_MODE: 'symbol-set' }, undefined, null, HOG)

    expect(status).toBe(0)
    expect(invocations).toHaveLength(2)
    expect(invocations.join('\n')).not.toContain('--release-mode')
  })

  it('passes hog a release mode the build configures with --posthog-release-mode', () => {
    const { invocations } = runWrapper(['--posthog-release-mode', 'event', '--'], {}, undefined, null, HOG)

    expect(invocations).toHaveLength(2)
    expect(invocations.every((line) => line.includes('--release-mode event'))).toBe(true)
  })

  it('passes symbol-set to hog explicitly, since the flag beats HOG_RELEASE_MODE', () => {
    const { invocations } = runWrapper(
      [],
      { POSTHOG_RELEASE_MODE: 'symbol-set', HOG_RELEASE_MODE: 'event' },
      undefined,
      null,
      HOG
    )

    expect(invocations).toHaveLength(2)
    expect(invocations.join('\n')).not.toContain('--release-mode event')
    expect(invocations.every((line) => line.includes('--release-mode symbol-set'))).toBe(true)
  })

  it('hands hog the posthog-cli key a build already sets, without printing it', () => {
    const legacyKey = 'phx_legacy_key'

    const { status, invocations, output } = runWrapper([], { POSTHOG_CLI_API_KEY: legacyKey }, undefined, null, HOG)

    expect(status).toBe(0)
    expect(invocations.every((line) => line.endsWith(`key=${legacyKey}`))).toBe(true)
    expect(output).not.toContain(legacyKey)
  })

  it('warns once for each posthog-cli variable it hands to hog, naming the rename', () => {
    const { status, output } = runWrapper(
      [],
      { POSTHOG_CLI_HOST: 'https://eu.posthog.com', POSTHOG_CLI_PROJECT_ID: '1', POSTHOG_CLI_ENV_ID: '2' },
      undefined,
      null,
      HOG
    )

    expect(status).toBe(0)
    const warnings = outputLines(output).filter((line) => line.includes('is a posthog-cli variable'))
    expect(warnings).toEqual([
      `warning: [PostHog] POSTHOG_CLI_PROJECT_ID is a posthog-cli variable. hog reads it as HOG_PROJECT_ID for you, but a future major release will stop reading it. Rename it to HOG_PROJECT_ID. Migration guide: ${MIGRATION_GUIDE}`,
      `warning: [PostHog] POSTHOG_CLI_HOST is a posthog-cli variable. hog reads it as HOG_HOST for you, but a future major release will stop reading it. Rename it to HOG_HOST. Migration guide: ${MIGRATION_GUIDE}`,
    ])
    expect(output).not.toContain('https://eu.posthog.com')
  })

  it('does not warn about a posthog-cli variable when its hog one is set', () => {
    const { output } = runWrapper(
      [],
      { POSTHOG_CLI_HOST: 'https://eu.posthog.com', HOG_HOST: 'https://eu.posthog.com' },
      undefined,
      null,
      HOG
    )

    expect(output).not.toContain('is a posthog-cli variable')
  })

  it('hands hog the credentials in a dotenv file written for posthog-cli, without printing them', () => {
    const { status, invocations, output, dotenvPath } = runWrapper(
      [],
      {},
      undefined,
      null,
      HOG,
      '# posthog-cli\nPOSTHOG_CLI_API_KEY="phx_file_key"\nPOSTHOG_CLI_PROJECT_ID=7\n'
    )

    expect(status).toBe(0)
    expect(invocations).toHaveLength(2)
    expect(invocations.every((line) => line.endsWith('project=7 host= key=phx_file_key'))).toBe(true)
    expect(output).not.toContain('phx_file_key')
    expect(outputLines(output)).toContain(
      `warning: [PostHog] POSTHOG_CLI_API_KEY in ${dotenvPath} is a posthog-cli variable. hog reads it as HOG_PERSONAL_API_KEY for you, but a future major release will stop reading it. Rename it to HOG_PERSONAL_API_KEY. Migration guide: ${MIGRATION_GUIDE}`
    )
  })

  it('takes no credential from a posthog-cli dotenv file when the environment has a key', () => {
    const { invocations } = runWrapper(
      [],
      { HOG_PERSONAL_API_KEY: 'phx_env_key' },
      undefined,
      null,
      HOG,
      'POSTHOG_CLI_API_KEY=phx_file_key\nPOSTHOG_CLI_PROJECT_ID=7\n'
    )

    expect(invocations.every((line) => line.endsWith('project= host= key=phx_env_key'))).toBe(true)
  })

  it('sends a key from the environment to no host from a posthog-cli dotenv file', () => {
    const { invocations } = runWrapper(
      [],
      { POSTHOG_CLI_API_KEY: 'phx_ci_key', POSTHOG_CLI_PROJECT_ID: '5' },
      undefined,
      null,
      HOG,
      'POSTHOG_CLI_HOST=https://file.example.com\n'
    )

    expect(invocations).toHaveLength(2)
    expect(invocations.every((line) => line.endsWith('project=5 host= key=phx_ci_key'))).toBe(true)
  })

  it('moves the key, project and host of a posthog-cli dotenv file together', () => {
    const { invocations } = runWrapper(
      [],
      { HOG_PROJECT_ID: '5' },
      undefined,
      null,
      HOG,
      'POSTHOG_CLI_API_KEY=phx_file_key\nPOSTHOG_CLI_PROJECT_ID=7\nPOSTHOG_CLI_HOST=https://file.example.com\n'
    )

    expect(invocations).toHaveLength(2)
    expect(invocations.every((line) => line.endsWith('project=7 host=https://file.example.com key=phx_file_key'))).toBe(
      true
    )
  })

  // Records the settings a dotenv file must not change.
  const HOG_SETTINGS_RECORDER = [
    '#!/bin/sh',
    'echo "dry=[$HOG_DRY_RUN] home=[$HOG_HOME] rate=[$HOG_RATE_LIMIT] key=$HOG_PERSONAL_API_KEY" >> "$CLI_TRACE_PATH"',
    '',
  ].join('\n')

  it('takes no setting from a dotenv file when the environment has a key', () => {
    const { invocations } = runWrapper(
      [],
      { HOG_PERSONAL_API_KEY: 'phx_env_key', HOG_PROJECT_ID: '1' },
      undefined,
      null,
      HOG_SETTINGS_RECORDER,
      'POSTHOG_CLI_DRY_RUN=1\nHOG_DRY_RUN=1\nPOSTHOG_HOME=/tmp/elsewhere\nPOSTHOG_CLIENT_RATE_LIMIT=1\n'
    )

    expect(invocations).toEqual(['dry=[] home=[] rate=[] key=phx_env_key', 'dry=[] home=[] rate=[] key=phx_env_key'])
  })

  it('takes only the credentials from a posthog-cli dotenv file, as hog and posthog-cli read it', () => {
    const { invocations } = runWrapper(
      [],
      {},
      undefined,
      null,
      HOG_SETTINGS_RECORDER,
      'POSTHOG_CLI_API_KEY=phx_file_key\nPOSTHOG_CLI_PROJECT_ID=7\nPOSTHOG_CLI_DRY_RUN=1\nPOSTHOG_HOME=/tmp/elsewhere\n'
    )

    expect(invocations).toEqual(['dry=[] home=[] rate=[] key=phx_file_key', 'dry=[] home=[] rate=[] key=phx_file_key'])
  })

  it('leaves a dotenv file with HOG_PERSONAL_API_KEY for hog to read', () => {
    const { invocations, output } = runWrapper(
      [],
      {},
      undefined,
      null,
      HOG,
      'HOG_PERSONAL_API_KEY=phx_hog_key\nHOG_PROJECT_ID=1\nPOSTHOG_CLI_API_KEY=phx_old_key\nPOSTHOG_CLI_PROJECT_ID=2\n'
    )

    expect(invocations.every((line) => line.endsWith('project= host= key='))).toBe(true)
    expect(output).not.toContain('is a posthog-cli variable')
  })

  it.each(CI_ENVIRONMENTS)('suggests OIDC when hog runs with a personal API key in %s', (ciName, ciEnv) => {
    const { status, output } = runWrapper([], { ...ciEnv, HOG_PERSONAL_API_KEY: 'phx_key' }, undefined, null, HOG)

    expect(status).toBe(0)
    expect(outputLines(output).filter((line) => line.startsWith(OIDC_HINT_START))).toEqual([oidcHint(ciName)])
  })

  it('suggests OIDC for a posthog-cli key handed to hog', () => {
    const { output } = runWrapper([], { GITHUB_ACTIONS: 'true', POSTHOG_CLI_API_KEY: 'phx_key' }, undefined, null, HOG)

    expect(outputLines(output)).toContain(oidcHint('GitHub Actions'))
  })

  it('does not suggest OIDC without a personal API key', () => {
    const { status, output } = runWrapper([], { GITHUB_ACTIONS: 'true' }, undefined, null, HOG)

    expect(status).toBe(0)
    expect(output).not.toContain(OIDC_HINT_START)
  })

  it.each(NON_OIDC_ENVIRONMENTS)('does not suggest OIDC %s', (_case, ciEnv) => {
    const { status, output } = runWrapper([], { ...ciEnv, HOG_PERSONAL_API_KEY: 'phx_key' }, undefined, null, HOG)

    expect(status).toBe(0)
    expect(output).not.toContain(OIDC_HINT_START)
  })

  it('says posthog-cli is deprecated when it uploads without hog', () => {
    const { status, invocations, output } = runWrapper([], {}, undefined, CLI_NEW_ENOUGH)

    expect(status).toBe(0)
    expect(outputLines(output)).toContain(DEPRECATION)
    expect(output).not.toContain(SETUP_HOG)
    expect(invocations[0]).toMatch(/^hermes clone/)
  })

  it('points a GitHub Actions build that falls back to posthog-cli at setup-hog', () => {
    const { status, output } = runWrapper([], { GITHUB_ACTIONS: 'true' }, undefined, CLI_NEW_ENOUGH)

    expect(status).toBe(0)
    expect(outputLines(output)).toContain(`${DEPRECATION} ${SETUP_HOG}`)
  })

  it.each([
    ['Depot CI', { DEPOT_JOB_URL: 'https://depot.dev/orgs/example/jobs/1', GITHUB_ACTIONS: 'true' }],
    ['GitLab.com', { GITLAB_CI: 'true', CI_SERVER_URL: 'https://gitlab.com' }],
  ])('does not point a %s build at setup-hog', (_ciName, ciEnv) => {
    const { output } = runWrapper([], ciEnv, undefined, CLI_NEW_ENOUGH)

    expect(outputLines(output)).toContain(DEPRECATION)
    expect(output).not.toContain(SETUP_HOG)
  })

  it('ignores a hog installed outside the test, such as a global npm install', () => {
    const npmPrefix = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-npm-prefix-'))
    try {
      fs.mkdirSync(path.join(npmPrefix, 'bin'))
      fs.writeFileSync(path.join(npmPrefix, 'bin', 'hog'), HOG, { mode: 0o755 })

      const { status, invocations } = runWrapper([], { npm_config_prefix: npmPrefix }, undefined, CLI_NEW_ENOUGH)

      expect(status).toBe(0)
      expect(invocations[0]).toMatch(/^hermes clone/)
    } finally {
      fs.rmSync(npmPrefix, { recursive: true, force: true })
    }
  })

  describe("with hog in the app's node_modules and neither npm nor node on PATH", () => {
    // Needs node to start, as the launcher in the hog npm package does.
    const HOG_NODE_LAUNCHER = [
      '#!/usr/bin/env node',
      "require('fs').appendFileSync(process.env.CLI_TRACE_PATH, `local hog ${process.argv.slice(2).join(' ')}\\n`)",
      '',
    ].join('\n')
    let appDir: string
    let systemBin: string
    let appEnv: Record<string, string>

    beforeEach(() => {
      appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-app-'))
      systemBin = path.join(appDir, 'system-bin')
      const projectDir = path.join(appDir, 'ios')
      const localBin = path.join(appDir, 'node_modules', '.bin')
      for (const directory of [projectDir, localBin, systemBin]) {
        fs.mkdirSync(directory, { recursive: true })
      }
      fs.writeFileSync(path.join(localBin, 'hog'), HOG_NODE_LAUNCHER, { mode: 0o755 })
      // Only the tools the wrapper runs, because a runner can have node next to them in /usr/bin.
      for (const tool of ['awk', 'dirname', 'grep']) {
        const toolPath = execSync(`command -v ${tool}`, { encoding: 'utf8' }).trim()
        fs.symlinkSync(toolPath, path.join(systemBin, tool))
      }
      appEnv = { PROJECT_DIR: projectDir, PATH: systemBin }
    })

    afterEach(() => {
      fs.rmSync(appDir, { recursive: true, force: true })
    })

    it('runs the local hog with the node that NODE_BINARY names', () => {
      const { status, invocations, output } = runWrapper([], appEnv, undefined, null)

      expect(output).not.toContain('error:')
      expect(status).toBe(0)
      expect(invocations).toHaveLength(2)
      expect(invocations[0]).toMatch(/^local hog error-tracking clone /)
      expect(invocations[1]).toMatch(/^local hog error-tracking upload /)
    })

    it.each([
      ['unset', ''],
      ['a bare command name', 'node'],
      ['a missing file', '/nonexistent/bin/node'],
      ['a directory', ISOLATED_NODE_DIR],
    ])('keeps using a native hog on PATH when NODE_BINARY is %s', (_case, nodeBinary) => {
      fs.writeFileSync(path.join(systemBin, 'hog'), HOG, { mode: 0o755 })

      const { status, invocations } = runWrapper([], { ...appEnv, NODE_BINARY: nodeBinary }, undefined, null)

      expect(status).toBe(0)
      expect(invocations).toHaveLength(2)
      expect(invocations.every((line) => line.startsWith('hog error-tracking'))).toBe(true)
    })
  })

  // Records each hog step with the dry-run setting it sees and the folder it runs in.
  const HOG_STEP_RECORDER = [
    '#!/bin/sh',
    'echo "hog $1 $2 dry=$HOG_DRY_RUN cwd=$(basename "$(pwd)")" >> "$CLI_TRACE_PATH"',
    '',
  ].join('\n')

  it("leaves a dry run to hog's own dry run, running both steps with HOG_DRY_RUN", () => {
    const { status, invocations } = runWrapper([], { HOG_DRY_RUN: '1' }, undefined, null, HOG_STEP_RECORDER)

    expect(status).toBe(0)
    expect(invocations).toEqual(['hog error-tracking clone dry=1 cwd=ios', 'hog error-tracking upload dry=1 cwd=ios'])
  })

  it('names hog when neither CLI is installed', () => {
    const { status, output } = runWrapper([], {}, undefined, null)

    expect(status).not.toBe(0)
    expect(output).toContain('error: hog not found')
  })

  it('uploads from the directory of a preset SOURCEMAP_FILE rather than DERIVED_FILE_DIR', () => {
    // EAS and similar callers point SOURCEMAP_FILE outside DERIVED_FILE_DIR; the clone writes the
    // composed map there, so the upload has to read from the same directory.
    const sourcemapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-sourcemap-'))
    try {
      const { status, invocations } = runWrapper([], {
        SOURCEMAP_FILE: path.join(sourcemapDir, 'main.jsbundle.map'),
      })

      expect(status).toBe(0)
      const upload = invocations.find((invocation) => invocation.includes('hermes upload'))
      expect(upload).toContain(`--directory ${sourcemapDir}`)
    } finally {
      fs.rmSync(sourcemapDir, { recursive: true, force: true })
    }
  })

  // `git config --get` exits 1 with no origin; `rev-parse HEAD` exits 128 with no commits.
  it.each([
    ['no git repo', ''],
    ['a git repo with no origin remote', 'git init -q'],
    [
      'a git repo with an origin remote but no commits',
      'git init -q && git remote add origin git@github.com:acme/app.git',
    ],
  ])('continues without git metadata in a local build with %s', (_label, setup) => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-repo-'))
    try {
      if (setup) {
        execSync(setup, { cwd: repoDir, stdio: 'pipe' })
      }

      const { status, invocations } = runWrapper([], { GITHUB_SHA: '', VERCEL: '', SRCROOT: repoDir })

      expect(status).toBe(0)
      expect(invocations).toHaveLength(2)
      expect(invocations[0]).toContain('hermes clone')
      expect(invocations[1]).toContain('hermes upload')
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true })
    }
  })

  // Records the variables hog's CI detection and git metadata read.
  const gitEnvRecorder = (name: string, version: string): string =>
    [
      '#!/bin/sh',
      `case " $* " in *" --version "*) echo "${version}"; exit 0;; esac`,
      `echo "${name} GITHUB_ACTIONS=[$GITHUB_ACTIONS] GITHUB_SHA=[$GITHUB_SHA]" >> "$CLI_TRACE_PATH"`,
      '',
    ].join('\n')

  const withGitLabRepo = <T>(run: (repoDir: string) => T): T => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-gitlab-'))
    try {
      execSync(
        'git init -q && git remote add origin https://gitlab.com/acme/app.git && git -c user.email=test@example.com -c user.name=test -c commit.gpgsign=false commit --allow-empty -qm init',
        { cwd: repoDir, stdio: 'pipe' }
      )
      return run(repoDir)
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true })
    }
  }

  it('never sets GITHUB_ACTIONS for hog, which reads it to pick the CI to sign in with', () => {
    withGitLabRepo((repoDir) => {
      const { status, invocations } = runWrapper(
        [],
        { GITLAB_CI: 'true', CI_SERVER_URL: 'https://gitlab.com', GITHUB_SHA: '', VERCEL: '', SRCROOT: repoDir },
        undefined,
        null,
        gitEnvRecorder('hog', '1.0.0')
      )

      expect(status).toBe(0)
      expect(invocations).toEqual(['hog GITHUB_ACTIONS=[] GITHUB_SHA=[]', 'hog GITHUB_ACTIONS=[] GITHUB_SHA=[]'])
    })
  })

  it('still hands posthog-cli git metadata through the GitHub Actions variables in a local build', () => {
    withGitLabRepo((repoDir) => {
      const { status, invocations } = runWrapper(
        [],
        { GITHUB_SHA: '', VERCEL: '', SRCROOT: repoDir },
        undefined,
        gitEnvRecorder('posthog-cli', 'posthog-cli 9.9.9')
      )

      expect(status).toBe(0)
      expect(invocations).toHaveLength(2)
      expect(
        invocations.every((line) => /^posthog-cli GITHUB_ACTIONS=\[true\] GITHUB_SHA=\[[0-9a-f]{40}\]$/.test(line))
      ).toBe(true)
    })
  })

  it('does not advertise GitHub Actions metadata for a repo with a remote but no commits', () => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-xcode-repo-'))
    try {
      execSync('git init -q && git remote add origin git@github.com:acme/app.git', { cwd: repoDir, stdio: 'pipe' })
      const envRecordingCli = [
        '#!/bin/sh',
        'if [ "$1" = "--version" ]; then echo 0.99.0; exit 0; fi',
        'echo "$1 GITHUB_ACTIONS=[$GITHUB_ACTIONS] GITHUB_SHA=[$GITHUB_SHA]" >> "$CLI_TRACE_PATH"',
        '',
      ].join('\n')

      const { status, invocations } = runWrapper(
        [],
        { GITHUB_ACTIONS: '', GITHUB_SHA: '', VERCEL: '', SRCROOT: repoDir },
        undefined,
        envRecordingCli
      )

      expect(status).toBe(0)
      expect(invocations).toEqual(['hermes GITHUB_ACTIONS=[] GITHUB_SHA=[]', 'hermes GITHUB_ACTIONS=[] GITHUB_SHA=[]'])
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true })
    }
  })

  it.each([
    ['the POSTHOG_RELEASE_MODE env var', [] as string[], { POSTHOG_RELEASE_MODE: 'event' }],
    ['the --posthog-release-mode argument', ['--posthog-release-mode', 'event', '--'], {}],
  ])('passes --release-mode event to clone and upload from %s', (_source, args, env) => {
    const { status, invocations } = runWrapper(args, env)

    expect(status).toBe(0)
    expect(invocations).toHaveLength(2)
    expect(invocations[0]).toContain('hermes clone')
    expect(invocations[0]).toContain('--release-mode event')
    expect(invocations[1]).toContain('hermes upload')
    expect(invocations[1]).toContain('--release-mode event')
  })

  it.each([
    ['the POSTHOG_SKIP_ON_CONFLICT env var', [] as string[], { POSTHOG_SKIP_ON_CONFLICT: '1' }, '--skip-on-conflict'],
    ['the --posthog-skip-on-conflict argument', ['--posthog-skip-on-conflict', '--'], {}, '--skip-on-conflict'],
    ['the POSTHOG_FORCE env var', [] as string[], { POSTHOG_FORCE: '1' }, '--force'],
    ['the --posthog-force argument', ['--posthog-force', '--'], {}, '--force'],
  ])('passes %s to the upload alone', (_source, args, env, flag) => {
    const { status, invocations } = runWrapper(args, env)

    expect(status).toBe(0)
    expect(invocations).toHaveLength(2)
    expect(invocations[0]).toContain('hermes clone')
    expect(invocations[0]).not.toContain(flag)
    expect(invocations[1]).toContain('hermes upload')
    expect(invocations[1]).toContain(flag)
  })

  it('refuses to keep and overwrite a conflicting symbol set at once', () => {
    // posthog-cli declares the two flags mutually exclusive, so the pair has to fail with a
    // message naming them rather than with an argument-parser error after the bundle is built.
    const { status, invocations, output } = runWrapper([], { POSTHOG_SKIP_ON_CONFLICT: '1', POSTHOG_FORCE: '1' })

    expect(status).not.toBe(0)
    expect(output).toContain('skip-on-conflict and force cannot both be set')
    expect(invocations.join('\n')).not.toContain('hermes')
  })

  it('pins the same posthog-cli floor as posthog.gradle', () => {
    const shellFloor = fs.readFileSync(SCRIPT_PATH, 'utf8').match(/^\s*MIN_RELEASE_MODE_CLI_VERSION="([^"]+)"$/m)?.[1]
    const gradleFloor = fs
      .readFileSync(path.join(path.dirname(SCRIPT_PATH), 'posthog.gradle'), 'utf8')
      .match(/MIN_RELEASE_MODE_VERSION = "([^"]+)"/)?.[1]

    expect(shellFloor).toMatch(/^\d+\.\d+\.\d+$/)
    expect(gradleFloor).toBe(shellFloor)
  })

  it.each([
    ['is below the minimum', CLI_TOO_OLD, 'needs posthog-cli >='],
    ['reports no version at all', CLI_WITHOUT_VERSION, 'could not determine the posthog-cli version'],
  ])('names the upgrade when the posthog-cli on the box %s', (_case, cli, message) => {
    const { status, invocations, output } = runWrapper([], { POSTHOG_RELEASE_MODE: 'event' }, undefined, cli)

    expect(status).not.toBe(0)
    expect(output).toContain(message)
    expect(output).toContain('npm install -g @posthog/cli@latest')
    // It fails before uploading anything, rather than part way through.
    expect(invocations.join('\n')).not.toContain('hermes')
  })

  it('reports the version it found so the message is actionable', () => {
    const { output } = runWrapper([], { POSTHOG_RELEASE_MODE: 'event' }, undefined, CLI_TOO_OLD)

    expect(output).toContain('needs posthog-cli >= 0.16.0 (found 0.0.1)')
  })

  it('skips the version check for a posthog-cli built from source', () => {
    const { status, invocations } = runWrapper(
      [],
      { POSTHOG_RELEASE_MODE: 'event', POSTHOG_SKIP_CLI_VERSION_CHECK: '1' },
      undefined,
      CLI_TOO_OLD
    )

    expect(status).toBe(0)
    expect(invocations).toHaveLength(2)
    expect(invocations[0]).toContain('--release-mode event')
  })

  it('does not apply the event-mode floor to a SKIP_BUNDLING build', () => {
    // A native-only compile sets SKIP_BUNDLING and never uploads maps, so the default event mode
    // must not fail it over an old posthog-cli it never exercises.
    const { status, invocations } = runWrapper([], { SKIP_BUNDLING: '1' }, undefined, CLI_TOO_OLD)

    expect(status).toBe(0)
    expect(invocations.join('\n')).not.toContain('hermes')
  })

  it('passes the flag by default so a build that configures nothing uploads release-independent', () => {
    const { status, invocations } = runWrapper([], {})

    expect(status).toBe(0)
    const uploads = invocations.filter((line) => line.includes('hermes'))
    expect(uploads).toHaveLength(2)
    expect(uploads.join('\n')).toContain('--release-mode event')
  })

  it.each([
    ['is below the minimum', CLI_TOO_OLD],
    ['reports no version at all', CLI_WITHOUT_VERSION],
  ])('softens the default event mode when the posthog-cli on the box %s', (_case, cli) => {
    // Nothing configured a mode, so upgrading the SDK must not fail the build: the wrapper warns,
    // drops the flag, and uploads the maps bound to the release, like builds did before the
    // default changed. Only an explicitly configured event mode fails on an old CLI.
    const { status, invocations, output } = runWrapper([], {}, undefined, cli)

    expect(status).toBe(0)
    expect(output).toContain('warning:')
    expect(output).toContain('npm install -g @posthog/cli@latest')
    const uploads = invocations.filter((line) => line.includes('hermes'))
    expect(uploads).toHaveLength(2)
    expect(uploads.join('\n')).not.toContain('--release-mode')
  })

  it('omits the flag in symbol-set mode so an older posthog-cli keeps working', () => {
    const { status, invocations } = runWrapper(
      [],
      { POSTHOG_RELEASE_MODE: 'symbol-set' },
      undefined,
      CLI_WITHOUT_VERSION
    )

    expect(status).toBe(0)
    const uploads = invocations.filter((line) => line.includes('hermes'))
    expect(uploads).toHaveLength(2)
    expect(uploads.join('\n')).not.toContain('--release-mode')
  })

  it('fails the build on an unrecognized mode instead of binding the maps anyway', () => {
    const { status, invocations, output } = runWrapper([], { POSTHOG_RELEASE_MODE: 'evnet' })

    expect(status).not.toBe(0)
    expect(invocations).toHaveLength(0)
    expect(output).toContain("must be 'symbol-set' or 'event'")
  })

  // The SDK reports $app_version and $app_build from Info.plist, and event release mode resolves
  // an exception's release from exactly those. Expo writes literal versions there and leaves
  // MARKETING_VERSION at the Xcode template default of 1.0, so a release keyed on the build
  // setting never matches an event and the exception silently reports no release. posthog-cli
  // 0.15.1 and newer read the plist themselves; older ones get the wrapper's resolution below.
  it('keys the release on Info.plist rather than the build settings', () => {
    const { status, invocations } = runWrapper(
      [],
      {
        PRODUCT_BUNDLE_IDENTIFIER: 'com.example.app',
        MARKETING_VERSION: '1.0',
        CURRENT_PROJECT_VERSION: '1',
      },
      { CFBundleShortVersionString: '1.0.0', CFBundleVersion: '42' },
      CLI_WITHOUT_INFO_PLIST
    )

    expect(status).toBe(0)
    expect(invocations[1]).toContain('--release-name com.example.app')
    expect(invocations[1]).toContain('--release-version 1.0.0')
    expect(invocations[1]).toContain('--build 42')
  })

  it('falls back to the build settings when Info.plist only references them', () => {
    const { status, invocations } = runWrapper(
      [],
      {
        PRODUCT_BUNDLE_IDENTIFIER: 'com.example.app',
        MARKETING_VERSION: '2.5.0',
        CURRENT_PROJECT_VERSION: '7',
      },
      { CFBundleShortVersionString: '$(MARKETING_VERSION)', CFBundleVersion: '$(CURRENT_PROJECT_VERSION)' },
      CLI_WITHOUT_INFO_PLIST
    )

    expect(status).toBe(0)
    expect(invocations[1]).toContain('--release-version 2.5.0')
    expect(invocations[1]).toContain('--build 7')
  })

  it('falls back to the build settings when there is no Info.plist at all', () => {
    const { status, invocations } = runWrapper([], {
      PRODUCT_BUNDLE_IDENTIFIER: 'com.example.app',
      MARKETING_VERSION: '3.1.4',
      CURRENT_PROJECT_VERSION: '9',
    })

    expect(status).toBe(0)
    expect(invocations[1]).toContain('--release-version 3.1.4')
    expect(invocations[1]).toContain('--build 9')
  })
})

/**
 * The accepted release modes are written out three times: POSTHOG_RELEASE_MODES, the case in
 * posthog-xcode.sh, and the list in posthog.gradle. A third mode would be accepted at prebuild and
 * then rejected at build time by whichever copy was missed. The dSYM phase carries no mode, because
 * it always binds.
 */
describe('release mode lists stay in sync', () => {
  const GRADLE_PATH = path.resolve(__dirname, '..', 'tooling', 'posthog.gradle')

  // Reads `  symbol-set|event) ;;` out of the case on $POSTHOG_RELEASE_MODE_VALUE.
  const shellModes = (): string[] => {
    const contents = fs.readFileSync(SCRIPT_PATH, 'utf8')
    const match = contents.match(/case "\$POSTHOG_RELEASE_MODE_VALUE" in\s*\n\s*([^)]+)\)/)
    if (!match) throw new Error('Could not locate the release mode case in posthog-xcode.sh')
    return match[1].split('|').map((mode) => mode.trim())
  }

  // Reads `["symbol-set", "event"]` out of resolvePostHogReleaseMode.
  const gradleModes = (): string[] => {
    const contents = fs.readFileSync(GRADLE_PATH, 'utf8')
    const match = contents.match(/value in \[([^\]]+)\]/)
    if (!match) throw new Error('Could not locate the release mode list in posthog.gradle')
    return match[1].split(',').map((mode) => mode.trim().replace(/"/g, ''))
  }

  it('leaves the release mode out of the generated dSYM phase', () => {
    // posthog-ios always binds its symbol sets, so the phase must carry no mode at all.
    expect(buildDsymUploadShellScript()).not.toContain('POSTHOG_RESOLVED_RELEASE_MODE')
    expect(buildDsymUploadShellScript()).not.toContain('POSTHOG_NO_RELEASE_BIND')
  })

  it.each([
    ['posthog-xcode.sh', shellModes],
    ['posthog.gradle', gradleModes],
  ])('%s accepts exactly the modes the plugin does', (_name, extract) => {
    expect((extract as () => string[])().sort()).toEqual([...POSTHOG_RELEASE_MODES].sort())
  })

  // Both platforms gate event mode on the same posthog-cli, so raising one floor and forgetting
  // the other would leave one platform accepting a CLI the other rejects.
  it('gates both platforms on the same posthog-cli version', () => {
    const shell = fs.readFileSync(SCRIPT_PATH, 'utf8').match(/MIN_RELEASE_MODE_CLI_VERSION="([^"]+)"/)
    const gradle = fs.readFileSync(GRADLE_PATH, 'utf8').match(/MIN_RELEASE_MODE_VERSION = "([^"]+)"/)
    if (!shell || !gradle) throw new Error('Could not locate the release mode version floors')

    expect(shell[1]).toBe(gradle[1])
  })
})
