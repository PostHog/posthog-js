import { sanitizeJsonLd, startJsonLdCapture } from '../../../extensions/replay/external/json-ld'
import jsonLdContract from '../../../../test-fixtures/json-ld-sanitization-v2.json'
import { addJsonLdContractTests } from '../../helpers/json-ld-contract'

function jsonLdScript(value: unknown): HTMLScriptElement {
    const script = document.createElement('script')
    script.type = 'application/ld+json'
    script.textContent = JSON.stringify(value)
    return script
}

async function deliverMutations(): Promise<void> {
    await Promise.resolve()
    await Promise.resolve()
}

describe('JSON-LD replay capture', () => {
    afterEach(() => {
        document.head.replaceChildren()
        document.body.replaceChildren()
    })

    addJsonLdContractTests(jsonLdContract, sanitizeJsonLd)

    it('masks a URL value after trimming whitespace', () => {
        const url = '  https://example.com/category  '
        const maskUrl = vi.fn(() => 'masked')
        const result = sanitizeJsonLd(
            JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', category: url }),
            undefined,
            maskUrl
        )

        expect(result?.[0]).toEqual({ '@context': 'https://schema.org', '@type': 'Product', category: 'masked' })
        expect(maskUrl).toHaveBeenCalledTimes(1)
        expect(maskUrl).toHaveBeenCalledWith(url.trim())
    })

    it('masks nested scalar arrays without passing schema identifiers or ordinary text to the callback', () => {
        const maskUrl = vi.fn((url: string) => (url.includes('/drop') ? undefined : 'masked'))
        const result = sanitizeJsonLd(
            JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'https://schema.org/Product',
                '@id': 'https://example.com/product#product-id',
                name: 'Camera: Pro',
                category: ['Books/Fiction', 'Visit https://example.com', '', 0, false, null, '/drop', '/keep'],
                url: 'https://example.com/not-allowlisted',
                offers: [{ '@type': 'Offer', availability: 'https://schema.org/InStock', price: 10 }],
                '@graph': [{ '@type': 'Product', name: '/drop' }],
            }),
            (id) => id === 'product-id',
            maskUrl
        )

        expect(result?.[0]).toEqual({
            '@context': 'https://schema.org',
            '@type': 'Product',
            '@id': 'product-id',
            name: 'Camera: Pro',
            category: ['Books/Fiction', 'Visit https://example.com', '', 0, false, null, 'masked'],
            offers: [{ '@type': 'Offer', availability: 'InStock', price: 10 }],
            '@graph': [{ '@type': 'Product' }],
        })
        expect(maskUrl.mock.calls.map(([url]) => url)).toEqual(['/drop', '/keep', '/drop'])
    })

    it.each(['throws', 'exceeds output limit'])('drops a script when URL masking %s', (failure) => {
        expect(
            sanitizeJsonLd(
                JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', category: '/category' }),
                undefined,
                () => {
                    if (failure === 'throws') {
                        throw new Error('mask failed')
                    }
                    return 'x'.repeat(20_001)
                }
            )
        ).toBeNull()
    })

    it('deduplicates script updates after URL masking', async () => {
        const value = { '@context': 'https://schema.org', '@type': 'Product', category: '/category?token=first' }
        const script = jsonLdScript(value)
        document.body.append(script)
        const emit = vi.fn(() => true)
        const capture = startJsonLdCapture(document, MutationObserver, {
            emit,
            maskUrl: (url) => url.split('?')[0],
        })
        try {
            capture.scan()
            script.textContent = JSON.stringify({ ...value, category: '/category?token=second' })
            await deliverMutations()
            expect(emit).toHaveBeenCalledTimes(1)
            expect(emit).toHaveBeenCalledWith({ ...value, category: '/category' })
        } finally {
            capture.stop()
        }
    })

    it('keeps @id only when the fragment resolves to a recorded element', () => {
        document.body.innerHTML = `
            <div id="product-id"></div>
            <div class="ph-mask"><div id="masked-text-id"></div></div>
            <div class="ph-no-capture"><div id="blocked-id"></div></div>
            <div class="ph-no-capture"><div id="duplicate-id"></div></div>
            <div id="duplicate-id"></div>
            <div id="mirror-missing-id"></div>
        `
        const shadowHost = document.createElement('div')
        const shadowRoot = shadowHost.attachShadow({ mode: 'open' })
        shadowRoot.innerHTML = '<div id="shadow-id"></div>'
        document.body.append(shadowHost)
        const script = jsonLdScript({
            '@context': 'https://schema.org',
            '@type': 'Product',
            '@id': 'https://example.com/products/123#product-id',
            offers: [
                { '@type': 'Offer', '@id': '#masked-text-id' },
                { '@type': 'Offer', '@id': '#blocked-id' },
                { '@type': 'Offer', '@id': '#missing-id' },
                { '@type': 'Offer', '@id': '#json-ld-script' },
                { '@type': 'Offer', '@id': '#shadow-id' },
                { '@type': 'Offer', '@id': '#duplicate-id' },
                { '@type': 'Offer', '@id': '#mirror-missing-id' },
            ],
        })
        script.id = 'json-ld-script'
        document.body.append(script)
        const emit = vi.fn(() => true)
        const capture = startJsonLdCapture(document, MutationObserver, {
            blockClass: 'ph-no-capture',
            isRecordedElement: (element) => element.id !== 'mirror-missing-id',
            maskTextClass: 'ph-mask',
            emit,
        })

        capture.scan()

        expect(emit).toHaveBeenCalledWith({
            '@context': 'https://schema.org',
            '@type': 'Product',
            '@id': 'product-id',
            offers: [
                { '@type': 'Offer', '@id': 'masked-text-id' },
                { '@type': 'Offer' },
                { '@type': 'Offer' },
                { '@type': 'Offer' },
                { '@type': 'Offer' },
                { '@type': 'Offer' },
                { '@type': 'Offer' },
            ],
        })
        capture.stop()
    })

    it.each(['maskAllElementAttributes', 'maskAttributeFn', 'attributeFilter'] as const)(
        'drops @id when %s can hide the matching DOM id',
        (maskingOption) => {
            document.body.innerHTML = '<div id="product-id"></div>'
            document.body.append(
                jsonLdScript({
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    '@id': '#product-id',
                })
            )
            const emit = vi.fn(() => true)
            const masking =
                maskingOption === 'maskAllElementAttributes'
                    ? { maskAllElementAttributes: true }
                    : maskingOption === 'maskAttributeFn'
                      ? { maskAttributeFn: () => 'masked' }
                      : { attributeFilter: ['class'] }
            const capture = startJsonLdCapture(document, MutationObserver, { ...masking, emit })

            capture.scan()

            expect(emit).toHaveBeenCalledWith({
                '@context': 'https://schema.org',
                '@type': 'Product',
            })
            capture.stop()
        }
    )

    it.each([{ attributeFilter: [] }, { attributeFilter: ['id', 'class'] }])(
        'keeps @id when attributeFilter $attributeFilter still records id',
        ({ attributeFilter }) => {
            document.body.innerHTML = '<div id="product-id"></div>'
            document.body.append(
                jsonLdScript({
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    '@id': '#product-id',
                })
            )
            const emit = vi.fn(() => true)
            const capture = startJsonLdCapture(document, MutationObserver, { attributeFilter, emit })

            capture.scan()

            expect(emit).toHaveBeenCalledWith({
                '@context': 'https://schema.org',
                '@type': 'Product',
                '@id': 'product-id',
            })
            capture.stop()
        }
    )

    it('drops free-text fields when maskTextFn is set while keeping structured fields', () => {
        document.body.append(
            jsonLdScript({
                '@context': 'https://schema.org',
                '@graph': [
                    {
                        '@type': 'BreadcrumbList',
                        itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Account' }],
                    },
                    {
                        '@type': 'WebApplication',
                        name: 'Acme App',
                        headline: 'Workspace for Jane',
                        applicationCategory: 'BusinessApplication',
                    },
                    {
                        '@type': 'FAQPage',
                        headline: 'Private FAQ',
                        mainEntity: [
                            {
                                '@type': 'Question',
                                name: 'Secret?',
                                acceptedAnswer: { '@type': 'Answer', text: 'Answer' },
                            },
                        ],
                    },
                ],
            })
        )
        const emit = vi.fn(() => true)
        const capture = startJsonLdCapture(document, MutationObserver, {
            maskTextFn: () => '***',
            emit,
        })

        capture.scan()

        expect(emit).toHaveBeenCalledWith({
            '@context': 'https://schema.org',
            '@graph': [
                {
                    '@type': 'BreadcrumbList',
                    itemListElement: [{ '@type': 'ListItem', position: 1 }],
                },
                {
                    '@type': 'WebApplication',
                    applicationCategory: 'BusinessApplication',
                },
                {
                    '@type': 'FAQPage',
                },
            ],
        })
        capture.stop()
    })

    it.each([
        { name: 'maskTextSelector', options: { maskTextSelector: '.pii' }, setup: () => {} },
        { name: 'blockSelector', options: { blockSelector: '.private' }, setup: () => {} },
        {
            name: 'maskTextClass string present in DOM',
            options: { maskTextClass: 'ph-mask' },
            setup: () => {
                document.body.className = 'ph-mask'
                document.body.innerHTML = '<h1>Jane Doe</h1>'
            },
        },
        {
            name: 'blockClass string present in DOM',
            options: { blockClass: 'ph-no-capture' },
            setup: () => {
                document.body.className = 'ph-no-capture'
                document.body.innerHTML = '<h1>Jane Doe</h1>'
            },
        },
        { name: 'RegExp maskTextClass', options: { maskTextClass: /ph-mask/ }, setup: () => {} },
        { name: 'RegExp blockClass', options: { blockClass: /ph-no-capture/ }, setup: () => {} },
    ])('drops free-text fields in head JSON-LD when $name can hide DOM text', ({ options, setup }) => {
        setup()
        const script = jsonLdScript({
            '@context': 'https://schema.org',
            '@graph': [
                { '@type': 'Article', name: 'Jane Doe', headline: 'Jane Doe', dateModified: '2026-01-01' },
                {
                    '@type': 'BreadcrumbList',
                    itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Jane Doe' }],
                },
                { '@type': 'WebApplication', name: 'Jane Workspace', applicationCategory: 'BusinessApplication' },
            ],
        })
        document.head.append(script)
        const emit = vi.fn(() => true)
        const capture = startJsonLdCapture(document, MutationObserver, { ...options, emit })

        try {
            capture.scan()
            expect(emit).toHaveBeenCalledWith({
                '@context': 'https://schema.org',
                '@graph': [
                    { '@type': 'Article', dateModified: '2026-01-01' },
                    { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1 }] },
                    { '@type': 'WebApplication', applicationCategory: 'BusinessApplication' },
                ],
            })
            expect(JSON.stringify(emit.mock.calls)).not.toContain('Jane')
        } finally {
            capture.stop()
            script.remove()
            document.body.className = ''
        }
    })

    it('keeps free-text fields after idle when default maskTextClass has no matching elements in DOM', async () => {
        const script = jsonLdScript({
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Catalog' }],
        })
        document.head.append(script)
        const emit = vi.fn(() => true)
        const capture = startJsonLdCapture(document, MutationObserver, {
            maskTextClass: 'ph-mask',
            emit,
        })

        try {
            capture.scan()
            expect(emit).not.toHaveBeenCalled()
            await new Promise((resolve) => setTimeout(resolve, 0))
            expect(emit).toHaveBeenCalledWith({
                '@context': 'https://schema.org',
                '@type': 'BreadcrumbList',
                itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Catalog' }],
            })
        } finally {
            capture.stop()
            script.remove()
        }
    })

    it('re-checks privacy classes at idle when a masked element mounts after head JSON-LD', async () => {
        const script = jsonLdScript({
            '@context': 'https://schema.org',
            '@graph': [
                {
                    '@type': 'BreadcrumbList',
                    itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Jane Account' }],
                },
                { '@type': 'WebPage', name: 'Jane Settings', dateModified: '2026-01-01' },
            ],
        })
        document.head.append(script)
        const emit = vi.fn(() => true)
        const capture = startJsonLdCapture(document, MutationObserver, {
            maskTextClass: 'ph-mask',
            emit,
        })

        try {
            capture.scan()
            expect(emit).not.toHaveBeenCalled()

            const masked = document.createElement('div')
            masked.className = 'ph-mask'
            masked.textContent = 'Jane'
            document.body.append(masked)

            await new Promise((resolve) => setTimeout(resolve, 0))
            expect(emit).toHaveBeenCalledTimes(1)
            expect(emit).toHaveBeenCalledWith({
                '@context': 'https://schema.org',
                '@graph': [
                    { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1 }] },
                    { '@type': 'WebPage', dateModified: '2026-01-01' },
                ],
            })
            expect(JSON.stringify(emit.mock.calls)).not.toContain('Jane')
        } finally {
            capture.stop()
            script.remove()
        }
    })

    it('shares the light-DOM privacy class check across multiple scripts without wildcard DOM scans', async () => {
        const getElementsByClassNameSpy = vi.spyOn(document, 'getElementsByClassName')
        const documentQuerySelectorAllSpy = vi.spyOn(document, 'querySelectorAll')
        const elementQuerySelectorAllSpy = vi.spyOn(Element.prototype, 'querySelectorAll')
        document.head.append(
            jsonLdScript({ '@context': 'https://schema.org', '@type': 'Product', name: 'Camera' }),
            jsonLdScript({ '@context': 'https://schema.org', '@type': 'Event', name: 'Launch' }),
            jsonLdScript({ '@context': 'https://schema.org', '@type': 'JobPosting', title: 'Engineer' })
        )
        const emit = vi.fn(() => true)
        const capture = startJsonLdCapture(document, MutationObserver, {
            maskTextClass: 'ph-mask',
            blockClass: 'ph-no-capture',
            emit,
        })

        try {
            capture.scan()
            // Structured-only Product emits immediately; free-text Event and JobPosting defer to idle
            expect(emit).toHaveBeenCalledTimes(1)
            expect(getElementsByClassNameSpy).toHaveBeenCalledTimes(2)
            expect(documentQuerySelectorAllSpy).not.toHaveBeenCalled()
            expect(elementQuerySelectorAllSpy).toHaveBeenCalledTimes(1)
            expect(elementQuerySelectorAllSpy).toHaveBeenCalledWith('script')

            await new Promise((resolve) => setTimeout(resolve, 0))
            expect(emit).toHaveBeenCalledTimes(3)
            expect(getElementsByClassNameSpy).toHaveBeenCalledTimes(4)
        } finally {
            capture.stop()
            document.head.replaceChildren()
            getElementsByClassNameSpy.mockRestore()
            documentQuerySelectorAllSpy.mockRestore()
            elementQuerySelectorAllSpy.mockRestore()
        }
    })

    it('keeps structured JSON-LD when free text would exceed the output limit or recorder budget', () => {
        const largeFaq = {
            '@context': 'https://schema.org',
            '@graph': [
                { '@type': 'Organization', name: 'Acme' },
                {
                    '@type': 'FAQPage',
                    mainEntity: Array.from({ length: 50 }, (_, i) => ({
                        '@type': 'Question',
                        name: `Question ${i}?`,
                        acceptedAnswer: { '@type': 'Answer', text: 'a'.repeat(500) },
                    })),
                },
            ],
        }
        expect(sanitizeJsonLd(JSON.stringify(largeFaq))?.[0]).toEqual({
            '@context': 'https://schema.org',
            '@graph': [{ '@type': 'Organization', name: 'Acme' }, { '@type': 'FAQPage' }],
        })

        for (let i = 0; i < 6; i++) {
            document.body.append(
                jsonLdScript({
                    '@context': 'https://schema.org',
                    '@type': 'FAQPage',
                    headline: `FAQ ${i}`,
                    mainEntity: Array.from({ length: 24 }, (_, q) => ({
                        '@type': 'Question',
                        name: `Question ${i}-${q}?`,
                        acceptedAnswer: { '@type': 'Answer', text: 'b'.repeat(700) },
                    })),
                })
            )
        }
        const productScript = jsonLdScript({ '@context': 'https://schema.org', '@type': 'Product', name: 'Camera' })
        document.body.append(productScript)
        const emit = vi.fn(() => true)
        const capture = startJsonLdCapture(document, MutationObserver, { emit })
        try {
            capture.scan()
            expect(emit).toHaveBeenLastCalledWith({
                '@context': 'https://schema.org',
                '@type': 'Product',
                name: 'Camera',
            })
        } finally {
            capture.stop()
        }
    })

    it('does not zero the remaining budget on unchanged rescans after large payloads', () => {
        for (let i = 0; i < 5; i++) {
            document.body.append(
                jsonLdScript({
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    datePublished: '2026-01-01',
                    genre: `${i}-${'s'.repeat(17_500)}`,
                    headline: 'h'.repeat(1_500),
                })
            )
        }
        const emit = vi.fn(() => true)
        const capture = startJsonLdCapture(document, MutationObserver, { emit })
        try {
            capture.scan()
            expect(emit).toHaveBeenCalledTimes(5)

            const lateProduct = jsonLdScript({ '@context': 'https://schema.org', '@type': 'Product', name: 'Tripod' })
            document.body.append(lateProduct)
            capture.scan()

            expect(emit).toHaveBeenCalledTimes(6)
            expect(emit).toHaveBeenLastCalledWith({
                '@context': 'https://schema.org',
                '@type': 'Product',
                name: 'Tripod',
            })
        } finally {
            capture.stop()
        }
    })

    it('supports scalar MonetaryAmount values and PriceSpecification on JobPosting.baseSalary', () => {
        const result = sanitizeJsonLd(
            JSON.stringify([
                {
                    '@context': 'https://schema.org',
                    '@type': 'JobPosting',
                    baseSalary: {
                        '@type': 'MonetaryAmount',
                        currency: 'GBP',
                        value: 95000,
                    },
                },
                {
                    '@context': 'https://schema.org',
                    '@type': 'JobPosting',
                    baseSalary: {
                        '@type': 'PriceSpecification',
                        priceCurrency: 'EUR',
                        minPrice: 80000,
                        maxPrice: 100000,
                    },
                },
            ])
        )

        expect(result?.[0]).toEqual([
            {
                '@context': 'https://schema.org',
                '@type': 'JobPosting',
                baseSalary: {
                    '@type': 'MonetaryAmount',
                    currency: 'GBP',
                    value: 95000,
                },
            },
            {
                '@context': 'https://schema.org',
                '@type': 'JobPosting',
                baseSalary: {
                    '@type': 'PriceSpecification',
                    priceCurrency: 'EUR',
                    minPrice: 80000,
                    maxPrice: 100000,
                },
            },
        ])
    })

    it('emits initial, added, and changed JSON-LD without duplicates', async () => {
        const emit = vi.fn(() => true)
        const initial = jsonLdScript({ '@context': 'https://schema.org', '@type': 'Product', name: 'One' })
        document.body.appendChild(initial)

        const capture = startJsonLdCapture(document, MutationObserver, {
            blockClass: 'ph-no-capture',
            maskTextClass: 'ph-mask',
            emit,
        })
        capture.scan()

        expect(emit).toHaveBeenCalledWith({
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: 'One',
        })

        const added = jsonLdScript({ '@context': 'https://schema.org', '@type': 'Product', name: 'Two' })
        document.body.appendChild(added)
        await deliverMutations()

        added.textContent = JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: 'Two',
            email: 'private@example.com',
        })
        await deliverMutations()

        added.textContent = JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: 'Three',
        })
        await deliverMutations()

        expect(emit.mock.calls).toEqual([
            [{ '@context': 'https://schema.org', '@type': 'Product', name: 'One' }],
            [{ '@context': 'https://schema.org', '@type': 'Product', name: 'Two' }],
            [{ '@context': 'https://schema.org', '@type': 'Product', name: 'Three' }],
        ])

        capture.stop()
        document.body.appendChild(jsonLdScript({ '@context': 'https://schema.org', '@type': 'Product', name: 'Four' }))
        await deliverMutations()
        expect(emit).toHaveBeenCalledTimes(3)
    })

    it('does not scan subtrees for ordinary text changes', async () => {
        const text = document.createTextNode('before')
        document.body.append(text)
        const querySelectorAll = vi.spyOn(Element.prototype, 'querySelectorAll')
        const capture = startJsonLdCapture(document, MutationObserver, { emit: vi.fn(() => true) })
        querySelectorAll.mockClear()

        text.data = 'after'
        await deliverMutations()

        expect(querySelectorAll).not.toHaveBeenCalled()
        querySelectorAll.mockRestore()
        capture.stop()
    })

    it('limits the total JSON-LD emitted by one recorder', async () => {
        for (let index = 0; index < 6; index++) {
            document.body.appendChild(
                jsonLdScript({
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: `${index}${'x'.repeat(19_000)}`,
                })
            )
        }
        const emit = vi.fn(() => true)

        const capture = startJsonLdCapture(document, MutationObserver, { emit })
        capture.scan()
        const querySelectorAll = vi.spyOn(Element.prototype, 'querySelectorAll')
        const container = document.createElement('div')
        container.appendChild(jsonLdScript({ '@context': 'https://schema.org', '@type': 'Product' }))
        document.body.append(container)
        await deliverMutations()

        expect(emit).toHaveBeenCalledTimes(5)
        expect(querySelectorAll).not.toHaveBeenCalled()
        querySelectorAll.mockRestore()
        capture.stop()
    })

    it('rescans after capture becomes enabled', () => {
        let enabled = false
        const emit = vi.fn(() => true)
        document.body.appendChild(
            jsonLdScript({ '@context': 'https://schema.org', '@type': 'Product', name: 'Camera' })
        )
        const capture = startJsonLdCapture(document, MutationObserver, {
            emit,
            getCaptureState: () => enabled,
        })

        capture.scan()
        expect(emit).not.toHaveBeenCalled()
        enabled = true
        capture.scan()
        expect(emit).toHaveBeenCalledTimes(1)
        expect(emit).toHaveBeenCalledWith({
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: 'Camera',
        })
        capture.stop()
    })

    it('drops scripts moved before capture into a masked shadow root or another document', async () => {
        const emit = vi.fn(() => true)
        const capture = startJsonLdCapture(document, MutationObserver, {
            maskTextClass: 'ph-mask',
            emit,
        })
        const shadowHost = document.createElement('div')
        shadowHost.className = 'ph-mask'
        const shadowRoot = shadowHost.attachShadow({ mode: 'open' })
        document.body.append(shadowHost)
        const shadowScript = jsonLdScript({
            '@context': 'https://schema.org',
            '@type': 'Person',
            '@id': 'shadow-private',
        })
        document.body.append(shadowScript)
        shadowRoot.append(shadowScript)

        const iframe = document.createElement('iframe')
        document.body.append(iframe)
        const frameScript = jsonLdScript({
            '@context': 'https://schema.org',
            '@type': 'Person',
            '@id': 'frame-private',
        })
        document.body.append(frameScript)
        iframe.contentDocument!.body.append(frameScript)
        await deliverMutations()

        expect(emit).not.toHaveBeenCalled()
        capture.stop()
    })

    it('drops JSON-LD inside text masks and blocked elements', async () => {
        const emit = vi.fn(() => true)
        document.body.innerHTML = '<div class="ph-mask"></div><div class="private"></div>'
        document.body.children[0].appendChild(
            jsonLdScript({ '@context': 'https://schema.org', '@type': 'Person', '@id': 'masked' })
        )
        document.body.children[1].appendChild(
            jsonLdScript({ '@context': 'https://schema.org', '@type': 'Person', '@id': 'blocked' })
        )

        const capture = startJsonLdCapture(document, MutationObserver, {
            blockClass: 'ph-no-capture',
            blockSelector: '.private',
            maskTextClass: 'ph-mask',
            emit,
        })
        capture.scan()

        expect(emit).not.toHaveBeenCalled()

        document.body.children[0].appendChild(
            jsonLdScript({ '@context': 'https://schema.org', '@type': 'Person', '@id': 'dynamic-masked' })
        )
        document.body.children[1].appendChild(
            jsonLdScript({ '@context': 'https://schema.org', '@type': 'Person', '@id': 'dynamic-blocked' })
        )
        await deliverMutations()
        expect(emit).not.toHaveBeenCalled()

        const transient = jsonLdScript({ '@context': 'https://schema.org', '@type': 'Person', '@id': 'transient' })
        document.body.children[0].appendChild(transient)
        transient.remove()
        await deliverMutations()
        expect(emit).not.toHaveBeenCalled()
        capture.stop()
    })

    it('ignores non-JSON-LD scripts until their type changes', async () => {
        const emit = vi.fn(() => true)
        const value = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name: 'Camera' })
        const scripts = ['', 'text/javascript', 'application/json'].map((type) => {
            const script = document.createElement('script')
            script.type = type
            if (type === 'application/json') {
                script.textContent = value
            }
            document.body.appendChild(script)
            script.textContent = value
            return script
        })
        const capture = startJsonLdCapture(document, MutationObserver, { emit })

        capture.scan()
        expect(emit).not.toHaveBeenCalled()

        scripts[2].type = 'application/ld+json'
        await deliverMutations()
        expect(emit).toHaveBeenCalledWith({
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: 'Camera',
        })
        capture.stop()
    })

    it('does not deduplicate an event that the recorder rejects', () => {
        let acceptsEvents = false
        const emit = vi.fn(() => acceptsEvents)
        document.body.appendChild(
            jsonLdScript({ '@context': 'https://schema.org', '@type': 'Product', name: 'Camera' })
        )
        const capture = startJsonLdCapture(document, MutationObserver, { emit })

        capture.scan()
        acceptsEvents = true
        capture.scan()
        capture.scan()

        expect(emit).toHaveBeenCalledTimes(2)
        capture.stop()
    })

    it('retries an event that a forced scan cannot emit', () => {
        let acceptsEvents = true
        const emit = vi.fn(() => acceptsEvents)
        document.body.appendChild(
            jsonLdScript({ '@context': 'https://schema.org', '@type': 'Product', name: 'Camera' })
        )
        const capture = startJsonLdCapture(document, MutationObserver, { emit })

        capture.scan()
        acceptsEvents = false
        capture.scan(true)
        acceptsEvents = true
        capture.scan()

        expect(emit).toHaveBeenCalledTimes(3)
        capture.stop()
    })

    it('skips a deferred script whose MIME type changes before idle flush', async () => {
        const emit = vi.fn(() => true)
        const script = jsonLdScript({
            '@context': 'https://schema.org',
            '@type': 'Article',
            headline: 'Initial title',
        })
        document.head.appendChild(script)

        const capture = startJsonLdCapture(document, MutationObserver, {
            emit,
            maskTextClass: 'ph-mask',
        })
        capture.scan()
        expect(emit).not.toHaveBeenCalled()

        script.type = 'application/json'
        script.textContent = JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'Article',
            headline: 'Private app state',
        })

        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(emit).not.toHaveBeenCalled()
        capture.stop()
    })

    it('bounds deferred free-text script reads against the recorder budget', async () => {
        const emit = vi.fn(() => true)
        let textReads = 0
        const largeGenre = 'g'.repeat(4_000)
        const largeHeadline = 'x'.repeat(12_000)
        for (let i = 0; i < 40; i++) {
            const script = jsonLdScript({
                '@context': 'https://schema.org',
                '@type': 'Article',
                genre: largeGenre,
                headline: `${i}-${largeHeadline}`,
            })
            const raw = script.text
            Object.defineProperty(script, 'text', {
                get: () => {
                    textReads += 1
                    return raw
                },
            })
            document.head.appendChild(script)
        }

        const capture = startJsonLdCapture(document, MutationObserver, {
            emit,
            maskTextClass: 'ph-mask',
        })
        capture.scan()
        expect(emit).not.toHaveBeenCalled()
        expect(textReads).toBeLessThan(15)

        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(emit).toHaveBeenCalledTimes(6)
        capture.stop()
    })

    it('baselines blocked-page scripts even when idle reservations exhaust the budget', async () => {
        const emit = vi.fn(() => true)
        let captureState: boolean | null = true
        const largeGenre = 'g'.repeat(4_000)
        const largeHeadline = 'x'.repeat(12_000)
        const initialScripts: HTMLScriptElement[] = []
        for (let i = 0; i < 8; i++) {
            const script = jsonLdScript({
                '@context': 'https://schema.org',
                '@type': 'Article',
                genre: largeGenre,
                headline: `${i}-${largeHeadline}`,
            })
            initialScripts.push(script)
            document.head.appendChild(script)
        }

        const capture = startJsonLdCapture(document, MutationObserver, {
            emit,
            maskTextClass: 'ph-mask',
            getCaptureState: () => captureState,
        })
        capture.scan()
        expect(emit).not.toHaveBeenCalled()

        // Navigate to a blocked URL (suppressed state) before idle flush and replace scripts
        captureState = null
        initialScripts.forEach((script) => script.remove())
        const blockedScript = jsonLdScript({
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: 'Private Checkout Item',
        })
        document.head.appendChild(blockedScript)
        await deliverMutations()

        // Wait for idle flush while still suppressed, then resume capture and rescan
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(emit).not.toHaveBeenCalled()

        captureState = true
        capture.scan()
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(emit).not.toHaveBeenCalled()
        capture.stop()
    })

    it('does not emit an unchanged blocked-page headline after resume and mask removal', async () => {
        const emit = vi.fn(() => true)
        let captureState: boolean | null = null
        const mask = document.createElement('div')
        mask.className = 'ph-mask'
        document.body.appendChild(mask)
        const script = jsonLdScript({
            '@context': 'https://schema.org',
            '@type': 'Article',
            genre: 'Account',
            headline: 'Private Blocked-Page Headline',
        })
        document.head.appendChild(script)

        const capture = startJsonLdCapture(document, MutationObserver, {
            emit,
            maskTextClass: 'ph-mask',
            getCaptureState: () => captureState,
        })
        capture.scan()
        expect(emit).not.toHaveBeenCalled()

        captureState = true
        mask.remove()
        capture.scan()
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(emit).not.toHaveBeenCalled()

        // Mutating the script to new content on the resumed page still emits normally.
        script.textContent = JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'Article',
            genre: 'Public',
            headline: 'Public Page Headline',
        })
        await deliverMutations()
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(emit).toHaveBeenCalledTimes(1)
        expect(emit).toHaveBeenCalledWith({
            '@context': 'https://schema.org',
            '@type': 'Article',
            genre: 'Public',
            headline: 'Public Page Headline',
        })
        capture.stop()
    })
})
