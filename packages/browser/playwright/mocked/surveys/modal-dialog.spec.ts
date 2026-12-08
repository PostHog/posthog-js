import { Page } from '@playwright/test'
import { expect, test } from '../utils/posthog-playwright-test-base'
import { pollUntilEventCaptured } from '../utils/event-capture-utils'
import { start } from '../utils/setup'

// A popover survey shown while the page has a modal dialog open could not be used. Radix-based
// dialogs (shadcn/ui and others) set `pointer-events: none` on <body> while open; the survey host
// is a child of <body>, so every click passed straight through the survey, the close button
// included, and it could never be dismissed. These tests stand in for such a dialog by doing what
// Radix does to <body>.

const startOptions = {
    options: {},
    flagsResponseOverrides: {
        surveys: true,
    },
    url: './playground/cypress/index.html',
}

const surveyWith = (id: string) => ({
    id,
    name: 'Survey shown around a modal',
    type: 'popover',
    start_date: '2021-01-01T00:00:00Z',
    questions: [
        {
            type: 'open',
            question: 'What feedback do you have for us?',
            id: 'open_text_1',
        },
    ],
    appearance: { position: 'middle_center' },
})

const openModal = (page: Page) =>
    page.evaluate(() => {
        const dialog = document.createElement('div')
        dialog.id = 'app-modal'
        dialog.setAttribute('role', 'dialog')
        dialog.textContent = 'Billing'
        document.body.appendChild(dialog)
        document.body.style.pointerEvents = 'none'
    })

const closeModal = (page: Page) =>
    page.evaluate(() => {
        document.getElementById('app-modal')?.remove()
        document.body.style.pointerEvents = ''
    })

test.describe('surveys - modal dialogs', () => {
    test('waits for an open modal to close before showing a popover', async ({ page, context }) => {
        const surveysAPICall = page.route('**/surveys/**', (route) =>
            route.fulfill({ json: { surveys: [surveyWith('modal-wait')] } })
        )

        await start(
            {
                ...startOptions,
                runBeforePostHogInit: (pg) => openModal(pg),
            },
            page,
            context
        )
        await surveysAPICall

        // the display loop runs every second; give it a few cycles
        await page.waitForTimeout(2500)
        await expect(page.locator('.PostHogSurvey-modal-wait .survey-form')).not.toBeVisible()

        await closeModal(page)
        await expect(page.locator('.PostHogSurvey-modal-wait .survey-form')).toBeVisible()

        // usable: text can be typed and the survey can be closed
        await page.locator('.PostHogSurvey-modal-wait textarea').fill('works now')
        await expect(page.locator('.PostHogSurvey-modal-wait textarea')).toHaveValue('works now')
        await page.locator('.PostHogSurvey-modal-wait .form-cancel').click()
        await expect(page.locator('.PostHogSurvey-modal-wait .survey-form')).not.toBeVisible()
    })

    test('a survey already on screen can still be closed after a modal opens', async ({ page, context }) => {
        const surveysAPICall = page.route('**/surveys/**', (route) =>
            route.fulfill({ json: { surveys: [surveyWith('modal-after')] } })
        )

        await start(startOptions, page, context)
        await surveysAPICall

        await expect(page.locator('.PostHogSurvey-modal-after .survey-form')).toBeVisible()

        await openModal(page)
        // without `pointer-events: auto` on the survey host, this click passes through the survey
        // and Playwright reports that another element receives it
        await page.locator('.PostHogSurvey-modal-after .form-cancel').click({ timeout: 5000 })
        await expect(page.locator('.PostHogSurvey-modal-after .survey-form')).not.toBeVisible()
        await pollUntilEventCaptured(page, 'survey dismissed')
    })
})
