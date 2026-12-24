#!/usr/bin/env node
/* oxlint-disable no-console, compat/compat */
'use strict'

// Release workflow checks for unfinished releases, and GitHub release notes.
//
// A release commits its version bump to main before publishing, so a failed publish leaves main
// on a version that never shipped. `check-previous` stops the next release from bumping past it,
// and `notes` collects every changelog section since the last tag.
//
// Packages are listed in release-state.json:
//   name             Name used in messages
//   versionFile      File holding the version, relative to the repository root
//   versionPattern   Multiline regular expression that captures the version
//   tagPrefix        Git tag without the version
//   changelog        Changelog used for release notes
//   registryUrl      Optional. URL with {version} that returns 404 until the version is published
//   registryHeaders  Optional. Headers for registryUrl
//   recovery         Optional. How to finish a release, if not with 'Re-run failed jobs'

const { execFileSync } = require('node:child_process')
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { dirname, join } = require('node:path')
const { parseArgs } = require('node:util')

const VERSION = '\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.+-]+)?'
const VERSION_HEADING = new RegExp(`^## \\[?v?(${VERSION})\\]?(?:\\s.*)?$`)
const FENCE = /^ {0,3}(`{3,}|~{3,})/
const RETRY_DELAY_MS = 10_000
const DEFAULT_RECOVERY =
    "Use 'Re-run failed jobs' (not 'Re-run all jobs') on the earlier Release run, then re-run this one."

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function readVersion(root, pkg) {
    const match = new RegExp(pkg.versionPattern, 'm').exec(readFileSync(join(root, pkg.versionFile), 'utf8'))
    if (!match || !new RegExp(`^${VERSION}$`).test(match[1])) {
        throw new Error(`Could not read the ${pkg.name} version from ${pkg.versionFile}`)
    }
    return match[1]
}

function listTags(root) {
    const stdout = execFileSync('git', ['tag', '--list'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 })
    return new Set(stdout.split('\n').filter(Boolean))
}

// Waits up to waitSeconds for a version to appear. Anything other than 200 or 404 is retried, then thrown.
async function isInRegistry(pkg, version, { waitSeconds = 0, fetch = globalThis.fetch, delay = sleep } = {}) {
    const url = pkg.registryUrl.replaceAll('{version}', encodeURIComponent(version))
    const waits = Math.ceil((waitSeconds * 1000) / RETRY_DELAY_MS)
    for (let attempt = 0, failures = 0; ; attempt += 1) {
        let problem
        try {
            const response = await fetch(url, { headers: pkg.registryHeaders, signal: AbortSignal.timeout(30_000) })
            await response.body?.cancel()
            if (response.ok) return true
            if (response.status === 404) {
                if (attempt >= waits) return false
            } else {
                problem = `HTTP ${response.status}`
            }
        } catch (error) {
            problem = error.message
        }
        if (problem && (failures += 1) >= 3) {
            throw new Error(`Could not check ${pkg.name}@${version} at ${url}: ${problem}`)
        }
        await delay(RETRY_DELAY_MS)
    }
}

async function findUnfinished(root, packages, tags, registryOptions) {
    const unfinished = {}
    for (const pkg of packages) {
        const version = readVersion(root, pkg)
        const versionTag = new RegExp(`^${VERSION}$`)
        const hasTags = [...tags].some(
            (tag) => tag.startsWith(pkg.tagPrefix) && versionTag.test(tag.slice(pkg.tagPrefix.length))
        )
        // Without any tag this is the first release, so there is no earlier one to finish.
        if (!hasTags) continue
        const released =
            tags.has(`${pkg.tagPrefix}${version}`) &&
            (!pkg.registryUrl || (await isInRegistry(pkg, version, registryOptions)))
        if (!released) unfinished[pkg.name] = version
    }
    return unfinished
}

function findUnbumped(root, packages, abandoned) {
    return packages
        .filter((pkg) => pkg.name in abandoned && readVersion(root, pkg) === abandoned[pkg.name])
        .map((pkg) => `${pkg.name}@${abandoned[pkg.name]}`)
}

function parseSections(changelog) {
    const sections = []
    let fence = ''
    for (const line of changelog.split(/\r?\n/)) {
        const marker = FENCE.exec(line)?.[1]
        if (fence) {
            if (marker && line.trim() === marker && marker.startsWith(fence)) fence = ''
        } else if (marker) {
            fence = marker
        } else {
            const heading = VERSION_HEADING.exec(line)
            if (heading) {
                sections.push({ version: heading[1], lines: [] })
                continue
            }
        }
        sections.at(-1)?.lines.push(line)
    }
    return sections.map(({ version, lines }) => ({ version, body: lines.join('\n').trim() }))
}

// Joins the section for `version` with the untagged sections right below it.
function releaseNotes(changelog, tagPrefix, version, tags) {
    const sections = parseSections(changelog)
    const start = sections.findIndex((section) => section.version === version)
    if (start === -1) return ''
    let end = start + 1
    while (end < sections.length && !tags.has(`${tagPrefix}${sections[end].version}`)) end += 1
    const withBody = sections.slice(start, end).filter((section) => section.body)
    if (withBody.length === 1) return withBody[0].body
    return withBody.map((section) => `## ${section.version}\n\n${section.body}`).join('\n\n')
}

