import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PostHogErrorBoundary as AppErrorBoundary, getClientPostHog, useFeatureFlag } from '@posthog/next'
import { PostHogErrorBoundary, PostHogProvider, getClientPostHog as getPagesClientPostHog } from '@posthog/next/pages'

assert.equal(typeof PostHogErrorBoundary, 'function')
assert.equal(AppErrorBoundary, PostHogErrorBoundary)

const flagKey = 'node-esm-pages-ssr'
let flagResult

function FlagResult() {
    flagResult = useFeatureFlag(flagKey)
    return React.createElement('span', null, JSON.stringify(flagResult))
}

assert.equal(getClientPostHog(), undefined)
assert.equal(getPagesClientPostHog(), undefined)

const html = renderToStaticMarkup(
    React.createElement(
        PostHogProvider,
        {
            projectToken: 'phc_test',
            clientOptions: {
                bootstrap: {
                    distinctID: 'ssr-user',
                    isIdentifiedID: false,
                    featureFlags: { [flagKey]: 'variant-a' },
                    featureFlagPayloads: {},
                },
            },
        },
        React.createElement(
            PostHogErrorBoundary,
            { fallback: React.createElement('div', null, 'ssr-fallback') },
            React.createElement(FlagResult)
        )
    )
)

assert.equal(flagResult?.enabled, true)
assert.equal(flagResult?.variant, 'variant-a')
assert.ok(html.includes('variant-a'))
assert.ok(!html.includes('ssr-fallback'))
assert.equal(getClientPostHog(), undefined)
assert.equal(getPagesClientPostHog(), undefined)
