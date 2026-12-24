/* oxlint-disable no-console */
'use strict'

const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { afterEach, beforeEach, describe, it } = require('node:test')

const { findUnfinished, isInRegistry, main, readVersion, releaseNotes } = require('./release-state.cjs')

const REPO_ROOT = join(__dirname, '..')
const PKG = {
    name: 'sdk',
    versionFile: 'package.json',
    versionPattern: '"version": "([^"]+)"',
    tagPrefix: 'v',
    changelog: 'CHANGELOG.md',
}
const CHANGELOG = `# Changelog

## 1.3.0 — 2026-01-03

- Third

## [1.2.1]

- Second

\`\`\`md
## 1.0.0
\`\`\`

## 1.2.0

- First
`

const respond = (...statuses) => {
    const fetch = async () => ({
        ok: statuses[0] === 200,
        status: statuses.length > 1 ? statuses.shift() : statuses[0],
    })
    return { fetch, delay: async () => {} }
}

describe('release-state', () => {
    let root
    let log
    let output

    const setVersion = (version) => writeFileSync(join(root, 'package.json'), `{ "version": "${version}" }`)
    const tag = (...names) =>
        names.forEach((name) => execFileSync('git', ['-c', 'tag.gpgsign=false', 'tag', name], { cwd: root }))

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'release-state-'))
        const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false']
        execFileSync('git', ['init', '-q'], { cwd: root })
        execFileSync('git', [...identity, 'commit', '-qm', 'x', '--allow-empty'], { cwd: root })
        mkdirSync(join(root, 'scripts'))
        writeFileSync(join(root, 'scripts/release-state.json'), JSON.stringify([PKG]))
        writeFileSync(join(root, 'CHANGELOG.md'), CHANGELOG)
        setVersion('1.2.1')
        output = ''
        log = console.log
        console.log = (line) => {
            output += `${line}\n`
        }
    })

    afterEach(() => {
        console.log = log
        rmSync(root, { recursive: true, force: true })
    })

    it('passes when the version on main is tagged', async () => {
        tag('v1.2.1')
        assert.equal(await main(['check-previous'], root), 0)
    })

    it('blocks the next release when the version on main is untagged', async () => {
        tag('v1.2.0')
        assert.equal(await main(['check-previous'], root), 1)
        assert.match(output, /sdk@1\.2\.1\. Use 'Re-run failed jobs'/)
    })

    it('uses the recovery instructions of the unfinished package', async () => {
        const packages = [{ ...PKG, recovery: 'Run Republish.' }]
        writeFileSync(join(root, 'scripts/release-state.json'), JSON.stringify(packages))
        tag('v1.2.0')
        assert.equal(await main(['check-previous'], root), 1)
        assert.match(output, /sdk@1\.2\.1\. Run Republish\. See/)
        assert.doesNotMatch(output, /Re-run failed jobs/)
    })

    it('treats a package without version tags as a first release', async () => {
        tag('v-next', 'other-v1.0.0')
        assert.equal(await main(['check-previous'], root), 0)
    })

    it('needs a bump for an abandoned version', async () => {
        tag('v1.2.0')
        const state = join(root, 'tmp/state.json')
        assert.equal(await main(['check-previous', '--allow-untagged', '--state', state], root), 0)
        assert.deepEqual(JSON.parse(readFileSync(state, 'utf8')), { sdk: '1.2.1' })
        assert.equal(await main(['check-abandoned', '--state', state], root), 1)
        setVersion('1.3.0')
        assert.equal(await main(['check-abandoned', '--state', state], root), 0)
    })

    it('blocks when a tagged version is missing from the registry', async () => {
        const pkg = { ...PKG, registryUrl: 'https://registry.test/{version}' }
        const tags = new Set(['v1.2.1'])
        assert.deepEqual(await findUnfinished(root, [pkg], tags, respond(404)), { sdk: '1.2.1' })
        assert.deepEqual(await findUnfinished(root, [pkg], tags, respond(200)), {})
    })

    it('waits for the registry, and fails when it cannot be checked', async () => {
        const pkg = { ...PKG, registryUrl: 'https://registry.test/{version}' }
        let calls = 0
        const fetch = async () => ({ ok: (calls += 1) > 2, status: calls > 2 ? 200 : 404 })
        assert.equal(await isInRegistry(pkg, '1.0.0', { fetch, delay: async () => {}, waitSeconds: 30 }), true)
        await assert.rejects(isInRegistry(pkg, '1.0.0', respond(503)), /HTTP 503/)
    })

    it('uses only the released section when the previous version is tagged', () => {
        assert.equal(releaseNotes(CHANGELOG, 'v', '1.3.0', new Set(['v1.2.1', 'v1.2.0'])), '- Third')
    })

    it('includes skipped versions back to the last tag', () => {
        assert.equal(
            releaseNotes(CHANGELOG, 'v', '1.3.0', new Set(['v1.3.0', 'v1.2.0'])),
            '## 1.3.0\n\n- Third\n\n## 1.2.1\n\n- Second\n\n```md\n## 1.0.0\n```'
        )
    })

    it('points to the changelog when a version has no notes', async () => {
        assert.equal(await main(['notes', '--package', 'sdk', '--version', '9.0.0'], root), 0)
        assert.equal(output, 'See CHANGELOG.md for details.\n')
    })

    it('can read every version listed in release-state.json', () => {
        const packages = JSON.parse(readFileSync(join(REPO_ROOT, 'scripts/release-state.json'), 'utf8'))
        assert.ok(packages.length > 0)
        for (const pkg of packages) assert.ok(readVersion(REPO_ROOT, pkg), pkg.name)
    })
})
