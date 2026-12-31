import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
    assertCanUploadImmutableAssets,
    assertNoCompatibilityVersionNamespaceCollisions,
    buildAssetUploadPlans,
    collectReleaseAssets,
    inferContentType,
    type ReleaseAsset,
} from './upload-posthog-js-s3.ts'

test('buildAssetUploadPlans publishes immutable semver assets, major-version alias assets, and top-level compatibility assets', () => {
    const assets: ReleaseAsset[] = [
        {
            relativeKey: 'array.js',
            filePath: '/tmp/array.js',
            contentType: 'application/javascript',
        },
        {
            relativeKey: 'array.js.map',
            filePath: '/tmp/array.js.map',
            contentType: 'application/json',
        },
        {
            relativeKey: 'toolbar.css',
            filePath: '/tmp/toolbar.css',
            contentType: 'text/css',
        },
        {
            relativeKey: 'assets/logo.svg',
            filePath: '/tmp/assets/logo.svg',
            contentType: inferContentType('/tmp/assets/logo.svg'),
        },
    ]

    const plans = buildAssetUploadPlans('1.370.0', assets)

    assert.deepEqual(
        plans.immutable.map(({ key, cacheControl, contentType }) => ({ key, cacheControl, contentType })),
        [
            {
                key: 'static/1.370.0/array.js',
                cacheControl: 'public, max-age=31536000, immutable',
                contentType: 'application/javascript',
            },
            {
                key: 'static/1.370.0/array.js.map',
                cacheControl: 'public, max-age=31536000, immutable',
                contentType: 'application/json',
            },
            {
                key: 'static/1.370.0/toolbar.css',
                cacheControl: 'public, max-age=31536000, immutable',
                contentType: 'text/css',
            },
            {
                key: 'static/1.370.0/assets/logo.svg',
                cacheControl: 'public, max-age=31536000, immutable',
                contentType: 'image/svg+xml',
            },
        ]
    )

    assert.deepEqual(
        plans.majorAlias.map(({ key, cacheControl, contentType }) => ({ key, cacheControl, contentType })),
        [
            {
                key: 'static/1/array.js',
                cacheControl: 'public, max-age=300',
                contentType: 'application/javascript',
            },
            {
                key: 'static/1/array.js.map',
                cacheControl: 'public, max-age=300',
                contentType: 'application/json',
            },
            {
                key: 'static/1/toolbar.css',
                cacheControl: 'public, max-age=300',
                contentType: 'text/css',
            },
            {
                key: 'static/1/assets/logo.svg',
                cacheControl: 'public, max-age=300',
                contentType: 'image/svg+xml',
            },
        ]
    )

    assert.deepEqual(
        plans.compatibility.map(({ key, cacheControl, contentType }) => ({ key, cacheControl, contentType })),
        [
            {
                key: 'static/array.js',
                cacheControl: 'public, max-age=300',
                contentType: 'application/javascript',
            },
            {
                key: 'static/array.js.map',
                cacheControl: 'public, max-age=300',
                contentType: 'application/json',
            },
            {
                key: 'static/toolbar.css',
                cacheControl: 'public, max-age=300',
                contentType: 'text/css',
            },
            {
                key: 'static/assets/logo.svg',
                cacheControl: 'public, max-age=300',
                contentType: 'image/svg+xml',
            },
        ]
    )
})

test('buildAssetUploadPlans publishes integrity manifests only in the exact-version namespace', () => {
    const assets: ReleaseAsset[] = [
        { relativeKey: 'array.js', filePath: '/tmp/array.js', contentType: 'application/javascript' },
        { relativeKey: 'integrity.json', filePath: '/tmp/integrity.json', contentType: 'application/json' },
    ]
    const plans = buildAssetUploadPlans('1.438.3', assets)
    assert.deepEqual(
        plans.immutable.map(({ key }) => key),
        ['static/1.438.3/array.js', 'static/1.438.3/integrity.json']
    )
    assert.deepEqual(
        plans.majorAlias.map(({ key }) => key),
        ['static/1/array.js']
    )
    assert.deepEqual(
        plans.compatibility.map(({ key }) => key),
        ['static/array.js']
    )
})

test('inferContentType restores aws-cli style MIME inference for release assets', () => {
    assert.equal(inferContentType('/tmp/assets/logo.svg'), 'image/svg+xml')
    assert.equal(inferContentType('/tmp/assets/font.woff2'), 'font/woff2')
    assert.equal(inferContentType('/tmp/array.js.map'), 'application/json')
    assert.equal(inferContentType('/tmp/assets/unknown.custom-extension'), undefined)
})

