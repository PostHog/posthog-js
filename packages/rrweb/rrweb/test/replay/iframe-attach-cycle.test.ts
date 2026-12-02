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

const element = (
  tagName: string,
  id: number,
  childNodes: serializedNodeWithId[] = [],
  rootId?: number,
): serializedNodeWithId => ({
  type: NodeType.Element,
  tagName,
  attributes: {},
  childNodes,
  id,
  ...(rootId ? { rootId } : {}),
});

// A document that holds one iframe.
const documentWithIframe = (
  id: number,
  iframeId: number,
): serializedNodeWithId => ({
  type: NodeType.Document,
  id,
  childNodes: [
    element(
      'html',
      id + 1,
      [element('body', id + 2, [element('iframe', iframeId, [], id)], id)],
      id,
    ),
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
        element('html', 2, [
          element('head', 3),
          element('body', 4, [element('iframe', 5)]),
        ]),
      ],
    },
    initialOffset: { top: 0, left: 0 },
  },
};

const lastEvent: eventWithTime = {
  type: EventType.IncrementalSnapshot,
  timestamp: 1100,
  data: { source: IncrementalSource.ViewportResize, width: 800, height: 600 },
};

// Document 1000 holds iframe 900 and is also queued for iframe 900.
const selfNesting = documentWithIframe(1000, 900);
// Documents 1000 and 2000 each hold the iframe that the other is queued for.
const first = documentWithIframe(1000, 901);
const second = documentWithIframe(2000, 900);

// Recorded content is untrusted, so a recording can describe nesting that no
// page has. The player must still stop.
describe('a queued iframe document that ends up inside itself', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it.each([
    [
      'its own iframe',
      2,
      'live',
      // iframe 900 does not exist yet, so the player queues this document;
      // attached to iframe 5 it builds iframe 900, which takes the queued one
      [attach(1010, 900, selfNesting), attach(1020, 5, selfNesting)],
    ],
    [
      'its own iframe',
      2,
      'fast-forward',
      [attach(1010, 900, selfNesting), attach(1020, 5, selfNesting)],
    ],
    [
      'its own iframe',
      2,
      'fast-forward in the virtual DOM',
      [attach(1010, 900, selfNesting), attach(1020, 5, selfNesting)],
    ],
    [
      'the iframe of a document it holds',
      3,
      'live',
      [
        attach(1010, 900, first),
        attach(1011, 901, second),
        attach(1020, 5, first),
      ],
    ],
    [
      'the iframe of a document it holds',
      3,
      'fast-forward',
      [
        attach(1010, 900, first),
        attach(1011, 901, second),
        attach(1020, 5, first),
      ],
    ],
    [
      'the iframe of a document it holds',
      3,
      'fast-forward in the virtual DOM',
      [
        attach(1010, 900, first),
        attach(1011, 901, second),
        attach(1020, 5, first),
      ],
    ],
  ])(
    'attaches a document queued for %s at most %i times (%s)',
    async (_name, limit, mode, attaches) => {
      vi.useFakeTimers();
      let ticks = 0;
      vi.spyOn(performance, 'now').mockImplementation(
        () => Date.now() + ++ticks / 1000,
      );
      const proto = Replayer.prototype as unknown as {
        attachDocumentToIframe: (...args: unknown[]) => unknown;
      };
      const original = proto.attachDocumentToIframe;
      let calls = 0;
      vi.spyOn(proto, 'attachDocumentToIframe').mockImplementation(function (
        this: unknown,
        ...args: unknown[]
      ) {
        calls += 1;
        // stop a runaway recursion long before memory or the stack runs out
        if (calls > 10) throw new Error('runaway attach');
        return original.apply(this, args);
      });

      const replayer = new Replayer([fullSnapshot, ...attaches, lastEvent], {
        logger: { ...console, warn: vi.fn(), error: vi.fn() },
        useVirtualDom: mode === 'fast-forward in the virtual DOM',
      });
      vi.spyOn(replayer.iframe.contentWindow!, 'scrollTo').mockImplementation(
        () => {},
      );
      try {
        if (mode === 'live') {
          replayer.play(0);
          await vi.advanceTimersByTimeAsync(200);
        } else {
          replayer.pause(50);
          await vi.advanceTimersByTimeAsync(50);
        }
      } catch {
        // the cap above throws; the assertion below reports it
      }
      replayer.destroy();

      expect(calls).toBeLessThanOrEqual(limit);
    },
  );
});
