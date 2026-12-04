/**
 * @vitest-environment jsdom
 */
import { Replayer } from '../../src/replay';
import {
  EventType,
  IncrementalSource,
  NodeType,
  type eventWithTime,
  type serializedNodeWithId,
} from '@posthog/rrweb-types';

const IFRAME_ID = 5;
const DOCUMENT_ID = 10;
const NESTED_IFRAME_ID = 16;
const NESTED_DOCUMENT_ID = 30;

// The recorder gives every node of an iframe document that document's id.
const nodesIn = (rootId?: number) => ({
  element: (
    tagName: string,
    id: number,
    childNodes: serializedNodeWithId[] = [],
  ): serializedNodeWithId => ({
    type: NodeType.Element,
    tagName,
    attributes: {},
    childNodes,
    id,
    ...(rootId ? { rootId } : {}),
  }),
  text: (textContent: string, id: number): serializedNodeWithId => ({
    type: NodeType.Text,
    textContent,
    id,
    ...(rootId ? { rootId } : {}),
  }),
});

const top = nodesIn();
const outer = nodesIn(DOCUMENT_ID);
const nested = nodesIn(NESTED_DOCUMENT_ID);

// The document keeps its ids between attaches, as it does when the recorder
// serializes the same document again after a full snapshot.
const outerDocument = (
  bodyChildren: serializedNodeWithId[],
): serializedNodeWithId => ({
  type: NodeType.Document,
  id: DOCUMENT_ID,
  childNodes: [
    outer.element('html', 11, [
      outer.element('head', 12),
      outer.element('body', 13, bodyChildren),
    ]),
  ],
});

const attach = (
  timestamp: number,
  parentId: number,
  node: serializedNodeWithId,
): eventWithTime => ({
  type: EventType.IncrementalSnapshot,
  timestamp,
  data: {
    source: IncrementalSource.Mutation,
    texts: [],
    attributes: [],
    removes: [],
    adds: [{ parentId, nextId: null, node }],
    isAttachIframe: true,
  },
});

const fullSnapshot: eventWithTime = {
  type: EventType.FullSnapshot,
  timestamp: 1000,
  data: {
    node: {
      type: NodeType.Document,
      id: 1,
      childNodes: [
        top.element('html', 2, [
          top.element('head', 3),
          top.element('body', 4, [top.element('iframe', IFRAME_ID)]),
        ]),
      ],
    },
    initialOffset: { top: 0, left: 0 },
  },
};

const lastEvent: eventWithTime = {
  type: EventType.IncrementalSnapshot,
  timestamp: 1100,
  data: {
    source: IncrementalSource.ViewportResize,
    width: 800,
    height: 600,
  },
};

