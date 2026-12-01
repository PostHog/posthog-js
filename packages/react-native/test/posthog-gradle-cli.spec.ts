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
 * Needs a JVM (JAVA_HOME or `java` on the PATH) and a Groovy jar: GROOVY_JAR, the one in a Gradle
 * distribution under ~/.gradle, or the one in an installed Gradle, such as the GitHub Actions
 * runner's. Skipped without them. The task wiring around the class has checks that always run.
 */

const GRADLE_PATH = path.resolve(__dirname, '..', 'tooling', 'posthog.gradle')

// The harness PATH: a directory with node and an npm that finds nothing, then the system tools.
// node's own directory stays off it, since nvm and Homebrew put npm and globally installed CLIs,
// such as hog and posthog-cli, next to node.
function buildIsolatedPath(nodeBinary: string, binDirectory: string): string[] {
  fs.mkdirSync(binDirectory, { recursive: true })
  fs.symlinkSync(nodeBinary, path.join(binDirectory, 'node'))
  fs.writeFileSync(path.join(binDirectory, 'npm'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  return [binDirectory, '/usr/bin', '/bin']
}

const ISOLATION_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-gradle-isolated-'))
const ISOLATED_PATH = buildIsolatedPath(process.execPath, path.join(ISOLATION_DIR, 'bin')).join(path.delimiter)

afterAll(() => {
  fs.rmSync(ISOLATION_DIR, { recursive: true, force: true })
})

function findJava(): string | undefined {
  const candidates = [process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, 'bin', 'java'), 'java']
  return candidates.find(
    (candidate): candidate is string => !!candidate && spawnSync(candidate, ['-version']).status === 0
  )
}

const subdirectories = (directory: string): string[] =>
  fs.existsSync(directory)
    ? fs
        .readdirSync(directory, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(directory, entry.name))
    : []

function groovyJarIn(gradleHome: string): string | undefined {
  const lib = path.join(gradleHome, 'lib')
  const jar = fs.existsSync(lib) && fs.readdirSync(lib).find((file) => /^groovy-\d[\d.]*\.jar$/.test(file))
  return jar ? path.join(lib, jar) : undefined
}

function findGroovyJar(): string | undefined {
  if (process.env.GROOVY_JAR) {
    return process.env.GROOVY_JAR
  }

  // dists/<distribution>/<hash>/<gradle home>, next to files such as CACHEDIR.TAG.
  const wrapperHomes = subdirectories(path.join(os.homedir(), '.gradle', 'wrapper', 'dists'))
    .flatMap(subdirectories)
    .flatMap(subdirectories)
  // An installed Gradle, such as /usr/share/gradle-<version> on the GitHub Actions Ubuntu runners.
  const installedHomes = [
    process.env.GRADLE_HOME,
    ...['/usr/share', '/opt', '/opt/gradle'].flatMap((root) =>
      subdirectories(root).filter((directory) => /^gradle(-[\d.]+)?$/.test(path.basename(directory)))
    ),
  ]
  // stdout is null where sh is missing, as on Windows.
  const gradleOnPath = spawnSync('sh', ['-c', 'command -v gradle'], { encoding: 'utf8' }).stdout?.trim()
  if (gradleOnPath) {
    installedHomes.push(path.resolve(path.dirname(fs.realpathSync(gradleOnPath)), '..'))
  }

  for (const home of [...wrapperHomes, ...installedHomes]) {
    const jar = home ? groovyJarIn(home) : undefined
    if (jar) {
      return jar
    }
  }
  return undefined
}

const java = findJava()
const groovyJar = findGroovyJar()

// Writes the harness and compiles it once, which leaves each case a plain JVM start. Returns the
// class path that runs it.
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
      // Arguments: the project, which is also reactRoot, `windows` for the prefix posthog.gradle uses
      // there, the posthog.dotenvFile path, and the release mode as <mode>:<explicit|implicit>.
      'def osCompatibility = []',
      'if (args[1] == "windows") {',
      '  osCompatibility = ["cmd", "/c", "node"]',
      '}',
      'def dotenvFilePath = args[2] ?: null',
      'def (mode, explicit) = (args[3] ?: "event:implicit").tokenize(":")',
      'try {',
      '  def (kind, cliPath, command) = PostHogCli.resolveCli(new File(args[0]), args[0], osCompatibility, dotenvFilePath, System.getenv(), log)',
      '  def releaseModeArgs = PostHogCli.releaseModeArgsFor(kind, command, mode, explicit == "explicit", log)',
      '  println "kind=${kind}"',
      '  println "command=${command.join(" ")}"',
      '  println "clone=${PostHogCli.cloneCommand(kind, command, "PACKAGER_MAP", "COMPOSED_MAP", ["--release-name", "app"], releaseModeArgs).join(" ")}"',
      '  println "upload=${PostHogCli.uploadCommand(kind, command, "MAPS_DIR", ["--release-name", "app"], ["--skip-on-conflict"], releaseModeArgs).join(" ")}"',
      '  PostHogCli.cliEnvironment(kind, dotenvFilePath, System.getenv(), args[0]).each { name, value -> println "env=${name}=${value}" }',
      '  println "dryRun=${PostHogCli.hogDryRun(kind, dotenvFilePath, System.getenv(), args[0])}"',
      '  log.warnings.each { println "warning=${it}" }',
      '} catch (RuntimeException error) {',
      '  println "error=${error.message}"',
      '}',
      '',
    ].join('\n')
  )

  const classes = path.join(directory, 'classes')
  const compiled = spawnSync(
    java!,
    ['-cp', groovyJar!, 'org.codehaus.groovy.tools.FileSystemCompiler', '-d', classes, harness],
    { encoding: 'utf8' }
  )
  if (compiled.status !== 0) {
    throw new Error(`Could not compile the posthog.gradle harness:\n${compiled.stdout}${compiled.stderr}`)
  }
  return [groovyJar!, classes].join(path.delimiter)
}

