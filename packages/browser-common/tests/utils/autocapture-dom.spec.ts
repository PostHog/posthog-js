// @vitest-environment jsdom

import {
    getSafeText,
    shouldCaptureDomEvent,
    shouldCaptureElement,
    isSensitiveElement,
    shouldCaptureValue,
    isAngularStyleAttr,
    getNestedSpanText,
    getDirectAndNestedSpanText,
    getElementsChainString,
    getClassNames,
    makeSafeText,
    shouldCaptureRageclick,
} from '../../src/utils/autocapture-utils'
import { makeMouseEvent } from '../helpers/dom-events'
import type { AutocaptureConfig } from '@posthog/types'

declare const jsdom: { reconfigure(options: { url: string }): void }

describe(`Autocapture utility functions`, () => {
    const originalUrl = window.location.href

    afterEach(() => {
        jsdom.reconfigure({ url: originalUrl })
        document!.getElementsByTagName('html')[0].innerHTML = ''
        vi.restoreAllMocks()
    })

    describe(`getSafeText`, () => {
        it(`should collect and normalize text from elements`, () => {
            const el = document!.createElement(`div`)

            el.innerHTML = `  Why  hello  there  `
            expect(getSafeText(el)).toBe(`Why hello there`)

            el.innerHTML = `
          Why
          hello
          there
      `
            expect(getSafeText(el)).toBe(`Why hello there`)

            el.innerHTML = `
          Why
          <p>not</p>
          hello
          <p>not</p>
          there
      `
            expect(getSafeText(el)).toBe(`Whyhellothere`)
        })

        it(`shouldn't collect text from element children`, () => {
            const el = document!.createElement(`div`)
            let safeText

            el.innerHTML = `<div>sensitive</div>`
            safeText = getSafeText(el)
            expect(safeText).toEqual(expect.not.arrayContaining([`sensitive`]))
            expect(safeText).toBe(``)

            el.innerHTML = `
          Why
          <p>sensitive</p>
          hello
          <p>sensitive</p>
          there
      `
            safeText = getSafeText(el)
            expect(safeText).toEqual(expect.not.arrayContaining([`sensitive`]))
            expect(safeText).toBe(`Whyhellothere`)
        })

        it(`removes a card number that is split across text nodes`, () => {
            const el = document!.createElement(`div`)

            el.innerHTML = `4111 1111<br>1111 1111`
            expect(getSafeText(el)).toBe(``)

            el.innerHTML = `Card 4111 1111<br>1111 1111 on file`
            expect(getSafeText(el)).toBe(`Card on file`)

            el.innerHTML = `Visa ending<br>4111 1111<br>1111 1111`
            expect(getSafeText(el)).toBe(`Visa ending`)

            el.innerHTML = `Ref 12<br>4111 1111<br>1111 1111<br>123`
            expect(getSafeText(el)).toBe(``)
        })

        it(`drops text that holds part of a card number split across child elements`, () => {
            const el = document!.createElement(`div`)

            el.innerHTML = `<b>4111 1111</b> 1111 1111`
            expect(getSafeText(el)).toBe(``)
        })

        it(`drops text with digits when a child element holds a card number`, () => {
            const el = document!.createElement(`div`)

            el.innerHTML = `Step 2<span>4111 1111 1111 1111</span>`
            expect(getSafeText(el)).toBe(``)

            el.innerHTML = `Next step<span>4111 1111 1111 1111</span>`
            expect(getSafeText(el)).toBe(`Next step`)
        })

        it(`drops text with digits when the element is too large to check`, () => {
            const el = document!.createElement(`div`)

            el.innerHTML = `Step 2<span>${'word '.repeat(30000)}</span>`
            expect(getSafeText(el)).toBe(``)

            el.innerHTML = `Step 2${'<i></i>'.repeat(10001)}`
            expect(getSafeText(el)).toBe(``)
        })

        it(`should drop text with digits when a child that is not captured holds a card number`, () => {
            const button = document!.createElement(`button`)
            button.innerHTML = `Order 123<span class="ph-no-capture">4111 1111 1111 1111</span>`
            expect(getSafeText(button)).toBe(``)
            expect(getDirectAndNestedSpanText(button)).toBe(``)
        })

        it(`should drop a card number with only some groups URL-encoded`, () => {
            const el = document!.createElement(`div`)
            el.innerHTML = `Pay 4111+1111 1111+1111`
            expect(getSafeText(el)).toBe(``)

            el.innerHTML = `<b>4111%201111</b><b>1111%201111</b>`
            expect(getSafeText(el)).toBe(``)

            el.innerHTML = ``
            el.append(`4111%201111`, `1111%201111`)
            expect(getSafeText(el)).toBe(``)
        })

        it(`shouldn't collect text from potentially sensitive elements`, () => {
            let el

            el = document!.createElement(`input`)
            el.innerHTML = `Why hello there`
            expect(getSafeText(el)).toBe(``)

            el = document!.createElement(`textarea`)
            el.innerHTML = `Why hello there`
            expect(getSafeText(el)).toBe(``)

            el = document!.createElement(`select`)
            el.innerHTML = `Why hello there`
            expect(getSafeText(el)).toBe(``)

            el = document!.createElement(`div`)
            el.setAttribute(`contenteditable`, `true`)
            el.innerHTML = `Why hello there`
            expect(getSafeText(el)).toBe(``)
        })

        it(`shouldn't collect sensitive values`, () => {
            const el = document!.createElement(`div`)

            el.innerHTML = `Why 123-58-1321 hello there`
            expect(getSafeText(el)).toBe(`Why hello there`)

            el.innerHTML = `
        4111111111111111
        Why hello there
      `
            expect(getSafeText(el)).toBe(`Why hello there`)

            el.innerHTML = `
        Why hello there
        5105-1051-0510-5100
      `
            expect(getSafeText(el)).toBe(`Why hello there`)
        })

        it(`should handle text with quotation marks properly`, () => {
            const el = document!.createElement(`div`)

            el.innerHTML = `Text with "double quotes" in it`
            expect(getSafeText(el)).toBe(`Text with "double quotes" in it`)

            el.innerHTML = `Text with 'single quotes' in it`
            expect(getSafeText(el)).toBe(`Text with 'single quotes' in it`)

            el.innerHTML = `Mixed "double" and 'single' quotes`
            expect(getSafeText(el)).toBe(`Mixed "double" and 'single' quotes`)
        })

        it('drops a text node too long to check, even when every word is short', () => {
            const el = document!.createElement('div')
            el.appendChild(document!.createTextNode('ab '.repeat(33334)))
            expect(getSafeText(el)).toBe('')
        })

        it('drops text too long to check when it comes from many short text nodes', () => {
            const withNodes = (count: number): Element => {
                const el = document!.createElement('div')
                for (let i = 0; i < count; i++) {
                    el.appendChild(document!.createTextNode('ab '.repeat(100)))
                }
                return el
            }
            expect(getSafeText(withNodes(400))).toBe('')
            expect(getSafeText(withNodes(300))).toMatch(/^ab ab/)
        })
    })

    describe(`makeSafeText`, () => {
        it(`should handle text with quotation marks properly`, () => {
            expect(makeSafeText(`Text with "double quotes" in it`)).toBe(`Text with "double quotes" in it`)
            expect(makeSafeText(`Text with 'single quotes' in it`)).toBe(`Text with 'single quotes' in it`)
            expect(makeSafeText(`Mixed "double" and 'single' quotes`)).toBe(`Mixed "double" and 'single' quotes`)
        })

        it(`should preserve the structure when splitting and joining text with quotes`, () => {
            const input = `Click here to "get started" today!`
            expect(makeSafeText(input)).toBe(input)
        })

        it(`should handle complex cases with quotes and possibly problematic formats`, () => {
            const testStrings = [
                `Click "OK" to continue`,
                `Select the "My Account" option`,
                `Click "Order History"`,
                `"Double quoted text" with some text after`,
                `Text before "double quoted text"`,
                `A string with "multiple" "quoted" sections`,
                `A string with 'single' 'quoted' sections`,
                `A "mixed quote' string that might cause problems`,
                `A 'mixed quote" string that might cause problems`,
                `"nested "quotes" within" might be an issue`,
                `Line breaks
                 with "quotes" might cause issues`,
                `Quotes "at the end"`,
                `"Quotes at the start" of text`,
                `""`, // Empty quotes
            ]

            const expectedStrings = [
                `Click "OK" to continue`,
                `Select the "My Account" option`,
                `Click "Order History"`,
                `"Double quoted text" with some text after`,
                `Text before "double quoted text"`,
                `A string with "multiple" "quoted" sections`,
                `A string with 'single' 'quoted' sections`,
                `A "mixed quote' string that might cause problems`,
                `A 'mixed quote" string that might cause problems`,
                `"nested "quotes" within" might be an issue`,
                `Line breaks with "quotes" might cause issues`,
                `Quotes "at the end"`,
                `"Quotes at the start" of text`,
                `""`,
            ]
            testStrings.forEach((str, index) => {
                expect(makeSafeText(str)).toBe(expectedStrings[index])
            })
        })
    })

    describe(`shouldCaptureDomEvent`, () => {
        it(`should capture "submit" events on <form> elements`, () => {
            expect(
                shouldCaptureDomEvent(document!.createElement(`form`), {
                    type: `submit`,
                } as unknown as Event)
            ).toBe(true)
        })

        it.each([`input`, `SELECT`, `textarea`])(`should capture "change" events on <%s> elements`, (tagName) => {
            expect(
                shouldCaptureDomEvent(document!.createElement(tagName), {
                    type: `change`,
                } as unknown as Event)
            ).toBe(true)
        })

        it.each([`A`, `a`])(`should capture "click" events on <%s> elements`, (tagName) => {
            expect(shouldCaptureDomEvent(document!.createElement(tagName), makeMouseEvent({}))).toBe(true)
        })

        it(`should capture "click" events on <button> elements`, () => {
            const button1 = document!.createElement(`button`)
            const button2 = document!.createElement(`input`)
            button2.setAttribute(`type`, `button`)
            const button3 = document!.createElement(`input`)
            button3.setAttribute(`type`, `submit`)
            ;[button1, button2, button3].forEach((button) => {
                expect(shouldCaptureDomEvent(button, makeMouseEvent({}))).toBe(true)
            })
        })

        it(`should protect against bad inputs`, () => {
            expect(shouldCaptureDomEvent(null as unknown as Element, makeMouseEvent({}))).toBe(false)
            expect(shouldCaptureDomEvent(undefined as unknown as Element, makeMouseEvent({}))).toBe(false)
            expect(shouldCaptureDomEvent(`div` as unknown as Element, makeMouseEvent({}))).toBe(false)
        })

        it(`does not throw when getComputedStyle throws for a cross-realm element`, () => {
            vi.spyOn(window, 'getComputedStyle').mockImplementation(() => {
                throw new TypeError("Argument 1 ('element') to Window.getComputedStyle must be an instance of Element")
            })

            const el = document!.createElement(`div`)
            const parent = document!.createElement(`div`)
            parent.appendChild(el)

            expect(() => shouldCaptureDomEvent(el, makeMouseEvent({}))).not.toThrow()
        })

        it(`should capture "click" events on elements where contenteditable="true"`, () => {
            const editable = document!.createElement(`div`)
            editable.setAttribute(`contenteditable`, `true`)

            expect(shouldCaptureDomEvent(editable, makeMouseEvent({}))).toBe(true)
        })

        it.each([``, `plaintext-only`, `TRUE`])(
            `should NOT capture "click" events on elements where contenteditable="%s"`,
            (value) => {
                const editable = document!.createElement(`div`)
                editable.setAttribute(`contenteditable`, value)

                expect(shouldCaptureDomEvent(editable, makeMouseEvent({}))).toBe(false)
            }
        )

        it(`should NOT capture "click" events on <form> elements`, () => {
            expect(shouldCaptureDomEvent(document!.createElement(`form`), makeMouseEvent({}))).toBe(false)
        })

        it.each([`html`, 'body'])(`should NOT capture "click" events on <%s> elements`, (tagName) => {
            expect(shouldCaptureDomEvent(document!.createElement(tagName), makeMouseEvent({}))).toBe(false)
        })

        describe('get_current_url override for url_allowlist/url_ignorelist', () => {
            const setWindowLocation = (href: string) => jsdom.reconfigure({ url: href })

            it('matches url_allowlist against the overridden URL', () => {
                // raw browser URL is not in the allow list
                setWindowLocation('https://generated-host.skin/x')
                const config = { url_allowlist: [/app\.example\.com/] } as AutocaptureConfig
                const link = document!.createElement('a')

                expect(shouldCaptureDomEvent(link, makeMouseEvent({}), config)).toBe(false)
                expect(
                    shouldCaptureDomEvent(link, makeMouseEvent({}), config, undefined, undefined, {
                        config: { get_current_url: () => 'https://app.example.com/page' },
                    })
                ).toBe(true)
            })

            it('matches url_ignorelist against the overridden URL', () => {
                setWindowLocation('https://app.example.com/page')
                const config = { url_ignorelist: [/internal-admin/] } as AutocaptureConfig
                const link = document!.createElement('a')

                expect(shouldCaptureDomEvent(link, makeMouseEvent({}), config)).toBe(true)
                expect(
                    shouldCaptureDomEvent(link, makeMouseEvent({}), config, undefined, undefined, {
                        config: { get_current_url: () => 'https://app.example.com/internal-admin' },
                    })
                ).toBe(false)
            })
        })

        describe('css selector allowlist', () => {
            function makeSingleBranchOfDomTree(tree: { tag: string; id?: string }[]): Element {
                let finalElement: Element | null = null
                for (const { tag, id } of tree) {
                    const el = document!.createElement(tag)
                    if (id) {
                        el.id = id
                    }
                    if (finalElement) {
                        finalElement.appendChild(el)
                        finalElement = el
                    } else {
                        finalElement = el
                    }
                }
                if (!finalElement) {
                    throw new Error('No elements in tree')
                }
                return finalElement
            }

            it.each([
                [
                    'when there is no allowlist',
                    makeSingleBranchOfDomTree([{ tag: 'div' }, { tag: 'button', id: 'in-allowlist' }, { tag: 'svg' }]),
                    undefined,
                    true,
                ],
                [
                    'when there is a parent matching the allow list',
                    makeSingleBranchOfDomTree([{ tag: 'div' }, { tag: 'button', id: 'in-allowlist' }, { tag: 'svg' }]),
                    {
                        css_selector_allowlist: ['[id]'],
                    },
                    true,
                ],
                [
                    'when the click target is matching in the allow list',
                    makeSingleBranchOfDomTree([{ tag: 'div' }, { tag: 'button' }, { tag: 'svg', id: 'in-allowlist' }]),
                    {
                        css_selector_allowlist: ['[id]'],
                    },
                    true,
                ],
                [
                    'when the parent does not match the allowlist',
                    makeSingleBranchOfDomTree([
                        { tag: 'div' },
                        { tag: 'button', id: '[id=not-the-configured-value]' },
                        { tag: 'svg' },
                    ]),
                    {
                        // the click was detected on the SVG, but the button is not in the allow list,
                        // so we should detect the click
                        css_selector_allowlist: ['in-allowlist'],
                    },
                    false,
                ],
                [
                    'when the click target (or its parents) does not match the allowlist',
                    makeSingleBranchOfDomTree([
                        { tag: 'div' },
                        { tag: 'button' },
                        { tag: 'svg', id: '[id=not-the-configured-value]' },
                    ]),
                    {
                        css_selector_allowlist: ['in-allowlist'],
                    },
                    false,
                ],
                [
                    'when combining allow lists',
                    makeSingleBranchOfDomTree([{ tag: 'div' }, { tag: 'button', id: 'in-allowlist' }, { tag: 'svg' }]),
                    {
                        // the tree for the click does have an id
                        css_selector_allowlist: ['[id]'],
                        // but we only detect if there is an img in the tree
                        element_allowlist: ['img'],
                    },
                    false,
                ],
                [
                    'combine allow lists - but showing it considers them separately',
                    makeSingleBranchOfDomTree([
                        { tag: 'div' },
                        { tag: 'button', id: 'in-allowlist' },
                        { tag: 'img' },
                        { tag: 'svg' },
                    ]),
                    {
                        // the tree for the click does have an id
                        css_selector_allowlist: ['[id]'],
                        // and the tree for the click does have an img
                        element_allowlist: ['img'],
                    },
                    true,
                ],
            ])('correctly respects the allow list: %s', (_, clickTarget, autoCaptureConfig, shouldCapture) => {
                expect(
                    shouldCaptureDomEvent(clickTarget, makeMouseEvent({}), autoCaptureConfig as AutocaptureConfig)
                ).toBe(shouldCapture)
            })
        })
    })

    describe(`isSensitiveElement`, () => {
        it(`should not include input elements`, () => {
            expect(isSensitiveElement(document!.createElement(`input`))).toBe(true)
        })

        it(`should not include select elements`, () => {
            expect(isSensitiveElement(document!.createElement(`select`))).toBe(true)
        })

        it(`should not include textarea elements`, () => {
            expect(isSensitiveElement(document!.createElement(`textarea`))).toBe(true)
        })

        it(`should not include elements where contenteditable="true"`, () => {
            const editable = document!.createElement(`div`)
            const noneditable = document!.createElement(`div`)

            editable.setAttribute(`contenteditable`, `true`)
            noneditable.setAttribute(`contenteditable`, `false`)

            expect(isSensitiveElement(editable)).toBe(true)
            expect(isSensitiveElement(noneditable)).toBe(false)
        })

        it.each([``, `plaintext-only`, `TRUE`])(`should not include elements where contenteditable="%s"`, (value) => {
            const editable = document!.createElement(`div`)
            editable.setAttribute(`contenteditable`, value)

            expect(isSensitiveElement(editable)).toBe(true)
        })

        it(`should not include elements inside an editable element`, () => {
            const editable = document!.createElement(`div`)
            editable.setAttribute(`contenteditable`, `true`)
            editable.innerHTML = `<p><span>draft</span></p>`

            expect(isSensitiveElement(editable.querySelector(`p`)!)).toBe(true)
            expect(isSensitiveElement(editable.querySelector(`span`)!)).toBe(true)
        })

        it(`should not include elements inside a contenteditable="false" part of an editable element`, () => {
            const editable = document!.createElement(`div`)
            editable.setAttribute(`contenteditable`, `true`)
            editable.innerHTML = `<p>draft <span contenteditable="false"><b>chip</b></span></p>`

            expect(isSensitiveElement(editable.querySelector(`p`)!)).toBe(true)
            expect(isSensitiveElement(editable.querySelector(`span`)!)).toBe(true)
            expect(isSensitiveElement(editable.querySelector(`b`)!)).toBe(true)
        })

        it(`should not include shadow DOM and slotted elements inside an editable element`, () => {
            const editable = document!.createElement(`div`)
            editable.setAttribute(`contenteditable`, `true`)
            const host = document!.createElement(`div`)
            const slotted = document!.createElement(`span`)
            host.appendChild(slotted)
            editable.appendChild(host)
            const shadowRoot = host.attachShadow({ mode: `open` })
            shadowRoot.innerHTML = `<p><slot></slot></p>`

            expect(isSensitiveElement(shadowRoot.querySelector(`p`)!)).toBe(true)
            expect(isSensitiveElement(slotted)).toBe(true)
        })

        it(`should not include content slotted into an editable element of a shadow root`, () => {
            const host = document!.createElement(`div`)
            const slotted = document!.createElement(`span`)
            host.append(`draft text`, slotted)
            document!.body.appendChild(host)
            host.attachShadow({ mode: `open` }).innerHTML = `<div contenteditable="true"><slot></slot></div>`

            expect(isSensitiveElement(slotted)).toBe(true)
            expect(isSensitiveElement(host)).toBe(false)
            expect(getSafeText(host)).toBe(``)
        })

        it(`should fail closed on a cyclic ancestor chain`, () => {
            // a parentNode cycle is only possible when the page patches parentNode
            const a = document!.createElement('div')
            const b = document!.createElement('div')
            Object.defineProperty(a, 'parentNode', { value: b, configurable: true })
            Object.defineProperty(b, 'parentNode', { value: a, configurable: true })

            expect(isSensitiveElement(a)).toBe(true)
        })

        it(`should fail closed when an ancestor chain exceeds the depth cap`, () => {
            let cur: HTMLElement = document!.createElement('div')
            for (let i = 0; i < 1100; i++) {
                const child = document!.createElement('div')
                cur.appendChild(child)
                cur = child
            }

            expect(isSensitiveElement(cur)).toBe(true)
        })
    })

    describe(`shouldCaptureElement`, () => {
        let el: HTMLDivElement
        let input: HTMLInputElement
        let parent1: HTMLDivElement
        let parent2: HTMLDivElement

        beforeEach(() => {
            el = document!.createElement(`div`)
            input = document!.createElement(`input`)
            parent1 = document!.createElement(`div`)
            parent2 = document!.createElement(`div`)
            parent1.appendChild(el)
            parent1.appendChild(input)
            parent2.appendChild(parent1)
            document!.body.appendChild(parent2)
        })

        it(`should include sensitive elements with class "ph-include"`, () => {
            el.id = 'credit-card-number'
            expect(shouldCaptureElement(el)).toBe(false)

            el.className = `test1 ph-include test2`
            expect(shouldCaptureElement(el)).toBe(true)
        })

        it(`should never include inputs with class "ph-sensitive"`, () => {
            el.className = `test1 ph-include ph-sensitive test2`
            expect(shouldCaptureElement(el)).toBe(false)
        })

        it(`should not include elements with class "ph-no-capture" as properties`, () => {
            el.className = `test1 ph-no-capture test2`
            expect(shouldCaptureElement(el)).toBe(false)
        })

        it(`should not include elements with a parent that have class "ph-no-capture" as properties`, () => {
            expect(shouldCaptureElement(el)).toBe(true)

            parent2.className = `ph-no-capture`

            expect(shouldCaptureElement(el)).toBe(false)
        })

        it(`should not include hidden fields`, () => {
            input.type = `hidden`
            expect(shouldCaptureElement(input)).toBe(false)
        })

        it(`should not include password fields`, () => {
            input.type = `password`
            expect(shouldCaptureElement(input)).toBe(false)
        })

        it(`should not include fields with sensitive names`, () => {
            const sensitiveNames = [
                `cc_name`,
                `card-num`,
                `ccnum`,
                `credit-card_number`,
                `credit_card[number]`,
                `csc num`,
                `CVC`,
                `Expiration`,
                `password`,
                `pwd`,
                `routing`,
                `routing-number`,
                `security code`,
                `seccode`,
                `security number`,
                `social sec`,
                `SsN`,
            ]
            sensitiveNames.forEach((name) => {
                input.name = ''
                expect(shouldCaptureElement(input)).toBe(true)

                input.name = name
                expect(shouldCaptureElement(input)).toBe(false)
            })
        })

        // See https://github.com/posthog/posthog-js/issues/165
        // Under specific circumstances a bug caused .replace to be called on a DOM element
        // instead of a string, removing the element from the page. Ensure this issue is mitigated.
        it.each(['name', 'id', 'type'])(`shouldn't inadvertently replace DOM nodes through %s`, (property) => {
            const form = document.createElement('form')
            const control = document.createElement('input')
            control.name = property
            form.appendChild(control)
            document.body.appendChild(form)
            // jsdom does not consistently implement named access on forms.
            Object.defineProperty(form, property, { configurable: true, value: control })
            const replace = vi.fn()
            Object.defineProperty(control, 'replace', { configurable: true, value: replace })
            try {
                expect((form as any)[property]).toBe(control)
                expect(shouldCaptureElement(form)).toBe(true)
                expect(replace).not.toHaveBeenCalled()
                expect(control.parentNode).toBe(form)
            } finally {
                form.remove()
            }
        })

        it(`should terminate and fail closed on a cyclic ancestor chain`, () => {
            // a parentNode cycle is only possible when the page patches parentNode
            const a = document!.createElement('div')
            const b = document!.createElement('div')
            Object.defineProperty(a, 'parentNode', { value: b, configurable: true })
            Object.defineProperty(b, 'parentNode', { value: a, configurable: true })

            expect(shouldCaptureElement(a)).toBe(false)
        })

        it(`should fail closed when an ancestor chain exceeds the depth cap`, () => {
            // ph-no-capture sits beyond the depth cap, so the walk cannot verify safety
            const root = document!.createElement('div')
            root.className = 'ph-no-capture'
            let cur: HTMLElement = root
            for (let i = 0; i < 1100; i++) {
                const child = document!.createElement('div')
                cur.appendChild(child)
                cur = child
            }

            expect(shouldCaptureElement(cur)).toBe(false)
        })
    })

    describe(`shouldCaptureValue`, () => {
        it(`should return false when the value is null`, () => {
            expect(shouldCaptureValue(null as unknown as string)).toBe(false)
        })

        it(`should not include numbers that look like valid credit cards`, () => {
            // one for each type on http://www.getcreditcardnumbers.com/
            const validCCNumbers = [
                `3419-881002-84912`,
                `30148420855976`,
                `5183792099737678`,
                `6011-5100-8788-7057`,
                `180035601937848`,
                `180072512946394`,
                `4556617778508`,
            ]
            validCCNumbers.forEach((num) => {
                expect(shouldCaptureValue(num)).toBe(false)
            })
        })

        it(`should not include values that look like social security numbers`, () => {
            expect(shouldCaptureValue(`123-45-6789`)).toBe(false)
        })
    })

    describe('isAngularStyleAttr', () => {
        it('should detect attribute names that match _ngcontent*', () => {
            expect(isAngularStyleAttr('_ngcontent')).toBe(true)
            expect(isAngularStyleAttr('_ngcontent-c1')).toBe(true)
            expect(isAngularStyleAttr('_ngcontent-dpm-c448')).toBe(true)
        })
        it('should detect attribute names that match _nghost*', () => {
            expect(isAngularStyleAttr('_nghost')).toBe(true)
            expect(isAngularStyleAttr('_nghost-c1')).toBe(true)
            expect(isAngularStyleAttr('_nghost-dpm-c448')).toBe(true)
        })
        it('should not detect attribute names that dont start with _ngcontent or _nghost', () => {
            expect(isAngularStyleAttr('_ng-attr')).toBe(false)
            expect(isAngularStyleAttr('style')).toBe(false)
            expect(isAngularStyleAttr('class-name')).toBe(false)
        })
        it('should be safe for non-string attribute names', () => {
            expect(isAngularStyleAttr(1 as unknown as string)).toBe(false)
            expect(isAngularStyleAttr(null as unknown as string)).toBe(false)
        })
    })

    describe(`getDirectAndNestedSpanText`, () => {
        it(`should return direct text on the element with no children`, () => {
            const el = document!.createElement(`button`)
            el.innerHTML = `test`
            expect(getDirectAndNestedSpanText(el)).toBe('test')
        })
        it(`should return the direct text on the el and text from child spans`, () => {
            const parent = document!.createElement(`button`)
            parent.innerHTML = `test`
            const child = document!.createElement(`span`)
            child.innerHTML = `test 1`
            parent.appendChild(child)
            expect(getDirectAndNestedSpanText(parent)).toBe('test test 1')
        })

        it.each([
            ['in the direct text', `Pay with 4111 1111 1111 1111`],
            ['in a child span', `Pay with <span>4111 1111 1111 1111</span>`],
            ['split across child spans', `Pay with <span>4111 1111</span><span>1111 1111</span>`],
        ])(`should remove a space-grouped card number %s`, (_where, html) => {
            const button = document!.createElement(`button`)
            button.innerHTML = html
            expect(getDirectAndNestedSpanText(button)).toBe(`Pay with`)
        })

        it(`should drop the text when a card number starts in a child span and ends in the direct text`, () => {
            const button = document!.createElement(`button`)
            button.innerHTML = `<span>4111 1111</span> 1111 1111`
            expect(getDirectAndNestedSpanText(button)).toBe(``)
        })

        function countReads(node: Node, property: 'textContent' | 'parentNode') {
            const value = node[property]
            let reads = 0
            Object.defineProperty(node, property, {
                get() {
                    reads++
                    return value
                },
            })
            return () => reads
        }

        function appendDeeplyNestedText(root: Element) {
            let current = root
            for (let i = 0; i < 50; i++) {
                const span = document!.createElement(`span`)
                span.appendChild(document!.createTextNode(String(i % 2)))
                current.appendChild(span)
                current = span
            }
            const inner = document!.createElement(`i`)
            const text = document!.createTextNode('1 '.repeat(49000))
            inner.appendChild(text)
            current.appendChild(inner)
            return text
        }

        it(`should share the card check budget across deeply nested spans`, () => {
            const link = document!.createElement(`a`)
            link.appendChild(document!.createTextNode(`Item 1`))
            const reads = countReads(appendDeeplyNestedText(link), 'textContent')

            expect(getDirectAndNestedSpanText(link)).toBe('')
            // Three 98k reads fit the 300k budget; the fourth exhausts it, even with 50 spans.
            expect(reads()).toBeGreaterThan(0)
            expect(reads()).toBeLessThanOrEqual(4)
        })

        it.each([
            ['next to other spans', ''],
            ['with whitespace spans between the digits', `<span> </span>`],
        ])(`should remove a card number written one digit per span %s`, (_layout, between) => {
            const digits = `4539148803436467`
                .split('')
                .map((digit) => `<span>${digit}</span>`)
                .join(between)
            const button = document!.createElement(`button`)
            button.innerHTML = `<span>Visa</span><span>${digits}</span><span>12/27</span>`
            expect(getDirectAndNestedSpanText(button).replace(/[^0-9]/g, '')).not.toContain(`4539148803436467`)
        })

        it.each([
            ['after a badge digit', ['2', '4111', '11', '11', '11', '11', '1111']],
            ['in more than five groups', ['2', '41', '11', '11', '11', '11', '11', '11', '11']],
        ])(`should remove a card number split across spans %s`, (_layout, fragments) => {
            const button = document!.createElement(`button`)
            button.innerHTML = fragments.map((fragment) => `<span>${fragment}</span>`).join('')
            expect(getDirectAndNestedSpanText(button)).toBe('')
        })

        it(`should keep a row of single-digit spans that is not a card number`, () => {
            const pager = document!.createElement(`nav`)
            pager.innerHTML =
                `<span>Page</span>` + [4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((page) => `<span>${page}</span>`).join('')
            expect(getDirectAndNestedSpanText(pager)).toBe(`Page 4 5 6 7 8 9 10 11 12 13`)

            const row = document!.createElement(`div`)
            row.innerHTML = `12345678901234567890`
                .split('')
                .map((digit) => `<span>${digit}</span>`)
                .join('')
            expect(getDirectAndNestedSpanText(row)).toBe(`1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 7 8 9 0`)
        })

        it(`should check the whole control label rather than rescanning it for each ancestor`, () => {
            const button = document!.createElement(`button`)
            button.appendChild(document!.createTextNode(`Next`))
            const reads = countReads(appendDeeplyNestedText(button), 'textContent')
            document!.body.appendChild(button)

            expect(shouldCaptureRageclick(button, { content_ignorelist: true })).toBe(false)
            // Two direct text accesses (presence and value) and one split-card check.
            expect(reads()).toBeGreaterThan(0)
            expect(reads()).toBeLessThanOrEqual(3)
        })

        it(`should not match a content keyword against a card number split across the child elements of a control`, () => {
            const button = document!.createElement(`button`)
            button.innerHTML = `Pay <span>4</span><span>1</span><span>1</span><span>1 1111 1111 1111</span>`
            document!.body.appendChild(button)
            expect(shouldCaptureRageclick(button, { content_ignorelist: ['1111'] })).toBe(true)
            button.remove()
        })

        it(`should not match a content keyword against a card number split around a child that is not captured`, () => {
            const button = document!.createElement(`button`)
            button.innerHTML = `Pay <span>4111 1</span><span class="ph-no-capture"></span><span>111 1</span><span class="ph-no-capture"></span><span>111 1111</span>`
            document!.body.appendChild(button)
            expect(shouldCaptureRageclick(button, { content_ignorelist: ['1111'] })).toBe(true)
            button.remove()
        })

        it(`should remove a card number that is split across the text nodes of a nested span`, () => {
            const button = document!.createElement(`button`)
            const span = document!.createElement(`span`)
            span.appendChild(document!.createTextNode(`Pay 41 11`))
            span.appendChild(document!.createTextNode(`11 11 1111 1111`))
            button.appendChild(span)
            expect(getDirectAndNestedSpanText(button)).not.toMatch(/[0-9]/)
            expect(getNestedSpanText(button)).not.toMatch(/[0-9]/)
        })

        it(`should drop the text when child spans of a target that is not captured split a card number`, () => {
            const button = document!.createElement(`button`)
            button.id = `cardnum`
            button.innerHTML = `<span>Pay with</span><span>41</span><span>11 </span><span>11</span><span>11 </span><span>1111 </span><span>1111</span>`
            expect(getDirectAndNestedSpanText(button)).toBe(``)
        })

        it.each([
            ['a sensitive id', `id="card-number"`],
            ['a sensitive id without a dash', `id="cardnumber"`],
        ])(`should drop the text when child spans of a span with %s split a card number`, (_attr, attr) => {
            const grouped = document!.createElement(`button`)
            grouped.innerHTML = `Card <span ${attr}><span>41</span>${'<span>11</span>'.repeat(7)}</span>`
            expect(getDirectAndNestedSpanText(grouped)).toBe(``)
            expect(getNestedSpanText(grouped)).toBe(``)

            const oneDigitEach = document!.createElement(`button`)
            oneDigitEach.innerHTML = `Card <span ${attr}>${'4111111111111111'
                .split('')
                .map((digit) => `<span>${digit}</span>`)
                .join('')}</span>`
            expect(getDirectAndNestedSpanText(oneDigitEach)).toBe(``)
            expect(getNestedSpanText(oneDigitEach)).toBe(``)
        })

        it(`should not read the child spans of a contenteditable span that split a card number`, () => {
            const grouped = document!.createElement(`button`)
            grouped.innerHTML = `Card <span contenteditable="true"><span>41</span>${'<span>11</span>'.repeat(7)}</span>`
            expect(getDirectAndNestedSpanText(grouped)).toBe(`Card`)
            expect(getNestedSpanText(grouped)).toBe(``)

            const oneDigitEach = document!.createElement(`button`)
            oneDigitEach.innerHTML = `Card <span contenteditable="true">${'4111111111111111'
                .split('')
                .map((digit) => `<span>${digit}</span>`)
                .join('')}</span>`
            expect(getDirectAndNestedSpanText(oneDigitEach)).toBe(`Card`)
            expect(getNestedSpanText(oneDigitEach)).toBe(``)
        })

        it(`should drop the text when an empty span that is not captured sits between the digit groups of a card number`, () => {
            const excluded = `<span class="ph-no-capture"></span>`
            const button = document!.createElement(`button`)
            button.innerHTML = `Pay <span>4111 1</span>${excluded}<span>111 1</span>${excluded}<span>111 1111</span>`
            expect(getDirectAndNestedSpanText(button)).toBe(``)
            expect(getNestedSpanText(button)).toBe(``)
        })

        it(`should drop the text when the last child elements hold a card number written one digit per element`, () => {
            const el = document!.createElement(`div`)
            el.innerHTML = `Order 1${'4539148803436467'
                .split('')
                .map((digit) => `<b>${digit}</b>`)
                .join('<b> </b>')}`
            expect(getSafeText(el)).toBe(``)
        })

        it(`should not walk the deep ancestor chain for each child of a wide subtree`, () => {
            let host: Element = document!.body
            for (let i = 0; i < 950; i++) {
                const div = document!.createElement(`div`)
                div.className = `layout flex`
                host.appendChild(div)
                host = div
            }
            const link = document!.createElement(`a`)
            link.appendChild(document!.createTextNode(`Item 1`))
            for (let i = 0; i < 4900; i++) {
                const icon = document!.createElement(`i`)
                icon.className = `x y`
                link.appendChild(icon)
            }
            host.appendChild(link)

            const ancestorReads = countReads(host, 'parentNode')
            expect(getDirectAndNestedSpanText(link)).toBe(`Item 1`)
            // Capture eligibility and contenteditable checks walk the ancestors of the link, not each icon.
            expect(ancestorReads()).toBeGreaterThan(0)
            expect(ancestorReads()).toBeLessThanOrEqual(2)
        })

        it(`should drop the text when child elements hold a card number written one digit per node with whitespace around it`, () => {
            const el = document!.createElement(`div`)
            el.innerHTML = `Order 1${'4539148803436467'
                .split('')
                .map((digit) => `<b> ${digit} </b>`)
                .join('')}`
            expect(getSafeText(el)).toBe(``)
        })

        it(`should drop the text when a card number is split between a child that is not captured and the text after it`, () => {
            const button = document!.createElement(`button`)
            button.innerHTML = `<span id="expiry"><span>4111 1111</span></span> 1111 1111`
            expect(getDirectAndNestedSpanText(button)).toBe(``)
            expect(getSafeText(button)).toBe(``)
        })

        it(`should drop the text when the last digit group of a card number is in a child that is not captured`, () => {
            const el = document!.createElement(`div`)
            el.innerHTML = `Card 4111 1111 1111 <span id="cardnum"><span>1111</span></span>`
            expect(getSafeText(el)).toBe(``)
            expect(getDirectAndNestedSpanText(el)).toBe(``)
        })

        it(`should not emit the digits of a card number split across text nodes and child elements of a span`, () => {
            const span = `<span>41<b>11</b>11<b>11</b>11<b>11</b>11<b>11</b></span>`
            const el = document!.createElement(`div`)
            el.innerHTML = `Ref 12${span}`
            expect(getDirectAndNestedSpanText(el).replace(/[^0-9]/g, '')).not.toContain(`41111111`)

            const div = document!.createElement(`div`)
            div.innerHTML = `12${span}`
            expect(getNestedSpanText(div)).toBe(``)
        })

        it(`should drop text with digits once the card number check limit for one extraction is used up`, () => {
            const filler = `<i>${'x '.repeat(40000)}</i>`
            const withDigits = document!.createElement(`div`)
            withDigits.innerHTML = `<span>Plan 1${filler}</span><span>Plan 2${filler}</span>`
            expect(getDirectAndNestedSpanText(withDigits)).not.toMatch(/[0-9]/)
            expect(getNestedSpanText(withDigits)).not.toMatch(/[0-9]/)

            const withoutDigits = document!.createElement(`div`)
            withoutDigits.innerHTML = `<span>Plan A${filler}</span><span>Plan B${filler}</span>`
            expect(getDirectAndNestedSpanText(withoutDigits)).toBe(`Plan A Plan B`)
        })

        it(`should match the content ignore list on the words around a card number`, () => {
            const button = document!.createElement(`button`)
            button.innerHTML = `Delete saved card 2: 4111 1111 1111 1111`
            document!.body.appendChild(button)
            expect(shouldCaptureRageclick(button, { content_ignorelist: ['delete saved card'] })).toBe(false)
            expect(shouldCaptureRageclick(button, { content_ignorelist: ['1111'] })).toBe(true)
            button.remove()
        })

        it(`should use the icon aria-label when a split card number is the only text`, () => {
            const button = document!.createElement(`button`)
            button.innerHTML = `<i aria-label="Remove card"></i><span>4111-1111</span><span>-1111-1111</span>`
            document!.body.appendChild(button)
            expect(shouldCaptureRageclick(button, { content_ignorelist: ['remove card'] })).toBe(false)
            button.remove()
        })

        it(`should keep the space between words around a removed card number`, () => {
            const div = document!.createElement(`div`)
            div.innerHTML = `Pay 4111 1111 1111 1111<b></b>now`
            expect(getSafeText(div)).toBe(`Pay now`)
        })

        it(`should keep text with digits on an element with thousands of children and no card number`, () => {
            const children = `<i></i>`.repeat(5100)
            const link = document!.createElement(`a`)
            link.innerHTML = `Item 1${children}`
            expect(getDirectAndNestedSpanText(link)).toBe(`Item 1`)

            const button = document!.createElement(`button`)
            button.innerHTML = `Delete row 3<div>${children}</div>`
            document!.body.appendChild(button)
            expect(shouldCaptureRageclick(button, { content_ignorelist: ['delete'] })).toBe(false)
            button.remove()
        })

        it(`should drop the text when child spans split the digit groups of a card number`, () => {
            const button = document!.createElement(`button`)
            button.innerHTML = `Pay with <span>41</span><span>11 </span><span>11</span><span>11 </span><span>1111 </span><span>1111</span>`
            expect(getDirectAndNestedSpanText(button)).toBe(``)
        })

        it(`should properly handle quotation marks in link text`, () => {
            const link = document!.createElement('a')
            link.innerHTML = `Click here to "get started" today!`

            expect(getDirectAndNestedSpanText(link)).toBe(`Click here to "get started" today!`)

            link.innerHTML = `Click here to 'get started' today!`
            expect(getDirectAndNestedSpanText(link)).toBe(`Click here to 'get started' today!`)

            link.innerHTML = `Click here to "get started" with our 'special offer'!`
            expect(getDirectAndNestedSpanText(link)).toBe(`Click here to "get started" with our 'special offer'!`)
        })

        it(`should properly handle complex titles with multiple quotes`, () => {
            const link = document!.createElement('a')
            link.innerHTML = `Course Title: "Understanding the 'Creative Process' in Modern Design"`

            // Check that quotes are preserved in the extracted text
            expect(getDirectAndNestedSpanText(link)).toBe(
                `Course Title: "Understanding the 'Creative Process' in Modern Design"`
            )

            // Test with a link using title attribute
            link.setAttribute('title', `Course Title: "Understanding the 'Creative Process' in Modern Design"`)
            expect(link.getAttribute('title')).toBe(
                `Course Title: "Understanding the 'Creative Process' in Modern Design"`
            )
        })

        it(`should handle link text with multiple text nodes`, () => {
            // Create a link element
            const link = document!.createElement('a')

            // Add multiple text nodes to simulate how browsers might split text content
            const textNode1 = document.createTextNode('Course Title: ')
            const textNode2 = document.createTextNode('"Understanding the \'Creative Process\' in Modern Design"')

            link.appendChild(textNode1)
            link.appendChild(textNode2)

            // Since we're creating direct text nodes, we need to check the actual output format
            // This matches how makeSafeText joins text segments without spaces between text nodes
            const expected = 'Course Title:"Understanding the \'Creative Process\' in Modern Design"'
            expect(getDirectAndNestedSpanText(link)).toBe(expected)
        })

        it(`should handle link text with spans containing parts of quoted text`, () => {
            // Create a link element
            const link = document!.createElement('a')

            // Add a text node for the first part
            link.appendChild(document.createTextNode('Course Title: '))

            // Add a span with the quoted part
            const span = document!.createElement('span')
            span.textContent = '"Understanding the \'Creative Process\' in Modern Design"'
            link.appendChild(span)

            // Verify the text is properly collected and joined
            expect(getDirectAndNestedSpanText(link)).toBe(
                `Course Title: "Understanding the 'Creative Process' in Modern Design"`
            )
        })
    })

    describe(`getNestedSpanText`, () => {
        it(`should return an empty string if there are no children or text`, () => {
            const el = document!.createElement(`button`)
            expect(getNestedSpanText(el)).toBe('')
        })
        it(`should return the text from sibling child spans`, () => {
            const parent = document!.createElement(`button`)
            const child1 = document!.createElement(`span`)
            child1.innerHTML = `test`
            parent.appendChild(child1)
            expect(getNestedSpanText(parent)).toBe('test')
            const child2 = document!.createElement(`span`)
            child2.innerHTML = `test2`
            parent.appendChild(child2)
            expect(getNestedSpanText(parent)).toBe('test test2')
        })
        it(`should return the text from nested child spans`, () => {
            const parent = document!.createElement(`button`)
            const child1 = document!.createElement(`span`)
            child1.innerHTML = `test`
            parent.appendChild(child1)
            const child2 = document!.createElement(`span`)
            child2.innerHTML = `test2`
            child1.appendChild(child2)
            expect(getNestedSpanText(parent)).toBe('test test2')
        })
    })

    describe('getElementsChainString', () => {
        it('should return an empty string with no elements', () => {
            const elementChain = getElementsChainString([])

            expect(elementChain).toEqual('')
        })
        it('should process elements correctly', () => {
            const elementChain = getElementsChainString([
                {
                    tag_name: 'div',
                    $el_text: 'text',
                    nth_child: 1,
                    nth_of_type: 2,
                },
            ])

            expect(elementChain).toEqual('div:nth-child="1"nth-of-type="2"text="text"')
        })

        it('should properly escape quotation marks in elements', () => {
            // Test with double quotes
            let elementChain = getElementsChainString([
                {
                    tag_name: 'a',
                    $el_text: 'Click here to "get started" today!',
                    nth_child: 1,
                    nth_of_type: 1,
                },
            ])

            // Should properly escape double quotes
            expect(elementChain).toContain('text="Click here to \\"get started\\" today!"')

            // Test with single quotes
            elementChain = getElementsChainString([
                {
                    tag_name: 'a',
                    $el_text: "Click here to 'get started' today!",
                    nth_child: 1,
                    nth_of_type: 1,
                },
            ])

            // Single quotes don't need to be escaped
            expect(elementChain).toContain('text="Click here to \'get started\' today!"')

            // Test with mixed quotes
            elementChain = getElementsChainString([
                {
                    tag_name: 'a',
                    $el_text: 'Course Title: "Understanding the \'Creative Process\' in Modern Design"',
                    nth_child: 1,
                    nth_of_type: 1,
                },
            ])

            // Should properly escape double quotes, single quotes remain unescaped
            expect(elementChain).toContain(
                'text="Course Title: \\"Understanding the \'Creative Process\' in Modern Design\\""'
            )
        })

        it('should ensure consistency between captured $el_text and processed elements chain text', () => {
            // Create test elements with different quotation patterns
            const testElements = [
                {
                    $el_text: 'Click "Sign Up" button',
                    tag_name: 'a',
                    nth_child: 1,
                    nth_of_type: 1,
                },
                {
                    $el_text: 'Course Title: "Understanding the \'Creative Process\' in Modern Design"',
                    tag_name: 'button',
                    nth_child: 2,
                    nth_of_type: 1,
                },
                {
                    $el_text: 'Text with "multiple" "quoted" sections',
                    tag_name: 'span',
                    nth_child: 3,
                    nth_of_type: 1,
                },
            ]

            // Get the elements chain string
            const elementsChain = getElementsChainString(testElements)

            // For each test element, verify the element text is properly escaped in the chain
            testElements.forEach((element) => {
                const expectedText = element.$el_text
                const escapedText = expectedText.replace(/"/g, '\\"')

                // The elements chain should contain the ESCAPED text
                expect(elementsChain).toContain(`text="${escapedText}"`)
            })
        })

        it('should return an empty string for non-array input', () => {
            expect(getElementsChainString(undefined as any)).toEqual('')
            expect(getElementsChainString(null as any)).toEqual('')
            expect(getElementsChainString('not an array' as any)).toEqual('')
            expect(getElementsChainString({ tag_name: 'div' } as any)).toEqual('')
        })

        it('should not throw when localeCompare throws (faulty ICU data)', () => {
            // Some browsers with incomplete ICU data throw a RangeError from localeCompare.
            const originalLocaleCompare = String.prototype.localeCompare
            String.prototype.localeCompare = function () {
                throw new RangeError('Internal error. Icu error.')
            }

            try {
                let elementChain = ''
                expect(() => {
                    elementChain = getElementsChainString([
                        {
                            tag_name: 'button',
                            $el_text: 'text',
                            nth_child: 1,
                            nth_of_type: 2,
                            'attr__data-b': 'b',
                            'attr__data-a': 'a',
                        },
                    ])
                }).not.toThrow()

                // attributes still sort lexically without localeCompare
                expect(elementChain.indexOf('attr__data-a')).toBeLessThan(elementChain.indexOf('attr__data-b'))
            } finally {
                String.prototype.localeCompare = originalLocaleCompare
            }
        })
    })

    describe('getClassNames', () => {
        it('should cope when there is no classNames attribute', () => {
            const el = document!.createElement('div')
            const classNames = getClassNames(el)
            expect(classNames).toEqual([])
        })
        it('should cope when there is an empty classNames attribute', () => {
            const el = document!.createElement('div')
            el.className = ''
            const classNames = getClassNames(el)
            expect(classNames).toEqual([])
        })
        it('should cope with a normal class list', () => {
            const el = document!.createElement('div')
            el.className = 'class1 class2'
            const classNames = getClassNames(el)
            expect(classNames).toEqual(['class1', 'class2'])
        })
        it('should cope with a class list with empty strings and tabs', () => {
            const el = document!.createElement('div')
            el.className = '  class1        class2  '
            const classNames = getClassNames(el)
            expect(classNames).toEqual(['class1', 'class2'])
        })
        it('should cope with a class list with unexpected new lines', () => {
            const el = document!.createElement('div')
            el.className = '  class1\r\n   \r\n     \n  \t\f   class2  \t'
            const classNames = getClassNames(el)
            expect(classNames).toEqual(['class1', 'class2'])
        })
    })
})
