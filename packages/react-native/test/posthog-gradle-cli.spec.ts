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
      // Arguments: the project, `windows` for the prefix posthog.gradle uses there, and a dotenv path.
      'def osCompatibility = []',
      'if (args[1] == "windows") {',
      '  osCompatibility = ["cmd", "/c", "node"]',
      '}',
      'def dotenvFilePath = args[2] ?: null',
      'try {',
      '  def (kind, cliPath, command) = PostHogCli.resolveCli(new File(args[0]), args[0], osCompatibility, dotenvFilePath, System.getenv(), log)',
      '  println "kind=${kind}"',
      '  println "command=${command.join(" ")}"',
      '  PostHogCli.cliEnvironment(kind, dotenvFilePath, System.getenv()).each { name, value -> println "env=${name}=${value}" }',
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

  type Stubs = {
    // In the project's node_modules/.bin.
    hog?: string
    posthogCli?: string
    // The launcher the hog npm package ships, in the project's node_modules.
    hogPackage?: boolean
    // On PATH, as Homebrew or the install scripts put hog.
    hogOnPath?: string
  }

  type Options = { windows?: boolean; dotenv?: string }

  type Resolution = {
    // The chosen CLI, then the warnings or the error.
    lines: string[]
    // The command that starts the CLI, with the project path written as <project>.
    command?: string
    // The variables the upload adds to the CLI's environment.
    cliEnv: Record<string, string>
    dotenvPath: string
  }

  // Installs the given stubs in a fresh project and resolves the CLI for it, with the given
  // variables as the build's environment.
  function resolveCli(stubs: Stubs, env: Record<string, string> = {}, options: Options = {}): Resolution {
    const project = fs.mkdtempSync(path.join(directory, 'project-'))
    const bin = path.join(project, 'node_modules', '.bin')
    const pathBin = path.join(project, 'path-bin')
    fs.mkdirSync(bin, { recursive: true })
    fs.mkdirSync(pathBin)
    if (stubs.hog !== undefined) {
      fs.writeFileSync(path.join(bin, 'hog'), stubs.hog, { mode: 0o755 })
    }
    if (stubs.posthogCli !== undefined) {
      fs.writeFileSync(path.join(bin, 'posthog-cli'), stubs.posthogCli, { mode: 0o755 })
    }
    if (stubs.hogPackage) {
      fs.mkdirSync(path.join(project, 'node_modules', 'hog', 'bin'), { recursive: true })
      fs.writeFileSync(path.join(project, 'node_modules', 'hog', 'bin', 'hog.cjs'), '')
    }
    if (stubs.hogOnPath !== undefined) {
      fs.writeFileSync(path.join(pathBin, 'hog'), stubs.hogOnPath, { mode: 0o755 })
    }
    const dotenvPath = path.join(project, '.env.posthog')
    if (options.dotenv !== undefined) {
      fs.writeFileSync(dotenvPath, options.dotenv)
    }

    const harnessArgs = [project, options.windows ? 'windows' : 'unix', options.dotenv !== undefined ? dotenvPath : '']
    const result = spawnSync(java!, ['-cp', groovyJar!, 'groovy.ui.GroovyMain', harness, ...harnessArgs], {
      // A clean environment: pnpm's NODE_PATH and npm_config_* variables would let node and npm
      // find the workspace's own CLIs, and a runner's CI variables would change the warnings.
      env: { HOME: os.homedir(), PATH: [pathBin, ISOLATED_PATH].join(path.delimiter), ...env },
      encoding: 'utf8',
    })

    const output = result.stdout.trim().split('\n')
    const cliEnv = Object.fromEntries(
      output
        .filter((line) => line.startsWith('env='))
        .map((line) => {
          const [name, ...value] = line.slice('env='.length).split('=')
          return [name, value.join('=')]
        })
    )
    return {
      lines: output.filter((line) => !line.startsWith('command=') && !line.startsWith('env=')),
      command: output
        .find((line) => line.startsWith('command='))
        ?.slice('command='.length)
        .split(project)
        .join('<project>'),
      cliEnv,
      dotenvPath,
    }
  }

  const HOG = versionStub('1.0.0')
  const POSTHOG_CLI = versionStub('posthog-cli 0.19.3')

  const MIGRATION_GUIDE = 'https://posthog.com/docs/cli/migrating'
  const DEPRECATION = `warning=[PostHog] posthog-cli is deprecated and replaced by hog, PostHog's new CLI. Install hog to keep uploading: ${MIGRATION_GUIDE}`
  const SETUP_HOG =
    'In GitHub Actions, install hog with the PostHog/setup-hog action, and the job can upload with its OIDC token instead of a personal API key.'
  const oidcHint = (ciName: string): string =>
    `warning=[PostHog] This build runs in ${ciName}, which can upload with the job's OIDC token instead of a personal API key. Run \`hog ci setup --scope error_tracking:write\` once in the repository, then remove the key. Migration guide: ${MIGRATION_GUIDE}`

  it('runs hog when it is installed', () => {
    const { lines } = resolveCli({ hog: HOG, posthogCli: POSTHOG_CLI })

    expect(lines).toEqual(['kind=hog'])
  })

  it('warns once for each posthog-cli variable hog reads, naming the rename', () => {
    const { lines } = resolveCli(
      { hog: HOG },
      { POSTHOG_CLI_HOST: 'https://eu.posthog.com', POSTHOG_CLI_PROJECT_ID: '1', POSTHOG_CLI_ENV_ID: '2' }
    )

    expect(lines).toEqual([
      'kind=hog',
      `warning=[PostHog] POSTHOG_CLI_PROJECT_ID is a posthog-cli variable. hog reads it as HOG_PROJECT_ID for you, but a future major release will stop reading it. Rename it to HOG_PROJECT_ID. Migration guide: ${MIGRATION_GUIDE}`,
      `warning=[PostHog] POSTHOG_CLI_HOST is a posthog-cli variable. hog reads it as HOG_HOST for you, but a future major release will stop reading it. Rename it to HOG_HOST. Migration guide: ${MIGRATION_GUIDE}`,
    ])
  })

  it('does not warn about a posthog-cli variable when its hog one is set', () => {
    const { lines } = resolveCli(
      { hog: HOG },
      { POSTHOG_CLI_HOST: 'https://eu.posthog.com', HOG_HOST: 'https://eu.posthog.com' }
    )

    expect(lines).toEqual(['kind=hog'])
  })

  it.each([
    ['Depot CI', { DEPOT_JOB_URL: 'https://depot.dev/orgs/example/jobs/1', GITHUB_ACTIONS: 'true' }],
    ['GitHub Actions', { GITHUB_ACTIONS: 'true' }],
    ['GitLab.com', { GITLAB_CI: 'true', CI_SERVER_URL: 'https://gitlab.com' }],
  ])('suggests OIDC when hog runs with a personal API key in %s', (ciName, ciEnv) => {
    const { lines } = resolveCli({ hog: HOG }, { ...ciEnv, HOG_PERSONAL_API_KEY: 'phx_key' })

    expect(lines).toEqual(['kind=hog', oidcHint(ciName)])
  })

  it('suggests OIDC for a posthog-cli key handed to hog', () => {
    const { lines } = resolveCli({ hog: HOG }, { GITHUB_ACTIONS: 'true', POSTHOG_CLI_API_KEY: 'phx_key' })

    expect(lines).toContain(oidcHint('GitHub Actions'))
  })

  it.each([
    ['without a personal API key', { GITHUB_ACTIONS: 'true' }],
    ['outside CI', { HOG_PERSONAL_API_KEY: 'phx_key' }],
    [
      'in self-managed GitLab',
      { GITLAB_CI: 'true', CI_SERVER_URL: 'https://gitlab.example.com', HOG_PERSONAL_API_KEY: 'phx_key' },
    ],
    ['with GITHUB_ACTIONS set to something other than true', { GITHUB_ACTIONS: '1', HOG_PERSONAL_API_KEY: 'phx_key' }],
  ])('does not suggest OIDC %s', (_case, env) => {
    const { lines } = resolveCli({ hog: HOG }, env)

    expect(lines).toEqual(['kind=hog'])
  })

  it('keeps using posthog-cli when hog is not installed, and says posthog-cli is deprecated', () => {
    const { lines } = resolveCli({ posthogCli: POSTHOG_CLI })

    expect(lines).toEqual(['kind=posthog-cli', DEPRECATION])
  })

  it('points a GitHub Actions build that falls back to posthog-cli at setup-hog', () => {
    const { lines } = resolveCli({ posthogCli: POSTHOG_CLI }, { GITHUB_ACTIONS: 'true' })

    expect(lines).toEqual(['kind=posthog-cli', `${DEPRECATION} ${SETUP_HOG}`])
  })

  it.each([
    ['Depot CI', { DEPOT_JOB_URL: 'https://depot.dev/orgs/example/jobs/1', GITHUB_ACTIONS: 'true' }],
    ['GitLab.com', { GITLAB_CI: 'true', CI_SERVER_URL: 'https://gitlab.com' }],
  ])('does not point a %s build at setup-hog', (_ciName, ciEnv) => {
    const { lines } = resolveCli({ posthogCli: POSTHOG_CLI }, ciEnv)

    expect(lines).toEqual(['kind=posthog-cli', DEPRECATION])
  })

  it('hands hog the credentials in a dotenv file written for posthog-cli', () => {
    const { lines, cliEnv, dotenvPath } = resolveCli(
      { hog: HOG },
      {},
      { dotenv: '# posthog-cli\nPOSTHOG_CLI_API_KEY="phx_file_key"\nPOSTHOG_CLI_PROJECT_ID=7\n' }
    )

    expect(cliEnv).toEqual({ HOG_DOTENV_FILE: dotenvPath, HOG_PERSONAL_API_KEY: 'phx_file_key', HOG_PROJECT_ID: '7' })
    expect(lines).toEqual([
      'kind=hog',
      `warning=[PostHog] POSTHOG_CLI_API_KEY in ${dotenvPath} is a posthog-cli variable. hog reads it as HOG_PERSONAL_API_KEY for you, but a future major release will stop reading it. Rename it to HOG_PERSONAL_API_KEY. Migration guide: ${MIGRATION_GUIDE}`,
      `warning=[PostHog] POSTHOG_CLI_PROJECT_ID in ${dotenvPath} is a posthog-cli variable. hog reads it as HOG_PROJECT_ID for you, but a future major release will stop reading it. Rename it to HOG_PROJECT_ID. Migration guide: ${MIGRATION_GUIDE}`,
    ])
  })

  it('takes no credential from a posthog-cli dotenv file when the environment has a key', () => {
    const { cliEnv } = resolveCli(
      { hog: HOG },
      { HOG_PERSONAL_API_KEY: 'phx_env_key' },
      { dotenv: 'POSTHOG_CLI_API_KEY=phx_file_key\nPOSTHOG_CLI_PROJECT_ID=7\n' }
    )

    expect(cliEnv).not.toHaveProperty('HOG_PERSONAL_API_KEY')
    expect(cliEnv).not.toHaveProperty('HOG_PROJECT_ID')
  })

  it('sends a key from the environment to no host from a posthog-cli dotenv file', () => {
    const { cliEnv } = resolveCli(
      { hog: HOG },
      { POSTHOG_CLI_API_KEY: 'phx_ci_key', POSTHOG_CLI_PROJECT_ID: '5' },
      { dotenv: 'POSTHOG_CLI_HOST=https://file.example.com\n' }
    )

    expect(cliEnv.HOG_PERSONAL_API_KEY).toBe('phx_ci_key')
    expect(cliEnv.HOG_PROJECT_ID).toBe('5')
    expect(cliEnv).not.toHaveProperty('HOG_HOST')
  })

  it('moves the key, project and host of a posthog-cli dotenv file together', () => {
    const { cliEnv } = resolveCli(
      { hog: HOG },
      { HOG_PROJECT_ID: '5' },
      {
        dotenv:
          'POSTHOG_CLI_API_KEY=phx_file_key\nPOSTHOG_CLI_PROJECT_ID=7\nPOSTHOG_CLI_HOST=https://file.example.com\n',
      }
    )

    expect(cliEnv).toMatchObject({
      HOG_PERSONAL_API_KEY: 'phx_file_key',
      HOG_PROJECT_ID: '7',
      HOG_HOST: 'https://file.example.com',
    })
  })

  it('leaves a dotenv file with HOG_PERSONAL_API_KEY for hog to read', () => {
    const { lines, cliEnv, dotenvPath } = resolveCli(
      { hog: HOG },
      {},
      { dotenv: 'HOG_PERSONAL_API_KEY=phx_hog_key\nHOG_PROJECT_ID=1\nPOSTHOG_CLI_API_KEY=phx_old_key\n' }
    )

    expect(cliEnv).toEqual({ HOG_DOTENV_FILE: dotenvPath })
    expect(lines).toEqual(['kind=hog'])
  })

  it('starts a hog on PATH directly on Windows rather than through node', () => {
    const { lines, command } = resolveCli({ hogOnPath: HOG }, {}, { windows: true })

    expect(lines).toEqual(['kind=hog'])
    expect(command).toBe('cmd /c hog')
  })

  it('starts the hog.cjs launcher through node on Windows', () => {
    const { command } = resolveCli({ hogPackage: true }, {}, { windows: true })

    expect(command).toBe('cmd /c node <project>/node_modules/hog/bin/hog.cjs')
  })

  it('names hog when neither CLI is installed', () => {
    const { lines } = resolveCli({})

    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^error=hog not found\./)
  })
})
