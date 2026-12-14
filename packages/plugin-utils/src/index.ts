// Only what the PostHog plugins import. Anything else stays internal, so it can change in a minor.
export { spawnLocal, type OutputStdio } from './spawn-local'
export { resolveCliBinaryPath, installedHogPath } from './utils'
export {
    resolveConfig,
    type LogLevel,
    type PluginConfig,
    type ReleaseMode,
    type ResolveConfigOptions,
    type ResolvedPluginConfig,
} from './config'
export {
    hogMissingCredentials,
    hogStdio,
    MISSING_CREDENTIALS_WARNING,
    resolveReleaseId,
    runSourcemapCli,
    type SourcemapCliCommand,
} from './cli'
export { buildHogEnv, type HogEnvOptions } from './env'
export {
    createChunkId,
    createChunkIdComment,
    createChunkIdSnippet,
    createStableChunkId,
    determineChunkIdFromSource,
} from './chunk-ids'
