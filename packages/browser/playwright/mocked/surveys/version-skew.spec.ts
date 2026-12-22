import { expect, test } from '../utils/posthog-playwright-test-base'
import { start } from '../utils/setup'
import { waitForSurveyDefinitions } from '../utils/survey-readiness'

const survey = (id: string, conditions: Record<string, unknown> | null) => ({
    id,
    name: id,
    type: 'popover',
    start_date: '2021-01-01T00:00:00Z',
    questions: [{ type: 'open', question: 'What feedback do you have for us?', id: `${id}_question` }],
    conditions,
})

// playwright.config.compat.ts also runs this with a surveys.js from before it had the event receiver.
test('surveys work with whichever surveys.js the core gets', async ({ page, context }, testInfo) => {
    const servesOldSurveysJs = testInfo.project.name === 'chromium-legacy-surveys-bundle'
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    const surveysJsRequests: string[] = []
    page.on('request', (request) => {
        // The mocked CDN only serves the unversioned path, which the loader falls back to.
        if (/\/static\/surveys\.js/.test(request.url())) {
            surveysJsRequests.push(request.url())
        }
    })
    await page.route('**/api/surveys/**', (route) =>
        route.fulfill({
            json: {
                surveys: [
                    survey('triggered', { events: { values: [{ name: 'trigger_event' }] } }),
                    survey('clicked', {
                        actions: {
                            values: [
                                {
                                    id: 1,
                                    name: 'clicked button',
                                    steps: [{ event: '$autocapture', selector: '[data-cy-custom-event-button]' }],
                                },
                            ],
                        },
                    }),
                    survey('plain', null),
                ],
            },
        })
    )
    await start(
        {
            options: { autocapture: true },
            flagsResponseOverrides: { surveys: true },
            url: './playground/cypress/index.html',
        },
        page,
        context
    )
    await waitForSurveyDefinitions(page)

    const matchingIds = () =>
        page.evaluate(
            () =>
                new Promise<string[]>((resolve) => {
                    ;(window as any).posthog.getActiveMatchingSurveys((surveys: { id: string }[]) =>
                        resolve(surveys.map(({ id }) => id))
                    )
                })
        )

    expect(await matchingIds()).toEqual(['plain'])
    await expect(page.locator('.PostHogSurvey-plain').locator('.survey-form')).toBeVisible()

    await page.evaluate(() => (window as any).posthog.capture('trigger_event'))
    expect((await matchingIds()).sort()).toEqual(servesOldSurveysJs ? ['plain'] : ['plain', 'triggered'])

    // The receiver registers the selector with the core's autocapture, which reports it on the click.
    await page.locator('[data-cy-custom-event-button]').click()
    await expect
        .poll(async () => (await matchingIds()).sort())
        .toEqual(servesOldSurveysJs ? ['plain'] : ['clicked', 'plain', 'triggered'])

    // Neither combination asks for another script, and resetting works without a receiver too.
    await page.evaluate(() => (window as any).posthog.reset())
    expect(await matchingIds()).toEqual(['plain'])
    expect(surveysJsRequests).toHaveLength(1)
    expect(pageErrors).toEqual([])
})
