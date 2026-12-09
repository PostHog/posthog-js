// @vitest-environment jsdom
import { Autocapture, autocapturePropertiesForElement, getPropertiesFromElement } from '../src/autocapture'
import {
    getSafeText,
    shouldCaptureElement,
    shouldCaptureDomEvent,
    shouldCaptureDeadClick,
    shouldCaptureRageclick,
    shouldSkipDeadClick,
} from '../src/utils/autocapture-utils'
import { createTestClient } from './helpers/test-client'

const canary = 'COMPOSED_PRIVATE_CANARY'
const cardNumber = '4111111111111111'

const capturedTexts = (el: Element): string[] => {
    const props: any = autocapturePropertiesForElement(el, {
        e: new MouseEvent('click'),
        maskAllElementAttributes: false,
        maskAllText: false,
        elementsChainAsString: false,
        disableCaptureUrlHashes: false,
    })!.props
    return [props.$el_text, ...(props.$elements || []).map((element: any) => element.$el_text)].filter(Boolean)
}
// the chain lists the clicked element first, so it is read from the outermost element in
const capturedDigits = (texts: string[]): string => [...texts].reverse().join(' ').replace(/\D/g, '')

const shadowButton = (html: string): HTMLDivElement => {
    const host = document.createElement('div')
    host.attachShadow({ mode: 'open' }).innerHTML = html
    document.body.append(host)
    return host
}

