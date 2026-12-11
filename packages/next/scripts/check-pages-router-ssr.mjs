import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ClientPostHogProvider, useFeatureFlag } from '@posthog/next'
import { PostHogProvider } from '@posthog/next/pages'

const flagKey = 'node-esm-pages-ssr'
let flagResult

function FlagResult() {
    flagResult = useFeatureFlag(flagKey)
    return React.createElement('span', null, JSON.stringify(flagResult))
}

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

const clientFlagKey = 'node-esm-client-provider-ssr'
let clientFlagResult

function ClientFlagResult() {
    clientFlagResult = useFeatureFlag(clientFlagKey)
    return React.createElement('span', null, JSON.stringify(clientFlagResult))
}

renderToStaticMarkup(
    React.createElement(
        ClientPostHogProvider,
        {
            projectToken: 'phc_test',
            clientOptions: {
                before_send: (event) => event,
                bootstrap: {
                    distinctID: 'ssr-client-user',
                    isIdentifiedID: false,
                    featureFlags: { [clientFlagKey]: 'variant-b' },
                    featureFlagPayloads: {},
                },
            },
        },
        React.createElement(ClientFlagResult)
    )
)

assert.equal(clientFlagResult?.enabled, true)
assert.equal(clientFlagResult?.variant, 'variant-b')
