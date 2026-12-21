/**
 * @vitest-environment jsdom
 */
import { snapshot } from '@posthog/rrweb-snapshot';
import {
  EventType,
  IncrementalSource,
  NodeType,
  ReplayerEvents,
  type addedNodeMutation,
  type eventWithTime,
  type mutationData,
} from '@posthog/rrweb-types';
import { Replayer } from '../../src/replay';

// WebKit's HTML parser starts a new text node every 65,536 characters, so a
// long `<style>` is recorded as several text nodes, cut anywhere.
describe.each([false, true])(
  'a style whose text is cut into several text nodes (virtual DOM: %s)',
  (isSync) => {
    let replayer: Replayer;
    let headId: number;

    const styleId = 1000;
    const inMedia = [
      '@media (min-width: 1600px){.a:hover{max-width:25%}.b{max-wid',
      'th:50%}}.c{color:red}',
    ];
    const adapted = (css: string) =>
      css.replace('.a:hover{', '.a:hover,\n.a.\\:hover{');

    beforeEach(() => {
      // jsdom reports every piece that is not a stylesheet on its own
      const error = console.error;
      vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
        if (!String(args[0]).includes('Could not parse CSS stylesheet')) {
          error(...args);
        }
      });
      const event: eventWithTime = {
        type: EventType.DomContentLoaded,
        timestamp: 1,
        data: {},
      };
      replayer = new Replayer([event, event]);
      const doc = replayer.iframe.contentDocument!;
      snapshot(doc, { mirror: replayer.mirror });
      headId = replayer.mirror.getId(doc.head);
    });

    afterEach(() => {
      replayer.destroy();
      document.body.innerHTML = '';
      vi.restoreAllMocks();
    });

    function apply(data: Partial<mutationData>, sync = isSync) {
      (
        replayer as unknown as {
          applyMutation: (data: mutationData, isSync: boolean) => void;
        }
      ).applyMutation(
        {
          source: IncrementalSource.Mutation,
          removes: [],
          adds: [],
          texts: [],
          attributes: [],
          ...data,
        },
        sync,
      );
    }

    // what the end of a fast-forward does: the virtual DOM is copied to the DOM
    const flush = () =>
      (
        replayer as unknown as { emitter: { emit: (type: string) => void } }
      ).emitter.emit(ReplayerEvents.Flush);

    const cachedStylesheets = () =>
      (
        replayer as unknown as {
          cache: { stylesWithHoverClass: Map<string, string> };
        }
      ).cache.stylesWithHoverClass.size;

    const text = (id: number, textContent: string): addedNodeMutation => ({
      parentId: styleId,
      nextId: null,
      node: { type: NodeType.Text, id, textContent, isStyle: true },
    });

    const styleAdds = (...pieces: string[]): addedNodeMutation[] => [
      {
        parentId: headId,
        nextId: null,
        node: {
          type: NodeType.Element,
          id: styleId,
          tagName: 'style',
          attributes: {},
          childNodes: [],
        },
      },
      ...pieces.map((piece, index) => text(styleId + 1 + index, piece)),
    ];

    const addStyle = (...pieces: string[]) =>
      apply({ adds: styleAdds(...pieces) });

    const texts = () => {
      const mirror = replayer.usingVirtualDom
        ? replayer.virtualDom.mirror
        : replayer.mirror;
      return Array.from(
        mirror.getNode(styleId)!.childNodes as ArrayLike<{
          textContent: string | null;
        }>,
      ).map((node) => node.textContent);
    };

    it('adapts the pieces of an added style as one stylesheet', () => {
      addStyle(...inMedia);

      expect(texts()).toEqual([adapted(inMedia.join('')), '']);
    });

    it('keeps text nodes that each hold whole rules apart', () => {
      addStyle('.a:hover{top:0}', '.b{top:0}');
      apply({ adds: [text(styleId + 3, '.c:hover{top:0}')] });

      expect(texts()).toEqual([
        '.a:hover,\n.a.\\:hover{top:0}',
        '.b{top:0}',
        '.c:hover,\n.c.\\:hover{top:0}',
      ]);
    });

    it('adapts again when a later mutation adds the rest of a rule', () => {
      addStyle(inMedia[0]);
      apply({ adds: [text(styleId + 2, inMedia[1])] });

      expect(texts()).toEqual([adapted(inMedia.join('')), '']);
    });

    it('keeps the text of a piece whose other piece is removed', () => {
      addStyle(...inMedia);
      apply({ removes: [{ id: styleId + 2, parentId: styleId }] });

      // what a browser makes of the first piece alone
      expect(texts()).toEqual([adapted(inMedia[0]) + '}}']);
    });

    it('takes a changed piece as it was recorded', () => {
      addStyle(...inMedia);
      const merged = inMedia.join('');
      // what `style.normalize()` records
      apply({
        removes: [{ id: styleId + 2, parentId: styleId }],
        texts: [{ id: styleId + 1, value: merged }],
      });

      expect(texts()).toEqual([merged]);
    });

    it('joins a changed piece with the piece it completes', () => {
      addStyle(...inMedia);
      apply({ texts: [{ id: styleId + 2, value: 'th:75%}}' }] });

      expect(texts()).toEqual([adapted(inMedia[0] + 'th:75%}}'), '']);
    });

    // Adapting changes nothing in this text, so the node holds the same text
    // before and after `style.normalize()`.
    it('takes a changed piece as recorded when adapting changes nothing', () => {
      const pieces = ['@media (min-width: 1600px){.b{max-wid', 'th:50%}}'];
      addStyle(...pieces);
      apply({
        removes: [{ id: styleId + 2, parentId: styleId }],
        texts: [{ id: styleId + 1, value: pieces.join('') }],
      });

      expect(texts()).toEqual([pieces.join('')]);
    });

    it('drops the text of a piece that a mutation empties', () => {
      addStyle(...inMedia);
      apply({ texts: [{ id: styleId + 2, value: '' }] });

      expect(texts()).toEqual([adapted(inMedia[0]) + '}}', '']);
    });

    // A seek copies the DOM into the virtual DOM, and its end copies it back.
    // These choose the mode of each step themselves, so they run once.
    describe.runIf(!isSync)('across a fast-forward', () => {
      const realTexts = () =>
        Array.from(replayer.mirror.getNode(styleId)!.childNodes).map(
          (node) => node.textContent,
        );
      const firstPiece = { id: styleId + 1, parentId: styleId };
      // what the parser makes of the second piece alone
      const secondAlone = 'th:50%;.c{color:red}}}';

      it('gives a piece back its own text when a fast-forward removes the other', () => {
        addStyle(...inMedia);
        apply({ removes: [firstPiece] }, true);
        flush();

        expect(realTexts()).toEqual([secondAlone]);
      });

      it('gives a piece back its own text when a mutation after a fast-forward removes the other', () => {
        apply({ adds: styleAdds(...inMedia) }, true);
        flush();
        apply({ removes: [firstPiece] }, false);

        expect(realTexts()).toEqual([secondAlone]);
      });

      it('joins a piece that a mutation after a fast-forward adds', () => {
        apply({ adds: styleAdds(inMedia[0]) }, true);
        flush();
        apply({ adds: [text(styleId + 2, inMedia[1])] }, false);

        expect(realTexts()).toEqual([adapted(inMedia.join('')), '']);
      });

      it('joins a piece that a mutation after a fast-forward changes', () => {
        apply({ adds: styleAdds(...inMedia) }, true);
        flush();
        apply({ texts: [{ id: styleId + 2, value: 'th:75%}}' }] }, false);

        expect(realTexts()).toEqual([adapted(inMedia[0] + 'th:75%}}'), '']);
      });
    });

    describe('a run of pieces that changes with every mutation', () => {
      const open = '@media (min-width: 1px){';
      const rule = (index: number) => `.r${index}:hover{top:${index}px}`;

      it('stops adapting a run that keeps growing, and replays it as recorded', () => {
        addStyle(open);
        const pieces = [open];
        for (let index = 0; index < 50; index++) {
          pieces.push(rule(index));
          apply({ adds: [text(styleId + 2 + index, rule(index))] });
        }

        expect(texts()).toEqual(pieces);
        // one for each piece alone, and a few for the run
        expect(cachedStylesheets()).toBeLessThan(pieces.length + 10);
      });

      it('stops adapting a run whose last piece keeps changing', () => {
        addStyle(...inMedia);
        let last = '';
        for (let index = 0; index < 50; index++) {
          last = `th:${index}%}}`;
          apply({ texts: [{ id: styleId + 2, value: last }] });
        }

        expect(texts()).toEqual([inMedia[0], last]);
        expect(cachedStylesheets()).toBeLessThan(12);
      });
    });
  },
);