test('collectReleaseAssets publishes the static loader in every release namespace', async () => {
    const distDir = await fs.mkdtemp(path.join(os.tmpdir(), 'posthog-js-loader-'))
    try {
        await fs.writeFile(path.join(distDir, 'loader.js'), '')
        await fs.writeFile(path.join(distDir, 'loader.js.map'), '{}')
        const assets = await collectReleaseAssets(distDir)
        const plans = buildAssetUploadPlans('1.438.21', assets)
        for (const [uploads, prefix] of [
            [plans.immutable, 'static/1.438.21/'],
            [plans.majorAlias, 'static/1/'],
            [plans.compatibility, 'static/'],
        ] as const) {
            assert.deepEqual(
                uploads.map(({ key, contentType }) => ({ key, contentType })),
                [
                    { key: `${prefix}loader.js`, contentType: 'application/javascript' },
                    { key: `${prefix}loader.js.map`, contentType: 'application/json' },
                ]
            )
        }
    } finally {
        await fs.rm(distDir, { recursive: true, force: true })
    }
})

test('collectReleaseAssets publishes the extension hashes next to the extensions of the exact version', async () => {
    const distDir = await fs.mkdtemp(path.join(os.tmpdir(), 'posthog-js-extension-integrity-'))
    try {
        for (const file of ['array.js', 'extension-integrity.js', 'surveys.js', 'extension-integrity.d.ts']) {
            await fs.writeFile(path.join(distDir, file), '')
        }
        const { immutable } = buildAssetUploadPlans('1.468.0', await collectReleaseAssets(distDir))
        assert.deepEqual(
            immutable.map(({ key, contentType, cacheControl }) => ({ key, contentType, cacheControl })),
            ['array.js', 'extension-integrity.js', 'surveys.js'].map((file) => ({
                key: `static/1.468.0/${file}`,
                contentType: 'application/javascript',
                cacheControl: 'public, max-age=31536000, immutable',
            }))
        )
    } finally {
        await fs.rm(distDir, { recursive: true, force: true })
    }
})

test('collectReleaseAssets includes browser source maps from the dist root', async () => {
    const distDir = await fs.mkdtemp(path.join(os.tmpdir(), 'posthog-js-dist-'))

    try {
        await fs.writeFile(path.join(distDir, 'array.js'), '')
        await fs.writeFile(path.join(distDir, 'array.js.map'), '{}')
        await fs.writeFile(path.join(distDir, 'module.d.ts'), '')
        await fs.writeFile(path.join(distDir, 'toolbar.css'), '')
        await fs.mkdir(path.join(distDir, 'assets'))
        await fs.writeFile(path.join(distDir, 'assets', 'logo.svg'), '<svg />')

        const assets = await collectReleaseAssets(distDir)

        assert.deepEqual(
            assets.map(({ relativeKey, contentType }) => ({ relativeKey, contentType })),
            [
                { relativeKey: 'array.js', contentType: 'application/javascript' },
                { relativeKey: 'array.js.map', contentType: 'application/json' },
                { relativeKey: 'toolbar.css', contentType: 'text/css' },
                { relativeKey: 'assets/logo.svg', contentType: 'image/svg+xml' },
            ]
        )
    } finally {
        await fs.rm(distDir, { recursive: true, force: true })
    }
})

test('collectReleaseAssets publishes the code-split toolbar chunk directory when the build emits one', async () => {
    const distDir = await fs.mkdtemp(path.join(os.tmpdir(), 'posthog-js-dist-'))

    try {
        await fs.writeFile(path.join(distDir, 'toolbar.js'), '')
        await fs.writeFile(path.join(distDir, 'toolbar.css'), '')
        await fs.mkdir(path.join(distDir, 'toolbar'))
        await fs.mkdir(path.join(distDir, 'toolbar', 'assets'))
        await fs.writeFile(path.join(distDir, 'toolbar', 'toolbar-app-A1B2C3D4.js'), '')
        await fs.writeFile(path.join(distDir, 'toolbar', 'toolbar-app.js'), '')
        await fs.writeFile(path.join(distDir, 'toolbar', 'chunk-hedgehog-E5F6A7B8.js'), '')
        await fs.writeFile(path.join(distDir, 'toolbar', 'assets', 'sprite.png'), '')

        const assets = await collectReleaseAssets(distDir)

        assert.deepEqual(
            assets.map(({ relativeKey, contentType }) => ({ relativeKey, contentType })),
            [
                { relativeKey: 'toolbar.js', contentType: 'application/javascript' },
                { relativeKey: 'toolbar.css', contentType: 'text/css' },
                { relativeKey: 'toolbar/assets/sprite.png', contentType: 'image/png' },
                { relativeKey: 'toolbar/chunk-hedgehog-E5F6A7B8.js', contentType: 'application/javascript' },
                { relativeKey: 'toolbar/toolbar-app-A1B2C3D4.js', contentType: 'application/javascript' },
                { relativeKey: 'toolbar/toolbar-app.js', contentType: 'application/javascript' },
            ]
        )

        const plans = buildAssetUploadPlans('1.370.0', assets)

        // The chunk must flow through all three prefixes: the loaders published at the major-alias
        // (`/static/1/toolbar.js`) and compatibility (`/static/toolbar.js`) paths resolve their chunks
        // relative to their own URLs too, so a chunk missing from those plans is a broken toolbar for
        // unversioned-CDN users.
        const findChunk = (uploads: ReturnType<typeof buildAssetUploadPlans>['immutable']) =>
            uploads.find((upload) => upload.key.endsWith('chunk-hedgehog-E5F6A7B8.js'))
        assert.deepEqual(
            (['immutable', 'majorAlias', 'compatibility'] as const).map((prefix) => {
                const chunkUpload = findChunk(plans[prefix])
                return {
                    key: chunkUpload?.key,
                    cacheControl: chunkUpload?.cacheControl,
                    contentType: chunkUpload?.contentType,
                }
            }),
            [
                {
                    key: 'static/1.370.0/toolbar/chunk-hedgehog-E5F6A7B8.js',
                    cacheControl: 'public, max-age=31536000, immutable',
                    contentType: 'application/javascript',
                },
                {
                    key: 'static/1/toolbar/chunk-hedgehog-E5F6A7B8.js',
                    cacheControl: 'public, max-age=300',
                    contentType: 'application/javascript',
                },
                {
                    key: 'static/toolbar/chunk-hedgehog-E5F6A7B8.js',
                    cacheControl: 'public, max-age=300',
                    contentType: 'application/javascript',
                },
            ]
        )
    } finally {
        await fs.rm(distDir, { recursive: true, force: true })
    }
})

