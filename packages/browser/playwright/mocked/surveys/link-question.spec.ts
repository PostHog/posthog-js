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

// Hosted surveys load the recorder alongside Surveys, even when recording is off.
const nativeLinkOptions = {
    ...startOptions,
    runBeforePostHogInit: async (page: Page) => {
        await page.addScriptTag({ path: 'dist/lazy-recorder.js' })
    },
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
        await start(nativeLinkOptions, page, context)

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
        await start(nativeLinkOptions, page, context)

        const link = page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })
        const tab = await openDestination(context, () => link.click())

        await expectIsolated(tab, referers)
        await expectOneLinkResponse(page)
        await expect(page.locator('.PostHogSurvey-123 .thank-you-message')).toBeVisible()
    })

    test('pressing Enter on the link opens its destination isolated', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion])])
        const referers = await serveDestination(context)
        await start(nativeLinkOptions, page, context)

        const link = page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })
        await link.focus()
        const tab = await openDestination(context, () => page.keyboard.press('Enter'))

        await expectIsolated(tab, referers)
        await expectOneLinkResponse(page)
    })

    test('right-clicking a link does not submit the survey', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion], appearanceWithThanks)])
        await serveDestination(context)
        await start(nativeLinkOptions, page, context)

        const link = page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })
        await link.click({ button: 'right' })
        await expect(link).toBeVisible()
        expect((await page.capturedEvents()).filter((event) => event.event === 'survey sent')).toHaveLength(0)
    })

    test('middle-clicking a link submits once', async ({ page, context, browserName }) => {
        await serveSurveys(page, [surveyWith([linkQuestion], appearanceWithThanks)])
        const referers = await serveDestination(context)
        await start(nativeLinkOptions, page, context)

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
        await start(nativeLinkOptions, page, context)

        const link = page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })
        const tab = await openDestination(context, () => link.click())

        await expectIsolated(tab, referers)
        await expect(page.locator('.PostHogSurvey-123 .survey-question')).toHaveText(openTextQuestion.question)
        await expect(page.locator('.PostHogSurvey-123 textarea')).toBeVisible()
    })

    test('an inline link question opens its destination isolated', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion])])
        const referers = await serveDestination(context)
        await start({ ...nativeLinkOptions, options: { disable_surveys_automatic_display: true } }, page, context)
        await renderInline(page, '123', '#survey')

        const link = page.locator('#survey').getByRole('link', { name: 'Leave a review' })
        const tab = await openDestination(context, () => link.click())

        await expectIsolated(tab, referers)
        await expectOneLinkResponse(page)
    })

    test('right-clicking the survey link fallback does not advance the survey', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion, openTextQuestion])])
        await start(startOptions, page, context)
        const button = page.locator('.PostHogSurvey-123').getByRole('button', { name: linkQuestion.buttonText })
        await button.click({ button: 'right' })
        await expect(button).toBeVisible()
        await expect(page.locator('.PostHogSurvey-123 .survey-question')).toHaveText(linkQuestion.question)
    })

    for (const activation of ['click', 'Enter', 'middle'] as const) {
        test(`survey link fallback keeps the URL out of the page and submits once on ${activation}`, async ({
            page,
            context,
            staticOverrides,
        }) => {
            const legacy = !!staticOverrides['lazy-recorder.js']
            await serveSurveys(page, [surveyWith([linkQuestion], appearanceWithThanks)])
            const referers = await serveDestination(context)
            await start(
                {
                    ...startOptions,
                    options: {
                        disable_surveys_automatic_display: true,
                        session_recording: { compress_events: false, blockClass: 'private' },
                    },
                    flagsResponseOverrides: {
                        surveys: true,
                        ...(legacy && { sessionRecording: { endpoint: '/ses/' } }),
                    },
                },
                page,
                context
            )
            if (legacy) {
                await waitForSessionRecordingToStart(page)
                await page.locator('[data-cy-input]').fill('start recording')
            }
            await renderInline(page, '123', '#survey')
            const button = page.locator('#survey').getByRole('button', { name: linkQuestion.buttonText })
            await expect(button).toBeVisible()
            expect(await page.locator('#survey').innerHTML()).not.toContain(destination)
            const recording = async () =>
                JSON.stringify((await page.capturedEvents()).filter((event) => event.event === '$snapshot'))
            if (legacy) {
                await expect.poll(recording).toContain(linkQuestion.question)
                expect(await recording()).not.toContain(destination)
            }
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
            if (legacy) {
                await expect.poll(recording).toContain(appearanceWithThanks.thankYouMessageHeader)
                expect(await recording()).not.toContain(destination)
            }
        })
    }

    for (const [scenario, rules] of [
        ['default settings', {}],
        ['a custom class pattern and no selector', { blockClass: /^private$/ }],
        ['a custom class and an invalid selector', { blockClass: 'private', blockSelector: '[' }],
    ] as const) {
        test(`session replay hides the survey link with ${scenario}`, async ({ page, context }) => {
            await serveSurveys(page, [surveyWith([linkQuestion])])
            await start(
                {
                    ...startOptions,
                    options: {
                        disable_surveys_automatic_display: true,
                        session_recording: { compress_events: false, ...rules },
                    },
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
    }

    test('custom replay rules still hide survey links in snapshots and updates', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([linkQuestion])])
        await start(
            {
                ...startOptions,
                options: {
                    disable_surveys_automatic_display: true,
                    session_recording: {
                        compress_events: false,
                        maskAllElementAttributes: false,
                        blockClass: 'customer-private',
                        blockSelector: '[data-private]',
                    },
                },
                flagsResponseOverrides: { surveys: true, sessionRecording: { endpoint: '/ses/' } },
            },
            page,
            context
        )
        await waitForSessionRecordingToStart(page)
        await page.locator('[data-cy-input]').fill('start recording')
        await renderInline(page, '123', '#survey')
        const link = page.locator('#survey').getByRole('link', { name: linkQuestion.buttonText })
        await expect(link).toHaveAttribute('href', destination)
        await page.evaluate(() => {
            const controls = document.createElement('div')
            controls.innerHTML = `
                <span class="customer-private">hidden by class</span>
                <span data-private>hidden by selector</span>
                <a href="https://ordinary.test/visible">ordinary link</a>
            `
            document.body.append(controls)
            const record = (window as any).__PosthogExtensions__.rrweb.record
            record.takeFullSnapshot()
        })
        const recording = async () =>
            JSON.stringify((await page.capturedEvents()).filter((event) => event.event === '$snapshot'))
        await expect.poll(recording).toContain('https://ordinary.test/visible')

        await link.evaluate((anchor) => {
            anchor.setAttribute('href', 'https://updated.test/private')
            anchor.textContent = 'Updated private label'
            anchor.after('Visible update')
        })
        await expect.poll(recording).toContain('Visible update')
        const snapshots = await recording()
        expect(snapshots).toContain(linkQuestion.question)
        expect(snapshots).not.toContain('hidden by class')
        expect(snapshots).not.toContain('hidden by selector')
        expect(snapshots).not.toContain(destination)
        expect(snapshots).not.toContain(linkQuestion.buttonText)
        expect(snapshots).not.toContain('https://updated.test/private')
        expect(snapshots).not.toContain('Updated private label')
    })

    test('a link question without a destination keeps its button', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([{ ...linkQuestion, link: null }])])
        await start(nativeLinkOptions, page, context)

        const button = page.locator('.PostHogSurvey-123').getByRole('button', { name: 'Leave a review' })
        await button.click()

        await expectOneLinkResponse(page)
        await expect(page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })).toHaveCount(0)
    })

    test('the link looks like the submit button of other questions', async ({ page, context }) => {
        await serveSurveys(page, [surveyWith([openTextQuestion])])
        await start(nativeLinkOptions, page, context)
        await page.locator('.PostHogSurvey-123 textarea').fill('Great')
        const button = page.locator('.PostHogSurvey-123').getByRole('button', { name: 'Submit' })
        await expect(button).toBeVisible()
        const buttonAppearance = await button.evaluate(appearanceOf)

        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await serveSurveys(page, [surveyWith([linkQuestion])])
        await start(nativeLinkOptions, page, context)
        const link = page.locator('.PostHogSurvey-123').getByRole('link', { name: 'Leave a review' })
        await expect(link).toBeVisible()

        expect(await link.evaluate(appearanceOf)).toEqual({ ...buttonAppearance, width: expect.any(Number) })
    })
})
