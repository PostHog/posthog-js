import { getSurveyResponseKey } from '@posthog/browser-common/surveys/surveys-extension-utils'
import type { BrowserContext, Page } from '@playwright/test'
import { pollUntilEventCaptured } from '../utils/event-capture-utils'
import { expect, test, type WindowWithPostHog } from '../utils/posthog-playwright-test-base'
import { start, waitForSessionRecordingToStart } from '../utils/setup'

const startOptions = {
    options: {},
    flagsResponseOverrides: {
        surveys: true,
    },
    url: '/playground/cypress/index.html',
}

async function sandboxPage(page: Page) {
    await page.route(startOptions.url, async (route) => {
        const response = await route.fetch()
        await route.fulfill({
            response,
            headers: {
                ...response.headers(),
                'content-security-policy':
                    'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox',
            },
            body: (await response.text()).replace('<body>', '<body class="PostHogHostedSurvey">'),
        })
    })
}

async function startHosted(page: Page, context: BrowserContext) {
    await sandboxPage(page)
    await start(
        {
            ...startOptions,
            options: {
                persistence: 'memory',
                disable_session_recording: true,
                disable_surveys_automatic_display: true,
            },
        },
        page,
        context
    )
    await renderHosted(page)
    return page.locator('#survey').getByText(linkQuestion.buttonText, { exact: true })
}

async function renderHosted(page: Page) {
    await page.evaluate(
        () =>
            new Promise<void>((resolve) => {
                const posthog = (window as WindowWithPostHog).posthog!
                posthog.onSurveysLoaded((surveys) => {
                    posthog.surveys!['_surveyManager']!.renderSurvey(
                        surveys[0],
                        document.getElementById('survey')!,
                        {},
                        'hosted'
                    )
                    resolve()
                })
            })
    )
}

const destination = 'https://destination.test/review'

const linkQuestion = {
    type: 'link',
    id: 'link_1',
    question: 'Tell others about us',
    buttonText: 'Leave a review',
    link: destination,
}

const openTextQuestion = {
    type: 'open',
    id: 'open_1',
    question: 'What else should we know?',
}

const appearanceWithThanks = {
    displayThankYouMessage: true,
    thankYouMessageHeader: 'Thanks!',
}

function surveyWith(questions: object[], appearance: object = {}, id = '123') {
    return { id, name: 'Link survey', type: 'popover', start_date: '2021-01-01T00:00:00Z', questions, appearance }
}

async function serveSurveys(page: Page, surveys: object[]) {
    await page.route('**/surveys/**', (route) => route.fulfill({ json: { surveys } }))
}

// The destination sends no Cross-Origin-Opener-Policy header, so only the link itself can isolate it.
async function serveDestination(context: BrowserContext) {
    const referers: (string | null)[] = []
    await context.route(`${destination}**`, async (route) => {
        referers.push(await route.request().headerValue('referer'))
        await route.fulfill({ contentType: 'text/html', body: '<title>Review</title><p>Destination</p>' })
    })
    return referers
}

async function openDestination(context: BrowserContext, activate: () => Promise<void>) {
    const [tab] = await Promise.all([context.waitForEvent('page'), activate()])
    await tab.waitForLoadState()
    return tab
}

async function expectIsolated(tab: Page, referers: (string | null)[]) {
    await expect(tab).toHaveURL(destination)
    expect(await tab.evaluate(() => window.opener === null)).toBe(true)
    expect(await tab.evaluate(() => document.referrer)).toBe('')
    expect(referers).toEqual([null])
}

async function expectOneLinkResponse(page: Page) {
    await pollUntilEventCaptured(page, 'survey sent')
    const sent = (await page.capturedEvents()).filter((event) => event.event === 'survey sent')
    expect(sent).toHaveLength(1)
    expect(sent[0].properties[getSurveyResponseKey(linkQuestion.id)]).toBe('link clicked')
}

