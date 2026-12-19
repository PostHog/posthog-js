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

function appearanceOf(element: HTMLElement | SVGElement) {
    const style = getComputedStyle(element)
    const box = element.getBoundingClientRect()
    return {
        width: box.width,
        height: box.height,
        display: style.display,
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        lineHeight: style.lineHeight,
        padding: style.padding,
        borderRadius: style.borderRadius,
        backgroundColor: style.backgroundColor,
        color: style.color,
        textAlign: style.textAlign,
        textDecorationLine: style.textDecorationLine,
        cursor: style.cursor,
        boxShadow: style.boxShadow,
    }
}

test.describe('surveys - link question', () => {
    test('a final link question opens its destination isolated, then closes the survey', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion])])
        const referers = await serveDestination(context)
        await start(startOptions, page, context)

        const link = page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })
        await expect(link).toHaveAttribute('href', destination)
        await expect(link).toHaveAttribute('target', '_blank')
        await expect(link).toHaveAttribute('rel', 'noopener noreferrer')

        const tab = await openDestination(context, () => link.click())

        await expectIsolated(tab, referers)
        await expectOneLinkResponse(page)
        await expect(page.locator('.PostHogSurvey-123 .survey-form')).toHaveCount(0)

        const clicks = (await page.capturedEvents()).filter((event) => event.event === '$autocapture')
        expect(clicks).toHaveLength(0)
    })

    test('a final link question opens its destination, then shows the thank-you message', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion], appearanceWithThanks)])
        const referers = await serveDestination(context)
        await start(startOptions, page, context)

        const link = page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })
        const tab = await openDestination(context, () => link.click())

        await expectIsolated(tab, referers)
        await expectOneLinkResponse(page)
        await expect(page.locator('.PostHogSurvey-123 .thank-you-message')).toBeVisible()
    })

    test('pressing Enter on the link opens its destination isolated', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion])])
        const referers = await serveDestination(context)
        await start(startOptions, page, context)

        const link = page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })
        await link.focus()
        const tab = await openDestination(context, () => page.keyboard.press('Enter'))

        await expectIsolated(tab, referers)
        await expectOneLinkResponse(page)
    })

    test('right-clicking a link does not submit the survey', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion], appearanceWithThanks)])
        await serveDestination(context)
        await start(startOptions, page, context)

        const link = page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })
        await link.click({ button: 'right' })
        await expect(link).toBeVisible()
        expect((await page.capturedEvents()).filter((event) => event.event === 'survey sent')).toHaveLength(0)
    })

    test('middle-clicking a link submits once', async ({ page, context, browserName }) => {
        await serveSurveys(page, [surveyWith([linkQuestion], appearanceWithThanks)])
        const referers = await serveDestination(context)
        await start(startOptions, page, context)

        const link = page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })
        const activate = () => link.click({ button: 'middle' })
        // Only Playwright's Chromium opens a background tab for a middle click.
        if (browserName === 'chromium') {
            await expectIsolated(await openDestination(context, activate), referers)
        } else {
            await activate()
        }

        await expect(page.locator('.PostHogSurvey-123 .thank-you-message')).toBeVisible()
        await expectOneLinkResponse(page)
    })

    test('a link question before another question advances the survey by one question', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion, openTextQuestion])])
        const referers = await serveDestination(context)
        await start(startOptions, page, context)

        const link = page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })
        const tab = await openDestination(context, () => link.click())

        await expectIsolated(tab, referers)
        await expect(page.locator('.PostHogSurvey-123 .survey-question')).toHaveText(openTextQuestion.question)
        await expect(page.locator('.PostHogSurvey-123 textarea')).toBeVisible()
    })

    test('an inline link question opens its destination isolated', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion])])
        const referers = await serveDestination(context)
        await start({ ...startOptions, options: { disable_surveys_automatic_display: true } }, page, context)
        await renderInline(page, '123', '#survey')

        const link = page.locator('#survey').getByRole('link', { name: 'Leave a review' })
        const tab = await openDestination(context, () => link.click())

        await expectIsolated(tab, referers)
        await expectOneLinkResponse(page)
    })

    test('session replay shows the survey question without the link or its destination', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion])])
        await start(
            {
                ...startOptions,
                options: { disable_surveys_automatic_display: true, session_recording: { compress_events: false } },
                flagsResponseOverrides: { surveys: true, sessionRecording: { endpoint: '/ses/' } },
            },
            page,
            context
        )
        await waitForSessionRecordingToStart(page)
        await page.locator('[data-cy-input]').fill('start recording')
        await renderInline(page, '123', '#survey')
        await expect(page.locator('#survey').getByRole('link', { name: linkQuestion.buttonText })).toBeVisible()

        const recording = async () =>
            JSON.stringify((await page.capturedEvents()).filter((event) => event.event === '$snapshot'))
        await expect.poll(recording).toContain(linkQuestion.question)
        const snapshots = await recording()
        expect(snapshots).not.toContain(destination)
        expect(snapshots).not.toContain(linkQuestion.buttonText)
    })

    test('a link question without a destination keeps its button', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([{ ...linkQuestion, link: null }])])
        await start(startOptions, page, context)

        const button = page.locator('.PostHogSurvey-123').getByRole('button', { name: 'Leave a review' })
        await button.click()

        await expectOneLinkResponse(page)
        await expect(page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })).toHaveCount(0)
    })

    test('the link looks like the submit button of other questions', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([openTextQuestion])])
        await start(startOptions, page, context)
        await page.locator('.PostHogSurvey-123 textarea').fill('Great')
        const button = page.locator('.PostHogSurvey-123').getByRole('button', { name: 'Submit' })
        await expect(button).toBeVisible()
        const buttonAppearance = await button.evaluate(appearanceOf)

        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await serveSurveys(page, [surveyWith([linkQuestion])])
        await start(startOptions, page, context)
        const link = page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })
        await expect(link).toBeVisible()

        expect(await link.evaluate(appearanceOf)).toEqual({ ...buttonAppearance, width: expect.any(Number) })
    })
})