test('assertNoCompatibilityVersionNamespaceCollisions rejects compatibility keys that would shadow reserved version namespaces', () => {
    for (const relativeKey of ['1/array.js', '1.370/array.js', '1.370.0/array.js']) {
        assert.throws(
            () =>
                assertNoCompatibilityVersionNamespaceCollisions([
                    {
                        relativeKey,
                        filePath: '/tmp/array.js',
                        contentType: 'application/javascript',
                    },
                ]),
            /would collide with a reserved version namespace under \/static\//
        )
    }

    assert.doesNotThrow(() =>
        assertNoCompatibilityVersionNamespaceCollisions([
            {
                relativeKey: 'array.js',
                filePath: '/tmp/array.js',
                contentType: 'application/javascript',
            },
            {
                relativeKey: '1.370.0.js',
                filePath: '/tmp/1.370.0.js',
                contentType: 'application/javascript',
            },
        ])
    )
})

test('assertCanUploadImmutableAssets fails closed when an existing asset differs', async () => {
    const uploads = [
        {
            key: 'static/1.370.0/array.js',
            filePath: '/tmp/array.js',
            contentType: 'application/javascript',
            cacheControl: 'public, max-age=31536000, immutable',
        },
        {
            key: 'static/1.370.0/toolbar.js',
            filePath: '/tmp/toolbar.js',
            contentType: 'application/javascript',
            cacheControl: 'public, max-age=31536000, immutable',
        },
    ]

    await assert.rejects(
        () =>
            assertCanUploadImmutableAssets('us-assets.i.posthog.com', uploads, false, async (_bucket, upload) => {
                if (upload.key.endsWith('/array.js')) throw new Error('Release asset checksum differs')
                return false
            }),
        /Release asset checksum differs/
    )
})

test('assertCanUploadImmutableAssets permits an explicit overwrite without checking S3', async () => {
    let checked = false

    await assertCanUploadImmutableAssets('us-assets.i.posthog.com', [], true, async () => {
        checked = true
        return true
    })

    assert.equal(checked, false)
})

test('buildAssetUploadPlans can publish only immutable assets during recovery', () => {
    const assets: ReleaseAsset[] = [
        {
            relativeKey: 'array.js',
            filePath: '/tmp/array.js',
            contentType: 'application/javascript',
        },
    ]

    const plans = buildAssetUploadPlans('1.370.0', assets, false)

    assert.deepEqual(
        plans.immutable.map(({ key }) => key),
        ['static/1.370.0/array.js']
    )
    assert.deepEqual(plans.majorAlias, [])
    assert.deepEqual(plans.compatibility, [])
})

test('buildAssetUploadPlans skips mutable aliases for prerelease versions', () => {
    const assets: ReleaseAsset[] = [
        {
            relativeKey: 'array.js',
            filePath: '/tmp/array.js',
            contentType: 'application/javascript',
        },
    ]

    const plans = buildAssetUploadPlans('1.370.0-beta.1', assets)

    assert.deepEqual(
        plans.immutable.map(({ key }) => key),
        ['static/1.370.0-beta.1/array.js']
    )
    assert.deepEqual(plans.majorAlias, [])
    assert.deepEqual(plans.compatibility, [])
})

test('buildAssetUploadPlans rejects invalid versions', () => {
    assert.throws(() => buildAssetUploadPlans('1.370', []), /Invalid version format/)
})
