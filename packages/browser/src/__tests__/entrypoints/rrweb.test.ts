import path from 'path'
import { pathToFileURL } from 'url'
import type * as Rrweb from '@posthog/rrweb'
import type { eventWithTime } from '@posthog/rrweb'

// Runs against the minified bundle that the PostHog app's player imports as `posthog-js/rrweb`,
// because the bug this guards against only exists after minification.

// The bundle is loaded at runtime through a computed specifier, and its types come from
// `@posthog/rrweb`, which it re-exports. TypeScript resolves a literal specifier even in a dynamic
// `import()`, so a literal path into `dist` would make `check-types` need posthog-js's own build.
const loadBundle = (): Promise<typeof Rrweb> =>
    import(/* @vite-ignore */ pathToFileURL(path.resolve(__dirname, '../../../dist/rrweb.js')).href)

const CLICKED_NODE_ID = 5
const ELEMENT_NODE_TYPE = 2

describe('rrweb bundle', () => {
    let replayer: Rrweb.Replayer | undefined
    let target: HTMLElement | undefined

    afterEach(() => {
        replayer?.destroy()
        target?.remove()
        replayer = undefined
        target = undefined
    })

    it('restarts the click animation for every replayed click, not only the first', async () => {
        const { Replayer, EventType, IncrementalSource, MouseInteractions } = await loadBundle()

        const domContentLoaded = (): eventWithTime => ({ timestamp: 1, type: EventType.DomContentLoaded, data: {} })
        const click = (): eventWithTime => ({
            timestamp: 1,
            type: EventType.IncrementalSnapshot,
            data: {
                source: IncrementalSource.MouseInteraction,
                type: MouseInteractions.Click,
                id: CLICKED_NODE_ID,
                x: 10,
                y: 20,
            },
        })

        // Replayer needs at least 2 events.
        replayer = new Replayer([domContentLoaded(), domContentLoaded()], { mouseTail: false })
        target = document.createElement('button')
        document.body.appendChild(target)
        replayer.getMirror().add(target, {
            type: ELEMENT_NODE_TYPE,
            tagName: 'button',
            attributes: {},
            childNodes: [],
            id: CLICKED_NODE_ID,
        })

        const internals = replayer as unknown as {
            mouse: HTMLElement
            applyIncremental: (event: eventWithTime, isSync: boolean) => void
        }
        const mouse = internals.mouse
        const classesAtReflow: string[] = []
        // The animation restarts only when the browser reflows between the class being removed and
        // added back. The build minifies with terser's `pure_getters`, which deletes a reflow written
        // as a bare property read (`el.offsetWidth`), so the replayer has to use a method call.
        vi.spyOn(mouse, 'getBoundingClientRect').mockImplementation(() => {
            classesAtReflow.push(mouse.className)
            return {} as DOMRect
        })

        internals.applyIncremental(click(), false)
        internals.applyIncremental(click(), false)
        internals.applyIncremental(click(), false)

        expect(classesAtReflow).toHaveLength(3)
        classesAtReflow.forEach((classes) => expect(classes.split(' ')).not.toContain('active'))
        expect(mouse.classList.contains('active')).toBe(true)
    })
})
