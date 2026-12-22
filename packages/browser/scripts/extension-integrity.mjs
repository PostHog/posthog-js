import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

// Every PostHogExtensionKind except `toolbar` and `remote-config`, which are not release-pinned assets.
// src/__tests__/entrypoints/extension-integrity.test.ts keeps this list in sync with the type.
export const EXTENSION_FILES = [
    'conversations.js',
    'crisp-chat-integration.js',
    'dead-clicks-autocapture.js',
    'exception-autocapture.js',
    'intercom-integration.js',
    'lazy-recorder.js',
    'logs.js',
    'metrics.js',
    'network-metrics.js',
    'recorder.js',
    'surveys.js',
    'tracing-headers.js',
    'web-vitals-soft-navs.js',
    'web-vitals-with-attribution-soft-navs.js',
    'web-vitals-with-attribution.js',
    'web-vitals.js',
    'web-experiments.js',
    'webmcp.js',
]

// Holds the hash of every extension. Cores embed only this file's hash, so the chain is
// core -> extension-integrity.js -> extension.
export const INTEGRITY_FILE = 'extension-integrity.js'

// Same length as a real `sha384-` value, so replacing it keeps every source-map column valid.
// `~` and `.` are not base64, so an unreplaced placeholder fails integrity validation closed.
export const placeholderFor = (file) => `sha384-${`~${file}`.padEnd(64, '~')}`

const sha384 = (bytes) => `sha384-${createHash('sha384').update(bytes).digest('base64')}`
const hashFile = (directory, file) => sha384(fs.readFileSync(path.join(directory, file)))

const countOccurrences = (text, search) => text.split(search).length - 1
const isMap = (file) => file.endsWith('.map')

/** Replaces the placeholder of each file in `hashes` in one emitted file. Returns whether it had any. */
function replacePlaceholders(dist, file, hashes) {
    const filePath = path.join(dist, file)
    const original = fs.readFileSync(filePath, 'utf8')
    const entries = Object.entries(hashes).map(([target, hash]) => [placeholderFor(target), hash])
    const counts = entries.map(([placeholder]) => countOccurrences(original, placeholder))
    if (counts.every((count) => count === 0)) {
        return false
    }
    if (!isMap(file) && counts.some((count) => count !== 1)) {
        throw new Error(`${file} must contain each extension integrity placeholder exactly once`)
    }
    const updated = entries.reduce((text, [placeholder, hash]) => text.split(placeholder).join(hash), original)
    // Only placeholder bytes may change, so mangled names and source-map columns stay identical.
    const masked = entries.reduce((text, [placeholder, hash]) => text.split(hash).join(placeholder), updated)
    if (masked !== original) {
        throw new Error(`Embedding extension integrity changed bytes outside the placeholders in ${file}`)
    }
    fs.writeFileSync(filePath, updated)
    return true
}

/**
 * Embeds the SHA-384 of the final extension bytes in extension-integrity.js, then the SHA-384 of that
 * file in every core. The order matters: each file's bytes must be final before they are hashed, so
 * extensions must not embed any hash and extension-integrity.js must not embed its own.
 */
export function embedExtensionIntegrity(dist) {
    const hashes = Object.fromEntries(EXTENSION_FILES.map((file) => [file, hashFile(dist, file)]))
    const emitted = fs
        .readdirSync(dist)
        .filter((file) => /\.(?:[cm]?js|map)$/.test(file))
        .sort()
    for (const file of emitted) {
        const code = fs.readFileSync(path.join(dist, file), 'utf8')
        const bundle = file.replace(/\.map$/, '')
        if (
            bundle !== INTEGRITY_FILE &&
            EXTENSION_FILES.some((extension) => code.includes(placeholderFor(extension)))
        ) {
            throw new Error(`Only ${INTEGRITY_FILE} may contain the extension integrity map, but ${file} does`)
        }
        if (
            (bundle === INTEGRITY_FILE || EXTENSION_FILES.includes(bundle)) &&
            code.includes(placeholderFor(INTEGRITY_FILE))
        ) {
            throw new Error(`${file} is pinned by ${INTEGRITY_FILE}'s hash and must not embed it`)
        }
    }

    for (const file of [INTEGRITY_FILE, `${INTEGRITY_FILE}.map`]) {
        if (emitted.includes(file)) {
            replacePlaceholders(dist, file, hashes)
        }
    }
    const integrityFileHash = hashFile(dist, INTEGRITY_FILE)
    const embedded = emitted.filter(
        (file) => replacePlaceholders(dist, file, { [INTEGRITY_FILE]: integrityFileHash }) && !isMap(file)
    )
    return { hashes, integrityFileHash, embedded }
}

/** Returns the extension integrity map in a built extension-integrity.js, or undefined if it has none. */
export function readIntegrityMap(code) {
    const result = {}
    for (const file of EXTENSION_FILES) {
        const match = code.match(
            new RegExp(`["']${file.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}["']:["'](sha384-[A-Za-z0-9+/~.-]{64})["']`)
        )
        if (match) {
            result[file] = match[1]
        }
    }
    return Object.keys(result).length ? result : undefined
}

/**
 * Returns the hash of extension-integrity.js embedded in a built core, or undefined for a bundle without
 * the external scripts loader. Throws if a bundle loads that file without exactly one hash to check it.
 */
export function readEmbeddedIntegrity(code) {
    const hashes = [...code.matchAll(/["'`](sha384-[A-Za-z0-9+/~.-]{64})["'`]/g)].map((match) => match[1])
    if (!hashes.length && !code.includes(INTEGRITY_FILE)) {
        return undefined
    }
    if (hashes.length !== 1) {
        throw new Error(`Expected exactly one embedded hash for ${INTEGRITY_FILE}, found ${hashes.length}`)
    }
    return hashes[0]
}

/**
 * Checks that every core in `dist` pins the bytes in `extensionsDist` (default: the same directory):
 * it must embed the SHA-384 of that extension-integrity.js, which must hold the SHA-384 of every
 * extension next to it. The release workflow passes the S3 artifact.
 */
export function verifyEmbeddedIntegrity(dist, extensionsDist = dist) {
    const integrityMap = readIntegrityMap(fs.readFileSync(path.join(extensionsDist, INTEGRITY_FILE), 'utf8')) ?? {}
    for (const extension of EXTENSION_FILES) {
        const expected = hashFile(extensionsDist, extension)
        if (integrityMap[extension] !== expected) {
            throw new Error(
                `${INTEGRITY_FILE} holds ${integrityMap[extension] ?? 'no hash'} for ${extension}, expected ${expected}`
            )
        }
    }
    const expected = hashFile(extensionsDist, INTEGRITY_FILE)
    const checked = []
    for (const file of fs.readdirSync(dist).sort()) {
        if (!/\.[cm]?js$/.test(file) || file === INTEGRITY_FILE) {
            continue
        }
        const embedded = readEmbeddedIntegrity(fs.readFileSync(path.join(dist, file), 'utf8'))
        if (!embedded) {
            continue
        }
        if (embedded !== expected) {
            throw new Error(`${file} embeds ${embedded} for ${INTEGRITY_FILE}, expected ${expected}`)
        }
        checked.push(file)
    }
    if (!checked.length) {
        throw new Error(`No bundle in ${dist} embeds the hash of ${INTEGRITY_FILE}`)
    }
    return checked
}
