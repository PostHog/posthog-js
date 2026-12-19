// @vitest-environment jsdom
import {
    Autocapture,
    autocapturePropertiesForElement,
    getAugmentPropertiesFromElement,
    getDefaultProperties,
    getPropertiesFromElement,
    previousElementSibling,
} from '../src/autocapture'
import {
    DEFAULT_CONTENT_IGNORELIST_WITH_STEPPERS,
    isAutocapturePrivacyBlocked,
    shouldCaptureDomEvent,
} from '../src/utils/autocapture-utils'
import type { AutocaptureConfig as DomAutocaptureConfig, RageclickConfig } from '@posthog/types'
import type { AutocaptureConfig, AutocaptureConfigSource } from '../src/autocapture-config'
import { createTestClient, type TestClient } from './helpers/test-client'
import { makeMouseEvent, makeCopyEvent, makeCutEvent } from './helpers/dom-events'

declare const jsdom: { reconfigure(options: { url: string }): void }

const simulateClick = (element: Node) => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    // Exercise capture without navigating jsdom when the target is an anchor.
    event.preventDefault()
    element.dispatchEvent(event)
}

function setWindowTextSelection(text: string): void {
    vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => text } as Selection)
}

describe('Autocapture behavior', () => {
    const originalUrl = window.location.href
    let autocapture: Autocapture
    let client: TestClient
    let config: AutocaptureConfig

    beforeEach(() => {
        jsdom.reconfigure({ url: 'https://example.com' })
        config = {
            enabled: true,
            rageclick: true,
            maskAllElementAttributes: false,
            maskAllText: false,
            disableCaptureUrlHashes: false,
            remoteRequestsDisabled: false,
        }
        const configSource: AutocaptureConfigSource = { refresh: (target) => Object.assign(target, config) }
        client = createTestClient({ remoteConfig: { autocapture_opt_out: false } })
        autocapture = new Autocapture(configSource)
        autocapture.setup(client)
    })

    afterEach(() => {
        autocapture.dispose()
        client.dispose()
        vi.restoreAllMocks()
        document.documentElement.innerHTML = ''
        jsdom.reconfigure({ url: originalUrl })
    })

    describe('_getPropertiesFromElement', () => {
        let div: HTMLDivElement
        let div2: HTMLDivElement
        let input: HTMLInputElement
        let sensitiveInput: HTMLInputElement
        let hidden: HTMLInputElement
        let password: HTMLInputElement

        beforeEach(() => {
            div = document.createElement('div')
            div.className = 'class1 class2 class3          ' // Lots of spaces might mess things up
            div.innerHTML = 'my <span>sweet <i>inner</i></span> text'

            input = document.createElement('input')
            input.value = 'test val'

            sensitiveInput = document.createElement('input')
            sensitiveInput.value = 'test val'
            sensitiveInput.className = 'ph-sensitive'

            hidden = document.createElement('input')
            hidden.setAttribute('type', 'hidden')
            hidden.value = 'hidden val'

            password = document.createElement('input')
            password.setAttribute('type', 'password')
            password.value = 'password val'

            const divSibling = document.createElement('div')
            const divSibling2 = document.createElement('span')

            div2 = document.createElement('div')
            div2.className = 'parent'
            div2.appendChild(divSibling)
            div2.appendChild(divSibling2)
            div2.appendChild(div)
            div2.appendChild(input)
            div2.appendChild(sensitiveInput)
            div2.appendChild(hidden)
            div2.appendChild(password)
        })

        it('should contain the proper tag name', () => {
            const props = getPropertiesFromElement(div, false, false, undefined)

            expect(props['tag_name']).toBe('div')
        })

        it('should contain class list', () => {
            const props = getPropertiesFromElement(div, false, false, undefined)

            expect(props['classes']).toEqual(['class1', 'class2', 'class3'])
        })

        it('omits classes and attr__class together when the class value is not capturable', () => {
            div.className = 'order 4242 4242 4242 4242'
            const props = getPropertiesFromElement(div, false, false, undefined)

            expect(props['classes']).toBeUndefined()
            expect(props['attr__class']).toBeUndefined()
        })

        it('emits both classes and attr__class for an ordinary class value', () => {
            const props = getPropertiesFromElement(div, false, false, undefined)

            expect(props['classes']).toEqual(['class1', 'class2', 'class3'])
            expect(props['attr__class']).toBe('class1 class2 class3')
        })

        it('drops an attribute too long to check and keeps the short ones', () => {
            div.setAttribute('title', '1 '.repeat(250000))
            div.setAttribute('aria-label', 'short label')
            const props = getPropertiesFromElement(div, false, false, undefined)

            expect(props['attr__title']).toBeUndefined()
            expect(props['attr__aria-label']).toBe('short label')
        })

        it('still omits classes when class is in the ignorelist or attributes are masked', () => {
            expect(getPropertiesFromElement(div, false, false, ['class'])['classes']).toBeUndefined()
            expect(getPropertiesFromElement(div, true, false, undefined)['classes']).toBeUndefined()
        })

        it('keeps detecting ph-no-capture on an element whose classes are withheld', () => {
            div.className = 'ph-no-capture 4242 4242 4242 4242'

            expect(isAutocapturePrivacyBlocked(div)).toBe(true)
            expect(getPropertiesFromElement(div, false, false, undefined)['classes']).toBeUndefined()
        })

        it('should not collect input value', () => {
            input.setAttribute('value', 'private-input-value')
            const props = getPropertiesFromElement(input, false, false, undefined)

            expect(props).not.toHaveProperty('attr__value')
            expect(JSON.stringify(props)).not.toContain('private-input-value')
        })

        it('should strip element value with class "ph-sensitive"', () => {
            sensitiveInput.setAttribute('value', 'private-sensitive-value')
            const props = getPropertiesFromElement(sensitiveInput, false, false, undefined)

            expect(props).not.toHaveProperty('attr__value')
            expect(JSON.stringify(props)).not.toContain('private-sensitive-value')
        })

        it('should strip hidden element value', () => {
            hidden.setAttribute('value', 'private-hidden-value')
            const props = getPropertiesFromElement(hidden, false, false, undefined)

            expect(props).not.toHaveProperty('attr__value')
            expect(JSON.stringify(props)).not.toContain('private-hidden-value')
        })

        it('should strip password element value', () => {
            password.setAttribute('value', 'private-password-value')
            const props = getPropertiesFromElement(password, false, false, undefined)

            expect(props).not.toHaveProperty('attr__value')
            expect(JSON.stringify(props)).not.toContain('private-password-value')
        })

        it('should contain nth-of-type', () => {
            const props = getPropertiesFromElement(div, false, false, undefined)

            expect(props['nth_of_type']).toBe(2)
        })

        it('should contain nth-child', () => {
            const props = getPropertiesFromElement(password, false, false, undefined)

            expect(props['nth_child']).toBe(7)
        })

        it('should filter out Angular content attributes', () => {
            const angularDiv = document.createElement('div')
            angularDiv.setAttribute('_ngcontent-dpm-c448', '')
            angularDiv.setAttribute('_nghost-dpm-c448', '')

            const props = getPropertiesFromElement(angularDiv, false, false, undefined)

            expect(props['_ngcontent-dpm-c448']).toBeUndefined()
            expect(props['_nghost-dpm-c448']).toBeUndefined()
        })

        it('should filter element attributes based on the ignorelist', () => {
            div.setAttribute('data-attr', 'value')
            div.setAttribute('data-attr-2', 'value')
            div.setAttribute('data-attr-3', 'value')

            const props = getPropertiesFromElement(div, false, false, ['data-attr', 'data-attr-2'])

            expect(props['attr__data-attr']).toBeUndefined()
            expect(props['attr__data-attr-2']).toBeUndefined()
            expect(props['attr__data-attr-3']).toBe('value')
        })

        it('an empty ignorelist does nothing', () => {
            div.setAttribute('data-attr', 'value')
            div.setAttribute('data-attr-2', 'value')
            div.setAttribute('data-attr-3', 'value')

            const props = getPropertiesFromElement(div, false, false, [])

            expect(props['attr__data-attr']).toBe('value')
            expect(props['attr__data-attr-2']).toBe('value')
            expect(props['attr__data-attr-3']).toBe('value')
        })
    })

    describe('_getAugmentPropertiesFromElement', () => {
        let div: HTMLDivElement
        let div2: HTMLDivElement
        let input: HTMLInputElement
        let sensitiveInput: HTMLInputElement
        let hidden: HTMLInputElement
        let password: HTMLInputElement

        beforeEach(() => {
            div = document.createElement('div')
            div.className = 'class1 class2 class3          ' // Lots of spaces might mess things up
            div.innerHTML = 'my <span>sweet <i>inner</i></span> text'
            div.setAttribute('data-ph-capture-attribute-one-on-the-div', 'one')
            div.setAttribute('data-ph-capture-attribute-two-on-the-div', 'two')
            div.setAttribute('data-ph-capture-attribute-falsey-on-the-div', '0')
            div.setAttribute('data-ph-capture-attribute-false-on-the-div', 'false')

            input = document.createElement('input')
            input.setAttribute('data-ph-capture-attribute-on-the-input', 'is on the input')
            input.value = 'test val'

            sensitiveInput = document.createElement('input')
            sensitiveInput.value = 'test val'
            sensitiveInput.setAttribute('data-ph-capture-attribute-on-the-sensitive-input', 'is on the sensitive-input')
            sensitiveInput.className = 'ph-sensitive'

            hidden = document.createElement('input')
            hidden.setAttribute('type', 'hidden')
            hidden.setAttribute('data-ph-capture-attribute-on-the-hidden', 'is on the hidden')
            hidden.value = 'hidden val'

            password = document.createElement('input')
            password.setAttribute('type', 'password')
            password.setAttribute('data-ph-capture-attribute-on-the-password', 'is on the password')
            password.value = 'password val'

            const divSibling = document.createElement('div')
            const divSibling2 = document.createElement('span')

            div2 = document.createElement('div')
            div2.className = 'parent'
            div2.appendChild(divSibling)
            div2.appendChild(divSibling2)
            div2.appendChild(div)
            div2.appendChild(input)
            div2.appendChild(sensitiveInput)
            div2.appendChild(hidden)
            div2.appendChild(password)
        })

        it('should collect multiple augments from elements', () => {
            const props = getAugmentPropertiesFromElement(div)

            expect(props['one-on-the-div']).toBe('one')
            expect(props['two-on-the-div']).toBe('two')
            expect(props['falsey-on-the-div']).toBe('0')
            expect(props['false-on-the-div']).toBe('false')
        })

        it('should collect augment from input value', () => {
            const props = getAugmentPropertiesFromElement(input)

            expect(props['on-the-input']).toBe('is on the input')
        })

        it('should collect augment from input with class "ph-sensitive"', () => {
            const props = getAugmentPropertiesFromElement(sensitiveInput)

            expect(props['on-the-sensitive-input']).toBeUndefined()
        })

        it('should not collect augment from the hidden element value', () => {
            const props = getAugmentPropertiesFromElement(hidden)

            expect(props).toStrictEqual({})
        })

        it('should collect augment from the password element value', () => {
            const props = getAugmentPropertiesFromElement(password)

            expect(props).toStrictEqual({})
        })
    })

    describe('isBrowserSupported', () => {
        let orig: typeof document.querySelectorAll

        beforeEach(() => {
            orig = document.querySelectorAll
        })

        afterEach(() => {
            document.querySelectorAll = orig
        })

        it('should return true if document.querySelectorAll is a function', () => {
            document.querySelectorAll = function () {
                return [] as unknown as NodeListOf<Element>
            }
            expect(autocapture.isBrowserSupported()).toBe(true)
        })

        it('should return false if document.querySelectorAll is not a function', () => {
            document.querySelectorAll = undefined as unknown as typeof document.querySelectorAll
            expect(autocapture.isBrowserSupported()).toBe(false)
        })
    })

    describe('_previousElementSibling', () => {
        it('should return the adjacent sibling', () => {
            const div = document.createElement('div')
            const sibling = document.createElement('div')
            const child = document.createElement('div')
            div.appendChild(sibling)
            div.appendChild(child)

            expect(previousElementSibling(child)).toBe(sibling)
        })

        it('should return the first child and not the immediately previous sibling (text)', () => {
            const div = document.createElement('div')
            const sibling = document.createElement('div')
            const child = document.createElement('div')
            div.appendChild(sibling)
            div.appendChild(document.createTextNode('some text'))
            div.appendChild(child)

            expect(previousElementSibling(child)).toBe(sibling)
        })

        it('should return null when the previous sibling is a text node', () => {
            const div = document.createElement('div')
            const child = document.createElement('div')
            div.appendChild(document.createTextNode('some text'))
            div.appendChild(child)

            expect(previousElementSibling(child)).toBeNull()
        })
    })

    describe('_getDefaultProperties', () => {
        it('should return the default properties', () => {
            expect(getDefaultProperties('test')).toEqual({
                $event_type: 'test',
                $ce_version: 1,
            })
        })
    })

    describe('_captureEvent', () => {
        beforeEach(() => {
            config.rageclick = true
            // Trigger proper enabling
            autocapture.onRemoteConfig({ ok: true, config: { autocapture_opt_out: false } })
        })

        test.each([
            [
                'rageclick detection is active',
                true,
                null,
                ['$autocapture', '$autocapture', '$rageclick', '$autocapture'],
            ],
            ['rageclick detection is inactive', false, null, ['$autocapture', '$autocapture', '$autocapture']],
            ['rageclick detection with ph-no-capture', true, 'ph-no-capture', []],
            [
                'rageclick detection with ph-no-rageclick',
                true,
                'ph-no-rageclick',
                ['$autocapture', '$autocapture', '$autocapture'],
            ],
            [
                'rageclick detection with custom classname overrides default',
                {
                    css_selector_ignorelist: ['.custom-rageclick'],
                },
                'ph-no-rageclick',
                ['$autocapture', '$autocapture', '$rageclick', '$autocapture'],
            ],
            [
                'rageclick detection with custom classname',
                {
                    css_selector_ignorelist: ['.custom-rageclick'],
                },
                'custom-rageclick',
                ['$autocapture', '$autocapture', '$autocapture'],
            ],
        ])(
            'autocapture and rageclick testcase: %s',
            (_title, rageclickConfig: AutocaptureConfig['rageclick'], parentClassname: string, expectedCaptured) => {
                config.rageclick = rageclickConfig

                const elTarget = document.createElement('img')
                const elParent = document.createElement('span')
                if (parentClassname) {
                    elParent.className = parentClassname
                }
                elParent.appendChild(elTarget)
                const elGrandparent = document.createElement('a')
                elGrandparent.setAttribute('href', 'https://test.com')
                elGrandparent.appendChild(elParent)
                const fakeEvent = makeMouseEvent({
                    target: elTarget,
                    clientX: 5,
                    clientY: 5,
                })
                Object.setPrototypeOf(fakeEvent, MouseEvent.prototype)
                autocapture['_captureEvent'](fakeEvent)
                autocapture['_captureEvent'](fakeEvent)
                autocapture['_captureEvent'](fakeEvent)

                expect(client.capturedEvents.map(({ event }) => event)).toEqual(expectedCaptured)
            }
        )

        describe('when rageclick is configured with custom thresholds', () => {
            const testCases: [
                string,
                boolean | RageclickConfig,
                { target: string; clientX: number; clientY: number; timestamp: number }[],
                string[],
            ][] = [
                [
                    'custom click_count threshold of 2',
                    { click_count: 2 },
                    [
                        { target: 'button', clientX: 5, clientY: 5, timestamp: 0 },
                        { target: 'button', clientX: 5, clientY: 5, timestamp: 100 },
                    ],
                    ['$autocapture', '$rageclick', '$autocapture'],
                ],
                [
                    'custom click_count threshold of 5',
                    { click_count: 5 },
                    [
                        { target: 'button', clientX: 5, clientY: 5, timestamp: 0 },
                        { target: 'button', clientX: 5, clientY: 5, timestamp: 100 },
                        { target: 'button', clientX: 5, clientY: 5, timestamp: 200 },
                        { target: 'button', clientX: 5, clientY: 5, timestamp: 300 },
                    ],
                    ['$autocapture', '$autocapture', '$autocapture', '$autocapture'],
                ],
                [
                    'custom timeout_ms of 10ms - clicks too far apart',
                    { timeout_ms: 10 },
                    [
                        { target: 'button', clientX: 5, clientY: 5, timestamp: 0 },
                        { target: 'button', clientX: 5, clientY: 5, timestamp: 100 },
                        { target: 'button', clientX: 5, clientY: 5, timestamp: 200 },
                    ],
                    ['$autocapture', '$autocapture', '$autocapture'],
                ],
                [
                    'custom timeout_ms of 500ms - clicks within window',
                    { timeout_ms: 500 },
                    [
                        { target: 'button', clientX: 5, clientY: 5, timestamp: 0 },
                        { target: 'button', clientX: 5, clientY: 5, timestamp: 100 },
                        { target: 'button', clientX: 5, clientY: 5, timestamp: 200 },
                    ],
                    ['$autocapture', '$autocapture', '$rageclick', '$autocapture'],
                ],
                [
                    'custom threshold_px of 5 - clicks beyond threshold',
                    { threshold_px: 5 },
                    [
                        { target: 'button', clientX: 0, clientY: 0, timestamp: 0 },
                        { target: 'button', clientX: 10, clientY: 0, timestamp: 100 },
                        { target: 'button', clientX: 10, clientY: 0, timestamp: 200 },
                    ],
                    ['$autocapture', '$autocapture', '$autocapture'],
                ],
                [
                    'custom threshold_px of 50 - clicks within threshold',
                    { threshold_px: 50 },
                    [
                        { target: 'button', clientX: 0, clientY: 0, timestamp: 0 },
                        { target: 'button', clientX: 10, clientY: 0, timestamp: 100 },
                        { target: 'button', clientX: 10, clientY: 0, timestamp: 200 },
                    ],
                    ['$autocapture', '$autocapture', '$rageclick', '$autocapture'],
                ],
                [
                    'combined custom thresholds',
                    { click_count: 2, timeout_ms: 500, threshold_px: 20 },
                    [
                        { target: 'button', clientX: 5, clientY: 5, timestamp: 0 },
                        { target: 'button', clientX: 8, clientY: 8, timestamp: 100 },
                    ],
                    ['$autocapture', '$rageclick', '$autocapture'],
                ],
            ]
            test.each(testCases)(
                'respects %s',
                (_title, rageclickConfig: boolean | RageclickConfig, clickEvents, expectedCaptured) => {
                    autocapture.dispose()
                    config.rageclick = rageclickConfig
                    autocapture = new Autocapture({ refresh: (target) => Object.assign(target, config) })
                    autocapture.setup(client)

                    // Create element and simulate clicks
                    const el = document.createElement(clickEvents[0].target)
                    document.body.appendChild(el)

                    for (const clickEvent of clickEvents) {
                        const fakeEvent = makeMouseEvent({
                            target: el,
                            clientX: clickEvent.clientX,
                            clientY: clickEvent.clientY,
                        })
                        // Override timestamp if provided
                        Object.defineProperty(fakeEvent, 'timeStamp', {
                            value: clickEvent.timestamp,
                        })
                        Object.setPrototypeOf(fakeEvent, MouseEvent.prototype)
                        autocapture['_captureEvent'](fakeEvent)
                    }

                    const captured = client.capturedEvents.map(({ event }) => event)
                    expect(captured).toEqual(expectedCaptured)

                    // Cleanup
                    client.capturedEvents.length = 0
                    document.body.removeChild(el)
                }
            )
        })

        describe('rageclick suppression for intentional repeated clicks', () => {
            const buttonWithText = (text: string): HTMLButtonElement => {
                const el = document.createElement('button')
                el.textContent = text
                return el
            }

            const rageClickThreeTimes = (el: Element, root: Element = el): string[] => {
                autocapture['rageclicks'].clicks = []
                document.body.appendChild(root)
                const fakeEvent = makeMouseEvent({ target: el, clientX: 5, clientY: 5 })
                Object.setPrototypeOf(fakeEvent, MouseEvent.prototype)
                autocapture['_captureEvent'](fakeEvent)
                autocapture['_captureEvent'](fakeEvent)
                autocapture['_captureEvent'](fakeEvent)
                const captured = client.capturedEvents.map(({ event }) => event)
                client.capturedEvents.length = 0
                document.body.removeChild(root)
                return captured
            }

            describe('when ignore_text_selection is enabled', () => {
                beforeEach(() => {
                    config.rageclick = { ignore_text_selection: true }
                })

                test.each([
                    ['textarea', undefined, false],
                    ['input', undefined, false],
                    ['input', 'text', false],
                    ['input', 'search', false],
                    ['input', 'email', false],
                    ['input', 'password', false],
                    ['input', 'url', false],
                    ['input', 'tel', false],
                    ['input', 'number', false],
                    ['input', 'checkbox', true],
                    ['input', 'button', true],
                    ['input', 'submit', true],
                    ['button', undefined, true],
                    ['a', undefined, true],
                ] as [string, string | undefined, boolean][])(
                    'rapid clicks on <%s type=%s> capture $rageclick: %s',
                    (tag, type, shouldRageclick) => {
                        const el = document.createElement(tag)
                        if (type) {
                            el.setAttribute('type', type)
                        }

                        const captured = rageClickThreeTimes(el)

                        if (shouldRageclick) {
                            expect(captured).toContain('$rageclick')
                        } else {
                            expect(captured).not.toContain('$rageclick')
                        }
                    }
                )

                it.each(['true', '', 'plaintext-only'])(
                    'rapid clicks on contenteditable="%s" do not capture $rageclick',
                    (value) => {
                        const el = document.createElement('div')
                        el.setAttribute('contenteditable', value)
                        el.style.cursor = 'pointer'

                        config.rageclick = { ignore_text_selection: false }
                        expect(rageClickThreeTimes(el)).toContain('$rageclick')
                        config.rageclick = { ignore_text_selection: true }
                        expect(rageClickThreeTimes(el)).not.toContain('$rageclick')
                    }
                )

                it.each([
                    ['a child of a contenteditable element', '<p></p>', false],
                    [
                        'a child of a contenteditable="false" element inside it',
                        '<span contenteditable="false"><b></b></span>',
                        true,
                    ],
                ] as [string, string, boolean][])(
                    'rapid clicks on %s capture $rageclick: %s',
                    (_, html, shouldRageclick) => {
                        const editor = document.createElement('div')
                        editor.setAttribute('contenteditable', 'true')
                        editor.innerHTML = html
                        const target = editor.querySelector('p, b') as HTMLElement
                        target.style.cursor = 'pointer'

                        const captured = rageClickThreeTimes(target, editor)

                        if (shouldRageclick) {
                            expect(captured).toContain('$rageclick')
                        } else {
                            expect(captured).not.toContain('$rageclick')
                        }
                    }
                )

                it('rapid clicks on an element the browser reports as not editable capture $rageclick', () => {
                    const host = document.createElement('div')
                    host.setAttribute('contenteditable', 'true')
                    const button = document.createElement('button')
                    host.attachShadow({ mode: 'open' }).appendChild(button)
                    Object.defineProperty(button, 'isContentEditable', { value: false })

                    expect(rageClickThreeTimes(button, host)).toContain('$rageclick')
                })
            })

            describe('when steppers are in the content ignorelist', () => {
                beforeEach(() => {
                    config.rageclick = { content_ignorelist: DEFAULT_CONTENT_IGNORELIST_WITH_STEPPERS }
                })

                it.each(['+', '-', '−', '–', '>', '<'])(
                    'rapid clicks on a "%s" stepper/nav button do not capture $rageclick',
                    (text) => {
                        expect(rageClickThreeTimes(buttonWithText(text))).not.toContain('$rageclick')
                    }
                )

                it.each(['C++', '5 > 3', 'sign-up', 'Save'])(
                    'rapid clicks on a "%s" button still capture $rageclick (symbol keywords match exactly)',
                    (text) => {
                        expect(rageClickThreeTimes(buttonWithText(text))).toContain('$rageclick')
                    }
                )
            })

            describe('when content_ignorelist is the legacy boolean true (DEFAULT_CONTENT_IGNORELIST)', () => {
                beforeEach(() => {
                    config.rageclick = { content_ignorelist: true }
                })

                it.each(['>', '<', 'next', 'previous', 'prev'])(
                    'rapid clicks on a "%s" button do not capture $rageclick (exact symbol/word match)',
                    (text) => {
                        expect(rageClickThreeTimes(buttonWithText(text))).not.toContain('$rageclick')
                    }
                )

                it.each(['Learn more >', '< Back', 'Go >', 'home > settings'])(
                    'rapid clicks on a "%s" button still capture $rageclick (symbol keywords match exactly)',
                    (text) => {
                        expect(rageClickThreeTimes(buttonWithText(text))).toContain('$rageclick')
                    }
                )

                const buttonInEditor = (label: string, wrapper: string): [Element, Element] => {
                    const root = document.createElement('div')
                    root.innerHTML = wrapper.replace('%label%', label)
                    return [root.querySelector('#t') as Element, root]
                }

                it.each([
                    [
                        'a button inside a contenteditable element',
                        '<div contenteditable="true"><button id="t">%label%</button></div>',
                    ],
                    [
                        'a button inside a contenteditable="false" island in an editor',
                        '<div contenteditable="true"><div contenteditable="false"><button id="t">%label%</button></div></div>',
                    ],
                ])('rapid clicks on %s whose label is "next" do not capture $rageclick', (_name, wrapper) => {
                    const [target, root] = buttonInEditor('next', wrapper)
                    expect(rageClickThreeTimes(target, root)).not.toContain('$rageclick')
                })

                it('rapid clicks on a "Save" button inside a contenteditable element still capture $rageclick', () => {
                    const [target, root] = buttonInEditor(
                        'Save',
                        '<div contenteditable="true"><button id="t">%label%</button></div>'
                    )
                    expect(rageClickThreeTimes(target, root)).toContain('$rageclick')
                })

                it('rapid clicks on a contenteditable host whose text is "next" still capture $rageclick', () => {
                    const host = document.createElement('div')
                    host.setAttribute('contenteditable', 'true')
                    host.style.cursor = 'pointer'
                    host.textContent = 'next'
                    expect(rageClickThreeTimes(host)).toContain('$rageclick')
                })
            })

            describe.each([
                { content_ignorelist: true },
                { content_ignorelist: DEFAULT_CONTENT_IGNORELIST_WITH_STEPPERS },
            ] as AutocaptureConfig['rageclick'][])('pager controls with rageclick config %s', (rageclickConfig) => {
                beforeEach(() => {
                    config.rageclick = rageclickConfig
                })

                it.each(['Previous page', 'Next page', 'Next slide', 'Prev item', 'Go to previous'])(
                    'rapid clicks on a "%s" button do not capture $rageclick',
                    (text) => {
                        expect(rageClickThreeTimes(buttonWithText(text))).not.toContain('$rageclick')
                    }
                )

                it.each(['→', '←', '›', '‹', '»', '«', '▶', '◀', '❯', '❮'])(
                    'rapid clicks on a "%s" arrow glyph button do not capture $rageclick',
                    (glyph) => {
                        expect(rageClickThreeTimes(buttonWithText(glyph))).not.toContain('$rageclick')
                    }
                )

                it('rapid clicks on an icon-only control with a pager aria-label do not capture $rageclick', () => {
                    const el = document.createElement('button')
                    el.setAttribute('aria-label', 'Previous item')

                    expect(rageClickThreeTimes(el)).not.toContain('$rageclick')
                })

                it('rapid clicks on a button whose label sits in a child span do not capture $rageclick', () => {
                    const button = document.createElement('button')
                    const icon = document.createElement('span')
                    icon.setAttribute('aria-hidden', 'true')
                    const label = document.createElement('span')
                    label.textContent = 'Next slide'
                    button.appendChild(icon)
                    button.appendChild(label)

                    expect(rageClickThreeTimes(button)).not.toContain('$rageclick')
                })

                it('rapid clicks on a labelled icon inside an unlabelled button do not capture $rageclick', () => {
                    const button = document.createElement('button')
                    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
                    icon.setAttribute('aria-label', 'Next slide')
                    button.appendChild(icon)

                    expect(rageClickThreeTimes(icon, button)).not.toContain('$rageclick')
                })

                // getSafeText joins text nodes with no space, see https://github.com/PostHog/posthog-js/issues/5211
                it.fails('rapid clicks on a button whose label is split by an inline icon do not capture $rageclick', () => {
                    const button = document.createElement('button')
                    button.appendChild(document.createTextNode('Next '))
                    button.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'))
                    button.appendChild(document.createTextNode(' page'))

                    expect(rageClickThreeTimes(button)).not.toContain('$rageclick')
                })

                // getSafeText joins text nodes with no space, see https://github.com/PostHog/posthog-js/issues/5211
                it.fails('rapid clicks on a button whose child span label is split by an inline icon do not capture $rageclick', () => {
                    const button = document.createElement('button')
                    const label = document.createElement('span')
                    label.appendChild(document.createTextNode('Next '))
                    label.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'))
                    label.appendChild(document.createTextNode(' page'))
                    button.appendChild(label)

                    expect(rageClickThreeTimes(button)).not.toContain('$rageclick')
                })

                it('rapid clicks on a button whose split label only contains a keyword as a substring still capture $rageclick', () => {
                    const button = document.createElement('button')
                    button.appendChild(document.createTextNode('Preview '))
                    button.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'))
                    button.appendChild(document.createTextNode(' mode'))

                    expect(rageClickThreeTimes(button)).toContain('$rageclick')
                })

                it('rapid clicks on an arrow glyph span inside an icon-only button do not capture $rageclick', () => {
                    const button = document.createElement('button')
                    const glyph = document.createElement('span')
                    glyph.textContent = '→'
                    button.appendChild(glyph)

                    expect(rageClickThreeTimes(glyph, button)).not.toContain('$rageclick')
                })

                it('rapid clicks on a button inside a labelled region still capture $rageclick', () => {
                    const region = document.createElement('div')
                    region.setAttribute('aria-label', 'Next featured items')
                    const button = document.createElement('button')
                    button.textContent = 'Buy now'
                    region.appendChild(button)

                    expect(rageClickThreeTimes(button, region)).toContain('$rageclick')
                })

                it('rapid clicks on an arrow glyph beside link text still capture $rageclick, whichever descendant is clicked', () => {
                    const link = document.createElement('a')
                    link.appendChild(document.createTextNode('Get started '))
                    const glyph = document.createElement('span')
                    glyph.textContent = '→'
                    link.appendChild(glyph)

                    expect(rageClickThreeTimes(glyph, link)).toContain('$rageclick')
                    expect(rageClickThreeTimes(link)).toContain('$rageclick')
                })

                describe('control label reflects the control regardless of which descendant was clicked', () => {
                    it('rapid clicks on a link with a glyph beside bold text still capture $rageclick, whichever descendant is clicked', () => {
                        const link = document.createElement('a')
                        link.setAttribute('href', '#')
                        const strong = document.createElement('strong')
                        strong.textContent = 'Get started'
                        const glyph = document.createElement('span')
                        glyph.textContent = '→'
                        link.appendChild(strong)
                        link.appendChild(glyph)

                        expect(rageClickThreeTimes(glyph, link)).toContain('$rageclick')
                        expect(rageClickThreeTimes(strong, link)).toContain('$rageclick')
                    })

                    it('rapid clicks on a button whose only content is a glyph span do not capture $rageclick, whichever descendant is clicked', () => {
                        const button = document.createElement('button')
                        const glyph = document.createElement('span')
                        glyph.textContent = '→'
                        button.appendChild(glyph)

                        expect(rageClickThreeTimes(glyph, button)).not.toContain('$rageclick')
                        expect(rageClickThreeTimes(button)).not.toContain('$rageclick')
                    })

                    it('rapid clicks on a button whose only label is an svg aria-label do not capture $rageclick, whichever descendant is clicked', () => {
                        const button = document.createElement('button')
                        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
                        svg.setAttribute('aria-label', 'Next')
                        button.appendChild(svg)

                        expect(rageClickThreeTimes(svg, button)).not.toContain('$rageclick')
                        expect(rageClickThreeTimes(button)).not.toContain('$rageclick')
                    })

                    it('rapid clicks on a button still capture $rageclick when the only matching keyword text sits inside a sensitive descendant', () => {
                        const button = document.createElement('button')
                        const sensitive = document.createElement('span')
                        sensitive.className = 'ph-sensitive'
                        const nested = document.createElement('em')
                        nested.textContent = 'Next'
                        sensitive.appendChild(nested)
                        button.appendChild(sensitive)
                        button.appendChild(document.createTextNode('Pay'))

                        expect(rageClickThreeTimes(nested, button)).toContain('$rageclick')
                        expect(rageClickThreeTimes(button)).toContain('$rageclick')
                    })
                })

                it('rapid clicks on a decorative icon aria-label inside a text link still capture $rageclick', () => {
                    const link = document.createElement('a')
                    link.appendChild(document.createTextNode('Get started '))
                    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
                    icon.setAttribute('aria-label', 'next arrow icon')
                    link.appendChild(icon)

                    expect(rageClickThreeTimes(icon, link)).toContain('$rageclick')
                })

                it('rapid clicks on an icon inside a button whose own aria-label does not match still capture $rageclick', () => {
                    const button = document.createElement('button')
                    button.setAttribute('aria-label', 'Buy now')
                    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
                    icon.setAttribute('aria-label', 'next')
                    button.appendChild(icon)

                    expect(rageClickThreeTimes(icon, button)).toContain('$rageclick')
                })

                it('rapid clicks on a div inside a button labelled "Next slide" do not capture $rageclick', () => {
                    const button = document.createElement('button')
                    const div = document.createElement('div')
                    div.textContent = 'Next slide'
                    button.appendChild(div)

                    expect(rageClickThreeTimes(div, button)).not.toContain('$rageclick')
                })

                it('rapid clicks on a strong tag inside an anchor labelled "Next" do not capture $rageclick', () => {
                    const link = document.createElement('a')
                    const strong = document.createElement('strong')
                    strong.textContent = 'Next'
                    link.appendChild(strong)

                    expect(rageClickThreeTimes(strong, link)).not.toContain('$rageclick')
                })

                it('rapid clicks on a span under a div inside a button labelled "Next" do not capture $rageclick', () => {
                    const button = document.createElement('button')
                    const wrapper = document.createElement('div')
                    const label = document.createElement('span')
                    label.textContent = 'Next'
                    wrapper.appendChild(label)
                    button.appendChild(wrapper)
                    expect(rageClickThreeTimes(label, button)).not.toContain('$rageclick')
                })

                it.each(['Add to cart', 'Submit', 'a → b', 'Preview'])(
                    'rapid clicks on a "%s" button still capture $rageclick',
                    (text) => {
                        expect(rageClickThreeTimes(buttonWithText(text))).toContain('$rageclick')
                    }
                )

                it('rapid clicks on an icon inside a cursor:pointer div labelled "Next slide" do not capture $rageclick', () => {
                    // cursor inherits in a real browser, so the icon computes pointer too
                    const div = document.createElement('div')
                    div.style.cursor = 'pointer'
                    div.setAttribute('aria-label', 'Next slide')
                    const icon = document.createElement('i')
                    icon.style.cursor = 'pointer'
                    div.appendChild(icon)

                    expect(rageClickThreeTimes(icon, div)).not.toContain('$rageclick')
                })

                it.each(['span', 'p', 'strong'])(
                    "rapid clicks on an unlabelled sibling icon inside a cursor:pointer div read the label from the div's nested %s do not capture $rageclick",
                    (labelTag) => {
                        // the clicked icon carries no label of its own, so the walk continues past it to the div
                        const div = document.createElement('div')
                        div.style.cursor = 'pointer'
                        const label = document.createElement(labelTag)
                        label.textContent = 'Next'
                        const icon = document.createElement('i')
                        icon.style.cursor = 'pointer'
                        div.appendChild(label)
                        div.appendChild(icon)

                        expect(rageClickThreeTimes(icon, div)).not.toContain('$rageclick')
                    }
                )

                it('rapid clicks on a button inside a cursor:pointer labelled region still capture $rageclick (tag control wins)', () => {
                    const region = document.createElement('div')
                    region.style.cursor = 'pointer'
                    region.setAttribute('aria-label', 'Next featured items')
                    const button = document.createElement('button')
                    button.textContent = 'Buy now'
                    region.appendChild(button)

                    expect(rageClickThreeTimes(button, region)).toContain('$rageclick')
                })

                it('rapid clicks on an icon nested under two labelled cursor:pointer wrappers match the nearest label, not the outer card', () => {
                    const card = document.createElement('div')
                    card.style.cursor = 'pointer'
                    card.setAttribute('aria-label', 'Featured deals')
                    const next = document.createElement('div')
                    next.style.cursor = 'pointer'
                    next.setAttribute('aria-label', 'Next slide')
                    const icon = document.createElement('i')
                    icon.style.cursor = 'pointer'
                    next.appendChild(icon)
                    card.appendChild(next)

                    expect(rageClickThreeTimes(icon, card)).not.toContain('$rageclick')
                })

                it('rapid clicks on an icon nested under two labelled cursor:pointer wrappers ignore the outer card label', () => {
                    const card = document.createElement('div')
                    card.style.cursor = 'pointer'
                    card.setAttribute('aria-label', 'Next steps')
                    const buyNow = document.createElement('div')
                    buyNow.style.cursor = 'pointer'
                    buyNow.setAttribute('aria-label', 'Buy now')
                    const icon = document.createElement('i')
                    icon.style.cursor = 'pointer'
                    buyNow.appendChild(icon)
                    card.appendChild(buyNow)

                    expect(rageClickThreeTimes(icon, card)).toContain('$rageclick')
                })
            })

            it('the legacy boolean rageclick: true keeps capturing pager controls', () => {
                config.rageclick = true
                const el = document.createElement('button')
                el.textContent = 'Previous page'

                expect(rageClickThreeTimes(el)).toContain('$rageclick')
            })

            describe('when content_ignorelist is a custom array', () => {
                beforeEach(() => {
                    config.rageclick = { content_ignorelist: ['load'] }
                })

                it('a custom keyword that is not a shipped default still matches as a substring', () => {
                    const el = document.createElement('button')
                    el.textContent = 'Download'

                    expect(rageClickThreeTimes(el)).not.toContain('$rageclick')
                })

                it('a shipped default keyword no longer matches as a substring in a custom array', () => {
                    config.rageclick = { content_ignorelist: ['prev'] }
                    const el = document.createElement('button')
                    el.textContent = 'Preview'

                    expect(rageClickThreeTimes(el)).toContain('$rageclick')
                })

                it.each(['constructor', '__proto__'])(
                    'a custom "%s" keyword suppresses a matching label',
                    (keyword) => {
                        config.rageclick = { content_ignorelist: [keyword] }

                        expect(rageClickThreeTimes(buttonWithText(keyword))).not.toContain('$rageclick')
                    }
                )

                it.each(['constructor', '__proto__'])(
                    'a custom "%s" keyword keeps every click and the rageclick on a non-matching label',
                    (keyword) => {
                        config.rageclick = { content_ignorelist: [keyword] }

                        const captured = rageClickThreeTimes(buttonWithText('Buy now'))
                        expect(captured).toContain('$rageclick')
                        expect(captured.filter((event) => event === '$autocapture')).toHaveLength(3)
                    }
                )
            })

            describe('when a custom array copies the defaults and adds to them', () => {
                beforeEach(() => {
                    config.rageclick = {
                        content_ignorelist: [...DEFAULT_CONTENT_IGNORELIST_WITH_STEPPERS, 'load more'],
                    }
                })

                it.each(['next', '→', 'load more'])(
                    'rapid clicks on a "%s" button do not capture $rageclick',
                    (text) => {
                        expect(rageClickThreeTimes(buttonWithText(text))).not.toContain('$rageclick')
                    }
                )

                it('rapid clicks on a "Preview" button still capture $rageclick', () => {
                    expect(rageClickThreeTimes(buttonWithText('Preview'))).toContain('$rageclick')
                })

                it('a list past the cap still disables content filtering', () => {
                    const pastTheCap = Array.from(
                        { length: DEFAULT_CONTENT_IGNORELIST_WITH_STEPPERS.length + 11 },
                        (_, index) => `keyword-${index}`
                    )
                    config.rageclick = { content_ignorelist: [...pastTheCap, 'next'] }

                    expect(rageClickThreeTimes(buttonWithText('next'))).toContain('$rageclick')
                })
            })

            it.each([true, { content_ignorelist: true }] as AutocaptureConfig['rageclick'][])(
                'does not suppress text-entry or stepper rageclicks when rageclick config is %s',
                (rageclickConfig) => {
                    config.rageclick = rageclickConfig

                    expect(rageClickThreeTimes(document.createElement('textarea'))).toContain('$rageclick')

                    const stepper = document.createElement('button')
                    stepper.textContent = '+'
                    expect(rageClickThreeTimes(stepper)).toContain('$rageclick')
                }
            )
        })

        describe('clipboard autocapture', () => {
            let elTarget: HTMLDivElement

            beforeEach(() => {
                elTarget = document.createElement('div')
                elTarget.innerText = 'test'
                const elParent = document.createElement('div')
                elParent.appendChild(elTarget)
            })

            it('should capture copy', () => {
                const fakeEvent = makeCopyEvent({
                    target: elTarget,
                })

                setWindowTextSelection('copy this test')

                autocapture['_captureEvent'](fakeEvent, '$copy_autocapture')

                expect(client.capturedEvents).toHaveLength(1)
                const mockCall = client.capturedEvents[0]
                expect(mockCall.event).toEqual('$copy_autocapture')
                expect(mockCall.properties).toHaveProperty('$selected_content', 'copy this test')
                expect(mockCall.properties).toHaveProperty('$clipboard_text_length', 14)
                expect(mockCall.properties).toHaveProperty('$copy_type', 'copy')
            })

            it('should capture cut', () => {
                const fakeEvent = makeCutEvent({
                    target: elTarget,
                })

                setWindowTextSelection('cut this test')

                autocapture['_captureEvent'](fakeEvent, '$copy_autocapture')

                const captured = client.capturedEvents
                expect(captured.length).toBe(1)
                expect(captured[0].event).toEqual('$copy_autocapture')
                expect(captured[0].properties).toHaveProperty('$selected_content', 'cut this test')
                expect(captured[0].properties).toHaveProperty('$clipboard_text_length', 13)
                expect(captured[0].properties).toHaveProperty('$copy_type', 'cut')
            })

            it('captures paste without reading pasted text', () => {
                autocapture.dispose()
                config.capture_copied_text = true
                config.dom_event_allowlist = ['click']
                autocapture = new Autocapture({ refresh: (target) => Object.assign(target, config) })
                autocapture.setup(client)

                try {
                    document.body.appendChild(elTarget)
                    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true })
                    const getData = vi.fn().mockReturnValue('paste this test')
                    Object.defineProperty(pasteEvent, 'clipboardData', { value: { getData } })

                    elTarget.dispatchEvent(pasteEvent)

                    expect(getData).not.toHaveBeenCalled()
                    expect(client.capturedEvents).toHaveLength(1)
                    const captured = client.capturedEvents[0]
                    expect(captured.event).toEqual('$copy_autocapture')
                    expect(captured.properties).toHaveProperty('$copy_type', 'paste')
                    expect(captured.properties).not.toHaveProperty('$clipboard_text_length')
                    expect(captured.properties).not.toHaveProperty('$selected_content')
                } finally {
                    autocapture.dispose()
                }
            })

            it('captures paste from sensitive fields and ancestors without content', () => {
                autocapture.dispose()
                config.capture_copied_text = true
                autocapture = new Autocapture({ refresh: (target) => Object.assign(target, config) })
                autocapture.setup(client)

                const container = document.createElement('div')
                const passwordInput = document.createElement('input')
                passwordInput.type = 'password'
                const sensitiveParent = document.createElement('div')
                sensitiveParent.className = 'ph-sensitive'
                const sensitiveInput = document.createElement('input')
                sensitiveParent.appendChild(sensitiveInput)
                container.append(passwordInput, sensitiveParent)
                document.body.appendChild(container)

                try {
                    passwordInput.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true }))
                    sensitiveInput.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true }))

                    expect(client.capturedEvents).toHaveLength(2)
                    for (const captured of client.capturedEvents) {
                        expect(captured.event).toEqual('$copy_autocapture')
                        expect(captured.properties).toHaveProperty('$copy_type', 'paste')
                        expect(captured.properties).not.toHaveProperty('$clipboard_text_length')
                        expect(captured.properties).not.toHaveProperty('$selected_content')
                    }
                } finally {
                    container.remove()
                    autocapture.dispose()
                }
            })

            it('ignores empty selection', () => {
                const fakeEvent = makeCopyEvent({
                    target: elTarget,
                })

                setWindowTextSelection('')

                autocapture['_captureEvent'](fakeEvent, '$copy_autocapture')

                const captured = client.capturedEvents
                expect(captured.length).toBe(0)
            })

            it('removes a space-grouped card number from the copied selection', () => {
                setWindowTextSelection('Card 4111 1111 1111 1111 expires soon')

                autocapture['_captureEvent'](makeCopyEvent({ target: elTarget }), '$copy_autocapture')

                expect(client.capturedEvents[0].properties).toHaveProperty('$selected_content', 'Card expires soon')
            })

            it('runs selection through the safe text before capture', () => {
                const fakeEvent = makeCopyEvent({
                    target: elTarget,
                })

                // oh no, a social security number!
                setWindowTextSelection('123-45-6789')

                autocapture['_captureEvent'](fakeEvent, '$copy_autocapture')

                const captured = client.capturedEvents
                expect(captured.length).toBe(0)
            })

            it('walks through the shadow root host on copy from inside a web component', () => {
                const host = document.createElement('some-element')
                document.body.appendChild(host)

                try {
                    const shadowRoot = host.attachShadow({ mode: 'open' })
                    const paragraph = document.createElement('p')
                    paragraph.appendChild(document.createTextNode('some text inside shadow dom'))
                    shadowRoot.appendChild(paragraph)

                    setWindowTextSelection('some text inside shadow dom')

                    const fakeEvent = makeCopyEvent({ target: paragraph })

                    autocapture['_captureEvent'](fakeEvent, '$copy_autocapture')

                    expect(client.capturedEvents).toHaveLength(1)
                    const captured = client.capturedEvents[0]
                    expect(captured.event).toEqual('$copy_autocapture')
                    expect(captured.properties.$elements_chain).toContain('some-element')
                } finally {
                    host.remove()
                }
            })

            it.each([
                {
                    name: 'text node inside a shadow root',
                    buildTarget: () => {
                        const host = document.createElement('some-element')
                        document.body.appendChild(host)
                        const shadowRoot = host.attachShadow({ mode: 'open' })
                        const paragraph = document.createElement('p')
                        const text = document.createTextNode('some text inside shadow dom')
                        paragraph.appendChild(text)
                        shadowRoot.appendChild(paragraph)
                        return { target: text as unknown as EventTarget, cleanup: () => host.remove() }
                    },
                    selectedText: 'some text inside shadow dom',
                },
                {
                    name: 'element inside a plain document fragment',
                    buildTarget: () => {
                        const fragment = document.createDocumentFragment()
                        const paragraph = document.createElement('p')
                        paragraph.innerText = 'detached'
                        fragment.appendChild(paragraph)
                        return { target: paragraph }
                    },
                    selectedText: 'detached',
                },
            ])('does not throw on copy from $name', ({ buildTarget, selectedText }) => {
                const { target, cleanup } = buildTarget()

                try {
                    setWindowTextSelection(selectedText)
                    const fakeEvent = makeCopyEvent({ target })
                    expect(() => autocapture['_captureEvent'](fakeEvent, '$copy_autocapture')).not.toThrow()
                } finally {
                    cleanup?.()
                }
            })

            it('does not throw on click whose target ancestor chain includes a plain document fragment', () => {
                const fragment = document.createDocumentFragment()
                const button = document.createElement('button')
                button.innerText = 'detached button'
                fragment.appendChild(button)

                const fakeEvent = makeMouseEvent({ target: button })

                expect(() => autocapture['_captureEvent'](fakeEvent)).not.toThrow()
            })

            describe.each(['ph-no-capture', 'ph-sensitive'])('selection touching a %s element', (maskClass) => {
                let text: Record<'public' | 'masked' | 'trailing', Text>
                let target: HTMLParagraphElement

                beforeEach(() => {
                    document.body.innerHTML = `<p id="public">public text</p><div class="${maskClass}"><span id="masked">secret value</span></div><p id="trailing">more public</p>`
                    target = document.getElementById('public') as HTMLParagraphElement
                    const textOf = (id: string) => document.getElementById(id)!.firstChild as Text
                    text = { public: textOf('public'), masked: textOf('masked'), trailing: textOf('trailing') }
                })

                function rangeOver(start: Text, end: Text): Range {
                    const range = document.createRange()
                    range.setStart(start, 0)
                    range.setEnd(end, end.length)
                    return range
                }

                function copySelection(start: Text, end: Text, makeEvent = makeCopyEvent): void {
                    const selection = window.getSelection()!
                    selection.removeAllRanges()
                    selection.addRange(rangeOver(start, end))
                    autocapture['_captureEvent'](makeEvent({ target }), '$copy_autocapture')
                }

                function copyStubbedSelection(
                    ranges: Range[],
                    selectedText: string,
                    eventTarget: Element = target
                ): void {
                    vi.spyOn(window, 'getSelection').mockReturnValue({
                        rangeCount: ranges.length,
                        getRangeAt: (i: number) => ranges[i],
                        toString: () => selectedText,
                    } as unknown as Selection)
                    autocapture['_captureEvent'](makeCopyEvent({ target: eventTarget }), '$copy_autocapture')
                }

                it.each([
                    ['starts outside and ends inside it', 'public', 'masked'],
                    ['starts inside and ends outside it', 'masked', 'trailing'],
                    ['is fully inside it', 'masked', 'masked'],
                    ['contains it', 'public', 'trailing'],
                ] as const)('drops the event when it %s', (_, start, end) => {
                    copySelection(text[start], text[end])

                    expect(client.capturedEvents).toHaveLength(0)
                })

                it('drops a cut event too', () => {
                    copySelection(text.public, text.masked, makeCutEvent)

                    expect(client.capturedEvents).toHaveLength(0)
                })

                it('drops the event when only a later range touches it', () => {
                    copyStubbedSelection(
                        [rangeOver(text.public, text.public), rangeOver(text.masked, text.masked)],
                        'public text secret value'
                    )

                    expect(client.capturedEvents).toHaveLength(0)
                })

                it('drops the event when the target is masked and no range is reported', () => {
                    const input = document.createElement('input')
                    input.className = maskClass
                    document.body.appendChild(input)

                    copyStubbedSelection([], 'secret value', input)

                    expect(client.capturedEvents).toHaveLength(0)
                })

                it('does not rely on Range.intersectsNode, which IE11 lacks', () => {
                    vi.spyOn(Range.prototype, 'intersectsNode').mockImplementation(() => {
                        throw new TypeError('intersectsNode is not a function')
                    })

                    copySelection(text.public, text.trailing)

                    expect(client.capturedEvents).toHaveLength(0)
                })

                describe('across shadow DOM', () => {
                    function addHost(shadowHtml: string, lightHtml = ''): HTMLElement {
                        const host = document.createElement('div')
                        host.innerHTML = lightHtml
                        host.attachShadow({ mode: 'open' }).innerHTML = shadowHtml
                        document.body.insertBefore(host, document.getElementById('trailing'))
                        return host
                    }

                    it.each([
                        [
                            'a light DOM element slotted into it',
                            `<div class="${maskClass}"><slot></slot></div>`,
                            '<span>slotted secret</span>',
                        ],
                        [
                            'light DOM text slotted into it',
                            `<div class="${maskClass}"><slot></slot></div>`,
                            'slotted secret',
                        ],
                        ['it inside a shadow root', `<span class="${maskClass}">shadow secret</span>`, ''],
                    ])('drops the event when the selection covers %s', (_, shadowHtml, lightHtml) => {
                        document.getElementById('masked')!.parentElement!.className = ''
                        addHost(shadowHtml, lightHtml)

                        copySelection(text.public, text.trailing)

                        expect(client.capturedEvents).toHaveLength(0)
                    })

                    it('captures a selection across an unmasked shadow host', () => {
                        document.getElementById('masked')!.parentElement!.className = ''
                        addHost('<span>shadow text</span>')

                        copySelection(text.public, text.trailing)

                        expect(client.capturedEvents).toHaveLength(1)
                    })
                })

                describe('when the browser reports a collapsed range before the selected text', () => {
                    function copyCollapsedBefore(holder: Element, selectedText: string): void {
                        const range = document.createRange()
                        range.setStartBefore(holder)
                        range.collapse(true)
                        copyStubbedSelection([range], selectedText)
                    }

                    it('drops the event for a shadow host holding masked text', () => {
                        const host = document.createElement('div')
                        host.attachShadow({
                            mode: 'open',
                        }).innerHTML = `<span>shadow text</span><span class="${maskClass}">shadow secret</span>`
                        document.body.appendChild(host)

                        copyCollapsedBefore(host, 'shadow text shadow secret')

                        expect(client.capturedEvents).toHaveLength(0)
                    })

                    it('drops the event for a shadow host slotting a masked light DOM descendant', () => {
                        const host = document.createElement('div')
                        host.innerHTML = `<div><span class="${maskClass}">slotted secret</span></div>`
                        host.attachShadow({ mode: 'open' }).innerHTML = '<span>shadow text</span><slot></slot>'
                        document.body.appendChild(host)

                        copyCollapsedBefore(host, 'shadow text slotted secret')

                        expect(client.capturedEvents).toHaveLength(0)
                    })

                    it('scans each slotted subtree once across nested shadow hosts', () => {
                        const leaf = document.createElement('span')
                        leaf.textContent = 'nested text'
                        let host: HTMLElement = leaf
                        for (let depth = 0; depth < 14; depth++) {
                            const outer = document.createElement('div')
                            outer.appendChild(host)
                            outer.attachShadow({ mode: 'open' }).innerHTML = '<slot></slot>'
                            host = outer
                        }
                        document.body.appendChild(host)
                        const assignedNodes = vi.spyOn(HTMLSlotElement.prototype, 'assignedNodes')

                        copyCollapsedBefore(host, 'nested text')

                        expect(client.capturedEvents).toHaveLength(1)
                        expect(assignedNodes).toHaveBeenCalledTimes(14)
                    })

                    it('captures an unmasked input next to a masked sibling', () => {
                        const input = document.createElement('input')
                        document.getElementById('masked')!.parentElement!.after(input)

                        copyCollapsedBefore(input, 'typed value')

                        expect(client.capturedEvents).toHaveLength(1)
                        expect(client.capturedEvents[0].properties).toMatchObject({ $selected_content: 'typed value' })
                    })

                    it('captures an unmasked input that ends its container before a masked sibling', () => {
                        const container = document.createElement('div')
                        const input = document.createElement('input')
                        container.appendChild(input)
                        document.getElementById('masked')!.parentElement!.before(container)
                        const range = document.createRange()
                        range.setStartAfter(input)
                        range.collapse(true)

                        copyStubbedSelection([range], 'typed value')

                        expect(client.capturedEvents).toHaveLength(1)
                    })
                })

                it('captures a selection outside it', () => {
                    copySelection(text.public, text.public)

                    expect(client.capturedEvents).toHaveLength(1)
                    expect(client.capturedEvents[0].properties).toMatchObject({
                        $selected_content: 'public text',
                        $clipboard_text_length: 11,
                    })
                })
            })

            describe.each([
                ['the default .ph-no-autocapture class', 'class="ph-no-autocapture"', undefined],
                ['the default [data-ph-no-autocapture] attribute', 'data-ph-no-autocapture', undefined],
                ['a custom css_selector_ignorelist entry', 'data-sensitive', ['[data-sensitive]']],
            ])('selection touching an element ignored by %s', (_, ignoredAttribute, ignorelist) => {
                let target: HTMLParagraphElement

                beforeEach(() => {
                    config.css_selector_ignorelist = ignorelist
                    document.body.innerHTML = `<p id="public">public text</p><div ${ignoredAttribute}><span id="ignored">secret value</span></div><p id="trailing">more public</p>`
                    target = document.getElementById('public') as HTMLParagraphElement
                })

                function copySelection(startId: string, endId: string, makeEvent = makeCopyEvent): void {
                    const start = document.getElementById(startId)!.firstChild as Text
                    const end = document.getElementById(endId)!.firstChild as Text
                    const range = document.createRange()
                    range.setStart(start, 0)
                    range.setEnd(end, end.length)
                    const selection = window.getSelection()!
                    selection.removeAllRanges()
                    selection.addRange(range)
                    autocapture['_captureEvent'](makeEvent({ target }), '$copy_autocapture')
                }

                it.each([
                    ['starts outside and ends inside it', 'public', 'ignored'],
                    ['contains it', 'public', 'trailing'],
                ])('drops the event when it %s', (_, start, end) => {
                    copySelection(start, end)

                    expect(client.capturedEvents).toHaveLength(0)
                })

                it('drops a cut event too', () => {
                    copySelection('public', 'ignored', makeCutEvent)

                    expect(client.capturedEvents).toHaveLength(0)
                })

                it('drops the event when it crosses a shadow root holding the ignored element', () => {
                    const host = document.createElement('div')
                    host.attachShadow({
                        mode: 'open',
                    }).innerHTML = `<div ${ignoredAttribute}><span>shadow secret</span></div>`
                    document.getElementById('ignored')!.parentElement!.replaceWith(host)

                    copySelection('public', 'trailing')

                    expect(client.capturedEvents).toHaveLength(0)
                })

                it('captures a selection outside it', () => {
                    copySelection('public', 'public')

                    expect(client.capturedEvents).toHaveLength(1)
                    expect(client.capturedEvents[0].properties).toMatchObject({ $selected_content: 'public text' })
                })
            })

            it('uses a custom css_selector_ignorelist in place of the defaults, like the copy target check', () => {
                config.css_selector_ignorelist = ['[data-sensitive]']
                document.body.innerHTML = `<p id="public">public text</p><div class="ph-no-autocapture"><span id="other">other text</span></div>`
                const start = document.getElementById('public')!.firstChild as Text
                const end = document.getElementById('other')!.firstChild as Text
                const range = document.createRange()
                range.setStart(start, 0)
                range.setEnd(end, end.length)
                window.getSelection()!.removeAllRanges()
                window.getSelection()!.addRange(range)

                autocapture['_captureEvent'](
                    makeCopyEvent({ target: document.getElementById('public')! }),
                    '$copy_autocapture'
                )

                expect(client.capturedEvents).toHaveLength(1)
            })

            it('ignores an invalid css_selector_ignorelist entry instead of throwing', () => {
                config.css_selector_ignorelist = ['[']
                document.body.innerHTML = `<p id="public">public text</p><p id="trailing">more public</p>`
                const range = document.createRange()
                range.selectNodeContents(document.body)
                window.getSelection()!.removeAllRanges()
                window.getSelection()!.addRange(range)

                autocapture['_captureEvent'](
                    makeCopyEvent({ target: document.getElementById('public')! }),
                    '$copy_autocapture'
                )

                expect(client.capturedEvents).toHaveLength(1)
            })
        })

        it('should capture augment properties', () => {
            const elTarget = document.createElement('img')
            elTarget.setAttribute('data-ph-capture-attribute-target-augment', 'the target')
            const elParent = document.createElement('span')
            elParent.setAttribute('data-ph-capture-attribute-parent-augment', 'the parent')
            elParent.appendChild(elTarget)
            const elGrandparent = document.createElement('a')
            elGrandparent.setAttribute('href', 'https://test.com')
            elGrandparent.appendChild(elParent)
            const fakeEvent = makeMouseEvent({
                target: elTarget,
                clientX: 5,
                clientY: 5,
            })
            Object.setPrototypeOf(fakeEvent, MouseEvent.prototype)
            autocapture['_captureEvent'](fakeEvent)

            const captureProperties = client.capturedEvents[0].properties
            expect(captureProperties).toHaveProperty('target-augment', 'the target')
            expect(captureProperties).toHaveProperty('parent-augment', 'the parent')
        })

        it('should not capture events when config returns false, when an element matching any of the event selectors is clicked', () => {
            config.enabled = false
            autocapture.onRemoteConfig({ ok: true, config: { autocapture_opt_out: false } })

            const eventElement1 = document.createElement('div')
            const eventElement2 = document.createElement('div')
            const propertyElement = document.createElement('div')
            eventElement1.className = 'event-element-1'
            eventElement1.style.cursor = 'pointer'
            eventElement2.className = 'event-element-2'
            eventElement2.style.cursor = 'pointer'
            propertyElement.className = 'property-element'
            propertyElement.textContent = 'my property value'
            document.body.appendChild(eventElement1)
            document.body.appendChild(eventElement2)
            document.body.appendChild(propertyElement)

            expect(client.capturedEvents).toHaveLength(0)
            simulateClick(eventElement1)
            simulateClick(eventElement2)
            expect(client.capturedEvents).toHaveLength(0)
        })

        it('should not capture events when config returns true but server setting is disabled', () => {
            autocapture.onRemoteConfig({
                ok: true,
                config: {
                    autocapture_opt_out: true,
                },
            })

            const eventElement = document.createElement('a')
            document.body.appendChild(eventElement)

            expect(client.capturedEvents).toHaveLength(0)
            simulateClick(eventElement)
            expect(client.capturedEvents).toHaveLength(0)
        })

        it('includes necessary metadata as properties when capturing an event', () => {
            const elTarget = document.createElement('a')
            elTarget.setAttribute('href', 'https://test.com')
            const elParent = document.createElement('span')
            elParent.appendChild(elTarget)
            const elGrandparent = document.createElement('div')
            elGrandparent.appendChild(elParent)
            const elGreatGrandparent = document.createElement('table')
            elGreatGrandparent.appendChild(elGrandparent)
            document.body.appendChild(elGreatGrandparent)
            const e = makeMouseEvent({
                target: elTarget,
            })
            autocapture['_captureEvent'](e)
            expect(client.capturedEvents).toHaveLength(1)
            const captured = client.capturedEvents[0]
            const event = captured.event
            const props = captured.properties
            expect(event).toBe('$autocapture')
            expect(props['$event_type']).toBe('click')
            expect(props['$elements'][0]).toHaveProperty('attr__href', 'https://test.com')
            expect(props['$elements'][1]).toHaveProperty('tag_name', 'span')
            expect(props['$elements'][2]).toHaveProperty('tag_name', 'div')
            expect(props['$elements'][props['$elements'].length - 1]).toHaveProperty('tag_name', 'body')
            expect(props['$external_click_url']).toEqual('https://test.com')
        })

        describe.each([false, true])('attribute masking with elementsChainAsString=%s', (elementsChainAsString) => {
            it.each(['none', 'href', 'class', 'all', 'title'])(
                'respects %s masking on anchors and their descendants',
                (mask) => {
                    const anchor = document.createElement('a')
                    const href = 'https://test.com/private-link#fragment'
                    anchor.setAttribute('href', href)
                    anchor.className = 'private-class'
                    anchor.innerHTML = '<span>Public text</span>'
                    document.body.appendChild(anchor)

                    for (const target of [anchor, anchor.firstElementChild!]) {
                        const { props } = autocapturePropertiesForElement(target, {
                            e: makeMouseEvent({ target }),
                            maskAllElementAttributes: mask === 'all',
                            maskAllText: false,
                            elementAttributeIgnoreList: mask === 'none' || mask === 'all' ? [] : [mask],
                            elementsChainAsString,
                            disableCaptureUrlHashes: false,
                        })
                        const maskHref = mask === 'href' || mask === 'all'
                        const maskClass = mask === 'class' || mask === 'all'
                        expect(props.$el_text).toBe('Public text')
                        expect(props.$external_click_url).toBe(maskHref ? undefined : href)
                        expect(props.$elements_chain.includes('private-link')).toBe(!maskHref)
                        expect(props.$elements_chain.includes('private-class')).toBe(!maskClass)
                        if (elementsChainAsString) {
                            expect(props.$elements).toBeUndefined()
                        } else {
                            expect(props.$elements[0].attr__href).toBe(maskHref ? undefined : href)
                            const anchorProps = props.$elements.find((element: any) => element.tag_name === 'a')
                            expect(anchorProps.classes).toEqual(maskClass ? undefined : ['private-class'])
                            expect(anchorProps.attr__class).toBe(maskClass ? undefined : 'private-class')
                        }
                    }
                }
            )
        })

        it('truncate any element property value to 1024 bytes', () => {
            const elTarget = document.createElement('a')
            elTarget.setAttribute('href', 'https://test.com')
            const longString = 'prop'.repeat(400)
            elTarget.dataset.props = longString
            const elParent = document.createElement('span')
            elParent.appendChild(elTarget)
            const elGrandparent = document.createElement('div')
            elGrandparent.appendChild(elParent)
            const elGreatGrandparent = document.createElement('table')
            elGreatGrandparent.appendChild(elGrandparent)
            document.body.appendChild(elGreatGrandparent)
            const e = makeMouseEvent({
                target: elTarget,
            })
            autocapture['_captureEvent'](e)
            expect(client.capturedEvents).toHaveLength(1)
            const captured = client.capturedEvents[0]
            const props = captured.properties
            expect(longString).toBe('prop'.repeat(400))
            expect(props['$elements'][0]).toHaveProperty('attr__data-props', 'prop'.repeat(256) + '...')
        })

        it('assigns element_selector if htmlelement matches known selectors', () => {
            const elTarget = document.createElement('img')
            elTarget.id = 'primary_button'
            const elParent = document.createElement('span')
            elParent.appendChild(elTarget)

            vi.spyOn(document, 'querySelectorAll').mockReturnValue([elTarget] as unknown as NodeListOf<Element>)

            autocapture.setElementSelectors(new Set<string>(['#primary_button']))
            const elGrandparent = document.createElement('a')
            elGrandparent.setAttribute('href', 'https://test.com')
            elGrandparent.appendChild(elParent)
            autocapture['_captureEvent'](
                makeMouseEvent({
                    target: elTarget,
                })
            )

            const props = client.capturedEvents[0].properties
            expect(props['$element_selectors']).toContain('#primary_button')
            expect(props['$elements'][0]).toHaveProperty('attr__href', 'https://test.com')
            expect(props['$external_click_url']).toEqual('https://test.com')
        })

        it('gets the href attribute from parent anchor tags', () => {
            const elTarget = document.createElement('img')
            const elParent = document.createElement('span')
            elParent.appendChild(elTarget)
            const elGrandparent = document.createElement('a')
            elGrandparent.setAttribute('href', 'https://test.com')
            elGrandparent.appendChild(elParent)
            autocapture['_captureEvent'](
                makeMouseEvent({
                    target: elTarget,
                })
            )
            const props = client.capturedEvents[0].properties
            expect(props['$elements'][0]).toHaveProperty('attr__href', 'https://test.com')
            expect(props['$external_click_url']).toEqual('https://test.com')
        })

        it('does not include $click_external_href for same site', () => {
            jsdom.reconfigure({ url: 'https://www.example.com/location' })
            const elTarget = document.createElement('img')
            const elParent = document.createElement('span')
            elParent.appendChild(elTarget)
            const elGrandparent = document.createElement('a')
            elGrandparent.setAttribute('href', 'https://www.example.com/link')
            elGrandparent.appendChild(elParent)
            autocapture['_captureEvent'](
                makeMouseEvent({
                    target: elTarget,
                })
            )
            const props = client.capturedEvents[0].properties
            expect(props['$elements'][0]).toHaveProperty('attr__href', 'https://www.example.com/link')
            expect(props['$external_click_url']).toBeUndefined()
        })

        it('does not capture href attribute values from password elements', () => {
            const elTarget = document.createElement('span')
            const elParent = document.createElement('span')
            elParent.appendChild(elTarget)
            const elGrandparent = document.createElement('input')
            elGrandparent.appendChild(elParent)
            elGrandparent.setAttribute('type', 'password')
            autocapture['_captureEvent'](
                makeMouseEvent({
                    target: elTarget,
                })
            )
            expect(client.capturedEvents[0].properties).not.toHaveProperty('attr__href')
        })

        it('does not capture href attribute values from hidden elements', () => {
            const elTarget = document.createElement('span')
            const elParent = document.createElement('span')
            elParent.appendChild(elTarget)
            const elGrandparent = document.createElement('a')
            elGrandparent.appendChild(elParent)
            elGrandparent.setAttribute('type', 'hidden')
            autocapture['_captureEvent'](
                makeMouseEvent({
                    target: elTarget,
                })
            )
            expect(client.capturedEvents[0].properties['$elements'][0]).not.toHaveProperty('attr__href')
        })

        it('does not capture href attribute values that look like credit card numbers', () => {
            const elTarget = document.createElement('span')
            const elParent = document.createElement('span')
            elParent.appendChild(elTarget)
            const elGrandparent = document.createElement('a')
            elGrandparent.appendChild(elParent)
            elGrandparent.setAttribute('href', '4111111111111111')
            autocapture['_captureEvent'](
                makeMouseEvent({
                    target: elTarget,
                })
            )
            expect(client.capturedEvents[0].properties['$elements'][0]).not.toHaveProperty('attr__href')
        })

        it.each(['button', 'div'])('does not capture a space-grouped card number from a %s', (tag) => {
            const elTarget = document.createElement(tag)
            elTarget.textContent = 'Pay with 4111 1111 1111 1111'
            elTarget.setAttribute('title', 'Card 4111 1111 1111 1111')
            elTarget.style.cursor = 'pointer'
            document.body.appendChild(elTarget)
            autocapture['_captureEvent'](makeMouseEvent({ target: elTarget }))

            const props = client.capturedEvents[0].properties
            expect(props.$el_text).toBe('Pay with')
            expect(JSON.stringify(props)).not.toContain('1111')
        })

        it('does not capture href attribute values that look like social-security numbers', () => {
            const elTarget = document.createElement('span')
            const elParent = document.createElement('span')
            elParent.appendChild(elTarget)
            const elGrandparent = document.createElement('a')
            elGrandparent.appendChild(elParent)
            elGrandparent.setAttribute('href', '123-58-1321')
            autocapture['_captureEvent'](
                makeMouseEvent({
                    target: elTarget,
                })
            )
            expect(client.capturedEvents[0].properties['$elements'][0]).not.toHaveProperty('attr__href')
        })

        it('correctly identifies and formats text content', () => {
            document.body.innerHTML = `
      <div>
        <button id='span1'>Some text</button>
        <div>
          <div>
            <div>
              <img src='' id='img1' alt=""/>
              <button>
                <img src='' id='img2' alt=""/>
              </button>
            </div>
          </div>
        </div>
      </div>
      <button id='span2'>
        Some super duper really long
        Text with new lines that we'll strip out
        and also we will want to make this text
        shorter since it's not likely people really care
        about text content that's super long and it
        also takes up more space and bandwidth.
        Some super duper really long
        Text with new lines that we'll strip out
        and also we will want to make this text
        shorter since it's not likely people really care
        about text content that's super long and it
        also takes up more space and bandwidth.
      </button>

      `
            const span1 = document.getElementById('span1')
            const span2 = document.getElementById('span2')
            const img2 = document.getElementById('img2')

            const e1 = makeMouseEvent({
                target: span2,
            })
            client.capturedEvents.length = 0
            autocapture['_captureEvent'](e1)

            const props1 = client.capturedEvents[0].properties
            const text1 =
                "Some super duper really long Text with new lines that we'll strip out and also we will want to make this text shorter since it's not likely people really care about text content that's super long and it also takes up more space and bandwidth. Some super d"
            expect(props1['$elements'][0]).toHaveProperty('$el_text', text1)
            expect(props1['$el_text']).toEqual(text1)

            const e2 = makeMouseEvent({
                target: span1,
            })
            client.capturedEvents.length = 0
            autocapture['_captureEvent'](e2)
            const props2 = client.capturedEvents[0].properties
            expect(props2['$elements'][0]).toHaveProperty('$el_text', 'Some text')
            expect(props2['$el_text']).toEqual('Some text')

            const e3 = makeMouseEvent({
                target: img2,
            })
            client.capturedEvents.length = 0
            autocapture['_captureEvent'](e3)
            const props3 = client.capturedEvents[0].properties
            expect(props3['$elements'][0]).toHaveProperty('$el_text', '')
            expect(props3).not.toHaveProperty('$el_text')
        })

        it('does not capture sensitive text content', () => {
            // ^ valid credit card and social security numbers
            document.body.innerHTML = `
      <div>
        <button id='button1'> Why 123-58-1321 hello there</button>
      </div>
      <button id='button2'>
        4111111111111111
        Why hello there
      </button>
      <button id='button3'>
        Why hello there
        5105-1051-0510-5100
      </button>
      `
            const button1 = document.getElementById('button1')
            const button2 = document.getElementById('button2')
            const button3 = document.getElementById('button3')

            const e1 = makeMouseEvent({
                target: button1,
            })
            autocapture['_captureEvent'](e1)
            const props1 = client.capturedEvents[0].properties
            expect(props1['$elements'][0]).toHaveProperty('$el_text')
            expect(props1['$elements'][0]['$el_text']).toMatch(/Why\s+hello\s+there/)

            const e2 = makeMouseEvent({
                target: button2,
            })
            autocapture['_captureEvent'](e2)
            const props2 = client.capturedEvents[1].properties
            expect(props2['$elements'][0]).toHaveProperty('$el_text')
            expect(props2['$elements'][0]['$el_text']).toMatch(/Why\s+hello\s+there/)

            const e3 = makeMouseEvent({
                target: button3,
            })
            autocapture['_captureEvent'](e3)
            const props3 = client.capturedEvents[2].properties
            expect(props3['$elements'][0]).toHaveProperty('$el_text')
            expect(props3['$elements'][0]['$el_text']).toMatch(/Why\s+hello\s+there/)
        })

        it('should capture a submit event with form field props', () => {
            const e = {
                target: document.createElement('form'),
                type: 'submit',
            } as unknown as FormDataEvent
            autocapture['_captureEvent'](e)
            expect(client.capturedEvents).toHaveLength(1)
            const props = client.capturedEvents[0].properties
            expect(props['$event_type']).toBe('submit')
        })

        it('should capture a click event inside a form with form field props', () => {
            const form = document.createElement('form')
            const link = document.createElement('a')
            const input = document.createElement('input')
            input.name = 'test input'
            input.value = 'test val'
            form.appendChild(link)
            form.appendChild(input)
            const e = makeMouseEvent({
                target: link,
            })
            autocapture['_captureEvent'](e)
            expect(client.capturedEvents).toHaveLength(1)
            const props = client.capturedEvents[0].properties
            expect(props['$event_type']).toBe('click')
        })

        it('should capture a click event inside a shadowroot', () => {
            const main_el = document.createElement('some-element')
            const shadowRoot = main_el.attachShadow({ mode: 'open' })
            const button = document.createElement('a')
            button.innerHTML = 'bla'
            shadowRoot.appendChild(button)
            const e = makeMouseEvent({
                target: main_el,
                composedPath: () => [button, main_el],
            })
            autocapture['_captureEvent'](e)
            expect(client.capturedEvents).toHaveLength(1)
            const props = client.capturedEvents[0].properties
            expect(props['$event_type']).toBe('click')
        })

        it('should never capture an element with `ph-no-capture` class', () => {
            const a = document.createElement('a')
            const span = document.createElement('span')
            a.appendChild(span)
            autocapture['_captureEvent'](makeMouseEvent({ target: a }))
            expect(client.capturedEvents).toHaveLength(1)

            autocapture['_captureEvent'](makeMouseEvent({ target: span }))
            expect(client.capturedEvents).toHaveLength(2)

            client.capturedEvents.length = 0
            a.className = 'test1 ph-no-capture test2'
            autocapture['_captureEvent'](makeMouseEvent({ target: a }))
            expect(client.capturedEvents).toHaveLength(0)

            autocapture['_captureEvent'](makeMouseEvent({ target: span }))
            expect(client.capturedEvents).toHaveLength(0)
        })

        it('does not capture any element attributes if maskAllElementAttributes is set', () => {
            const dom = `
      <button id='button1' formmethod='post'>
        Not sensitive
      </button>
      `

            config.maskAllElementAttributes = true

            document.body.innerHTML = dom
            const button1 = document.getElementById('button1')

            const e1 = makeMouseEvent({
                target: button1,
            })
            autocapture['_captureEvent'](e1)

            const props1 = client.capturedEvents[0].properties
            expect('attr__formmethod' in props1['$elements'][0]).toEqual(false)
        })

        it('does not capture any textContent if maskAllText is set', () => {
            const dom = `
        <a id='a1'>
          Dont capture me!
        </a>
        `
            config.maskAllText = true

            document.body.innerHTML = dom
            const a = document.getElementById('a1')
            const e1 = makeMouseEvent({
                target: a,
            })

            autocapture['_captureEvent'](e1)
            const props1 = client.capturedEvents[0].properties

            expect(props1['$elements'][0]).not.toHaveProperty('$el_text')
        })

        it('returns elementsChain instead of elements when set', () => {
            const elTarget = document.createElement('a')
            elTarget.setAttribute('href', 'http://test.com')
            const elParent = document.createElement('span')
            elParent.appendChild(elTarget)

            const e = {
                target: elTarget,
                type: 'click',
            } as unknown as MouseEvent

            autocapture.onRemoteConfig({
                ok: true,
                config: {
                    elementsChainAsString: true,
                },
            })

            autocapture['_captureEvent'](e)
            const props1 = client.capturedEvents[0].properties

            expect(props1['$elements_chain']).toBeDefined()
            expect(props1['$elements']).toBeUndefined()
        })

        it('returns elementsChain correctly with newlines in css', () => {
            const elTarget = document.createElement('a')
            elTarget.setAttribute('href', 'http://test.com')
            elTarget.setAttribute(
                'class',
                '\ftest-class\n test-class2\ttest-class3       test-class4  \r\n test-class5'
            )
            const elParent = document.createElement('span')
            elParent.appendChild(elTarget)

            const e = {
                target: elTarget,
                type: 'click',
            } as unknown as MouseEvent

            autocapture['_elementsChainAsString'] = true
            autocapture['_captureEvent'](e)
            const props1 = client.capturedEvents[0].properties

            expect(props1['$elements_chain']).toBe(
                'a.test-class.test-class2.test-class3.test-class4.test-class5:attr__class="test-class test-class2 test-class3 test-class4 test-class5"attr__href="http://test.com"href="http://test.com"nth-child="1"nth-of-type="1";span:nth-child="1"nth-of-type="1"'
            )
        })

        it('correctly captures text when multiple button children elements', () => {
            const parent = document.createElement('div')
            const button = document.createElement('button')
            const image = document.createElement('img')
            const textOne = document.createElement('span')
            textOne.textContent = 'the button text'
            const textTwo = document.createElement('span')
            textTwo.textContent = `
            with more
            <!-- -->
            info
            `
            parent.appendChild(button)
            button.appendChild(image)
            button.appendChild(textOne)
            button.appendChild(textTwo)

            const e = {
                target: image,
                type: 'click',
            } as unknown as MouseEvent

            autocapture['_captureEvent'](e)

            expect(client.capturedEvents).toHaveLength(1)
            const props = client.capturedEvents[0].properties
            const capturedButton = props['$elements'][1]
            expect(capturedButton['tag_name']).toBe('button')
            expect(capturedButton['$el_text']).toBe('the button text with more <!-- --> info')
        })
    })

    describe('_addDomEventHandlers', () => {
        beforeEach(() => {
            document.title = 'test page'
            config.maskAllElementAttributes = false
            autocapture.onRemoteConfig({ ok: true, config: { autocapture_opt_out: false } })
        })

        it('should capture click events', () => {
            const button = document.createElement('button')
            document.body.appendChild(button)
            simulateClick(button)
            simulateClick(button)
            expect(client.capturedEvents).toHaveLength(2)
            expect(client.capturedEvents[0].event).toBe('$autocapture')
            expect(client.capturedEvents[0].properties['$event_type']).toBe('click')
            expect(client.capturedEvents[1].event).toBe('$autocapture')
            expect(client.capturedEvents[1].properties['$event_type']).toBe('click')
        })
    })

    describe('shouldCaptureDomEvent autocapture config', () => {
        it('only capture urls which match the url regex allowlist', () => {
            const main_el = document.createElement('some-element')
            const button = document.createElement('a')
            button.innerHTML = 'bla'
            main_el.appendChild(button)
            const e = makeMouseEvent({
                target: main_el,
                composedPath: () => [button, main_el],
            })
            const autocapture_config = {
                url_allowlist: ['https://posthog.com/test/*'],
            }

            jsdom.reconfigure({ url: 'https://posthog.com/test/matching' })

            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(true)

            jsdom.reconfigure({ url: 'https://posthog.com/docs/not-matching' })
            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(false)
        })

        it('not capture urls which match the url regex ignorelist', () => {
            const main_el = document.createElement('some-element')
            const button = document.createElement('a')
            button.innerHTML = 'bla'
            main_el.appendChild(button)
            const e = makeMouseEvent({
                target: main_el,
                composedPath: () => [button, main_el],
            })
            const autocapture_config = {
                url_ignorelist: ['https://posthog.com/test/*'],
            }

            jsdom.reconfigure({ url: 'https://posthog.com/test/matching' })

            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(false)

            jsdom.reconfigure({ url: 'https://posthog.com/docs/not-matching' })
            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(true)
        })

        it('an empty url regex allowlist does not match any url', () => {
            const main_el = document.createElement('some-element')
            const button = document.createElement('a')
            button.innerHTML = 'bla'
            main_el.appendChild(button)
            const e = makeMouseEvent({
                target: main_el,
                composedPath: () => [button, main_el],
            })
            const autocapture_config: DomAutocaptureConfig = {
                url_allowlist: [],
            }

            jsdom.reconfigure({ url: 'https://posthog.com/test/captured' })

            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(false)
        })

        it('only capture event types which match the allowlist', () => {
            const main_el = document.createElement('some-element')
            const button = document.createElement('button')
            button.innerHTML = 'bla'
            main_el.appendChild(button)
            const e = makeMouseEvent({
                target: main_el,
                composedPath: () => [button, main_el],
            })
            const autocapture_config: DomAutocaptureConfig = {
                dom_event_allowlist: ['click'],
            }
            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(true)

            const autocapture_config_change: DomAutocaptureConfig = {
                dom_event_allowlist: ['change'],
            }
            expect(shouldCaptureDomEvent(button, e, autocapture_config_change)).toBe(false)
        })

        it('an empty event type allowlist matches no events', () => {
            const main_el = document.createElement('some-element')
            const button = document.createElement('button')
            button.innerHTML = 'bla'
            main_el.appendChild(button)
            const e = makeMouseEvent({
                target: main_el,
                composedPath: () => [button, main_el],
            })
            const autocapture_config = {
                dom_event_allowlist: [],
            }
            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(false)
        })

        it('only capture elements which match the allowlist', () => {
            const main_el = document.createElement('some-element')
            const button = document.createElement('button')
            button.innerHTML = 'bla'
            main_el.appendChild(button)
            const e = makeMouseEvent({
                target: main_el,
                composedPath: () => [button, main_el],
            })
            const autocapture_config: DomAutocaptureConfig = {
                element_allowlist: ['button'],
            }
            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(true)

            const autocapture_config_change: DomAutocaptureConfig = {
                element_allowlist: ['a'],
            }
            expect(shouldCaptureDomEvent(button, e, autocapture_config_change)).toBe(false)
        })

        it('an empty event allowlist means we capture no elements', () => {
            const main_el = document.createElement('some-element')
            const button = document.createElement('button')
            button.innerHTML = 'bla'
            main_el.appendChild(button)
            const e = makeMouseEvent({
                target: main_el,
                composedPath: () => [button, main_el],
            })
            const autocapture_config: DomAutocaptureConfig = {
                element_allowlist: [],
            }
            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(false)
        })

        it('only capture elements which match the css allowlist', () => {
            const main_el = document.createElement('some-element')
            const button = document.createElement('button')
            button.setAttribute('data-track', 'yes')
            button.innerHTML = 'bla'
            main_el.appendChild(button)
            const e = makeMouseEvent({
                target: main_el,
                composedPath: () => [button, main_el],
            })
            const autocapture_config: DomAutocaptureConfig = {
                css_selector_allowlist: ['[data-track="yes"]'],
            }
            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(true)

            const autocapture_config_change = {
                css_selector_allowlist: ['[data-track="no"]'],
            }
            expect(shouldCaptureDomEvent(button, e, autocapture_config_change)).toBe(false)
        })

        it('an empty css selector list captures no elements', () => {
            const main_el = document.createElement('some-element')
            const button = document.createElement('button')
            button.setAttribute('data-track', 'yes')
            button.innerHTML = 'bla'
            main_el.appendChild(button)
            const e = makeMouseEvent({
                target: main_el,
                composedPath: () => [button, main_el],
            })
            const autocapture_config: DomAutocaptureConfig = {
                css_selector_allowlist: [],
            }
            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(false)
        })

        it.each([
            ['.ph-no-autocapture on the target', (button: Element) => (button.className = 'ph-no-autocapture')],
            [
                '[data-ph-no-autocapture] on a parent',
                (_button: Element, parent: Element) => parent.setAttribute('data-ph-no-autocapture', ''),
            ],
        ])('does not capture elements matching the default autocapture ignorelist: %s', (_name, applyIgnore) => {
            const main_el = document.createElement('some-element')
            const button = document.createElement('button')
            button.innerHTML = 'bla'
            main_el.appendChild(button)
            const e = makeMouseEvent({
                target: main_el,
                composedPath: () => [button, main_el],
            })

            applyIgnore(button, main_el)
            expect(shouldCaptureDomEvent(button, e)).toBe(false)
        })

        it('does not capture elements matching a custom css ignorelist', () => {
            const main_el = document.createElement('some-element')
            const button = document.createElement('button')
            button.className = 'custom-no-autocapture'
            button.innerHTML = 'bla'
            main_el.appendChild(button)
            const e = makeMouseEvent({
                target: main_el,
                composedPath: () => [button, main_el],
            })
            const autocapture_config: DomAutocaptureConfig = {
                css_selector_ignorelist: ['.custom-no-autocapture'],
            }
            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(false)
        })

        it('uses prefixed element selector matching when matches is unavailable', () => {
            const button = document.createElement('button')
            button.innerHTML = 'bla'
            Object.defineProperty(button, 'matches', { value: undefined })
            ;(button as any).msMatchesSelector = vi.fn(() => true)
            const e = makeMouseEvent({ target: button })

            expect(
                shouldCaptureDomEvent(button, e, {
                    css_selector_ignorelist: ['.custom-no-autocapture'],
                })
            ).toBe(false)
            expect((button as any).msMatchesSelector).toHaveBeenCalledWith('.custom-no-autocapture')
        })

        it('does not match invalid css selectors', () => {
            const button = document.createElement('button')
            button.innerHTML = 'bla'
            const e = makeMouseEvent({ target: button })

            expect(
                shouldCaptureDomEvent(button, e, {
                    css_selector_ignorelist: ['['],
                })
            ).toBe(true)
        })

        it('captures elements that match the css allowlist but not the css ignorelist', () => {
            const main_el = document.createElement('some-element')
            const button = document.createElement('button')
            button.setAttribute('data-track', 'yes')
            button.innerHTML = 'bla'
            main_el.appendChild(button)
            const e = makeMouseEvent({
                target: main_el,
                composedPath: () => [button, main_el],
            })
            const autocapture_config: DomAutocaptureConfig = {
                css_selector_allowlist: ['[data-track="yes"]'],
                css_selector_ignorelist: ['[data-ignore]'],
            }
            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(true)

            button.setAttribute('data-ignore', '')
            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(false)
        })

        it('captures default ignored elements when the css ignorelist is empty', () => {
            const button = document.createElement('button')
            button.className = 'ph-no-autocapture'
            button.innerHTML = 'bla'
            const e = makeMouseEvent({ target: button })
            const autocapture_config: DomAutocaptureConfig = {
                css_selector_ignorelist: [],
            }
            expect(shouldCaptureDomEvent(button, e, autocapture_config)).toBe(true)
        })

        it('If a user sets dom_event_allowlist and element_allowlist with css_selector_allowlist it us a union so only the dom events on the element allow list with the css selector', () => {
            const elements = ['button', 'input', 'select']
            const createdElements = []
            elements.forEach((element, index) => {
                const el = document.createElement(element)
                el.className = index === 0 ? 'capturable' : 'something-else'
                document.body.appendChild(el)
                createdElements.push(el)
            })

            const autocapture_config: DomAutocaptureConfig = {
                dom_event_allowlist: ['click'],
                element_allowlist: ['button'],
                css_selector_allowlist: ['.capturable'],
            }

            const events = ['click', 'touchstart']

            // for an allowed and a disallowed event
            events.forEach((event) => {
                // for a range of elements where only one matches the allowlists
                createdElements.forEach((element) => {
                    const expectedCapturable =
                        element.tagName === 'BUTTON' && element.className === 'capturable' && event === 'click'
                    const fakeEvent = makeMouseEvent({
                        target: element,
                        type: event,
                    })

                    // check if we allow capture only as a union of allowlists
                    expect(shouldCaptureDomEvent(element, fakeEvent, autocapture_config)).toBe(expectedCapturable)
                })
            })
        })
    })

    describe('autocapturePropertiesForElement', () => {
        const captureClick = (target: Element) => {
            const e = makeMouseEvent({ target, type: 'click' })
            return {
                admitted: shouldCaptureDomEvent(target, e),
                props: autocapturePropertiesForElement(target, {
                    e,
                    maskAllElementAttributes: false,
                    maskAllText: false,
                    elementsChainAsString: true,
                    disableCaptureUrlHashes: false,
                }).props,
            }
        }

        it.each(['form', 'label'])(
            'does not capture text or attributes of an element inside an editable element in a <%s>',
            (tag) => {
                document.body.innerHTML = `<${tag}><div contenteditable="true"><p title="draft title">secret draft</p></div></${tag}>`

                const { admitted, props } = captureClick(document.querySelector('p')!)

                expect(admitted).toBe(true)
                expect(props).not.toHaveProperty('$el_text')
                expect(JSON.stringify(props)).not.toContain('secret draft')
                expect(JSON.stringify(props)).not.toContain('draft title')
            }
        )

        it.each(['', 'plaintext-only'])('does not capture text of an element inside contenteditable="%s"', (value) => {
            document.body.innerHTML = `<form><div contenteditable="${value}"><p>secret draft</p></div></form>`

            const { props } = captureClick(document.querySelector('p')!)

            expect(JSON.stringify(props)).not.toContain('secret draft')
        })

        it('does not capture the href of a link inside an editable element', () => {
            document.body.innerHTML =
                '<div contenteditable="true"><a href="https://private.example.org/doc">draft link</a></div>'

            const { props } = captureClick(document.querySelector('a')!)

            expect(JSON.stringify(props)).not.toContain('private.example.org')
            expect(props).not.toHaveProperty('$external_click_url')
        })

        it('does not capture the href of a link in a contenteditable="false" element inside an editable element', () => {
            document.body.innerHTML =
                '<div contenteditable="true"><span contenteditable="false"><a href="https://docs.example.org/help">Help</a></span></div>'

            const { props } = captureClick(document.querySelector('a')!)

            expect(JSON.stringify(props)).not.toContain('docs.example.org')
            expect(props).not.toHaveProperty('$external_click_url')
        })

        it.each([
            [
                'link',
                '<a href="https://example.org/x" id="t">label <span contenteditable="false">secret chip</span></a>',
            ],
            ['button', '<button id="t">label <span contenteditable="false">secret chip</span></button>'],
            [
                'link with a nested span',
                '<a href="https://example.org/x" id="t">label <span>inner <span contenteditable="false">secret chip</span></span></a>',
            ],
        ])('does not capture a contenteditable="false" span inside a %s in an editable element', (_name, html) => {
            document.body.innerHTML = `<div contenteditable="true">${html}</div>`

            const { props } = captureClick(document.querySelector('#t')!)

            expect(JSON.stringify(props)).not.toContain('secret chip')
        })

        it('captures the span text of a link outside an editable element', () => {
            document.body.innerHTML = '<a href="https://example.org/x" id="t">label <span>visible</span></a>'

            const { props } = captureClick(document.querySelector('#t')!)

            expect(props.$el_text).toContain('visible')
        })

        it('does not capture the text or attributes of a mention inside an editable element', () => {
            document.body.innerHTML =
                '<form><div contenteditable="true"><p>secret draft <span data-id="usr_42" data-label="Jane Doe" contenteditable="false">@Jane Doe</span></p></div></form>'

            const { props } = captureClick(document.querySelector('span')!)

            expect(props).not.toHaveProperty('$el_text')
            expect(JSON.stringify(props)).not.toContain('@Jane Doe')
            expect(JSON.stringify(props)).not.toContain('usr_42')
        })

        it('does not capture the src or alt of an image inside an editable element', () => {
            document.body.innerHTML =
                '<form><div contenteditable="true"><p><img src="https://uploads.example/u/42/scan.png?sig=abc" alt="passport scan" contenteditable="false"></p></div></form>'

            const { props } = captureClick(document.querySelector('img')!)

            expect(JSON.stringify(props)).not.toContain('uploads.example')
            expect(JSON.stringify(props)).not.toContain('passport scan')
        })

        it('captures data-ph-capture-attribute values of a contenteditable="false" control inside an editable element', () => {
            document.body.innerHTML =
                '<form><div contenteditable="true"><button contenteditable="false" data-ph-capture-attribute-tool="bold">Bold</button></div></form>'

            const { props } = captureClick(document.querySelector('button')!)

            expect(props.tool).toEqual('bold')
            expect(props).not.toHaveProperty('$el_text')
        })

        it('does not capture nested span text of a button inside an editable element', () => {
            document.body.innerHTML = '<div contenteditable="true"><button><span>secret draft</span></button></div>'

            const { props } = captureClick(document.querySelector('button')!)

            expect(JSON.stringify(props)).not.toContain('secret draft')
        })

        it('does not capture text of the editable element itself', () => {
            document.body.innerHTML = '<form><div contenteditable="true">secret draft</div></form>'

            const { props } = captureClick(document.querySelector('div')!)

            expect(JSON.stringify(props)).not.toContain('secret draft')
        })

        it('does not capture text of a contenteditable="false" element inside an editable element', () => {
            document.body.innerHTML =
                '<form><div contenteditable="true">secret draft <span contenteditable="false">Mention</span></div></form>'

            const { admitted, props } = captureClick(document.querySelector('span')!)

            expect(admitted).toBe(true)
            expect(props).not.toHaveProperty('$el_text')
            expect(JSON.stringify(props)).not.toContain('Mention')
            expect(JSON.stringify(props)).not.toContain('secret draft')
        })

        it('captures text of a non-editable element in a form', () => {
            document.body.innerHTML = '<form><p>Terms of service</p></form>'

            const { admitted, props } = captureClick(document.querySelector('p')!)

            expect(admitted).toBe(true)
            expect(props.$el_text).toEqual('Terms of service')
        })

        it('prefers capture attributes from the closest ancestor', () => {
            const dropdown = document.createElement('div')
            dropdown.setAttribute('data-ph-capture-attribute-text-raw', 'Actions')
            const button = document.createElement('button')
            button.setAttribute('data-ph-capture-attribute-text-raw', 'Print')
            const target = document.createElement('span')
            button.appendChild(target)
            dropdown.appendChild(button)

            const { props } = autocapturePropertiesForElement(target, {
                e: makeMouseEvent({ target, type: 'click' }),
                maskAllElementAttributes: false,
                maskAllText: false,
                elementsChainAsString: true,
                disableCaptureUrlHashes: false,
            })

            expect(props['text-raw']).toEqual('Print')
        })

        it('terminates on a cyclic ancestor chain', () => {
            // a parentNode cycle is only possible when the page patches parentNode
            const a = document!.createElement('div')
            const b = document!.createElement('div')
            Object.defineProperty(a, 'parentNode', { value: b, configurable: true })
            Object.defineProperty(b, 'parentNode', { value: a, configurable: true })

            const { props } = autocapturePropertiesForElement(a, {
                e: makeMouseEvent({ target: a, type: 'click' }),
                maskAllElementAttributes: false,
                maskAllText: false,
                elementsChainAsString: true,
                disableCaptureUrlHashes: false,
            })

            expect(props['$event_type']).toEqual('click')
        })
    })
})
