import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { getClientPostHog, useFeatureFlag } from '@posthog/next'
import { PostHogProvider, getClientPostHog as getPagesClientPostHog } from '@posthog/next/pages'

const flagKey = 'node-esm-pages-ssr'
let flagResult

function FlagResult() {
    flagResult = useFeatureFlag(flagKey)
    return React.createElement('span', null, JSON.stringify(flagResult))
}

assert.equal(getClientPostHog(), undefined)
assert.equal(getPagesClientPostHog(), undefined)

renderToStaticMarkup(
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
        React.createElement(FlagResult)
    )
)

assert.equal(flagResult?.enabled, true)
assert.equal(flagResult?.variant, 'variant-a')
assert.equal(getClientPostHog(), undefined)
assert.equal(getPagesClientPostHog(), undefined)