async function main(argv, root = process.cwd()) {
    const { positionals, values } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
            'allow-untagged': { type: 'boolean', default: false },
            package: { type: 'string' },
            state: { type: 'string' },
            version: { type: 'string' },
            'wait-seconds': { type: 'string', default: '0' },
        },
    })
    const packages = JSON.parse(readFileSync(join(root, 'scripts/release-state.json'), 'utf8'))
    const [command] = positionals

    if (command === 'check-previous') {
        const unfinished = await findUnfinished(root, packages, listTags(root), {
            waitSeconds: Number(values['wait-seconds']),
        })
        if (values.state) {
            mkdirSync(dirname(values.state), { recursive: true })
            writeFileSync(values.state, JSON.stringify(unfinished))
        }
        const summary = Object.entries(unfinished)
            .map(([name, version]) => `${name}@${version}`)
            .join(', ')
        if (!summary) {
            console.log('Every package version on main was released.')
            return 0
        }
        if (values['allow-untagged']) {
            console.log(`::warning::Bumping past unfinished release(s): ${summary}`)
            return 0
        }
        const blocked = packages.filter((pkg) => pkg.name in unfinished)
        const recovery = [...new Set(blocked.map((pkg) => pkg.recovery ?? DEFAULT_RECOVERY))].join(' ')
        console.log(
            `::error::Unfinished release(s) on main: ${summary}. ${recovery} ` +
                "See 'Unfinished releases' in RELEASING.md for details."
        )
        return 1
    }

    if (command === 'check-abandoned') {
        const unbumped = findUnbumped(root, packages, JSON.parse(readFileSync(values.state, 'utf8')))
        if (unbumped.length === 0) return 0
        console.log(
            `::error::allow_untagged needs a changeset that bumps ${unbumped.join(', ')}; ` +
                'otherwise the abandoned version would still be on main.'
        )
        return 1
    }

    if (command === 'notes') {
        const pkg = packages.find(({ name }) => name === values.package)
        if (!pkg || !values.version) throw new Error('notes needs a known --package and a --version')
        const path = join(root, pkg.changelog)
        const notes = existsSync(path)
            ? releaseNotes(readFileSync(path, 'utf8'), pkg.tagPrefix, values.version, listTags(root))
            : ''
        // Missing notes never block a release.
        console.log(notes || `See ${pkg.changelog} for details.`)
        return 0
    }

    throw new Error('Usage: release-state.cjs <check-previous|check-abandoned|notes> [options]')
}

if (require.main === module) {
    main(process.argv.slice(2)).then(
        (code) => {
            process.exitCode = code
        },
        (error) => {
            console.log(`::error::${error.message}`)
            process.exitCode = 1
        }
    )
}

module.exports = { findUnbumped, findUnfinished, isInRegistry, main, readVersion, releaseNotes }
