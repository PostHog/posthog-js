import { expect, test, WindowWithPostHog } from '../utils/posthog-playwright-test-base'
import { start, waitForRemoteConfig } from '../utils/setup'

const survey = {
    id: 'api-survey',
    name: 'API survey',
    type: 'api',
    start_date: '2021-01-01T00:00:00Z',
    end_date: null,
    questions: [{ type: 'open', question: 'Any feedback?', id: 'feedback' }],
}

const startOptions = {
    options: { disable_session_recording: true },
    flagsResponseOverrides: { surveys: false },
    url: '/playground/cypress/index.html',
}

const matchingSurveys = () =>
    new Promise<string[]>((resolve) =>
        (window as WindowWithPostHog).posthog!.getActiveMatchingSurveys((surveys) =>
            resolve(surveys.map(({ id }) => id))
        )
    )

test.describe('surveys - renderer without active surveys', () => {
    test('loads surveys.js on the first API call, and again after a dropped connection', async ({ page, context }) => {
        let scriptRequests = 0
        page.on('request', (request) => {
            if (/\/surveys\.js/.test(request.url())) {
                scriptRequests++
            }
        })
        await page.route('**/api/surveys/**', (route) => route.fulfill({ json: { surveys: [survey] } }))
        await start(startOptions, page, context)
        await waitForRemoteConfig(page)
        expect(scriptRequests).toBe(0)

        await page.route(/\/surveys\.js/, (route) => route.abort())
        expect(await page.evaluate(matchingSurveys)).toEqual([])
        expect(scriptRequests).toBeGreaterThan(0)

        await page.unroute(/\/surveys\.js/)
        expect(await page.evaluate(matchingSurveys)).toEqual([survey.id])
    })
})