async function renderInline(page: Page, surveyId: string, selector: string) {
    await page.evaluate(
        ({ surveyId, selector }) =>
            new Promise<void>((resolve) => {
                const posthog = (window as WindowWithPostHog).posthog!
                posthog.onSurveysLoaded(() => {
                    posthog.renderSurvey(surveyId, selector)
                    resolve()
                })
            }),
        { surveyId, selector }
    )
}

test.describe('surveys - link question', () => {
    test('a final link question opens its destination isolated, then closes the survey', async ({
        page,
        context,
        staticOverrides,
    }) => {
        await serveSurveys(page, [surveyWith([linkQuestion])])
        const referers = await serveDestination(context)
        const link = await startHosted(page, context)

        // A cached core may omit the Replay setting from the renderer's config.
        if (staticOverrides['array.js'] && (await link.evaluate((el) => el.tagName === 'BUTTON'))) {
            expect(await page.locator('#survey').innerHTML()).not.toContain(destination)
        } else {
            await expect(link).toHaveRole('link')
            await expect(link).toHaveAttribute('href', destination)
            await expect(link).toHaveAttribute('target', '_blank')
            await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
        }

        const tab = await openDestination(context, () => link.click())

        await expectIsolated(tab, referers)
        await expectOneLinkResponse(page)
        await expect(page.locator('#survey .survey-form')).toHaveCount(0)

        const clicks = (await page.capturedEvents()).filter((event) => event.event === '$autocapture')
        expect(clicks).toHaveLength(0)
    })

    test('a final link question opens its destination, then shows the thank-you message', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion], appearanceWithThanks)])
        const referers = await serveDestination(context)
        const link = await startHosted(page, context)

        const tab = await openDestination(context, () => link.click())

        await expectIsolated(tab, referers)
        await expectOneLinkResponse(page)
        await expect(page.locator('#survey .thank-you-message')).toBeVisible()
    })

    test('pressing Enter on the link opens its destination isolated', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion])])
        const referers = await serveDestination(context)
        const link = await startHosted(page, context)

        await link.focus()
        const tab = await openDestination(context, () => page.keyboard.press('Enter'))

        await expectIsolated(tab, referers)
        await expectOneLinkResponse(page)
    })

    test('right-clicking a link does not submit the survey', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion], appearanceWithThanks)])
        await serveDestination(context)
        const link = await startHosted(page, context)

        await link.click({ button: 'right' })
        await expect(link).toBeVisible()
        expect((await page.capturedEvents()).filter((event) => event.event === 'survey sent')).toHaveLength(0)
    })

    test('middle-clicking a link submits once', async ({ page, context, browserName }) => {
        await serveSurveys(page, [surveyWith([linkQuestion], appearanceWithThanks)])
        const referers = await serveDestination(context)
        const link = await startHosted(page, context)

        const activate = () => link.click({ button: 'middle' })
        // Only Playwright's Chromium opens a background tab for a middle click.
        if (browserName === 'chromium') {
            await expectIsolated(await openDestination(context, activate), referers)
        } else {
            await activate()
        }

        await expect(page.locator('#survey .thank-you-message')).toBeVisible()
        await expectOneLinkResponse(page)
    })

    test('a link question before another question advances the survey by one question', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion, openTextQuestion])])
        const referers = await serveDestination(context)
        const link = await startHosted(page, context)

        const tab = await openDestination(context, () => link.click())

        await expectIsolated(tab, referers)
        await expect(page.locator('#survey .survey-question')).toHaveText(openTextQuestion.question)
        await expect(page.locator('#survey textarea')).toBeVisible()
    })

    test('right-clicking a customer survey button does not advance the survey', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion, openTextQuestion])])
        await start(startOptions, page, context)
        const button = page.locator('.PostHogSurvey-123').getByRole('button', { name: linkQuestion.buttonText })
        await button.click({ button: 'right' })
        await expect(button).toBeVisible()
        await expect(page.locator('.PostHogSurvey-123 .survey-question')).toHaveText(linkQuestion.question)
    })

    for (const activation of ['click', 'Enter', 'middle'] as const) {
        test(`a customer survey button opens an isolated tab and submits once on ${activation}`, async ({
            page,
            context,
        }) => {
            await serveSurveys(page, [surveyWith([linkQuestion], appearanceWithThanks)])
            const referers = await serveDestination(context)
            await start(startOptions, page, context)
            const button = page.locator('.PostHogSurvey-123').getByRole('button', { name: linkQuestion.buttonText })
            const tab = await openDestination(context, () =>
                activation === 'Enter'
                    ? button.press('Enter')
                    : button.click({ button: activation === 'middle' ? 'middle' : 'left' })
            )
            await expectIsolated(tab, referers)
            await expectOneLinkResponse(page)
            const clicks = (await page.capturedEvents()).filter(
                (event) => event.event === '$autocapture' && event.properties.$event_type === 'click'
            )
            expect(clicks).toHaveLength(0)
        })
    }

    for (const { timing, surface } of [
        { timing: 'before', surface: 'inline' },
        { timing: 'after', surface: 'inline' },
        { timing: 'before', surface: 'hosted' },
    ]) {
        test(`survey link stays out of Replay when recording starts ${timing} ${surface} render`, async ({
            page,
            context,
            staticOverrides,
        }) => {
            await serveSurveys(page, [surveyWith([linkQuestion], appearanceWithThanks)])
            const referers = await serveDestination(context)
            // A customer site can have the same sandbox and body class as a hosted page.
            await sandboxPage(page)
            await start(
                {
                    ...startOptions,
                    options: {
                        disable_surveys_automatic_display: true,
                        persistence: 'memory',
                        disable_session_recording: timing === 'after',
                        session_recording: { compress_events: false, blockClass: 'private' },
                    },
                    flagsResponseOverrides: { surveys: true, sessionRecording: { endpoint: '/ses/' } },
                },
                page,
                context
            )
            if (timing === 'before') {
                await waitForSessionRecordingToStart(page)
                await page.locator('[data-cy-input]').fill('start recording')
            }
            // A fresh bundle can replace the factory while an older recorder keeps running.
            await page.addScriptTag({ path: 'dist/lazy-recorder.js' })
            if (surface === 'hosted') {
                await renderHosted(page)
            } else {
                await renderInline(page, '123', '#survey')
            }
            if (timing === 'after') {
                // The compat project loads a cached recorder after the survey is already visible.
                if (staticOverrides['lazy-recorder.js']) {
                    await page.addScriptTag({ path: 'dist/' + staticOverrides['lazy-recorder.js'] })
                }
                await page.evaluate(() => (window as WindowWithPostHog).posthog!.startSessionRecording(true))
                await waitForSessionRecordingToStart(page)
                await page.locator('[data-cy-input]').fill('start recording')
            }
            const recording = async () =>
                JSON.stringify((await page.capturedEvents()).filter((event) => event.event === '$snapshot'))
            await expect.poll(recording).toContain(linkQuestion.question)
            expect(await recording()).not.toContain(destination)
            expect(await page.locator('#survey').innerHTML()).not.toContain(destination)
            const button = page.locator('#survey').getByRole('button', { name: linkQuestion.buttonText })
            const tab = await openDestination(context, () => button.click())
            await expectIsolated(tab, referers)
            await expectOneLinkResponse(page)
            await expect.poll(recording).toContain(appearanceWithThanks.thankYouMessageHeader)
            expect(await recording()).not.toContain(destination)
        })
    }

    test('a link question without a destination keeps its button', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([{ ...linkQuestion, link: null }])])
        await startHosted(page, context)

        const button = page.locator('#survey').getByRole('button', { name: 'Leave a review' })
        await button.click()

        await expectOneLinkResponse(page)
        await expect(page.locator('#survey').getByRole('link', { name: 'Leave a review' })).toHaveCount(0)
    })
})
