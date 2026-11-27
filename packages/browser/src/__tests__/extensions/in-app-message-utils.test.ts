import {
    doesMessageUrlMatch,
    parseInAppBodyHtml,
    selectPopupMessages,
    selectSlotMessage,
} from '../../extensions/in-app-messages/in-app-message-utils'
import type { InAppMessage } from '../../posthog-in-app-messages-types'

const NOW = Date.parse('2026-11-20T12:00:00Z')

const message = (overrides: Partial<InAppMessage>): InAppMessage => ({
    id: 'message',
    created_at: '2026-11-01T10:00:00Z',
    expires_at: null,
    shown_at: null,
    read_at: null,
    clicked_at: null,
    format: 'modal',
    pages: [{ title: 'Hello' }],
    ...overrides,
})

describe('doesMessageUrlMatch', () => {
    it.each([
        ['no display rule', undefined, true],
        ['contains (default)', { trigger: 'url', url: '/pricing' }, true],
        ['contains, no match', { trigger: 'url', url: '/billing' }, false],
        ['exact', { trigger: 'url', url: 'https://app.example.com/pricing?plan=pro', url_match: 'exact' }, true],
        ['exact, no match', { trigger: 'url', url: 'https://app.example.com/pricing', url_match: 'exact' }, false],
        ['regex', { trigger: 'url', url: '^https://app\\.example\\.com/pric', url_match: 'regex' }, true],
        ['invalid regex', { trigger: 'url', url: '([', url_match: 'regex' }, false],
        ['url trigger without a url', { trigger: 'url' }, false],
    ] as const)('%s', (_, display, expected) => {
        expect(
            doesMessageUrlMatch(
                message({ display: display as InAppMessage['display'] }),
                'https://app.example.com/pricing?plan=pro'
            )
        ).toBe(expected)
    })
})

describe('selectPopupMessages', () => {
    it('keeps unseen popup formats that are due, newest first', () => {
        const messages = [
            message({ id: 'older-modal', created_at: '2026-11-01T10:00:00Z' }),
            message({ id: 'newer-banner', format: 'banner', created_at: '2026-11-03T10:00:00Z', placement: 'both' }),
            message({ id: 'full-screen', format: 'full_screen', created_at: '2026-11-02T10:00:00Z' }),
            message({ id: 'inbox-only', placement: 'inbox' }),
            message({ id: 'tooltip-without-anchor', format: 'tooltip', anchor: '#not-on-this-page' }),
            message({ id: 'inline', format: 'inline' }),
            message({ id: 'expired', expires_at: '2026-11-19T00:00:00Z' }),
            message({ id: 'shown-elsewhere', shown_at: '2026-11-02T00:00:00Z' }),
            message({ id: 'shown-here' }),
            message({ id: 'mobile-screen', display: { trigger: 'screen', screen_name: 'Home' } }),
            message({ id: 'other-page', display: { trigger: 'url', url: '/settings' } }),
        ]

        const selected = selectPopupMessages(messages, { 'shown-here': true }, NOW, 'https://app.example.com/')

        expect(selected.map((m) => m.id)).toEqual(['newer-banner', 'full-screen', 'older-modal'])
    })

    it('pops up a tooltip only while its anchor is on the page', () => {
        const tooltip = message({ id: 'tooltip', format: 'tooltip', anchor: '#upgrade' })
        expect(selectPopupMessages([tooltip], {}, NOW, undefined)).toEqual([])

        const anchor = document.createElement('button')
        anchor.id = 'upgrade'
        document.body.appendChild(anchor)
        try {
            expect(selectPopupMessages([tooltip], {}, NOW, undefined)).toEqual([tooltip])
        } finally {
            anchor.remove()
        }
    })
})

describe('selectSlotMessage', () => {
    it('picks the newest live inline message for the slot that was not dismissed here', () => {
        const messages = [
            message({ id: 'older', format: 'inline', slot_id: 'home_top', created_at: '2026-11-01T10:00:00Z' }),
            message({ id: 'newer', format: 'inline', slot_id: 'home_top', created_at: '2026-11-02T10:00:00Z' }),
            message({ id: 'dismissed', format: 'inline', slot_id: 'home_top', created_at: '2026-11-03T10:00:00Z' }),
            message({ id: 'other-slot', format: 'inline', slot_id: 'sidebar', created_at: '2026-11-04T10:00:00Z' }),
            message({ id: 'expired', format: 'inline', slot_id: 'home_top', expires_at: '2026-11-19T00:00:00Z' }),
            message({ id: 'modal', slot_id: 'home_top', created_at: '2026-11-05T10:00:00Z' }),
            message({
                id: 'inbox-only',
                format: 'inline',
                slot_id: 'home_top',
                placement: 'inbox',
                created_at: '2026-11-06T10:00:00Z',
            }),
            message({
                id: 'other-page',
                format: 'inline',
                slot_id: 'home_top',
                display: { trigger: 'url', url: '/pricing', url_match: 'contains' },
                created_at: '2026-11-07T10:00:00Z',
            }),
        ]

        expect(selectSlotMessage(messages, 'home_top', { dismissed: true }, NOW, 'https://example.com/home')?.id).toBe(
            'newer'
        )
    })
})

describe('parseInAppBodyHtml', () => {
    it.each([
        [
            'bold, italic and an http link, nested',
            '<p>Hi <strong>there <em>you</em></strong>, <a href="https://example.com/a?x=1&amp;y=2">docs</a></p>',
            [
                [
                    { text: 'Hi ' },
                    { text: 'there ', bold: true },
                    { text: 'you', bold: true, italic: true },
                    { text: ', ' },
                    { text: 'docs', href: 'https://example.com/a?x=1&y=2' },
                ],
            ],
        ],
        [
            'paragraphs, a blank paragraph and a line break',
            '<p>One</p>\n<p></p><p>Two<br>Three</p>',
            [[{ text: 'One' }], [], [{ text: 'Two' }], [{ text: 'Three' }]],
        ],
        [
            'escaped text as written',
            '<p>Sam &lt;b&gt;O&#39;Brien&lt;/b&gt; &amp; Co &#x1F44B;</p>',
            [[{ text: "Sam <b>O'Brien</b> & Co \u{1F44B}" }]],
        ],
        [
            'the text of tags added after this version',
            '<p>A <u>new</u> <span style="color: red">style</span></p><ul><li>one</li><li>two</li></ul>',
            [[{ text: 'A new style' }], [{ text: 'one' }], [{ text: 'two' }]],
        ],
        [
            'no link for a script URL and nothing from a script tag',
            '<a href="javascript:alert(1)">x</a><script>alert(1)</script><!-- note -->y',
            [[{ text: 'xy' }]],
        ],
    ])('reads %s', (_name, html, expected) => {
        expect(parseInAppBodyHtml(html)).toEqual(expected)
    })
})