describe('attaching an iframe document that was attached before', () => {
  let replayer: Replayer;
  let warn: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    let ticks = 0;
    vi.spyOn(performance, 'now').mockImplementation(
      () => Date.now() + ++ticks / 1000,
    );
  });

  afterEach(() => {
    replayer?.destroy();
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  async function replay(
    events: eventWithTime[],
    mode: string,
    onBuild?: (node: Node, context: { id: number }) => void,
  ) {
    warn = vi.fn();
    replayer = new Replayer(events, {
      logger: { ...console, warn },
      useVirtualDom: mode === 'fast-forward in the virtual DOM',
      plugins: onBuild ? [{ onBuild }] : [],
    });
    vi.spyOn(replayer.iframe.contentWindow!, 'scrollTo').mockImplementation(
      () => {},
    );
    if (mode === 'live') {
      replayer.play(0);
      await vi.advanceTimersByTimeAsync(200);
    } else {
      replayer.pause(50);
      await vi.advanceTimersByTimeAsync(50);
    }
    return replayer.iframe.contentDocument!.querySelector('iframe')!
      .contentDocument!;
  }

  it.each(['live', 'fast-forward', 'fast-forward in the virtual DOM'])(
    'shows the content of the last attach (%s)',
    async (mode) => {
      const attached = await replay(
        [
          fullSnapshot,
          // the copy from an earlier attach, which the recorder sends first
          attach(
            1010,
            IFRAME_ID,
            outerDocument([outer.element('p', 14, [outer.text('stale', 15)])]),
          ),
          // the document as it is now: one node is gone and others are new
          attach(
            1020,
            IFRAME_ID,
            outerDocument([
              outer.element('div', 20, [outer.text('current', 21)]),
              outer.element('ul', 22),
            ]),
          ),
          // a later change under a node that only the new copy has
          {
            type: EventType.IncrementalSnapshot,
            timestamp: 1030,
            data: {
              source: IncrementalSource.Mutation,
              texts: [],
              attributes: [],
              removes: [],
              adds: [
                { parentId: 22, nextId: null, node: outer.element('li', 23) },
                {
                  parentId: 23,
                  nextId: null,
                  node: outer.text('added later', 24),
                },
              ],
            },
          },
          lastEvent,
        ],
        mode,
      );

      expect(attached.body.textContent).toBe('currentadded later');
      expect(attached.body.querySelector('p')).toBeNull();

      const mirror = replayer.getMirror();
      expect(mirror.getNode(21)).toBe(
        attached.body.querySelector('div')!.firstChild,
      );
      expect(mirror.getNode(23)).toBe(attached.body.querySelector('li'));
      expect(mirror.has(14)).toBe(false);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  // A cross-origin child sends its document once and the recorder sends that
  // copy before the current copy of the parent, so nothing attaches it again.
  it.each(['live', 'fast-forward', 'fast-forward in the virtual DOM'])(
    'keeps the document of an iframe inside the replaced document (%s)',
    async (mode) => {
      const nestedIframe = () => outer.element('iframe', NESTED_IFRAME_ID);
      const attached = await replay(
        [
          fullSnapshot,
          attach(
            1010,
            IFRAME_ID,
            outerDocument([
              outer.element('p', 14, [outer.text('stale', 15)]),
              nestedIframe(),
            ]),
          ),
          attach(1015, NESTED_IFRAME_ID, {
            type: NodeType.Document,
            id: NESTED_DOCUMENT_ID,
            childNodes: [
              nested.element('html', 31, [
                nested.element('head', 32),
                nested.element('body', 33, [
                  nested.element('span', 34, [nested.text('child', 35)]),
                ]),
              ]),
            ],
          }),
          attach(
            1020,
            IFRAME_ID,
            outerDocument([
              outer.element('div', 20, [outer.text('current', 21)]),
              nestedIframe(),
            ]),
          ),
          lastEvent,
        ],
        mode,
      );

      expect(attached.body.querySelector('div')!.textContent).toBe('current');
      expect(attached.body.querySelector('p')).toBeNull();
      const child = attached.body.querySelector('iframe')!.contentDocument!;
      expect(child.body.textContent).toBe('child');
      expect(replayer.getMirror().getNode(35)).toBe(
        child.querySelector('span')!.firstChild,
      );
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it('does not attach a kept document to an iframe the new copy lacks', async () => {
    const attached = await replay(
      [
        fullSnapshot,
        attach(
          1010,
          IFRAME_ID,
          outerDocument([outer.element('iframe', NESTED_IFRAME_ID)]),
        ),
        attach(1015, NESTED_IFRAME_ID, {
          type: NodeType.Document,
          id: NESTED_DOCUMENT_ID,
          childNodes: [nested.element('html', 31)],
        }),
        attach(1020, IFRAME_ID, outerDocument([])),
        // the same iframe id shows up later with no document of its own
        {
          type: EventType.IncrementalSnapshot,
          timestamp: 1030,
          data: {
            source: IncrementalSource.Mutation,
            texts: [],
            attributes: [],
            removes: [],
            adds: [
              {
                parentId: 13,
                nextId: null,
                node: outer.element('iframe', NESTED_IFRAME_ID),
              },
            ],
          },
        },
        lastEvent,
      ],
      'live',
    );

    const later = attached.body.querySelector('iframe')!;
    expect(replayer.getMirror().getId(later.contentDocument)).toBe(-1);
  });

  const sameDocument = () =>
    outerDocument([outer.element('p', 14, [outer.text('same', 15)])]);

  // Each full snapshot leaves another load listener on an iframe, so one
  // navigation makes the recorder send the same document several times.
  it.each(['live', 'fast-forward'])(
    'builds a document once when the same copy is attached again (%s)',
    async (mode) => {
      let builds = 0;
      const attached = await replay(
        [
          fullSnapshot,
          attach(1010, IFRAME_ID, sameDocument()),
          attach(1011, IFRAME_ID, sameDocument()),
          attach(1012, IFRAME_ID, sameDocument()),
          lastEvent,
        ],
        mode,
        (_node, { id }) => {
          if (id === 14) builds++;
        },
      );

      expect(builds).toBe(1);
      expect(attached.body.textContent).toBe('same');
      expect(replayer.getMirror().getNode(14)).toBe(
        attached.body.querySelector('p'),
      );
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it.each(['live', 'fast-forward', 'fast-forward in the virtual DOM'])(
    'builds the same copy again when the document changed in between (%s)',
    async (mode) => {
      const attached = await replay(
        [
          fullSnapshot,
          attach(1010, IFRAME_ID, sameDocument()),
          {
            type: EventType.IncrementalSnapshot,
            timestamp: 1015,
            data: {
              source: IncrementalSource.Mutation,
              texts: [],
              attributes: [],
              removes: [],
              adds: [
                { parentId: 13, nextId: null, node: outer.element('span', 25) },
              ],
            },
          },
          attach(1020, IFRAME_ID, sameDocument()),
          lastEvent,
        ],
        mode,
      );

      expect(attached.body.querySelector('span')).toBeNull();
      expect(attached.body.textContent).toBe('same');
      expect(replayer.getMirror().has(25)).toBe(false);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  // At a full snapshot the recorder sends the stored copy of every iframe
  // first and the current copies after, so the copies of one iframe are not
  // next to each other.
  it.each(['live', 'fast-forward'])(
    'builds each document once when the copies of two iframes alternate (%s)',
    async (mode) => {
      const OTHER_IFRAME_ID = 6;
      const OTHER_DOCUMENT_ID = 40;
      const other = nodesIn(OTHER_DOCUMENT_ID);
      const otherDocument = (): serializedNodeWithId => ({
        type: NodeType.Document,
        id: OTHER_DOCUMENT_ID,
        childNodes: [
          other.element('html', 41, [
            other.element('head', 42),
            other.element('body', 43, [
              other.element('p', 44, [other.text('other', 45)]),
            ]),
          ]),
        ],
      });
      const builds: Record<number, number> = { 14: 0, 44: 0 };
      await replay(
        [
          {
            type: EventType.FullSnapshot,
            timestamp: 1000,
            data: {
              node: {
                type: NodeType.Document,
                id: 1,
                childNodes: [
                  top.element('html', 2, [
                    top.element('head', 3),
                    top.element('body', 4, [
                      top.element('iframe', IFRAME_ID),
                      top.element('iframe', OTHER_IFRAME_ID),
                    ]),
                  ]),
                ],
              },
              initialOffset: { top: 0, left: 0 },
            },
          },
          attach(1010, IFRAME_ID, sameDocument()),
          attach(1011, OTHER_IFRAME_ID, otherDocument()),
          attach(1012, IFRAME_ID, sameDocument()),
          attach(1013, OTHER_IFRAME_ID, otherDocument()),
          lastEvent,
        ],
        mode,
        (_node, { id }) => {
          if (id in builds) builds[id]++;
        },
      );

      expect(builds).toEqual({ 14: 1, 44: 1 });
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it.each(['live', 'fast-forward', 'fast-forward in the virtual DOM'])(
    'looks up the documents inside a replaced document once, however deep (%s)',
    async (mode) => {
      // each document holds the iframe of the next one
      const chain = [DOCUMENT_ID, 30, 50, 70];
      const iframeIn = (documentId: number) => documentId + 6;
      const link = (documentId: number, label: string) => {
        const nodes = nodesIn(documentId);
        const last = documentId === chain[chain.length - 1];
        return {
          type: NodeType.Document,
          id: documentId,
          childNodes: [
            nodes.element('html', documentId + 1, [
              nodes.element('head', documentId + 2),
              nodes.element('body', documentId + 3, [
                nodes.element('p', documentId + 4, [
                  nodes.text(label, documentId + 5),
                ]),
                ...(last
                  ? []
                  : [nodes.element('iframe', iframeIn(documentId))]),
              ]),
            ]),
          ],
        } as serializedNodeWithId;
      };
      const lookups = vi.spyOn(
        Replayer.prototype as unknown as {
          documentsAttachedInside: (...args: unknown[]) => unknown;
        },
        'documentsAttachedInside',
      );

      let attached = await replay(
        [
          fullSnapshot,
          ...chain.map((documentId, depth) =>
            attach(
              1010 + depth,
              depth === 0 ? IFRAME_ID : iframeIn(chain[depth - 1]),
              link(documentId, `level ${depth}`),
            ),
          ),
          attach(1020, IFRAME_ID, link(DOCUMENT_ID, 'level 0 again')),
          lastEvent,
        ],
        mode,
      );

      expect(lookups).toHaveBeenCalledTimes(1);
      const labels = [attached.body.querySelector('p')!.textContent];
      for (let depth = 1; depth < chain.length; depth++) {
        attached = attached.body.querySelector('iframe')!.contentDocument!;
        labels.push(attached.body.querySelector('p')!.textContent);
      }
      expect(labels).toEqual([
        'level 0 again',
        'level 1',
        'level 2',
        'level 3',
      ]);
      expect(warn).not.toHaveBeenCalled();
    },
  );
});
