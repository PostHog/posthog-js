import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Browser } from 'puppeteer';
import {
  EventType,
  IncrementalSource,
  NodeType,
  type eventWithTime,
  type serializedNodeWithId,
} from '@posthog/rrweb-types';
import type { Replayer } from '../../src/replay';
import { launchPuppeteer } from '../utils';
import * as path from 'path';

let browser: Browser;
beforeAll(async () => {
  browser = await launchPuppeteer();
});
afterAll(async () => {
  await browser?.close();
});

// WebKit's HTML parser starts a new text node every 65,536 characters.
const WEBKIT_TEXT_NODE_LENGTH = 65536;

/**
 * The two text nodes WebKit makes of a `<style>` whose text reaches the limit
 * inside a media block for wide screens. `column` is the class of the rule
 * that comes after the cut.
 */
function styleCutInsideMedia(column: string): [string, string] {
  let css = '';
  let rules = 0;
  while (css.length < WEBKIT_TEXT_NODE_LENGTH - 150) {
    css += `.filler-${rules++}{padding:1px 2px}`;
  }
  css += '@media (min-width: 1600px){';
  while (css.length < WEBKIT_TEXT_NODE_LENGTH + 50) {
    css += `.wide-${rules++}{margin:0}`;
  }
  css += `.${column}{max-width:66.67%}}@layer base{.${column}{color:red}}`;
  return [
    css.slice(0, WEBKIT_TEXT_NODE_LENGTH),
    css.slice(WEBKIT_TEXT_NODE_LENGTH),
  ];
}

function events(): eventWithTime[] {
  let id = 1;
  const element = (
    tagName: string,
    attributes: Record<string, string>,
    childNodes: serializedNodeWithId[],
  ): serializedNodeWithId => ({
    type: NodeType.Element,
    tagName,
    attributes,
    childNodes,
    id: id++,
  });
  const styleText = (textContent: string): serializedNodeWithId => ({
    type: NodeType.Text,
    textContent,
    isStyle: true,
    id: id++,
  });
  const head = element('head', {}, [
    element('style', {}, styleCutInsideMedia('in-snapshot').map(styleText)),
  ]);
  const body = element('body', {}, [
    element('div', { class: 'in-snapshot' }, []),
    element('div', { class: 'in-mutation' }, []),
  ]);
  const html = element('html', {}, [head, body]);
  const addedStyle = element('style', {}, []);
  return [
    {
      type: EventType.Meta,
      data: { href: 'http://localhost', width: 390, height: 700 },
      timestamp: 1000,
    },
    {
      type: EventType.FullSnapshot,
      data: {
        node: { type: NodeType.Document, childNodes: [html], id: id++ },
        initialOffset: { top: 0, left: 0 },
      },
      timestamp: 1001,
    },
    {
      type: EventType.IncrementalSnapshot,
      data: {
        source: IncrementalSource.Mutation,
        removes: [],
        texts: [],
        attributes: [],
        adds: [
          { parentId: head.id, nextId: null, node: addedStyle },
          ...styleCutInsideMedia('in-mutation').map((piece) => ({
            parentId: addedStyle.id,
            nextId: null,
            node: styleText(piece),
          })),
        ],
      },
      timestamp: 1500,
    },
    {
      type: EventType.IncrementalSnapshot,
      data: { source: IncrementalSource.MouseMove, positions: [] },
      timestamp: 3000,
    },
  ];
}

it.each([false, true])(
  'keeps the rules of a style cut into two text nodes inside their media block and layer (virtual DOM: %s)',
  async (useVirtualDom) => {
    const page = await browser.newPage();
    try {
      await page.addScriptTag({
        path: path.resolve(__dirname, '../../dist/rrweb.umd.cjs'),
      });
      const result = await page.evaluate(
        (events, useVirtualDom) => {
          const { rrweb } = window as unknown as {
            rrweb: { Replayer: typeof Replayer };
          };
          const replayer = new rrweb.Replayer(events, { useVirtualDom });
          replayer.pause(2000);
          const doc = replayer.iframe.contentDocument!;
          const read = (selector: string) => {
            const style = getComputedStyle(doc.querySelector(selector)!);
            return { maxWidth: style.maxWidth, color: style.color };
          };
          return {
            width: doc.defaultView!.innerWidth,
            inSnapshot: read('.in-snapshot'),
            inMutation: read('.in-mutation'),
          };
        },
        events(),
        useVirtualDom,
      );

      // a 390px wide page is not a wide screen, and the layer still applies
      const expected = { maxWidth: 'none', color: 'rgb(255, 0, 0)' };
      expect(result).toEqual({
        width: 390,
        inSnapshot: expected,
        inMutation: expected,
      });
    } finally {
      await page.close();
    }
  },
);
