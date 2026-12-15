import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter'
import { appendFileSync } from 'node:fs'

export default class RetrySummary implements Reporter {
    private retried = new Set<TestCase>()

    onTestEnd(test: TestCase, result: TestResult) {
        if (result.retry > 0) {
            this.retried.add(test)
        }
    }

    onEnd() {
        const summary = process.env.GITHUB_STEP_SUMMARY
        if (!summary || !this.retried.size) {
            return
        }
        const lines = Array.from(this.retried, (test) => {
            const title = test.titlePath().filter(Boolean).join(' › ').replace(/\s+/g, ' ')
            return `    ${test.outcome()} (${test.results.length} attempts)  ${title}`
        })
        appendFileSync(summary, `### Retried Playwright tests (${lines.length})\n\n${lines.join('\n')}\n\n`)
    }
}
