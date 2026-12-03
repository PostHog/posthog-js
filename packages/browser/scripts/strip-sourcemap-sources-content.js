#!/usr/bin/env node
/* oxlint-disable no-console, typescript/no-require-imports -- This CommonJS prepack CLI reports stripping results. */

/**
 * Pre-pack step: replace the inlined sources in the source maps we publish to npm with a
 * placeholder.
 *
 * The maps have to stay — downstream bundlers chain through them, and dropping them would
 * leave every `//# sourceMappingURL` dangling. But the inlined copy of our sources is ~3/4 of
 * their weight; positions and names still resolve without it.
 *
 * Every source gets a placeholder instead of no entry at all. Bundlers that chain maps read any
 * source without inlined content from disk, and none of those paths exist in the installed
 * package: webpack's source-map-loader warns once per source, and Vite warns about sources
 * outside the package. Both skip the read when the entry is a string.
 *
 * On `prepack` rather than in the build because the CDN artifacts keep their inlined sources —
 * the release workflow builds those in a separate job (`build-s3-artifacts`), so pack-time
 * stripping never reaches them.
 *
 * Rewrites in place, so a local `pnpm pack` leaves you without inlined sources until you build
 * again. The placeholders also stop tools from falling back to `src/` on disk, so rebuild before
 * running a linked app against this checkout.
 */

const fs = require('fs')
const path = require('path')

const PACKAGE_ROOT = path.resolve(__dirname, '..')
const SOURCE_CONTENT_PLACEHOLDER = '/* posthog-js: source omitted from the npm package */'

function findMaps(dir) {
    if (!fs.existsSync(dir)) {
        return []
    }
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const entryPath = path.join(dir, entry.name)
        if (entry.isDirectory()) {
            return findMaps(entryPath)
        }
        return /\.[cm]?js\.map$/.test(entry.name) ? [entryPath] : []
    })
}

function stripSourceMapSourcesContent(packageRoot) {
    const distDir = path.join(packageRoot, 'dist')
    if (!fs.existsSync(distDir)) {
        throw new Error('dist/ is missing — run `pnpm build` before packing')
    }

    // Every directory in `files` that carries maps. `react/dist` is npm-only (the S3 upload takes
    // `dist/*.js{,.map}` and nothing else), so it's safe to strip here too.
    const maps = [distDir, path.join(packageRoot, 'lib'), path.join(packageRoot, 'react', 'dist')].flatMap(findMaps)

    if (maps.length === 0) {
        throw new Error('no source maps found in dist/, lib/ or react/dist/')
    }

    let stripped = 0
    let bytesBefore = 0
    let bytesAfter = 0

    for (const mapPath of maps) {
        const raw = fs.readFileSync(mapPath, 'utf8')
        const map = JSON.parse(raw)
        bytesBefore += Buffer.byteLength(raw)

        const sourcesContent = map.sources.map(() => SOURCE_CONTENT_PLACEHOLDER)
        if (JSON.stringify(map.sourcesContent) === JSON.stringify(sourcesContent)) {
            bytesAfter += Buffer.byteLength(raw)
            continue
        }

        map.sourcesContent = sourcesContent
        const output = JSON.stringify(map)
        fs.writeFileSync(mapPath, output)
        bytesAfter += Buffer.byteLength(output)
        stripped++
    }

    return { stripped, total: maps.length, bytesBefore, bytesAfter }
}

const asMb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

function main() {
    try {
        const { stripped, total, bytesBefore, bytesAfter } = stripSourceMapSourcesContent(PACKAGE_ROOT)
        console.log(
            `OK: replaced sourcesContent in ${stripped}/${total} source map(s), ${asMb(bytesBefore)} -> ${asMb(bytesAfter)}`
        )
    } catch (error) {
        console.error(`FAIL: ${error.message}`)
        process.exitCode = 1
    }
}

if (require.main === module) {
    main()
}

module.exports = { stripSourceMapSourcesContent, SOURCE_CONTENT_PLACEHOLDER }
