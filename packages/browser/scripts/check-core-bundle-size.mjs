#!/usr/bin/env node
/* oxlint-disable no-console, compat/compat -- Node.js CLI reports results. */

import { appendFile, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'

const MAX_GROWTH_BYTES = 1024
const APPROVAL_LABEL = 'bundle-size-increase-approved'
const CORE_BUNDLES = ['module.js', 'main.js', 'array.js', 'array.no-external.js']
const REPORT_MARKER = '<!-- posthog-js-core-bundle-size -->'

const usage = `Usage: node scripts/check-core-bundle-size.mjs <base-dist> <head-dist> [--approved] [--report <file>]

Compares the gzip size of the posthog-js core bundles in two dist directories and fails when one
grows by more than ${MAX_GROWTH_BYTES} B. --approved reports the growth without failing.`

const gzipSize = async (dir, bundle) => gzipSync(await readFile(path.join(dir, bundle)), { level: 9 }).byteLength

const formatBytes = (bytes, options) => `${bytes.toLocaleString('en-US', options)} B`

function formatChange(base, head) {
    const bytes = head - base
    const percentage = ((bytes / base) * 100).toLocaleString('en-US', {
        signDisplay: 'exceptZero',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    })
    return `${formatBytes(bytes, { signDisplay: 'exceptZero' })} (${percentage}%)`
}

function renderReport(rows, overLimit, approved) {
    const limit = `${formatBytes(MAX_GROWTH_BYTES)} gzip`
    let status = `No core bundle grew by more than ${limit}.`
    if (overLimit.length > 0) {
        status = approved
            ? `Core bundle growth above ${limit} was approved with the \`${APPROVAL_LABEL}\` label.`
            : `**${overLimit.map((row) => row.bundle).join(', ')} grew by more than ${limit}.** Lazy load the new code if you can. If the growth is intended, a maintainer can add the \`${APPROVAL_LABEL}\` label to accept it for this pull request.`
    }

    return [
        REPORT_MARKER,
        '### posthog-js core bundle size',
        '',
        status,
        '',
        '| Bundle | Base (gzip) | PR (gzip) | Change |',
        '| --- | ---: | ---: | ---: |',
        ...rows.map(
            (row) =>
                `| \`dist/${row.bundle}\` | ${formatBytes(row.base)} | ${formatBytes(row.head)} | ${formatChange(row.base, row.head)} |`
        ),
        '',
    ].join('\n')
}

async function main() {
    const { values, positionals } = parseArgs({
        options: {
            approved: { type: 'boolean', default: false },
            report: { type: 'string' },
            help: { type: 'boolean', short: 'h' },
        },
        allowPositionals: true,
    })
    if (values.help) {
        console.log(usage)
        return
    }
    if (positionals.length !== 2) {
        throw new Error(usage)
    }

    const [baseDir, headDir] = positionals
    const rows = await Promise.all(
        CORE_BUNDLES.map(async (bundle) => {
            const [base, head] = await Promise.all([gzipSize(baseDir, bundle), gzipSize(headDir, bundle)])
            return { bundle, base, head }
        })
    )
    const overLimit = rows.filter((row) => row.head - row.base > MAX_GROWTH_BYTES)
    const markdown = renderReport(rows, overLimit, values.approved)

    console.log(markdown)
    if (values.report) {
        await writeFile(values.report, markdown)
    }
    if (process.env.GITHUB_STEP_SUMMARY) {
        await appendFile(process.env.GITHUB_STEP_SUMMARY, markdown)
    }
    if (process.env.GITHUB_OUTPUT) {
        await appendFile(process.env.GITHUB_OUTPUT, `over-limit=${overLimit.length > 0}\n`)
    }
    if (overLimit.length > 0 && !values.approved) {
        process.exitCode = 1
    }
}

main().catch((error) => {
    console.error(error.message)
    process.exitCode = 2
})
