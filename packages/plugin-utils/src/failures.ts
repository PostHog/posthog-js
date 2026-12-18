export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/** Why a build stopped when its sourcemaps couldn't be processed or uploaded, and how to let it continue. */
export function sourcemapFailureMessage(error: unknown): string {
    return `PostHog sourcemap processing failed (set sourcemaps.failOnError to false to continue the build): ${errorMessage(error)}`
}

/** Why a build stopped even with failOnError off: maps that were neither uploaded nor deleted would ship with it. */
export function undeletedSourcemapsMessage(filePaths: string[]): string {
    return `PostHog sourcemaps were not uploaded and could not be deleted, so the build was stopped to avoid publishing them: ${filePaths.join(', ')}`
}