const versionStub = (versionLine: string): string =>
  `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${versionLine}"; exit 0; fi\nexit 0\n`

describe.skipIf(!java || !groovyJar)('posthog.gradle CLI selection', () => {
  let directory: string
  let harnessClasspath: string

  beforeAll(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-gradle-cli-'))
    harnessClasspath = buildHarness(directory)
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
    // The hog.cmd shim npm writes next to .bin/hog on Windows.
    hogCmdShim?: boolean
    // On PATH, as Homebrew or the install scripts put hog.
    hogOnPath?: string
    // On a PATH only the simulated cmd searches, as Windows finds npm's hog.cmd shim through
    // PATHEXT while Java's process start does not.
    hogOnCmdPath?: string
    // A global npm install of hog under this layout, which `npm prefix -g` reports through cmd.
    npmGlobal?: 'windows' | 'unix'
  }

  type Options = {
    windows?: boolean
    // Written to <project>/.env.posthog.
    dotenv?: string
    // Whether the file is posthog.dotenvFile. Without it, the environment has to name the file.
    dotenvProperty?: boolean
    releaseMode?: string
  }

  type Resolution = {
    // The chosen CLI, then the warnings or the error.
    lines: string[]
    // The commands, with the project path written as <project>: the one that starts the CLI, and
    // the clone and upload commands built on it.
    command?: string
    clone?: string
    upload?: string
    // The variables the upload adds to the CLI's environment.
    cliEnv: Record<string, string>
    // Whether the task skips both steps as a hog dry run.
    dryRun: boolean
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
    if (stubs.hogCmdShim) {
      fs.writeFileSync(path.join(bin, 'hog.cmd'), '')
    }
    if (stubs.hogPackage) {
      fs.mkdirSync(path.join(project, 'node_modules', 'hog', 'bin'), { recursive: true })
      fs.writeFileSync(path.join(project, 'node_modules', 'hog', 'bin', 'hog.cjs'), '')
    }
    if (stubs.hogOnPath !== undefined) {
      fs.writeFileSync(path.join(pathBin, 'hog'), stubs.hogOnPath, { mode: 0o755 })
    }
    const cmdPath = path.join(project, 'cmd-path')
    fs.mkdirSync(cmdPath)
    if (stubs.hogOnCmdPath !== undefined) {
      fs.writeFileSync(path.join(cmdPath, 'hog'), stubs.hogOnCmdPath, { mode: 0o755 })
    }
    if (options.windows) {
      // Stands in for cmd.exe: drops /c and runs the rest with the PATH cmd would search.
      fs.writeFileSync(path.join(pathBin, 'cmd'), `#!/bin/sh\nshift\nPATH="${cmdPath}:$PATH" exec "$@"\n`, {
        mode: 0o755,
      })
    }
    if (stubs.npmGlobal !== undefined) {
      const prefix = path.join(project, 'npm-global')
      const packageRoot = stubs.npmGlobal === 'windows' ? 'node_modules' : path.join('lib', 'node_modules')
      fs.mkdirSync(path.join(prefix, packageRoot, 'hog', 'bin'), { recursive: true })
      fs.writeFileSync(path.join(prefix, packageRoot, 'hog', 'bin', 'hog.cjs'), '')
      // npm is a .cmd file on Windows, so only cmd starts it.
      fs.writeFileSync(
        path.join(cmdPath, 'npm'),
        `#!/bin/sh\nif [ "$1 $2" = "prefix -g" ]; then echo "${prefix}"; exit 0; fi\nexit 1\n`,
        { mode: 0o755 }
      )
    }
    const dotenvPath = path.join(project, '.env.posthog')
    if (options.dotenv !== undefined) {
      fs.writeFileSync(dotenvPath, options.dotenv)
    }

    const dotenvArg = options.dotenv !== undefined && options.dotenvProperty !== false ? dotenvPath : ''
    const harnessArgs = [project, options.windows ? 'windows' : 'unix', dotenvArg, options.releaseMode ?? '']
    // A short-lived JVM starts faster without the optimizing compiler.
    const result = spawnSync(java!, ['-XX:TieredStopAtLevel=1', '-cp', harnessClasspath, 'harness', ...harnessArgs], {
      // A clean environment: pnpm's NODE_PATH and npm_config_* variables would let node and npm
      // find the workspace's own CLIs, and a runner's CI variables would change the warnings.
      env: { HOME: os.homedir(), PATH: [pathBin, ISOLATED_PATH].join(path.delimiter), ...env },
      encoding: 'utf8',
    })

    const output = result.stdout.trim().split('\n')
    const withProject = (prefix: string): string | undefined =>
      output
        .find((line) => line.startsWith(prefix))
        ?.slice(prefix.length)
        .split(project)
        .join('<project>')
    const cliEnv = Object.fromEntries(
      output
        .filter((line) => line.startsWith('env='))
        .map((line) => {
          const [name, ...value] = line.slice('env='.length).split('=')
          return [name, value.join('=')]
        })
    )
    return {
      lines: output.filter((line) => !/^(command|clone|upload|env|dryRun)=/.test(line)),
      command: withProject('command='),
      clone: withProject('clone='),
      upload: withProject('upload='),
      cliEnv,
      dryRun: output.includes('dryRun=true'),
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

  it('finds a hog on Windows that only cmd can start, such as the hog.cmd npm shim', () => {
    const { lines, command } = resolveCli({ hogOnCmdPath: HOG }, {}, { windows: true })

    expect(lines).toEqual(['kind=hog'])
    expect(command).toBe('cmd /c hog')
  })

  it('finds a global npm hog on Windows, where packages sit under <prefix>/node_modules', () => {
    const { lines, command } = resolveCli({ npmGlobal: 'windows' }, {}, { windows: true })

    expect(lines).toEqual(['kind=hog'])
    expect(command).toBe('cmd /c node <project>/npm-global/node_modules/hog/bin/hog.cjs')
  })

  it('prefers the hog.cmd shim in node_modules/.bin on Windows', () => {
    const { command } = resolveCli({ hog: HOG, hogCmdShim: true }, {}, { windows: true })

    expect(command).toBe('cmd /c <project>/node_modules/.bin/hog.cmd')
  })

  it('starts the hog.cjs launcher through node on Windows', () => {
    const { command } = resolveCli({ hogPackage: true }, {}, { windows: true })

    expect(command).toBe('cmd /c node <project>/node_modules/hog/bin/hog.cjs')
  })

  it('reads a relative dotenv path from the environment against reactRoot, where the CLI runs', () => {
    const { cliEnv } = resolveCli(
      { hog: HOG },
      { POSTHOG_CLI_DOTENV_FILE: '.env.posthog' },
      { dotenv: 'POSTHOG_CLI_API_KEY=phx_file_key\nPOSTHOG_CLI_PROJECT_ID=42\n', dotenvProperty: false }
    )

    expect(cliEnv).toEqual({
      HOG_DOTENV_FILE: '.env.posthog',
      HOG_PERSONAL_API_KEY: 'phx_file_key',
      HOG_PROJECT_ID: '42',
    })
  })

  it('takes no setting from a dotenv file when the environment has a key', () => {
    const { cliEnv, dotenvPath } = resolveCli(
      { hog: HOG },
      { HOG_PERSONAL_API_KEY: 'phx_env_key', HOG_PROJECT_ID: '1' },
      { dotenv: 'POSTHOG_CLI_DRY_RUN=1\nHOG_DRY_RUN=1\nPOSTHOG_HOME=/tmp/elsewhere\nPOSTHOG_CLIENT_RATE_LIMIT=1\n' }
    )

    expect(cliEnv).toEqual({ HOG_DOTENV_FILE: dotenvPath })
  })

  it('takes only the credentials from a posthog-cli dotenv file, as hog and posthog-cli read it', () => {
    const { cliEnv, dotenvPath } = resolveCli(
      { hog: HOG },
      {},
      {
        dotenv:
          'POSTHOG_CLI_API_KEY=phx_file_key\nPOSTHOG_CLI_PROJECT_ID=7\nPOSTHOG_CLI_DRY_RUN=1\nPOSTHOG_HOME=/tmp/elsewhere\n',
      }
    )

    expect(cliEnv).toEqual({ HOG_DOTENV_FILE: dotenvPath, HOG_PERSONAL_API_KEY: 'phx_file_key', HOG_PROJECT_ID: '7' })
  })

  it('lets hog resolve the release mode when the build configures none', () => {
    const { clone, upload } = resolveCli({ hog: HOG }, { HOG_RELEASE_MODE: 'symbol-set' })

    expect(clone).not.toContain('--release-mode')
    expect(upload).not.toContain('--release-mode')
  })

  it('passes hog a release mode the build configures', () => {
    const { clone, upload } = resolveCli({ hog: HOG }, {}, { releaseMode: 'symbol-set:explicit' })

    expect(clone).toContain('--release-mode symbol-set')
    expect(upload).toContain('--release-mode symbol-set')
  })

  it('passes posthog-cli the default event mode, as before hog', () => {
    const { clone } = resolveCli({ posthogCli: POSTHOG_CLI })

    expect(clone).toContain('--release-mode event')
  })

  it('builds the hog clone and upload commands, with the conflict flags on the upload only', () => {
    const { clone, upload } = resolveCli({ hog: HOG }, {}, { releaseMode: 'event:explicit' })

    expect(clone).toBe(
      '<project>/node_modules/.bin/hog error-tracking clone PACKAGER_MAP COMPOSED_MAP --release-name app --release-mode event -o text'
    )
    expect(upload).toBe(
      '<project>/node_modules/.bin/hog error-tracking upload MAPS_DIR --kind hermes --release-name app --skip-on-conflict --release-mode event -o text'
    )
  })

  it('builds the posthog-cli hermes commands', () => {
    const { clone, upload } = resolveCli({ posthogCli: POSTHOG_CLI })

    expect(clone).toBe(
      '<project>/node_modules/.bin/posthog-cli hermes clone --minified-map-path PACKAGER_MAP --composed-map-path COMPOSED_MAP --release-name app --release-mode event'
    )
    expect(upload).toBe(
      '<project>/node_modules/.bin/posthog-cli hermes upload --directory MAPS_DIR --release-name app --skip-on-conflict --release-mode event'
    )
  })

  it.each([
    ['POSTHOG_CLI_DRY_RUN=1', { POSTHOG_CLI_DRY_RUN: '1' }],
    ['HOG_DRY_RUN=1', { HOG_DRY_RUN: '1' }],
    ['HOG_DRY_RUN= Yes ', { HOG_DRY_RUN: ' Yes ' }],
  ])('skips both hog steps in a dry run with %s, as posthog-cli exits 0 from both', (_case, env) => {
    const { dryRun } = resolveCli({ hog: HOG }, env)

    expect(dryRun).toBe(true)
  })

  it.each([
    ['hog with HOG_DRY_RUN=0', { hog: HOG }, { HOG_DRY_RUN: '0' }],
    ['posthog-cli with POSTHOG_CLI_DRY_RUN=1', { posthogCli: POSTHOG_CLI }, { POSTHOG_CLI_DRY_RUN: '1' }],
  ])('runs both steps for %s', (_case, stubs, env) => {
    const { dryRun } = resolveCli(stubs, env)

    expect(dryRun).toBe(false)
  })

  it('names hog when neither CLI is installed', () => {
    const { lines } = resolveCli({})

    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^error=hog not found\./)
  })
})

describe('posthog.gradle Groovy test harness', () => {
  it("keeps node's own directory, with its npm and global CLIs, off the harness PATH", () => {
    const machine = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-gradle-machine-'))
    try {
      const nodeDirectory = path.join(machine, 'node-bin')
      fs.mkdirSync(nodeDirectory)
      for (const name of ['node', 'npm', 'hog', 'posthog-cli']) {
        fs.writeFileSync(path.join(nodeDirectory, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
      }

      const directories = buildIsolatedPath(path.join(nodeDirectory, 'node'), path.join(machine, 'isolated'))

      for (const name of ['hog', 'posthog-cli']) {
        expect(directories.filter((directory) => fs.existsSync(path.join(directory, name)))).toEqual([])
      }
      const npm = directories.map((directory) => path.join(directory, 'npm')).find((file) => fs.existsSync(file))
      expect(fs.readFileSync(npm!, 'utf8')).toBe('#!/bin/sh\nexit 1\n')
    } finally {
      fs.rmSync(machine, { recursive: true, force: true })
    }
  })
})

// The task actions only run inside a Gradle build, so these checks read them: they must start the
// commands the tested PostHogCli methods build, in reactRoot, with its environment.
describe('posthog.gradle upload task wiring', () => {
  const contents = fs.readFileSync(GRADLE_PATH, 'utf8')
  const doFirst = contents.slice(contents.indexOf('doFirst {'), contents.indexOf('doLast {'))
  const doLast = contents.slice(contents.indexOf('doLast {'), contents.indexOf('enabled true'))

  it('clones in doFirst with the CLI, release mode and command PostHogCli resolves', () => {
    expect(doFirst).toMatch(
      /PostHogCli\.resolveCli\(\s*rootDirFile, reactRoot, osCompatibility, posthogDotenvFilePath, System\.getenv\(\), logger\)/
    )
    expect(doFirst).toMatch(
      /PostHogCli\.releaseModeArgsFor\(\s*cliKind, cliCommand, posthogReleaseMode, posthogReleaseModeExplicit, logger\)/
    )
    expect(doFirst).toMatch(
      /PostHogCli\.cloneCommand\(\s*cliKind, cliCommand, packagerSourcemapOutput, sourcemapOutput, extraArgs, posthogReleaseModeArgs\)/
    )
    expect(doFirst).not.toContain('posthogUploadArgs')
  })

  it('skips both steps for a hog dry run before the clone', () => {
    expect(doFirst).toMatch(
      /it\.ext\.posthogDryRunSkip = PostHogCli\.hogDryRun\(cliKind, posthogDotenvFilePath, System\.getenv\(\), reactRoot\)\s*if \(it\.ext\.posthogDryRunSkip\) \{[^}]*return\s*\}/
    )
    expect(doFirst.indexOf('posthogDryRunSkip')).toBeLessThan(doFirst.indexOf('PostHogCli.cloneCommand('))
    expect(doLast).toMatch(/^doLast \{\s*if \(it\.ext\.posthogDryRunSkip\) \{\s*return\s*\}/)
  })

  it('uploads in doLast with the conflict flags', () => {
    expect(doLast).toMatch(
      /PostHogCli\.uploadCommand\(\s*cliKind, cliCommand, sourcemapOutput\.getParent\(\), extraArgs, posthogUploadArgs, posthogReleaseModeArgs\)/
    )
  })

  it.each([
    ['doFirst', doFirst],
    ['doLast', doLast],
  ])('runs the command from reactRoot with the CLI environment in %s', (_action, body) => {
    expect(body).toContain('workingDir reactRoot')
    expect(body).toContain('PostHogCli.cliEnvironment(cliKind, posthogDotenvFilePath, System.getenv(), reactRoot)')
    expect(body).toContain('commandLine(*args)')
  })
})