describe('autocapture composed-tree privacy', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        document.body.innerHTML = ''
    })

    it('does not read a private shadow link href', () => {
        const host = document.createElement('div')
        host.className = 'ph-sensitive'
        const link = document.createElement('a')
        link.href = '/private-destination'
        host.attachShadow({ mode: 'open' }).append(link)
        document.body.append(host)
        const read = vi.spyOn(link, 'getAttribute')
        autocapturePropertiesForElement(link, {
            e: new MouseEvent('click'),
            maskAllElementAttributes: false,
            maskAllText: false,
            elementsChainAsString: true,
            disableCaptureUrlHashes: false,
        })
        expect(read.mock.calls.filter(([name]) => name === 'href')).toHaveLength(0)
    })

    it('retains safe password metadata without capturing its value', () => {
        const input = document.createElement('input')
        input.type = 'password'
        input.id = 'password-control'
        input.name = 'password'
        input.value = canary
        document.body.append(input)
        const properties = getPropertiesFromElement(input, false, false, undefined)
        expect(properties).toMatchObject({ tag_name: 'input', attr__id: 'password-control', attr__name: 'password' })
        expect(JSON.stringify(properties)).not.toContain(canary)
    })

    it('does not inspect attributes when composed privacy ancestry is cyclic', () => {
        const first = document.createElement('button')
        const second = document.createElement('div')
        Object.defineProperty(first, 'assignedSlot', { value: second })
        Object.defineProperty(second, 'parentNode', { value: first })
        const read = vi.fn(() => {
            throw new Error('private attributes read')
        })
        Object.defineProperty(first, 'attributes', { get: read })
        expect(shouldCaptureElement(first)).toBe(false)
        expect(shouldCaptureDomEvent(first, new MouseEvent('click'))).toBe(false)
        expect(shouldCaptureDeadClick(first, true)).toBe(false)
        expect(shouldCaptureRageclick(first, true)).toBe(false)
        expect(shouldSkipDeadClick(first)).toBe(true)
        expect(getPropertiesFromElement(first, false, false, undefined)).toMatchObject({ tag_name: 'button' })
        expect(read).not.toHaveBeenCalled()
    })

    it.each([
        { depth: 70, excluded: false, captures: 1 },
        { depth: 70, excluded: true, captures: 0 },
        { depth: 997, excluded: false, captures: 1 },
        { depth: 997, excluded: true, captures: 0 },
        { depth: 1001, excluded: false, captures: 0 },
        { depth: 1001, excluded: true, captures: 0 },
    ])('admits $captures events at depth $depth with excluded=$excluded', ({ depth, excluded, captures }) => {
        const style = window.getComputedStyle(document.body)
        vi.spyOn(window, 'getComputedStyle').mockReturnValue(style)
        const client = createTestClient()
        const extension = new Autocapture({
            refresh: (config) => Object.assign(config, { enabled: true, remoteRequestsDisabled: true }),
        })
        extension.setup(client)
        try {
            const wrapper = document.createElement('div')
            if (excluded) wrapper.className = 'ph-no-autocapture'
            document.body.append(wrapper)
            let parent = wrapper
            for (let i = 0; i < depth; i++) {
                const div = document.createElement('div')
                if (i === 500) div.setAttribute('data-ph-capture-attribute-private', canary)
                parent.append(div)
                parent = div
            }
            const button = document.createElement('button')
            button.textContent = 'Public control'
            parent.append(button)
            button.click()
            if (!captures) expect(JSON.stringify(client.capturedEvents)).not.toContain(canary)
            expect(client.capturedEvents).toHaveLength(captures)
            if (captures) {
                expect(client.capturedEvents[0]).toMatchObject({
                    event: '$autocapture',
                    properties: { $event_type: 'click' },
                })
            }
        } finally {
            extension.dispose()
            client.dispose()
        }
    })

    it('applies selector exclusions across slots', () => {
        const host = document.createElement('div')
        const shadow = host.attachShadow({ mode: 'open' })
        shadow.innerHTML = '<div class="private-wrapper"><slot></slot></div>'
        const button = document.createElement('button')
        host.append(button)
        document.body.append(host)
        expect(
            shouldCaptureDomEvent(button, new MouseEvent('click'), { css_selector_ignorelist: ['.private-wrapper'] })
        ).toBe(false)
    })

    it.each(['light', 'shadow'])('does not inspect sensitive attributes through a %s ancestor', (boundary) => {
        const host = document.createElement('div')
        host.className = 'ph-sensitive'
        document.body.append(host)
        const button = document.createElement('button')
        button.className = 'ph-include structural'
        button.setAttribute('data-private', canary)
        if (boundary === 'shadow') host.attachShadow({ mode: 'open' }).append(button)
        else host.append(button)
        const getter = Object.getOwnPropertyDescriptor(Element.prototype, 'attributes')!.get!
        const read = vi.fn(() => getter.call(button))
        Object.defineProperty(button, 'attributes', { configurable: true, get: read })
        const properties = getPropertiesFromElement(button, false, false, undefined)
        expect(read).not.toHaveBeenCalled()
        expect(JSON.stringify(properties)).not.toContain(canary)
        expect(properties).toMatchObject({ tag_name: 'button', classes: ['ph-include', 'structural'], nth_child: 1 })
        host.className = 'ph-no-capture'
        expect(shouldCaptureElement(button)).toBe(false)
        host.className = ''
        expect(shouldCaptureElement(button)).toBe(true)
        expect(getPropertiesFromElement(button, false, false, undefined)['attr__data-private']).toBe(canary)
    })

    it.each([
        ['ph-sensitive', 'host'],
        ['ph-sensitive', 'slot'],
        ['ph-no-capture', 'host'],
        ['ph-no-capture', 'slot'],
    ])('honors %s on a %s before collecting text or attributes', (marker, boundary) => {
        const client = createTestClient()
        const extension = new Autocapture({
            refresh: (config) => Object.assign(config, { enabled: true, remoteRequestsDisabled: true }),
        })
        extension.setup(client)
        try {
            const host = document.createElement('div')
            const shadow = host.attachShadow({ mode: 'open' })
            document.body.append(host)
            let button: HTMLButtonElement
            if (boundary === 'host') {
                host.className = marker
                button = document.createElement('button')
                shadow.append(button)
            } else {
                shadow.innerHTML = `<div class="${marker}"><slot></slot></div>`
                button = document.createElement('button')
                host.append(button)
            }
            button.textContent = canary
            button.setAttribute('data-ph-capture-attribute-private', canary)
            expect(shouldCaptureElement(button), boundary).toBe(false)
            expect(getSafeText(button), boundary).toBe('')
            button.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }))
            expect(JSON.stringify(client.capturedEvents), boundary).not.toContain(canary)
            if (marker === 'ph-no-capture') expect(client.capturedEvents, boundary).toHaveLength(0)
            host.remove()
            const safe = document.createElement('button')
            safe.textContent = 'Public control'
            document.body.append(safe)
            safe.click()
            expect(client.capturedEvents.at(-1)?.properties?.$el_text).toBe('Public control')
        } finally {
            extension.dispose()
            client.dispose()
        }
    })

    describe('a card number split across a slot', () => {
        it('drops nested text that completes a card number with its parent', () => {
            document.body.innerHTML = '<button>Card 4111 1111 <span id="s">1111 1111</span></button>'
            expect(capturedDigits(capturedTexts(document.getElementById('s')!))).not.toContain(cardNumber)
        })

        it('drops slotted text that completes a card number with its shadow-root parent', () => {
            const host = shadowButton('<button>Card 4111 1111 <slot></slot></button>')
            const span = document.createElement('span')
            span.textContent = '1111 1111'
            host.append(span)
            expect(capturedDigits(capturedTexts(span))).not.toContain(cardNumber)
        })

        it('drops fallback text that completes a card number with its shadow-root parent', () => {
            const host = shadowButton('<button>Card 4111 1111 <slot><span>1111 1111</span></slot></button>')
            const span = host.shadowRoot!.querySelector('span')!
            expect(capturedDigits(capturedTexts(span))).not.toContain(cardNumber)
        })

        it('keeps the text of a slotted number that is not a card number', () => {
            const host = shadowButton('<button>Order 12 34 <slot></slot></button>')
            const span = document.createElement('span')
            span.textContent = '56'
            host.append(span)
            expect(capturedTexts(span)).toEqual(expect.arrayContaining(['56', 'Order 12 34']))
        })

        it('drops shadow-root text that completes a card number with the text around its host', () => {
            document.body.innerHTML = '<a href="/pay">Card 4111 1111 <x-card id="x"></x-card></a>'
            const host = document.getElementById('x')!
            host.attachShadow({ mode: 'open' }).innerHTML = '<button>1111 1111</button>'
            const button = host.shadowRoot!.querySelector('button')!
            expect(capturedDigits(capturedTexts(button))).not.toContain(cardNumber)
        })

        it('drops fallback text that completes a card number when the slot also has assigned nodes', () => {
            const host = document.createElement('div')
            const span = document.createElement('span')
            span.textContent = 'Pay'
            host.append(span)
            host.attachShadow({ mode: 'open' }).innerHTML =
                '<button>Card 4111 1111 <slot><b>1111 1111</b></slot></button>'
            document.body.append(host)
            expect(getSafeText(host.shadowRoot!.querySelector('button')!)).toBe('')
        })

        it('drops light-DOM text of a shadow host that holds a card number', () => {
            document.body.innerHTML = '<button id="b"><span id="h"><span>4111 1111</span> 1111 1111</span></button>'
            document.getElementById('h')!.attachShadow({ mode: 'open' }).innerHTML = 'Pay'
            expect(capturedTexts(document.getElementById('b')!).join(' ')).not.toContain('4111')
        })

        it('drops light-DOM text of a shadow host that completes a card number with the text before it', () => {
            document.body.innerHTML = '<button id="b">Pay <span id="h"><span>4111 1111</span> 1111 1111</span></button>'
            document.getElementById('h')!.attachShadow({ mode: 'open' }).innerHTML = 'x'
            expect(capturedTexts(document.getElementById('h')!).join(' ')).not.toContain('4111')
        })

        it('drops light-DOM text of a shadow host slotted into another shadow host', () => {
            document.body.innerHTML =
                '<button id="b"><span id="outer"><span id="inner"><span>4111 1111</span> 1111 1111</span></span></button>'
            document.getElementById('outer')!.attachShadow({ mode: 'open' }).innerHTML = '<slot></slot>'
            document.getElementById('inner')!.attachShadow({ mode: 'open' }).innerHTML = 'Pay'
            expect(capturedTexts(document.getElementById('b')!).join(' ')).not.toContain('4111')
        })

        it('keeps the text of a large element that holds a shadow host', () => {
            const button = document.createElement('button')
            button.append('Order 12')
            const host = document.createElement('span')
            host.attachShadow({ mode: 'open' }).innerHTML = 'icon'
            button.append(host)
            for (let i = 0; i < 8000; i++) {
                button.append(document.createElement('i'))
            }
            document.body.append(button)
            expect(capturedTexts(button)).toContain('Order 12')
        })

        it('keeps the light-DOM text of a shadow host that is not a card number', () => {
            document.body.innerHTML = '<button id="b"><span id="h"><span>12 34</span> 56</span></button>'
            document.getElementById('h')!.attachShadow({ mode: 'open' }).innerHTML = 'Pay'
            expect(capturedTexts(document.getElementById('b')!).join(' ')).toContain('12 34')
        })
    })
})
