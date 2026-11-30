import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

/**
 * Runs the PostHogCli class from tooling/posthog.gradle under Groovy, which decides between hog and
 * posthog-cli for the Android upload. The class is read out of the script so the tests cannot drift
 * from it. Gradle's own pieces are swapped for plain Groovy ones: the logger records warnings, and
 * GradleException becomes RuntimeException.
 *
 * Needs a JVM (JAVA_HOME or `java` on the PATH) and a Groovy jar: GROOVY_JAR, or the one in a Gradle
 * distribution under ~/.gradle. Skipped without them.
 */

const GRADLE_PATH = path.resolve(__dirname, '..', 'tooling', 'posthog.gradle')

// Only node and the system tools, so neither CLI installed on the machine or by the workspace,
// such as a node_modules/.bin that `pnpm exec` adds, takes part.
const ISOLATED_PATH = [path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter)

function findJava(): string | undefined {
  const candidates = [process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, 'bin', 'java'), 'java']
  return candidates.find(
    (candidate): candidate is string => !!candidate && spawnSync(candidate, ['-version']).status === 0
  )
}

function findGroovyJar(): string | undefined {
  if (process.env.GROOVY_JAR) {
    return process.env.GROOVY_JAR
  }
  const dists = path.join(os.homedir(), '.gradle', 'wrapper', 'dists')
  if (!fs.existsSync(dists)) {
    return undefined
  }
  // dists/<distribution>/<hash>/<gradle home>/lib, next to files such as CACHEDIR.TAG.
  const subdirectories = (directory: string): string[] =>
    fs
      .readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(directory, entry.name))
  for (const home of subdirectories(dists).flatMap(subdirectories).flatMap(subdirectories)) {
    const lib = path.join(home, 'lib')
    const jar = fs.existsSync(lib) && fs.readdirSync(lib).find((file) => /^groovy-\d[\d.]*\.jar$/.test(file))
    if (jar) {
      return path.join(lib, jar)
    }
  }
  return undefined
}

const java = findJava()
const groovyJar = findGroovyJar()

function buildHarness(directory: string): string {
  const contents = fs.readFileSync(GRADLE_PATH, 'utf8')
  const start = contents.indexOf('abstract class PostHogCli {')
  const end = contents.indexOf('def resolvePostHogReactNativeSDKPath')
  if (start === -1 || end === -1) {
    throw new Error('Could not locate the PostHogCli class in posthog.gradle')
  }
  const cliClass = contents
    .slice(start, end)
    .replace(/org\.gradle\.api\.GradleException/g, 'RuntimeException')
    .replace(/Logging\.getLogger\(PostHogCli\)/g, 'new Log()')

  const harness = path.join(directory, 'harness.groovy')
  fs.writeFileSync(
    harness,
    [
      'class Log { List warnings = []; void info(String message) {}; void warn(String message) { warnings << message } }',
      cliClass,
      'def log = new Log()',
      'try {',
      '  def (kind, cliPath) = PostHogCli.resolveCli(new File(args[0]), args[0], [], log)',
      '  println "kind=${kind}"',
      '  log.warnings.each { println "warning=${it}" }',
      '} catch (RuntimeException error) {',
      '  println "error=${error.message}"',
      '}',
      '',
    ].join('\n')
  )
  return harness
}

const versionStub = (versionLine: string): string =>
  `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${versionLine}"; exit 0; fi\nexit 0\n`

describe.skipIf(!java || !groovyJar)('posthog.gradle CLI selection', () => {
  let directory: string
  let harness: string

  beforeAll(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-gradle-cli-'))
    harness = buildHarness(directory)
  })

  afterAll(() => {
    fs.rmSync(directory, { recursive: true, force: true })
  })

  // Installs the given stubs in a fresh project's node_modules/.bin and resolves the CLI for it.
  function resolveCli(stubs: { hog?: string; posthogCli?: string }): string[] {
    const project = fs.mkdtempSync(path.join(directory, 'project-'))
    const bin = path.join(project, 'node_modules', '.bin')
    fs.mkdirSync(bin, { recursive: true })
    if (stubs.hog !== undefined) {
      fs.writeFileSync(path.join(bin, 'hog'), stubs.hog, { mode: 0o755 })
    }
    if (stubs.posthogCli !== undefined) {
      fs.writeFileSync(path.join(bin, 'posthog-cli'), stubs.posthogCli, { mode: 0o755 })
    }

    const result = spawnSync(java!, ['-cp', groovyJar!, 'groovy.ui.GroovyMain', harness, project], {
      // A clean environment: pnpm's NODE_PATH and npm_config_* variables would let node and npm
      // find the workspace's own CLIs.
      env: { HOME: os.homedir(), PATH: ISOLATED_PATH },
      encoding: 'utf8',
    })

    return result.stdout.trim().split('\n')
  }

  const POSTHOG_CLI = versionStub('posthog-cli 0.19.3')

  it('runs hog 1.0.0 or later', () => {
    const lines = resolveCli({ hog: versionStub('1.0.0'), posthogCli: POSTHOG_CLI })

    expect(lines).toEqual(['kind=hog'])
  })

  it.each([
    ['older than 1.0.0', versionStub('0.3.0'), 'reports version 0.3.0'],
    ['of unreadable version', versionStub('unknown'), 'reports version unknown'],
  ])('falls back to posthog-cli with a warning when the hog found is %s', (_case, hog, found) => {
    const lines = resolveCli({ hog, posthogCli: POSTHOG_CLI })

    expect(lines[0]).toBe('kind=posthog-cli')
    expect(lines).toHaveLength(2)
    expect(lines[1]).toContain(found)
    expect(lines[1]).toContain('Run `hog upgrade`')
  })

  it('fails with the upgrade to run when an old hog is the only CLI', () => {
    const lines = resolveCli({ hog: versionStub('0.3.0') })

    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^error=hog at .* reports version 0\.3\.0, .*Run `hog upgrade`\.$/)
  })

  it('keeps using posthog-cli when hog is not installed, and says posthog-cli is deprecated', () => {
    const lines = resolveCli({ posthogCli: POSTHOG_CLI })

    expect(lines[0]).toBe('kind=posthog-cli')
    expect(lines.slice(1)).toEqual([
      expect.stringMatching(
        /^warning=\[PostHog\] posthog-cli is deprecated and has been replaced by hog\. .*posthog\.com\/docs\/cli\/migrating/
      ),
    ])
  })
})
