import * as fs from 'fs';
import * as path from 'path';
import type * as puppeteer from 'puppeteer';
import { vi } from 'vitest';
import 'construct-style-sheets-polyfill';
import type { recordOptions } from '../src/types';
import {
  listenerHandler,
  eventWithTime,
  EventType,
  IncrementalSource,
  MouseInteractions,
  NodeType,
  styleSheetRuleData,
  selectionData,
} from '@posthog/rrweb-types';
import type { elementNode } from '@posthog/rrweb-types';
import {
  assertSnapshot,
  getServerURL,
  launchPuppeteer,
  startServer,
  waitForRAF,
  waitForCondition,
} from './utils';
import type { Server } from 'http';

interface ISuite {
  code: string;
  browser: puppeteer.Browser;
  page: puppeteer.Page;
  events: eventWithTime[];
}

interface IWindow extends Window {
  rrweb: {
    record: ((
      options: recordOptions<eventWithTime>,
    ) => listenerHandler | undefined) & {
      takeFullSnapshot: (isCheckout?: boolean | undefined) => void;
    };

    freezePage(): void;
    addCustomEvent<T>(tag: string, payload: T): void;
  };
  emit: (e: eventWithTime) => undefined;
}

const setup = function (this: ISuite, content: string): ISuite {
  const ctx = {} as ISuite;

  beforeAll(async () => {
    ctx.browser = await launchPuppeteer({
      devtools: true,
    });

    const bundlePath = path.resolve(__dirname, '../dist/rrweb.umd.cjs');
    ctx.code = fs.readFileSync(bundlePath, 'utf8');
  });

  beforeEach(async () => {
    ctx.page = await ctx.browser.newPage();
    await ctx.page.goto('about:blank');
    await ctx.page.setContent(content);
    await ctx.page.evaluate(ctx.code);

    ctx.events = [];
    await ctx.page.exposeFunction('emit', (e: eventWithTime) => {
      if (e.type === EventType.DomContentLoaded || e.type === EventType.Load) {
        return;
      }
      ctx.events.push(e);
    });

    ctx.page.on('console', (msg) => console.log('PAGE LOG:', msg.text()));
  });

  afterEach(async () => {
    await ctx.page.close();
  });

  afterAll(async () => {
    await ctx.browser?.close();
  });

  return ctx;
};

describe('record', function (this: ISuite) {
  vi.setConfig({ testTimeout: 10_000 });

  const ctx: ISuite = setup.call(
    this,
    `
      <!DOCTYPE html>
      <html>
        <body>
          <input type="text" size="40" />
        </body>
      </html>
    `,
  );

  it('records a text mutation flood once and replays its final value', async () => {
    const result = await ctx.page.evaluate(async () => {
      const { record, Replayer, EventType, IncrementalSource } = (
        window as unknown as {
          rrweb: typeof import('../src');
        }
      ).rrweb;
      const span = document.createElement('span');
      span.textContent = 'initial';
      document.body.appendChild(span);
      const events: eventWithTime[] = [];
      const stop = record({ emit: (event) => events.push(event) })!;
      for (let i = 0; i < 2000; i++) span.firstChild!.textContent = String(i);
      await new Promise((resolve) => setTimeout(resolve, 0));
      stop();
      const texts = events.flatMap((event) =>
        event.type === EventType.IncrementalSnapshot &&
        event.data.source === IncrementalSource.Mutation
          ? event.data.texts
          : [],
      );
      const replayer = new Replayer(events);
      replayer.pause(
        events[events.length - 1].timestamp - events[0].timestamp + 1,
      );
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      const replayed =
        replayer.iframe.contentDocument!.querySelector('span')!.textContent;
      replayer.destroy();
      return { texts, replayed };
    });
    expect(result.texts).toEqual([{ id: expect.any(Number), value: '1999' }]);
    expect(result.replayed).toBe('1999');
  });

  // Resting offset from a real silk-sheet recording where the reveal scroll clamped to 0.
  const SILK_SHEET_RESTING_Y = 787;

  const scrollData = () =>
    ctx.events
      .filter(
        (e) =>
          e.type === EventType.IncrementalSnapshot &&
          e.data.source === IncrementalSource.Scroll,
      )
      .map((e) => {
        const d = e.data as { id: number; x: number; y: number };
        return { id: d.id, x: d.x, y: d.y };
      });

  const setupScrolledContainerBeforeRecord = async (
    initialScrollTop: number,
  ): Promise<void> => {
    await ctx.page.evaluate((top: number) => {
      const container = document.createElement('div');
      container.setAttribute(
        'style',
        'overflow: auto; height: 100px; width: 100px;',
      );
      const tall = document.createElement('div');
      tall.setAttribute('style', 'height: 3000px; width: 50px;');
      container.appendChild(tall);
      document.body.appendChild(container);
      container.scrollTop = top;
      (window as unknown as { __container: HTMLElement }).__container =
        container;
    }, initialScrollTop);
    await waitForRAF(ctx.page);
  };

  const recordSilkSheetClampToZero = async (
    restingY: number,
  ): Promise<number> => {
    await ctx.page.evaluate(() => {
      const container = document.createElement('div');
      container.id = 'reveal-container';
      container.setAttribute(
        'style',
        'overflow: auto; height: 100px; width: 100%;',
      );
      const child = document.createElement('div');
      child.setAttribute('style', 'height: 10px;');
      container.appendChild(child);
      document.body.appendChild(container);
      (
        window as unknown as { __container: HTMLElement; __child: HTMLElement }
      ).__container = container;
      (
        window as unknown as { __container: HTMLElement; __child: HTMLElement }
      ).__child = child;
    });
    await waitForRAF(ctx.page);

    const expectedId = await ctx.page.evaluate((top: number) => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({ emit: (window as unknown as IWindow).emit });
      const { __container } = window as unknown as { __container: HTMLElement };
      __container.scrollTop = top;
      __container.dispatchEvent(new Event('scroll'));
      return (
        record as unknown as { mirror: { getId(n: Node): number } }
      ).mirror.getId(__container);
    }, restingY);
    await waitForRAF(ctx.page);

    await ctx.page.evaluate((top: number) => {
      const { __container, __child } = window as unknown as {
        __container: HTMLElement;
        __child: HTMLElement;
      };
      __child.style.height = '3000px';
      __container.scrollTop = top;
      __container.dispatchEvent(new Event('scrollend'));
    }, restingY);
    await waitForRAF(ctx.page);

    return expectedId;
  };

  it('will only have one full snapshot without checkout config', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({
        emit: (window as unknown as IWindow).emit,
      });
    });
    let count = 30;
    while (count--) {
      await ctx.page.type('input', 'a');
    }
    await ctx.page.waitForTimeout(50);
    const metaCount = ctx.events.filter(
      (e) => e.type === EventType.Meta,
    ).length;
    const fullSnapshotCount = ctx.events.filter(
      (e) => e.type === EventType.FullSnapshot,
    ).length;
    const inputCount = ctx.events.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        (e.data as { source: number }).source === IncrementalSource.Input,
    ).length;
    const mouseInteractionCount = ctx.events.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        (e.data as { source: number }).source ===
          IncrementalSource.MouseInteraction,
    ).length;
    expect(metaCount).toBe(1);
    expect(fullSnapshotCount).toBe(1);
    expect(inputCount).toBe(30);
    expect(mouseInteractionCount).toBeGreaterThanOrEqual(0);
  });

  it('can checkout full snapshot by count', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({
        emit: (window as unknown as IWindow).emit,
        checkoutEveryNth: 10,
      });
    });
    let count = 30;
    while (count--) {
      await ctx.page.type('input', 'a');
    }
    await ctx.page.waitForTimeout(50);
    const metaCount = ctx.events.filter(
      (e) => e.type === EventType.Meta,
    ).length;
    const fullSnapshotCount = ctx.events.filter(
      (e) => e.type === EventType.FullSnapshot,
    ).length;
    const inputCount = ctx.events.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        (e.data as { source: number }).source === IncrementalSource.Input,
    ).length;
    const mouseInteractionCount = ctx.events.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        (e.data as { source: number }).source ===
          IncrementalSource.MouseInteraction,
    ).length;
    expect(metaCount).toBe(4);
    expect(fullSnapshotCount).toBe(4);
    expect(inputCount).toBe(30);
    expect(mouseInteractionCount).toBeGreaterThanOrEqual(0);

    expect(ctx.events[1].type).toBe(EventType.FullSnapshot);
    expect(ctx.events[13].type).toBe(EventType.FullSnapshot);
    expect(ctx.events[25].type).toBe(EventType.FullSnapshot);
    expect(ctx.events[37].type).toBe(EventType.FullSnapshot);
  });

  it('can checkout full snapshot by time', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({
        emit: (window as unknown as IWindow).emit,
        checkoutEveryNms: 500,
      });
    });
    await ctx.page.type('input', 'a');
    await ctx.page.waitForTimeout(300);
    expect(
      ctx.events.filter((event: eventWithTime) => event.type === EventType.Meta)
        .length,
    ).toEqual(1); // before first automatic snapshot
    expect(
      ctx.events.filter(
        (event: eventWithTime) => event.type === EventType.FullSnapshot,
      ).length,
    ).toEqual(1); // before first automatic snapshot
    await ctx.page.waitForTimeout(200);
    await ctx.page.type('input', 'a');
    await ctx.page.waitForTimeout(10);
    expect(
      ctx.events.filter((event: eventWithTime) => event.type === EventType.Meta)
        .length,
    ).toEqual(2);
    expect(
      ctx.events.filter(
        (event: eventWithTime) => event.type === EventType.FullSnapshot,
      ).length,
    ).toEqual(2);
  });

  it('is safe to checkout during async callbacks', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({
        emit: (window as unknown as IWindow).emit,
        checkoutEveryNth: 2,
      });
      const p = document.createElement('p');
      const span = document.createElement('span');
      setTimeout(() => {
        document.body.appendChild(p);
        p.appendChild(span);
        document.body.removeChild(document.querySelector('input')!);
      }, 0);
      setTimeout(() => {
        span.innerText = 'test';
      }, 10);
      setTimeout(() => {
        p.removeChild(span);
        document.body.appendChild(span);
      }, 10);
    });
    await ctx.page.waitForTimeout(100);
    await assertSnapshot(ctx.events);
  });

  it('should record scroll position', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({
        emit: (window as unknown as IWindow).emit,
      });
      const p = document.createElement('p');
      p.innerText = 'testtesttesttesttesttesttesttesttesttest';
      p.setAttribute('style', 'overflow: auto; height: 1px; width: 1px;');
      document.body.appendChild(p);
      p.scrollTop = 10;
      p.scrollLeft = 10;
    });
    await waitForRAF(ctx.page);
    await assertSnapshot(ctx.events);
  });

  it('should record the resting scroll offset on scrollend', async () => {
    await setupScrolledContainerBeforeRecord(745);

    const expectedId = await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({ emit: (window as unknown as IWindow).emit });
      const c = (window as unknown as { __container: HTMLElement }).__container;
      c.dispatchEvent(new Event('scrollend'));
      return (
        record as unknown as { mirror: { getId(n: Node): number } }
      ).mirror.getId(c);
    });
    await waitForRAF(ctx.page);

    expect(expectedId).toBeGreaterThan(0);
    expect(scrollData()).toEqual([{ id: expectedId, x: 0, y: 745 }]);
  });

  it.each([
    ['scroll then scrollend', ['scroll', 'scrollend']],
    ['scrollend then scroll', ['scrollend', 'scroll']],
  ] as const)(
    'should not emit a duplicate when %s fires at the same offset',
    async (_label, eventOrder) => {
      await setupScrolledContainerBeforeRecord(300);

      const expectedId = await ctx.page.evaluate((order: string[]) => {
        const { record } = (window as unknown as IWindow).rrweb;
        record({ emit: (window as unknown as IWindow).emit });
        const c = (window as unknown as { __container: HTMLElement }).__container;
        order.forEach((type) => c.dispatchEvent(new Event(type)));
        return (
          record as unknown as { mirror: { getId(n: Node): number } }
        ).mirror.getId(c);
      }, [...eventOrder]);
      await waitForRAF(ctx.page);

      expect(expectedId).toBeGreaterThan(0);
      expect(scrollData()).toEqual([{ id: expectedId, x: 0, y: 300 }]);
    },
  );

  it('should recover the resting offset via scrollend after a scroll clamped to 0', async () => {
    await ctx.page.evaluate(() => {
      const container = document.createElement('div');
      container.setAttribute(
        'style',
        'overflow: auto; height: 100px; width: 100px;',
      );
      const child = document.createElement('div');
      child.setAttribute('style', 'height: 10px; width: 50px;'); // not scrollable yet
      container.appendChild(child);
      document.body.appendChild(container);
      (
        window as unknown as { __container: HTMLElement; __child: HTMLElement }
      ).__container = container;
      (
        window as unknown as { __container: HTMLElement; __child: HTMLElement }
      ).__child = child;
    });
    await waitForRAF(ctx.page);

    const expectedId = await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({ emit: (window as unknown as IWindow).emit });
      const { __container } = window as unknown as { __container: HTMLElement };
      __container.scrollTop = 745;
      __container.dispatchEvent(new Event('scroll'));
      return (
        record as unknown as { mirror: { getId(n: Node): number } }
      ).mirror.getId(__container);
    });
    await waitForRAF(ctx.page);

    await ctx.page.evaluate(() => {
      const { __container, __child } = window as unknown as {
        __container: HTMLElement;
        __child: HTMLElement;
      };
      __child.style.height = '3000px';
      __container.scrollTop = 745;
      __container.dispatchEvent(new Event('scrollend'));
    });
    await waitForRAF(ctx.page);

    const data = scrollData().filter((d) => d.id === expectedId);
    expect(expectedId).toBeGreaterThan(0);
    expect(data[0].y).toBe(0);
    expect(data[data.length - 1].y).toBe(745);
  });

  it('should record the resting window scroll offset on scrollend', async () => {
    await ctx.page.evaluate(() => {
      document.body.style.height = '5000px';
      window.scrollTo(0, 500);
    });
    await waitForRAF(ctx.page);

    const expectedId = await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({ emit: (window as unknown as IWindow).emit });
      document.dispatchEvent(new Event('scrollend'));
      return (
        record as unknown as { mirror: { getId(n: Node): number } }
      ).mirror.getId(document);
    });
    await waitForRAF(ctx.page);

    expect(expectedId).toBeGreaterThan(0);
    expect(scrollData()).toEqual([{ id: expectedId, x: 0, y: 500 }]);
  });

  it('should record the resting offset when another element scrolls in the same throttle window', async () => {
    const ids = await ctx.page.evaluate((restingY: number) => {
      // Hide scrollend from the recorder, as on Safari before 26.2.
      window.addEventListener(
        'scrollend',
        (e) => e.stopImmediatePropagation(),
        true,
      );
      const make = (contentHeight: string) => {
        const container = document.createElement('div');
        container.setAttribute(
          'style',
          'overflow: auto; height: 100px; width: 100px;',
        );
        const child = document.createElement('div');
        child.setAttribute('style', `height: ${contentHeight}; width: 50px;`);
        container.appendChild(child);
        document.body.appendChild(container);
        return { container, child };
      };
      const reveal = make('10px');
      const sibling = make('3000px');

      const { record } = (window as unknown as IWindow).rrweb;
      // A long window keeps the browser's own queued scroll events inside it.
      record({
        emit: (window as unknown as IWindow).emit,
        sampling: { scroll: 1000 },
      });
      reveal.container.scrollTop = restingY;
      reveal.container.dispatchEvent(new Event('scroll'));
      sibling.container.scrollTop = 300;
      sibling.container.dispatchEvent(new Event('scroll'));
      reveal.child.style.height = '3000px';
      reveal.container.scrollTop = restingY;
      reveal.container.dispatchEvent(new Event('scroll'));
      const { mirror } = record as unknown as {
        mirror: { getId(n: Node): number };
      };
      return {
        reveal: mirror.getId(reveal.container),
        sibling: mirror.getId(sibling.container),
      };
    }, SILK_SHEET_RESTING_Y);
    await ctx.page.waitForTimeout(1200);

    const reveal = scrollData().filter((d) => d.id === ids.reveal);
    const sibling = scrollData().filter((d) => d.id === ids.sibling);
    expect(reveal[0].y).toBe(0);
    expect(reveal[reveal.length - 1].y).toBe(SILK_SHEET_RESTING_Y);
    expect(sibling[sibling.length - 1].y).toBe(300);
  });

  it('should record silk sheet resting offset after clamp-to-0', async () => {
    const restingY = SILK_SHEET_RESTING_Y;
    const expectedId = await recordSilkSheetClampToZero(restingY);

    const data = scrollData().filter((d) => d.id === expectedId);
    expect(expectedId).toBeGreaterThan(0);
    expect(data).toEqual([
      { id: expectedId, x: 0, y: 0 },
      { id: expectedId, x: 0, y: restingY },
    ]);
  });

  it('should record a later scroll offset after scrollend recovery', async () => {
    const restingY = SILK_SHEET_RESTING_Y;
    const expectedId = await recordSilkSheetClampToZero(restingY);

    await ctx.page.evaluate(() => {
      const c = (window as unknown as { __container: HTMLElement }).__container;
      c.scrollTop = 900;
      c.dispatchEvent(new Event('scroll'));
    });
    await waitForRAF(ctx.page);

    const data = scrollData().filter((d) => d.id === expectedId);
    expect(data).toEqual([
      { id: expectedId, x: 0, y: 0 },
      { id: expectedId, x: 0, y: restingY },
      { id: expectedId, x: 0, y: 900 },
    ]);
  });

  it('should replay recorded silk sheet reveal offset end-to-end', async () => {
    const restingY = SILK_SHEET_RESTING_Y;
    await recordSilkSheetClampToZero(restingY);

    const recordedEvents = [...ctx.events];
    const firstTimestamp =
      recordedEvents.find((e) => e.type === EventType.FullSnapshot)?.timestamp ??
      recordedEvents[0].timestamp;
    const lastTimestamp = recordedEvents[recordedEvents.length - 1].timestamp;

    await ctx.page.evaluate(
      ({ events, pauseAt }) => {
        const { Replayer } = (
          window as unknown as {
            rrweb: { Replayer: new (e: eventWithTime[]) => { pause: (t: number) => void } };
          }
        ).rrweb;
        const replayer = new Replayer(events);
        replayer.pause(pauseAt);
      },
      { events: recordedEvents, pauseAt: lastTimestamp - firstTimestamp + 200 },
    );

    const iframe = await ctx.page.$('iframe');
    const contentDocument = await iframe!.contentFrame()!;
    expect(
      await contentDocument!.$eval(
        '#reveal-container',
        (element: Element) => element.scrollTop,
      ),
    ).toEqual(restingY);
  });

  it('should record selection event', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({
        emit: (window as unknown as IWindow).emit,
      });
      const startNode = document.createElement('p');

      startNode.innerText =
        'Lorem ipsum dolor sit amet consectetur adipisicing elit.';

      const endNode = document.createElement('span');
      endNode.innerText =
        'nihil ipsum officiis pariatur laboriosam quas,corrupti vero vitae minus.';

      document.body.appendChild(startNode);
      document.body.appendChild(endNode);

      const selection = window.getSelection();
      const range = new Range();

      range.setStart(startNode!.firstChild!, 10);
      range.setEnd(endNode!.firstChild!, 2);

      selection?.addRange(range);
    });
    await waitForRAF(ctx.page);
    const selectionData = ctx.events
      .filter(({ type, data }) => {
        return (
          type === EventType.IncrementalSnapshot &&
          data.source === IncrementalSource.Selection
        );
      })
      .map((ev) => ev.data as selectionData);

    expect(selectionData.length).toEqual(1);
    expect(selectionData[0].ranges[0].startOffset).toEqual(10);
    expect(selectionData[0].ranges[0].endOffset).toEqual(2);
  });

  it('can add custom event', async () => {
    await ctx.page.evaluate(() => {
      const { record, addCustomEvent } = (window as unknown as IWindow).rrweb;
      record({
        emit: (window as unknown as IWindow).emit,
      });
      addCustomEvent<number>('tag1', 1);
      addCustomEvent<{ a: string }>('tag2', {
        a: 'b',
      });
    });
    await ctx.page.waitForTimeout(50);
    await assertSnapshot(ctx.events);
  });

  it('captures stylesheet rules', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;

      record({
        emit: (window as unknown as IWindow).emit,
      });

      const styleElement = document.createElement('style');
      document.head.appendChild(styleElement);

      const styleSheet = <CSSStyleSheet>styleElement.sheet;
      // begin: pre-serialization
      const ruleIdx0 = styleSheet.insertRule('body { background: #000; }');
      const ruleIdx1 = styleSheet.insertRule('body { background: #111; }');

      styleSheet.deleteRule(ruleIdx1);
      // end: pre-serialization
      setTimeout(() => {
        styleSheet.insertRule('body { color: #fff; }');
      }, 0);
      setTimeout(() => {
        styleSheet.deleteRule(ruleIdx0);
      }, 5);
      setTimeout(() => {
        styleSheet.insertRule('body { color: #ccc; }');
      }, 10);
    });
    await ctx.page.waitForTimeout(50);
    const styleSheetRuleEvents = ctx.events.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        e.data.source === IncrementalSource.StyleSheetRule,
    );
    const addRules = styleSheetRuleEvents.filter((e) =>
      Boolean((e.data as styleSheetRuleData).adds),
    );
    const removeRuleCount = styleSheetRuleEvents.filter((e) =>
      Boolean((e.data as styleSheetRuleData).removes),
    ).length;
    // pre-serialization insert/delete should be ignored
    expect(addRules.length).toEqual(2);
    expect((addRules[0].data as styleSheetRuleData).adds).toEqual([
      {
        index: 0,
        rule: 'body { color: #fff; }',
      },
    ]);
    expect((addRules[1].data as styleSheetRuleData).adds).toEqual([
      {
        index: 0,
        rule: 'body { color: #ccc; }',
      },
    ]);
    expect(removeRuleCount).toEqual(1);
    await assertSnapshot(ctx.events);
  });

  it('does not emit stylesheet mutations when the native operation fails', async () => {
    const exceptionNames = await ctx.page.evaluate(async () => {
      const styleElement = document.createElement('style');
      styleElement.textContent = 'body { color: black; }';
      document.head.appendChild(styleElement);

      const { record } = (window as unknown as IWindow).rrweb;
      record({ emit: (window as unknown as IWindow).emit });

      const sheet = styleElement.sheet!;
      const names: string[] = [];
      try {
        sheet.insertRule('body { color: red; }', sheet.cssRules.length + 1);
      } catch (error) {
        names.push((error as DOMException).name);
      }
      try {
        sheet.deleteRule(sheet.cssRules.length);
      } catch (error) {
        names.push((error as DOMException).name);
      }
      try {
        await sheet.replace('body { color: blue; }');
      } catch (error) {
        names.push((error as DOMException).name);
      }
      try {
        sheet.replaceSync('body { color: green; }');
      } catch (error) {
        names.push((error as DOMException).name);
      }
      return names;
    });
    await waitForRAF(ctx.page);

    expect(exceptionNames).toEqual([
      'IndexSizeError',
      'IndexSizeError',
      'NotAllowedError',
      'NotAllowedError',
    ]);
    expect(
      ctx.events.filter(
        (event) =>
          event.type === EventType.IncrementalSnapshot &&
          event.data.source === IncrementalSource.StyleSheetRule,
      ),
    ).toHaveLength(0);
  });

  it('does not expose recorder emission errors through CSSOM calls', async () => {
    const threw = await ctx.page.evaluate(() => {
      const sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [sheet];

      const { record } = (window as unknown as IWindow).rrweb;
      let shouldThrow = false;
      record({
        emit() {
          if (shouldThrow) throw new Error('emit failed');
        },
      });
      shouldThrow = true;

      try {
        sheet.insertRule('body { color: blue; }');
        return false;
      } catch {
        return true;
      }
    });

    expect(threw).toBe(false);
  });

  it.each(['document', 'shadow root'] as const)(
    'keeps recording when a %s has a non-configurable adoptedStyleSheets property',
    async (kind) => {
      const pageErrors: string[] = [];
      ctx.page.on('pageerror', (error) => pageErrors.push(error.message));
      const result = await ctx.page.evaluate(async (kind) => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const target =
          kind === 'document' ? document : host.attachShadow({ mode: 'open' });
        const prototype =
          kind === 'document' ? Document.prototype : ShadowRoot.prototype;
        const descriptor = Object.getOwnPropertyDescriptor(
          prototype,
          'adoptedStyleSheets',
        )!;
        Object.defineProperty(target, 'adoptedStyleSheets', {
          ...descriptor,
          configurable: false,
        });
        const initial = new CSSStyleSheet();
        initial.replaceSync(
          '.initial-adopted-stylesheet-marker { color: green; }',
        );
        target.adoptedStyleSheets = [initial];
        const errors: string[] = [];
        const stop = (window as unknown as IWindow).rrweb.record({
          emit: (window as unknown as IWindow).emit,
          errorHandler: (error) => {
            errors.push(String(error));
            return true;
          },
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        const sheet = new CSSStyleSheet();
        sheet.replaceSync('body { color: green; }');
        target.adoptedStyleSheets = [sheet];
        document.querySelector('input')!.click();
        stop?.();
        const after = Object.getOwnPropertyDescriptor(
          target,
          'adoptedStyleSheets',
        )!;
        return {
          started: typeof stop === 'function',
          errors,
          preserved:
            after.get === descriptor.get &&
            after.set === descriptor.set &&
            !after.configurable,
          adopted: target.adoptedStyleSheets[0] === sheet,
        };
      }, kind);
      await waitForRAF(ctx.page);

      expect(result).toEqual({
        started: true,
        errors: [],
        preserved: true,
        adopted: true,
      });
      expect(pageErrors).toEqual([]);
      expect(
        ctx.events.some((event) => event.type === EventType.FullSnapshot),
      ).toBe(true);
      expect(
        ctx.events.flatMap((event) =>
          event.type === EventType.IncrementalSnapshot &&
          event.data.source === IncrementalSource.AdoptedStyleSheet
            ? event.data.styles?.flatMap((style) =>
                style.rules.map(({ rule }) => rule),
              ) ?? []
            : [],
        ),
      ).toEqual(['.initial-adopted-stylesheet-marker { color: green; }']);
      expect(
        ctx.events.some(
          (event) =>
            event.type === EventType.IncrementalSnapshot &&
            event.data.source === IncrementalSource.MouseInteraction,
        ),
      ).toBe(true);
    },
  );

  it.each(['document', 'shadow root'] as const)(
    'does not record a rejected stylesheet through overlapping %s observers from separate bundles',
    async (kind) => {
      const firstRecord = await ctx.page.evaluateHandle(
        () => (window as unknown as IWindow).rrweb.record,
      );
      await ctx.page.evaluate(ctx.code);
      const result = await ctx.page.evaluate(async (kind, firstRecord) => {
        const element = document.createElement('div');
        document.body.appendChild(element);
        const target =
          kind === 'document'
            ? document
            : element.attachShadow({ mode: 'open' });
        const span = document.createElement('span');
        (target === document ? document.body : target).appendChild(span);
        const initial = new CSSStyleSheet();
        initial.replaceSync('span { color: rgb(1, 2, 3); }');
        target.adoptedStyleSheets = [initial];
        const iframe = document.createElement('iframe');
        document.body.appendChild(iframe);
        const foreignSheet = new (
          iframe.contentWindow as IWindow & typeof globalThis
        ).CSSStyleSheet();
        foreignSheet.replaceSync('.rejected-stylesheet-marker { color: red; }');
        let nativeError: string | undefined;
        try {
          target.adoptedStyleSheets = [foreignSheet];
        } catch (error) {
          nativeError = (error as DOMException).name;
        }
        const nativeLength = target.adoptedStyleSheets.length;
        const nativeColor = getComputedStyle(span).color;
        target.adoptedStyleSheets = [initial];
        const records = [
          firstRecord,
          (window as unknown as IWindow).rrweb.record,
        ];
        const events: eventWithTime[][] = [[], []];
        const stops = events.map(
          (observerEvents, index) =>
            records[index]({
              emit: (event) => observerEvents.push(event),
            })!,
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
        const counts = events.map((observerEvents) => observerEvents.length);
        target.adoptedStyleSheets = [foreignSheet];
        const rejectedEvents = events.map(
          (observerEvents, index) => observerEvents.length - counts[index],
        );
        const recordedRejectedCSS = events.map((observerEvents) =>
          JSON.stringify(observerEvents).includes('rejected-stylesheet-marker'),
        );
        const nativeMatchesControl =
          target.adoptedStyleSheets.length === nativeLength &&
          getComputedStyle(span).color === nativeColor;
        const accepted = new CSSStyleSheet();
        accepted.replaceSync('.accepted-stylesheet-marker { color: green; }');
        target.adoptedStyleSheets = [accepted];
        const recordedAcceptedCSS = events.some((observerEvents) =>
          JSON.stringify(observerEvents).includes('accepted-stylesheet-marker'),
        );
        stops.reverse().forEach((stop) => stop());
        return {
          nativeError,
          nativeMatchesControl,
          rejectedEvents,
          recordedRejectedCSS,
          recordedAcceptedCSS,
        };
      }, kind, firstRecord);
      await firstRecord.dispose();
      expect(result).toEqual({
        nativeError: 'NotAllowedError',
        nativeMatchesControl: true,
        rejectedEvents: [0, 0],
        recordedRejectedCSS: [false, false],
        recordedAcceptedCSS: true,
      });
    },
  );

  it.each(['document', 'shadow root'] as const)(
    'stops recording adopted stylesheets through a retained %s wrapper',
    async (kind) => {
      const result = await ctx.page.evaluate(async (kind) => {
        const element = document.createElement('div');
        document.body.appendChild(element);
        const target =
          kind === 'document'
            ? document
            : element.attachShadow({ mode: 'open' });
        const span = document.createElement('span');
        (target === document ? document.body : target).appendChild(span);
        const events: eventWithTime[] = [];
        const stop = (window as unknown as IWindow).rrweb.record({
          emit: (event) => events.push(event),
        })!;
        await new Promise((resolve) => setTimeout(resolve, 0));
        const hook = Object.getOwnPropertyDescriptor(
          target,
          'adoptedStyleSheets',
        )!;
        Object.defineProperty(target, 'adoptedStyleSheets', {
          configurable: true,
          get: hook.get,
          set(sheets: CSSStyleSheet[]) {
            hook.set!.call(this, sheets);
          },
        });
        const activeSheet = new CSSStyleSheet();
        activeSheet.replaceSync('span { color: rgb(1, 2, 3); }');
        target.adoptedStyleSheets = [activeSheet];
        const activeColor = getComputedStyle(span).color;
        const captured = JSON.stringify(events).includes('rgb(1, 2, 3)');
        stop();
        const countAfterStop = events.length;
        const stoppedSheet = new CSSStyleSheet();
        stoppedSheet.replaceSync('span { color: rgb(4, 5, 6); }');
        target.adoptedStyleSheets = [stoppedSheet];
        return {
          activeColor,
          captured,
          stoppedColor: getComputedStyle(span).color,
          eventsAfterStop: events.length - countAfterStop,
        };
      }, kind);
      expect(result).toEqual({
        activeColor: 'rgb(1, 2, 3)',
        captured: true,
        stoppedColor: 'rgb(4, 5, 6)',
        eventsAfterStop: 0,
      });
    },
  );

  it('captures consecutive stylesheet replacements', async () => {
    await ctx.page.evaluate(async () => {
      const sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [sheet];

      const { record } = (window as unknown as IWindow).rrweb;
      record({ emit: (window as unknown as IWindow).emit });

      await Promise.all([
        sheet.replace('body { color: blue; }'),
        sheet.replace('body { color: red; }'),
      ]);
    });
    await waitForRAF(ctx.page);

    expect(
      ctx.events
        .filter(
          (event) =>
            event.type === EventType.IncrementalSnapshot &&
            event.data.source === IncrementalSource.StyleSheetRule,
        )
        .map((event) => (event.data as styleSheetRuleData).replace),
    ).toEqual(['body { color: blue; }', 'body { color: red; }']);
  });

  it('records stylesheet replacement before immediately following rules', async () => {
    await ctx.page.evaluate(async () => {
      const sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [sheet];

      const { record } = (window as unknown as IWindow).rrweb;
      record({ emit: (window as unknown as IWindow).emit });

      const replacement = sheet.replace('body { color: blue; }');
      sheet.insertRule('html { color: red; }');
      await replacement;
    });
    await waitForRAF(ctx.page);

    const operations = ctx.events
      .filter(
        (event) =>
          event.type === EventType.IncrementalSnapshot &&
          event.data.source === IncrementalSource.StyleSheetRule,
      )
      .map((event) => {
        const data = event.data as styleSheetRuleData;
        return data.replace ? 'replace' : data.adds ? 'insert' : 'other';
      });

    expect(operations).toEqual(['replace', 'insert']);
  });

  it('releases queued mutations when a replacement does not settle', async () => {
    const capturedTimeout = await ctx.page.evaluate(() => {
      const originalReplace = CSSStyleSheet.prototype.replace;
      const originalSetTimeout = window.setTimeout;
      try {
        CSSStyleSheet.prototype.replace = function () {
          return new Promise<CSSStyleSheet>(() => undefined);
        };

        const sheet = new CSSStyleSheet();
        document.adoptedStyleSheets = [sheet];

        const { record } = (window as unknown as IWindow).rrweb;
        record({ emit: (window as unknown as IWindow).emit });

        let timeoutHandler: (() => void) | undefined;
        window.setTimeout = ((handler: TimerHandler) => {
          if (typeof handler === 'function') timeoutHandler = handler;
          return 1;
        }) as typeof window.setTimeout;

        void sheet.replace('body { color: blue; }');
        sheet.insertRule('html { color: red; }');
        timeoutHandler?.();
        return Boolean(timeoutHandler);
      } finally {
        window.setTimeout = originalSetTimeout;
        CSSStyleSheet.prototype.replace = originalReplace;
      }
    });
    await waitForRAF(ctx.page);

    expect(capturedTimeout).toBe(true);
    expect(
      ctx.events
        .filter(
          (event) =>
            event.type === EventType.IncrementalSnapshot &&
            event.data.source === IncrementalSource.StyleSheetRule,
        )
        .map((event) => {
          const data = event.data as styleSheetRuleData;
          return data.replace ? 'replace' : data.adds ? 'insert' : 'other';
        }),
    ).toEqual(['insert']);
  });

  it('captures the final stylesheet when a replacement settles after the queue timeout', async () => {
    await ctx.page.evaluate(async () => {
      const originalReplace = CSSStyleSheet.prototype.replace;
      const originalInsertRule = CSSStyleSheet.prototype.insertRule;
      const originalSetTimeout = window.setTimeout;
      try {
        let resolveReplacement: (() => void) | undefined;
        CSSStyleSheet.prototype.replace = function () {
          return new Promise<CSSStyleSheet>((resolve) => {
            resolveReplacement = () => {
              originalInsertRule.call(this, 'body { color: blue; }');
              resolve(this);
            };
          });
        };

        const sheet = new CSSStyleSheet();
        document.adoptedStyleSheets = [sheet];

        const { record } = (window as unknown as IWindow).rrweb;
        record({ emit: (window as unknown as IWindow).emit });

        let timeoutHandler: (() => void) | undefined;
        window.setTimeout = ((handler: TimerHandler) => {
          if (typeof handler === 'function') timeoutHandler = handler;
          return 1;
        }) as typeof window.setTimeout;

        const replacement = sheet.replace('body { color: blue; }');
        sheet.insertRule('html { color: red; }');
        timeoutHandler?.();
        resolveReplacement?.();
        await replacement;
      } finally {
        window.setTimeout = originalSetTimeout;
        CSSStyleSheet.prototype.replace = originalReplace;
      }
    });
    await waitForRAF(ctx.page);

    const mutations = ctx.events.filter(
      (event) =>
        event.type === EventType.IncrementalSnapshot &&
        event.data.source === IncrementalSource.StyleSheetRule,
    );
    expect(
      mutations.map((event) => {
        const data = event.data as styleSheetRuleData;
        return data.replace ? 'replace' : data.adds ? 'insert' : 'other';
      }),
    ).toEqual(['insert', 'replace']);
    expect((mutations[1].data as styleSheetRuleData).replace).toContain(
      'html { color: red; }',
    );
    expect((mutations[1].data as styleSheetRuleData).replace).toContain(
      'body { color: blue; }',
    );
  });

  it('orders stylesheet declarations behind pending replacements', async () => {
    await ctx.page.evaluate(async () => {
      const sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [sheet];

      const { record } = (window as unknown as IWindow).rrweb;
      record({ emit: (window as unknown as IWindow).emit });

      const replacement = sheet.replace('body { color: blue; }');
      const index = sheet.insertRule('html { color: red; }');
      (sheet.cssRules[index] as CSSStyleRule).style.setProperty(
        'background',
        'black',
      );
      await replacement;
    });
    await waitForRAF(ctx.page);

    expect(
      ctx.events
        .filter(
          (event) =>
            event.type === EventType.IncrementalSnapshot &&
            (event.data.source === IncrementalSource.StyleSheetRule ||
              event.data.source === IncrementalSource.StyleDeclaration),
        )
        .map((event) => event.data.source),
    ).toEqual([
      IncrementalSource.StyleSheetRule,
      IncrementalSource.StyleSheetRule,
      IncrementalSource.StyleDeclaration,
    ]);
  });

  it('preserves the promise returned by a patched stylesheet replacement', async () => {
    const preservesPromiseIdentity = await ctx.page.evaluate(async () => {
      const originalReplace = CSSStyleSheet.prototype.replace;
      try {
        let nativeResult: Promise<CSSStyleSheet> | undefined;
        CSSStyleSheet.prototype.replace = function (text: string) {
          nativeResult = originalReplace.call(this, text);
          return nativeResult;
        };

        const sheet = new CSSStyleSheet();
        document.adoptedStyleSheets = [sheet];

        const { record } = (window as unknown as IWindow).rrweb;
        record({ emit: (window as unknown as IWindow).emit });

        const result = sheet.replace('body { color: blue; }');
        const isSamePromise = result === nativeResult;
        sheet.insertRule('html { color: red; }');
        await result;
        return isSamePromise;
      } finally {
        CSSStyleSheet.prototype.replace = originalReplace;
      }
    });
    await waitForRAF(ctx.page);

    expect(preservesPromiseIdentity).toBe(true);
    expect(
      ctx.events
        .filter(
          (event) =>
            event.type === EventType.IncrementalSnapshot &&
            event.data.source === IncrementalSource.StyleSheetRule,
        )
        .map((event) => {
          const data = event.data as styleSheetRuleData;
          return data.replace ? 'replace' : data.adds ? 'insert' : 'other';
        }),
    ).toEqual(['replace', 'insert']);
  });

  it('does not emit when a proxied stylesheet replacement rejects', async () => {
    const result = await ctx.page.evaluate(async () => {
      const originalReplace = CSSStyleSheet.prototype.replace;
      try {
        let patchedResult: Promise<CSSStyleSheet> | undefined;
        const rejectReplacement = () => {
          patchedResult = Promise.reject(
            new DOMException('Replacement failed', 'NotAllowedError'),
          );
          return patchedResult;
        };
        CSSStyleSheet.prototype.replace = new Proxy(rejectReplacement, {});

        const sheet = new CSSStyleSheet();
        document.adoptedStyleSheets = [sheet];

        const { record } = (window as unknown as IWindow).rrweb;
        record({ emit: (window as unknown as IWindow).emit });

        const returnedResult = sheet.replace('body { color: blue; }');
        let exceptionName: string | undefined;
        try {
          await returnedResult;
        } catch (error) {
          exceptionName = (error as DOMException).name;
        }
        return {
          exceptionName,
          preservesPromiseIdentity: returnedResult === patchedResult,
        };
      } finally {
        CSSStyleSheet.prototype.replace = originalReplace;
      }
    });
    await waitForRAF(ctx.page);

    expect(result).toEqual({
      exceptionName: 'NotAllowedError',
      preservesPromiseIdentity: true,
    });
    expect(
      ctx.events.filter(
        (event) =>
          event.type === EventType.IncrementalSnapshot &&
          event.data.source === IncrementalSource.StyleSheetRule,
      ),
    ).toHaveLength(0);
  });

  it('preserves non-promise stylesheet replacement return values', async () => {
    const preservesReturnValue = await ctx.page.evaluate(() => {
      const originalReplace = CSSStyleSheet.prototype.replace;
      try {
        const returnValue = {};
        Object.defineProperty(returnValue, 'then', {
          get() {
            throw new Error('then getter failed');
          },
        });
        CSSStyleSheet.prototype.replace = function () {
          return returnValue as Promise<CSSStyleSheet>;
        };

        const sheet = new CSSStyleSheet();
        document.adoptedStyleSheets = [sheet];

        const { record } = (window as unknown as IWindow).rrweb;
        record({ emit: (window as unknown as IWindow).emit });

        return sheet.replace('body { color: blue; }') === returnValue;
      } finally {
        CSSStyleSheet.prototype.replace = originalReplace;
      }
    });

    expect(preservesReturnValue).toBe(true);
  });

  it('captures stylesheet rules with deprecated addRule & removeRule properties', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;

      record({
        emit: (window as unknown as IWindow).emit,
      });

      const styleElement = document.createElement('style');
      document.head.appendChild(styleElement);

      const styleSheet = <CSSStyleSheet>styleElement.sheet;
      // begin: pre-serialization
      const ruleIdx0 = styleSheet.addRule('body', 'background: #000;');
      const ruleIdx1 = styleSheet.addRule('body', 'background: #111;');

      styleSheet.removeRule(ruleIdx1);
      // end: pre-serialization
      setTimeout(() => {
        styleSheet.addRule('body', 'color: #fff;');
      }, 0);
      setTimeout(() => {
        styleSheet.removeRule(ruleIdx0);
      }, 5);
      setTimeout(() => {
        styleSheet.addRule('body', 'color: #ccc;');
      }, 10);
    });
    await ctx.page.waitForTimeout(50);
    const styleSheetRuleEvents = ctx.events.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        e.data.source === IncrementalSource.StyleSheetRule,
    );
    const addRules = styleSheetRuleEvents.filter((e) =>
      Boolean((e.data as styleSheetRuleData).adds),
    );
    const removeRuleCount = styleSheetRuleEvents.filter((e) =>
      Boolean((e.data as styleSheetRuleData).removes),
    ).length;
    // pre-serialization insert/delete should be ignored
    expect(addRules.length).toEqual(2);
    expect((addRules[0].data as styleSheetRuleData).adds).toEqual([
      {
        index: 1,
        rule: 'body { color: #fff; }',
      },
    ]);
    expect((addRules[1].data as styleSheetRuleData).adds).toEqual([
      {
        index: 1,
        rule: 'body { color: #ccc; }',
      },
    ]);
    expect(removeRuleCount).toEqual(1);
    await assertSnapshot(ctx.events);
  });

  const captureNestedStylesheetRulesTest = async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;

      record({
        emit: (window as unknown as IWindow).emit,
      });

      const styleElement = document.createElement('style');
      document.head.appendChild(styleElement);

      const styleSheet = <CSSStyleSheet>styleElement.sheet;
      styleSheet.insertRule('@media {}');
      const atMediaRule = styleSheet.cssRules[0] as CSSMediaRule;

      const ruleIdx0 = atMediaRule.insertRule('body { background: #000; }', 0);
      const ruleIdx1 = atMediaRule.insertRule('body { background: #111; }', 0);
      atMediaRule.deleteRule(ruleIdx1);
      setTimeout(() => {
        atMediaRule.insertRule('body { color: #fff; }', 0);
      }, 0);
      setTimeout(() => {
        atMediaRule.deleteRule(ruleIdx0);
      }, 5);
      setTimeout(() => {
        atMediaRule.insertRule('body { color: #ccc; }', 0);
      }, 10);
    });
    await ctx.page.waitForTimeout(50);
    const styleSheetRuleEvents = ctx.events.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        e.data.source === IncrementalSource.StyleSheetRule,
    );
    const addRuleCount = styleSheetRuleEvents.filter((e) =>
      Boolean((e.data as styleSheetRuleData).adds),
    ).length;
    const removeRuleCount = styleSheetRuleEvents.filter((e) =>
      Boolean((e.data as styleSheetRuleData).removes),
    ).length;
    // sync insert/delete should be ignored
    expect(addRuleCount).toEqual(2);
    expect(removeRuleCount).toEqual(1);
    await assertSnapshot(ctx.events);
  };
  it('captures nested stylesheet rules', captureNestedStylesheetRulesTest);

  describe('without CSSGroupingRule support', () => {
    // Safari currently doesn't support CSSGroupingRule, let's test without that
    // https://caniuse.com/?search=CSSGroupingRule
    beforeEach(async () => {
      await ctx.page.evaluate(() => {
        /* @ts-ignore: override CSSGroupingRule */
        CSSGroupingRule = undefined;
      });
      // load a fresh rrweb recorder without CSSGroupingRule
      await ctx.page.evaluate(ctx.code);
    });
    it('captures nested stylesheet rules', captureNestedStylesheetRulesTest);
  });

  it('captures style property changes', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;

      record({
        emit: (window as unknown as IWindow).emit,
        ignoreCSSAttributes: new Set(['color']),
      });

      const styleElement = document.createElement('style');
      document.head.appendChild(styleElement);

      const styleSheet = <CSSStyleSheet>styleElement.sheet;
      styleSheet.insertRule('body { background: #000; }');
      setTimeout(() => {
        // should be ignored
        (styleSheet.cssRules[0] as CSSStyleRule).style.setProperty(
          'color',
          'green',
        );

        // should be captured because we did not block it
        (styleSheet.cssRules[0] as CSSStyleRule).style.setProperty(
          'border-color',
          'green',
        );

        (styleSheet.cssRules[0] as CSSStyleRule).style.removeProperty(
          'background',
        );
      }, 0);
    });
    await ctx.page.waitForTimeout(50);
    await assertSnapshot(ctx.events);
  });

  it('captures inserted style text nodes correctly', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;

      const styleEl = document.createElement(`style`);
      styleEl.append(document.createTextNode('div { color: red; }'));
      styleEl.append(document.createTextNode('section { color: blue; }'));
      document.head.appendChild(styleEl);

      record({
        emit: (window as unknown as IWindow).emit,
      });

      styleEl.append(document.createTextNode('span { color: orange; }'));
      styleEl.append(document.createTextNode('h1 { color: pink; }'));
    });
    await waitForRAF(ctx.page);
    await assertSnapshot(ctx.events);
  });

  it('captures stylesheets with `blob:` url', async () => {
    await ctx.page.evaluate(() => {
      const link1 = document.createElement('link');
      link1.setAttribute('rel', 'stylesheet');
      link1.setAttribute(
        'href',
        URL.createObjectURL(
          new Blob(['body { color: pink; }'], {
            type: 'text/css',
          }),
        ),
      );
      document.head.appendChild(link1);
    });
    await waitForRAF(ctx.page);
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;

      record({
        inlineStylesheet: true,
        emit: (window as unknown as IWindow).emit,
      });
    });
    await waitForRAF(ctx.page);
    await assertSnapshot(ctx.events);
  });

  it('captures mutations on adopted stylesheets', async () => {
    await ctx.page.evaluate(() => {
      return new Promise((resolve) => {
        document.body.innerHTML = `
        <div>div in outermost document</div>
        <iframe></iframe>
      `;

        const sheet = new CSSStyleSheet();
        // Add stylesheet to a document.

        document.adoptedStyleSheets = [sheet];

        const iframe = document.querySelector('iframe');
        const sheet2 = new (
          iframe!.contentWindow! as Window & typeof globalThis
        ).CSSStyleSheet();

        // Add stylesheet to an IFrame document.
        iframe!.contentDocument!.adoptedStyleSheets = [sheet2];
        iframe!.contentDocument!.body.innerHTML = '<h1>h1 in iframe</h1>';

        const { rrweb, emit } = window as unknown as IWindow;
        rrweb.record({
          emit,
        });

        setTimeout(() => {
          sheet.replace!('div { color: yellow; }');
          sheet2.replace!('h1 { color: blue; }');
        }, 0);

        setTimeout(() => {
          sheet.replaceSync!('div { display: inline ; }');
          sheet2.replaceSync!('h1 { font-size: large; }');
        }, 5);

        setTimeout(() => {
          (sheet.cssRules[0] as CSSStyleRule).style.setProperty(
            'color',
            'green',
          );
          (sheet.cssRules[0] as CSSStyleRule).style.removeProperty('display');
          (sheet2.cssRules[0] as CSSStyleRule).style.setProperty(
            'font-size',
            'medium',
            'important',
          );
          sheet2.insertRule('h2 { color: red; }');
        }, 10);

        setTimeout(() => {
          sheet.insertRule('body { border: 2px solid blue; }', 1);
          sheet2.deleteRule(0);
        }, 15);

        setTimeout(() => {
          resolve(undefined);
        }, 20);
      });
    });
    await waitForRAF(ctx.page);
    await assertSnapshot(ctx.events);
  });

  it('observes existing shadow roots discovered while serializing an added iframe', async () => {
    await ctx.page.evaluate(async () => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({
        maskTextSelector: '.mask-me',
        emit: (window as unknown as IWindow).emit,
      });

      const iframe = document.createElement('iframe');
      iframe.srcdoc = `
        <div id="host"></div>
        <script>
          const root = document.querySelector('#host').attachShadow({ mode: 'open' });
          root.innerHTML = '<span id="public">initial</span><span class="mask-me">' + atob('aW5pdGlhbC1wcml2YXRlLXRleHQ=') + '</span><input type="password" value="' + atob('aW5pdGlhbC1wcml2YXRlLXZhbHVl') + '">';
        <\/script>
      `;
      const loaded = new Promise<void>((resolve) => {
        iframe.addEventListener('load', () => resolve(), { once: true });
      });
      document.body.appendChild(iframe);
      await loaded;
      await new Promise((resolve) => setTimeout(resolve, 20));

      const attachedRoot = iframe.contentDocument!.querySelector('div')!.shadowRoot!;
      attachedRoot.querySelector('#public')!.textContent =
        'visible-shadow-mutation';
      attachedRoot.querySelector('input')!.value = 'updated-private-value';
    });
    await waitForRAF(ctx.page);

    const serializedEvents = JSON.stringify(ctx.events);
    expect(serializedEvents).toContain('visible-shadow-mutation');
    expect(serializedEvents).not.toContain('initial-private-text');
    expect(serializedEvents).not.toContain('initial-private-value');
    expect(serializedEvents).not.toContain('updated-private-value');
  });

  it('keeps recording shadow content of a host that is moved or re-inserted', async () => {
    await ctx.page.evaluate(async () => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({ emit: (window as unknown as IWindow).emit });
      const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

      const host = document.createElement('div');
      host.attachShadow({ mode: 'open' }).innerHTML = '<span>initial</span>';
      const other = document.createElement('section');
      document.body.append(host, other);
      await settle();
      const span = host.shadowRoot!.querySelector('span')!;

      // Removed and re-attached within one mutation batch.
      host.remove();
      other.appendChild(host);
      await settle();
      span.textContent = 'after-move';
      await settle();

      // Removed, then re-inserted in a later batch.
      host.remove();
      await settle();
      document.body.appendChild(host);
      await settle();
      span.textContent = 'after-reinsert';
      await settle();
    });
    await waitForRAF(ctx.page);

    const serializedEvents = JSON.stringify(ctx.events);
    expect(serializedEvents).toContain('after-move');
    expect(serializedEvents).toContain('after-reinsert');
  });

  it('keeps shadow changes made while frozen on a host removed and re-inserted', async () => {
    await ctx.page.evaluate(async () => {
      const { record, freezePage } = (window as unknown as IWindow).rrweb;
      record({ emit: (window as unknown as IWindow).emit });
      const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

      const host = document.createElement('div');
      host.attachShadow({ mode: 'open' }).innerHTML = '<span>initial</span>';
      document.body.appendChild(host);
      await settle();
      const span = host.shadowRoot!.querySelector('span')!;

      freezePage();
      span.textContent = 'while-frozen';
      await settle();
      host.remove();
      await settle();
      document.body.appendChild(host);
      await settle();
      // 'unfreeze' happens upon a user event
      document.body.click();
      await settle();

      span.textContent = 'after-unfreeze';
      await settle();
    });
    await waitForRAF(ctx.page);

    const serializedEvents = JSON.stringify(ctx.events);
    expect(serializedEvents).toContain('while-frozen');
    expect(serializedEvents).toContain('after-unfreeze');
  });

  it('records mouse movement inside a same-origin iframe as MouseMove', async () => {
    await ctx.page.evaluate(async () => {
      const iframe = document.createElement('iframe');
      iframe.setAttribute(
        'style',
        'position: absolute; top: 0; left: 0; width: 400px; height: 300px; border: 0;',
      );
      const loaded = new Promise<void>((resolve) => {
        iframe.addEventListener('load', () => resolve(), { once: true });
      });
      iframe.srcdoc = '<body style="margin: 0; height: 300px"></body>';
      document.body.appendChild(iframe);
      await loaded;

      const { record } = (window as unknown as IWindow).rrweb;
      record({
        emit: (window as unknown as IWindow).emit,
        sampling: { mousemove: true, mousemoveCallback: 0 },
      });
    });
    await waitForRAF(ctx.page);

    for (const [x, y] of [
      [50, 50],
      [120, 90],
      [200, 150],
    ]) {
      await ctx.page.mouse.move(x, y);
      await waitForRAF(ctx.page);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));

    const moveSources = ctx.events.flatMap((e) =>
      e.type === EventType.IncrementalSnapshot &&
      (e.data.source === IncrementalSource.MouseMove ||
        e.data.source === IncrementalSource.TouchMove ||
        e.data.source === IncrementalSource.Drag)
        ? [e.data.source]
        : [],
    );
    expect(moveSources.length).toBeGreaterThan(0);
    expect(moveSources).not.toContain(IncrementalSource.TouchMove);
    expect(moveSources).toContain(IncrementalSource.MouseMove);
  });

  it('does not observe shadow roots on blocked hosts discovered during serialization', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({ emit: (window as unknown as IWindow).emit });

      const host = document.createElement('div');
      host.id = 'blocked-shadow-host';
      host.className = 'rr-block';
      host.attachShadow({ mode: 'open' });
      document.body.appendChild(host);
    });
    await waitForRAF(ctx.page);

    await ctx.page.evaluate(() => {
      const host = document.querySelector('#blocked-shadow-host')!;
      const privateNode = document.createElement('span');
      privateNode.textContent = 'late-private-shadow-marker';
      host.shadowRoot!.appendChild(privateNode);
    });
    await waitForRAF(ctx.page);

    expect(JSON.stringify(ctx.events)).not.toContain(
      'late-private-shadow-marker',
    );
  });

  it('does not record setter values from blocked canvases', async () => {
    await ctx.page.evaluate(() => {
      const blockedCanvas = document.createElement('canvas');
      blockedCanvas.className = 'rr-block';
      const visibleCanvas = document.createElement('canvas');
      document.body.append(blockedCanvas, visibleCanvas);

      const { record } = (window as unknown as IWindow).rrweb;
      record({
        recordCanvas: true,
        emit: (window as unknown as IWindow).emit,
      });

      blockedCanvas.getContext('2d')!.fillStyle = 'private-canvas-marker';
      visibleCanvas.getContext('2d')!.fillStyle = 'visible-canvas-marker';
    });
    await waitForRAF(ctx.page);

    const canvasEvents = ctx.events.filter(
      (event) =>
        event.type === EventType.IncrementalSnapshot &&
        event.data.source === IncrementalSource.CanvasMutation,
    );
    expect(JSON.stringify(canvasEvents)).toContain('visible-canvas-marker');
    expect(JSON.stringify(canvasEvents)).not.toContain('private-canvas-marker');
  });

  it('captures adopted stylesheets in nested shadow doms and iframes', async () => {
    const fixture = await ctx.page.evaluateHandle(() => {
      document.body.innerHTML = `
        <div id="shadow-host-1">entry</div>
      `;

      let shadowHost = document.querySelector('div')!;
      shadowHost!.attachShadow({ mode: 'open' });
      let iframeDocument: Document;
      const NestedDepth = 4;
      // construct nested shadow doms and iframe elements
      for (let i = 1; i <= NestedDepth; i++) {
        const shadowRoot = shadowHost.shadowRoot!;
        const iframeElement = document.createElement('iframe');
        shadowRoot.appendChild(iframeElement);
        iframeElement.id = `iframe-${i}`;
        iframeDocument = iframeElement.contentDocument!;
        shadowHost = iframeDocument.createElement('div');
        shadowHost.id = `shadow-host-${i + 1}`;
        iframeDocument.body.append(shadowHost);
        shadowHost!.attachShadow({ mode: 'open' });
      }

      const iframeWin = iframeDocument!.defaultView!;
      const sheet1 = new iframeWin.CSSStyleSheet();
      sheet1.replaceSync!('h1 {color: blue;}');
      iframeDocument!.adoptedStyleSheets = [sheet1];
      const sheet2 = new iframeWin.CSSStyleSheet();
      sheet2.replaceSync!('div {font-size: large;}');
      shadowHost.shadowRoot!.adoptedStyleSheets = [sheet2];

      const { rrweb, emit } = window as unknown as IWindow;
      rrweb.record({
        emit,
      });

      return { iframeDocument: iframeDocument!, shadowHost, sheet1, sheet2 };
    });
    // All nested iframe and shadow root sheets must be recorded before mutation.
    await waitForCondition(
      () =>
        ctx.events.filter(
          (event) =>
            event.type === EventType.IncrementalSnapshot &&
            event.data.source === IncrementalSource.AdoptedStyleSheet,
        ).length === 2,
    );
    await fixture.evaluate(({ iframeDocument, shadowHost, sheet1, sheet2 }) => {
      sheet1.insertRule!('div { display: inline ; }', 1);
      sheet2.replaceSync!('h1 { font-size: large; }');

      const iframeWin = iframeDocument.defaultView!;
      const sheet3 = new iframeWin.CSSStyleSheet();
      sheet3.replaceSync!('span {background-color: red;}');
      iframeDocument.adoptedStyleSheets = [sheet3, sheet2];
      shadowHost.shadowRoot!.adoptedStyleSheets = [sheet1, sheet3];
    });
    await waitForCondition(
      () =>
        ctx.events.filter(
          (event) =>
            event.type === EventType.IncrementalSnapshot &&
            event.data.source === IncrementalSource.AdoptedStyleSheet,
        ).length === 4,
    );
    await fixture.dispose();
    await assertSnapshot(ctx.events);
  });

  it('captures adopted stylesheets of shadow doms in checkout full snapshot', async () => {
    await ctx.page.evaluate(() => {
      return new Promise((resolve) => {
        document.body.innerHTML = `
            <div id="shadow-host-1">entry</div>
          `;

        let shadowHost = document.querySelector('div')!;
        shadowHost!.attachShadow({ mode: 'open' });
        const sheet = new CSSStyleSheet();
        sheet.replaceSync!('h1 {color: blue;}');
        shadowHost.shadowRoot!.adoptedStyleSheets = [sheet];

        const { rrweb, emit } = window as unknown as IWindow;
        rrweb.record({
          emit,
        });

        setTimeout(() => {
          // When a full snapshot is checked out manually, all adoptedStylesheets should also be captured.
          rrweb.record.takeFullSnapshot(true);
          resolve(undefined);
        }, 10);
      });
    });
    await waitForRAF(ctx.page);
    await assertSnapshot(ctx.events);
  });

  it('captures stylesheets in iframes with `blob:` url', async () => {
    await ctx.page.evaluate(() => {
      const iframe = document.createElement('iframe');
      iframe.setAttribute('src', 'about:blank');
      document.body.appendChild(iframe);

      const linkEl = document.createElement('link');
      linkEl.setAttribute('rel', 'stylesheet');
      linkEl.setAttribute(
        'href',
        URL.createObjectURL(
          new Blob(['body { color: pink; }'], {
            type: 'text/css',
          }),
        ),
      );
      const iframeDoc = iframe.contentDocument!;
      iframeDoc.head.appendChild(linkEl);
    });
    await waitForRAF(ctx.page);
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;

      record({
        inlineStylesheet: true,
        emit: (window as unknown as IWindow).emit,
      });
    });
    await waitForRAF(ctx.page);
    await assertSnapshot(ctx.events);
  });

  it('aggregates mutations', async () => {
    await ctx.page.evaluate(() => {
      return new Promise((resolve) => {
        const { record, freezePage } = (window as unknown as IWindow).rrweb;
        record({
          emit: (window as unknown as IWindow).emit,
        });
        freezePage();
        setTimeout(() => {
          const div = document.createElement('div');
          div.setAttribute('id', 'here-and-gone');
          document.body.appendChild(div);
        }, 0);
        setTimeout(() => {
          const div = document.getElementById('here-and-gone');
          if (div) {
            div.setAttribute('data-test', 'x');
          }
        }, 10);
        setTimeout(() => {
          const div = document.getElementById('here-and-gone');
          if (div) {
            div.parentNode?.removeChild(div as HTMLElement);
          }
        }, 15);
        setTimeout(() => {
          // 'unfreeze' happens upon a user event
          // however, we expect none of the above mutations to produce any effect
          document.body.click();
        }, 20);
        setTimeout(() => {
          resolve(null);
        }, 25);
      });
    });
    await waitForRAF(ctx.page); // wait till events get sent

    const mutationEvents = ctx.events.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        e.data.source === IncrementalSource.Mutation,
    );
    expect(mutationEvents.length).toEqual(0); // there was no aggregate effect

    await assertSnapshot(ctx.events);
  });

  it('no need for attribute mutations on adds', async () => {
    await ctx.page.evaluate(() => {
      const { record, freezePage } = (window as unknown as IWindow).rrweb;
      record({
        emit: (window as unknown as IWindow).emit,
      });
      freezePage();
      setTimeout(() => {
        const div = document.createElement('div');
        div.setAttribute('id', 'here');
        div.innerText = 'as-created';
        div.setAttribute('data-test', 'as-created');
        document.body.appendChild(div);
      }, 0);
      setTimeout(() => {
        const div = document.getElementById('here');
        if (div) {
          div.setAttribute('data-test', 'x');
          (div.childNodes[0] as Text).replaceData(0, 'as-created'.length, 'y');
        }
      }, 10);
      setTimeout(() => {
        // 'unfreeze' happens upon a user event
        document.body.click();
      }, 20);
    });
    await ctx.page.waitForTimeout(50); // wait till setTimeout is called
    await waitForRAF(ctx.page); // wait till events get sent

    const mutationEvents = ctx.events.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        e.data.source === IncrementalSource.Mutation,
    );
    expect(mutationEvents.length).toEqual(1);

    await assertSnapshot(ctx.events);
  });

  it('does not unfreeze the page on non-user-initiated events like media autoplay', async () => {
    await ctx.page.evaluate(() => {
      return new Promise((resolve) => {
        const video = document.createElement('video');
        document.body.appendChild(video);

        const { record, freezePage } = (window as unknown as IWindow).rrweb;
        record({
          emit: (window as unknown as IWindow).emit,
        });
        freezePage();
        setTimeout(() => {
          const div = document.createElement('div');
          div.setAttribute('id', 'during-freeze');
          document.body.appendChild(div);
        }, 0);
        setTimeout(() => {
          // a background video starting to play is not user interaction and
          // must not flush the frozen mutation buffer
          video.dispatchEvent(new Event('play', { bubbles: true }));
        }, 10);
        setTimeout(() => {
          resolve(null);
        }, 25);
      });
    });
    await waitForRAF(ctx.page);

    const mutationEvents = ctx.events.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        e.data.source === IncrementalSource.Mutation,
    );
    // the buffered mutation stays frozen even though a media event fired
    expect(mutationEvents.length).toEqual(0);

    // a real user event still unfreezes and flushes the buffer
    await ctx.page.evaluate(() => document.body.click());
    await waitForRAF(ctx.page);
    const flushed = ctx.events.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        e.data.source === IncrementalSource.Mutation,
    );
    expect(flushed.length).toEqual(1);
  });

  describe('loading stylesheets', () => {
    let server: Server;
    let serverURL: string;

    beforeAll(async () => {
      server = await startServer();
      serverURL = getServerURL(server);
    });

    beforeEach(async () => {
      ctx.page = await ctx.browser.newPage();
      await ctx.page.goto(`${serverURL}/html/hello-world.html`);
      await ctx.page.evaluate(ctx.code);
      ctx.events = [];
      await ctx.page.exposeFunction('emit', (e: eventWithTime) => {
        if (
          e.type === EventType.DomContentLoaded ||
          e.type === EventType.Load
        ) {
          return;
        }
        ctx.events.push(e);
      });

      ctx.page.on('console', (msg) => console.log('PAGE LOG:', msg.text()));
    });

    afterAll(async () => {
      await server.close();
    });

    const attributeMutations = () =>
      ctx.events.flatMap((e) =>
        e.type === EventType.IncrementalSnapshot &&
        e.data.source === IncrementalSource.Mutation
          ? e.data.attributes
          : [],
      );

    it('captures stylesheets that are still loading', async () => {
      ctx.page.evaluate((serverURL) => {
        const { record } = (window as unknown as IWindow).rrweb;

        record({
          inlineStylesheet: true,
          emit: (window as unknown as IWindow).emit,
        });

        const link1 = document.createElement('link');
        link1.setAttribute('rel', 'stylesheet');
        link1.setAttribute('href', `${serverURL}/html/assets/style.css`);
        document.head.appendChild(link1);
      }, serverURL);

      await waitForCondition(() =>
        attributeMutations().some((m) => '_cssText' in m.attributes),
      );

      await assertSnapshot(ctx.events);
    });

    it('captures stylesheets in iframes that are still loading', async () => {
      ctx.page.evaluate(() => {
        const iframe = document.createElement('iframe');
        iframe.setAttribute('src', `/html/hello-world.html?2`);
        document.body.appendChild(iframe);

        const { record } = (window as unknown as IWindow).rrweb;

        record({
          inlineStylesheet: true,
          emit: (window as unknown as IWindow).emit,
        });
      });

      await ctx.page.waitForResponse(`${serverURL}/html/hello-world.html?2`);

      await waitForRAF(ctx.page);

      ctx.page.evaluate(() => {
        const iframe = document.querySelector('iframe')!;
        const iframeDoc = iframe.contentDocument!;
        const linkEl = document.createElement('link');
        linkEl.setAttribute('rel', 'stylesheet');
        linkEl.setAttribute('href', `/html/assets/style.css`);
        iframeDoc.head.appendChild(linkEl);
      });

      await waitForCondition(() =>
        attributeMutations().some((m) => '_cssText' in m.attributes),
      );

      await assertSnapshot(ctx.events);
    });

    it('inlines a preload link once it becomes a stylesheet', async () => {
      await ctx.page.evaluate((serverURL) => {
        const { record } = (window as unknown as IWindow).rrweb;
        const link = document.createElement('link');
        link.setAttribute('rel', 'preload');
        link.setAttribute('as', 'style');
        link.setAttribute('href', `${serverURL}/html/assets/style.css?async`);
        link.onload = () => {
          link.onload = null;
          link.rel = 'stylesheet';
          link.media = 'screen';
        };
        document.head.appendChild(link);

        record({
          inlineStylesheet: true,
          emit: (window as unknown as IWindow).emit,
        });
      }, serverURL);

      const cssTextMutation = await waitForCondition(() =>
        attributeMutations().find((m) => '_cssText' in m.attributes),
      );

      expect(cssTextMutation.attributes._cssText).toContain('color: pink');
      expect(cssTextMutation.attributes.media).toBe('screen');
      expect(
        attributeMutations().find((m) => m.attributes.rel === 'stylesheet')
          ?.id,
      ).toBe(cssTextMutation.id);
    });

    it('records the new href and inlines the new sheet when a stylesheet link changes href', async () => {
      await ctx.page.evaluate(async (serverURL) => {
        const { record } = (window as unknown as IWindow).rrweb;
        const link = document.createElement('link');
        link.setAttribute('rel', 'stylesheet');
        link.setAttribute('href', `${serverURL}/html/assets/style.css?v=1`);
        await new Promise((resolve) => {
          link.onload = resolve;
          document.head.appendChild(link);
        });

        record({
          inlineStylesheet: true,
          emit: (window as unknown as IWindow).emit,
        });

        link.setAttribute('href', `${serverURL}/html/assets/style.css?v=2`);
      }, serverURL);

      const cssTextMutation = await waitForCondition(() =>
        attributeMutations().find((m) => '_cssText' in m.attributes),
      );

      const hrefMutation = attributeMutations().find(
        (m) => 'href' in m.attributes,
      );
      expect(hrefMutation?.attributes.href).toBe(
        `${serverURL}/html/assets/style.css?v=2`,
      );
      expect(cssTextMutation.id).toBe(hrefMutation?.id);
      expect(cssTextMutation.attributes._cssText).toContain('color: pink');
    });

    it('sends null for attributes removed from a changed stylesheet link', async () => {
      await ctx.page.evaluate(async (serverURL) => {
        const { record } = (window as unknown as IWindow).rrweb;
        const link = document.createElement('link');
        link.setAttribute('rel', 'stylesheet');
        link.setAttribute('media', 'screen');
        link.setAttribute('href', `${serverURL}/html/assets/style.css?v=1`);
        await new Promise((resolve) => {
          link.onload = resolve;
          document.head.appendChild(link);
        });

        record({
          inlineStylesheet: true,
          emit: (window as unknown as IWindow).emit,
        });

        link.removeAttribute('media');
        link.setAttribute('href', `${serverURL}/html/assets/style.css?v=2`);
      }, serverURL);

      const cssTextMutation = await waitForCondition(() =>
        attributeMutations().find((m) => '_cssText' in m.attributes),
      );

      expect(cssTextMutation.attributes).toHaveProperty('media', null);
    });

    it('sends null for attributes removed from a stylesheet link before its sheet loads', async () => {
      await ctx.page.evaluate(async (serverURL) => {
        const { record } = (window as unknown as IWindow).rrweb;
        record({
          inlineStylesheet: true,
          emit: (window as unknown as IWindow).emit,
        });

        const link = document.createElement('link');
        link.setAttribute('rel', 'stylesheet');
        link.setAttribute('media', 'screen');
        link.setAttribute('href', `${serverURL}/html/assets/style.css?late`);
        document.head.appendChild(link);
        // the add is serialized with media first, and the sheet cannot load within a microtask
        await Promise.resolve();
        link.removeAttribute('media');
      }, serverURL);

      const cssTextMutation = await waitForCondition(() =>
        attributeMutations().find((m) => '_cssText' in m.attributes),
      );

      expect(cssTextMutation.attributes).toHaveProperty('media', null);
      expect(cssTextMutation.attributes._cssText).toContain('color: pink');
    });

    it('inlines the new sheet of a relative href that changed before a pushState', async () => {
      await ctx.page.evaluate(async () => {
        const { record } = (window as unknown as IWindow).rrweb;
        const link = document.createElement('link');
        link.setAttribute('rel', 'stylesheet');
        link.setAttribute('href', 'assets/style.css?v=1');
        await new Promise((resolve) => {
          link.onload = resolve;
          document.head.appendChild(link);
        });

        record({
          inlineStylesheet: true,
          emit: (window as unknown as IWindow).emit,
        });

        link.setAttribute('href', 'assets/style.css?v=2');
        history.pushState({}, '', '/elsewhere/page');
      });

      const cssTextMutation = await waitForCondition(() =>
        attributeMutations().find((m) => '_cssText' in m.attributes),
      );

      expect(cssTextMutation.attributes._cssText).toContain('color: pink');
    });

    const addedLinks = () =>
      ctx.events.flatMap((e) =>
        e.type === EventType.IncrementalSnapshot &&
        e.data.source === IncrementalSource.Mutation
          ? e.data.adds.filter(
              (add) =>
                add.node.type === NodeType.Element &&
                add.node.tagName === 'link',
            )
          : [],
      );

    const replayAtEnd = async () => {
      const recordedEvents = [...ctx.events];
      const firstTimestamp = recordedEvents[0].timestamp;
      const lastTimestamp = recordedEvents[recordedEvents.length - 1].timestamp;
      await ctx.page.evaluate(
        ({ events, pauseAt }) => {
          const { Replayer } = (
            window as unknown as {
              rrweb: {
                Replayer: new (e: eventWithTime[]) => {
                  pause: (t: number) => void;
                };
              };
            }
          ).rrweb;
          new Replayer(events).pause(pauseAt);
        },
        {
          events: recordedEvents,
          pauseAt: lastTimestamp - firstTimestamp + 200,
        },
      );
      return (await (await ctx.page.$('iframe'))!.contentFrame())!;
    };
    const replayedStyleText = (replayFrame: puppeteer.Frame) =>
      replayFrame.$$eval('style', (styles) =>
        styles.map((style) => style.textContent).join(''),
      );

    it('replays a plain link when the new sheet of a changed link cannot be read', async () => {
      const crossOriginURL = serverURL.replace('localhost', '127.0.0.1');
      const newHref = `${crossOriginURL}/html/assets/style.css?v=2`;
      await ctx.page.evaluate(
        async ({ serverURL, newHref }) => {
          const { record } = (window as unknown as IWindow).rrweb;
          const link = document.createElement('link');
          link.setAttribute('rel', 'stylesheet');
          link.setAttribute('href', `${serverURL}/html/assets/style.css?v=1`);
          await new Promise((resolve) => {
            link.onload = resolve;
            document.head.appendChild(link);
          });

          record({
            inlineStylesheet: true,
            emit: (window as unknown as IWindow).emit,
          });

          link.setAttribute('href', newHref);
        },
        { serverURL, newHref },
      );

      const readd = await waitForCondition(() => addedLinks()[0]);
      expect((readd.node as elementNode).attributes.href).toBe(newHref);
      expect((readd.node as elementNode).attributes).not.toHaveProperty(
        '_cssText',
      );

      const replayFrame = await replayAtEnd();
      expect(
        await replayFrame.$$eval('link', (links) =>
          links.map((link) => link.getAttribute('href')),
        ),
      ).toContain(newHref);
      expect(await replayedStyleText(replayFrame)).not.toContain('pink');
    });

    it('replays a plain link in its new place when the link moved while recording was frozen', async () => {
      const crossOriginURL = serverURL.replace('localhost', '127.0.0.1');
      const newHref = `${crossOriginURL}/html/assets/style.css?frozen`;
      await ctx.page.evaluate(
        async ({ serverURL, newHref }) => {
          const { record, freezePage } = (window as unknown as IWindow).rrweb;
          const link = document.createElement('link');
          link.setAttribute('rel', 'stylesheet');
          link.setAttribute('href', `${serverURL}/html/assets/style.css?v=1`);
          await new Promise((resolve) => {
            link.onload = resolve;
            document.head.appendChild(link);
          });

          record({
            inlineStylesheet: true,
            emit: (window as unknown as IWindow).emit,
          });

          link.setAttribute('href', newHref);
          // the href mutation is emitted first, and the sheet cannot load within a microtask
          await Promise.resolve();
          freezePage();
          document.body.appendChild(link);
          // the new sheet loads, and its fallback runs, while the move is still buffered
          await new Promise((resolve) => setTimeout(resolve, 1500));
          // 'unfreeze' happens upon a user event
          document.body.click();
        },
        { serverURL, newHref },
      );

      await waitForCondition(() => addedLinks()[0]);
      const replayFrame = await replayAtEnd();
      expect(
        await replayFrame.$$eval('body link', (links) =>
          links.map((link) => link.getAttribute('href')),
        ),
      ).toContain(newHref);
      expect(await replayedStyleText(replayFrame)).not.toContain('pink');
    });

    it('does not re-add a changed link that replay still shows as a link', async () => {
      const crossOriginURL = serverURL.replace('localhost', '127.0.0.1');
      await ctx.page.evaluate((crossOriginURL) => {
        const { record } = (window as unknown as IWindow).rrweb;
        const link = document.createElement('link');
        link.setAttribute('rel', 'preload');
        link.setAttribute('as', 'style');
        link.setAttribute(
          'href',
          `${crossOriginURL}/html/assets/style.css?preload`,
        );
        link.onload = () => {
          link.onload = null;
          link.rel = 'stylesheet';
        };
        document.head.appendChild(link);

        record({
          inlineStylesheet: true,
          emit: (window as unknown as IWindow).emit,
        });
      }, crossOriginURL);

      await waitForCondition(() =>
        attributeMutations().find((m) => m.attributes.rel === 'stylesheet'),
      );
      await new Promise((resolve) => setTimeout(resolve, 1000));

      expect(addedLinks()).toHaveLength(0);
    });

    it('inlines the new sheet when a full snapshot runs while a changed link loads', async () => {
      await ctx.page.evaluate(async (serverURL) => {
        const { record } = (window as unknown as IWindow).rrweb;
        const link = document.createElement('link');
        link.setAttribute('rel', 'stylesheet');
        link.setAttribute('href', `${serverURL}/html/assets/style.css?v=1`);
        await new Promise((resolve) => {
          link.onload = resolve;
          document.head.appendChild(link);
        });

        record({
          inlineStylesheet: true,
          emit: (window as unknown as IWindow).emit,
        });

        link.setAttribute('href', `${serverURL}/html/assets/style.css?v=2`);
        // the full snapshot lands while the v=2 sheet is still loading
        await new Promise((resolve) => setTimeout(resolve, 20));
        record.takeFullSnapshot(true);
      }, serverURL);

      await waitForCondition(() =>
        attributeMutations().find((m) => '_cssText' in m.attributes),
      );
      const lastFullSnapshotIndex = ctx.events
        .map((e) => e.type)
        .lastIndexOf(EventType.FullSnapshot);
      const cssTextEventIndex = ctx.events.findIndex(
        (e) =>
          e.type === EventType.IncrementalSnapshot &&
          e.data.source === IncrementalSource.Mutation &&
          e.data.attributes.some((m) => '_cssText' in m.attributes),
      );

      expect(lastFullSnapshotIndex).toBeGreaterThan(0);
      expect(cssTextEventIndex).toBeGreaterThan(lastFullSnapshotIndex);
    });

    it('masks the attributes and CSS it sends after a stylesheet link changes', async () => {
      await ctx.page.evaluate((serverURL) => {
        const { record } = (window as unknown as IWindow).rrweb;
        const link = document.createElement('link');
        link.setAttribute('rel', 'preload');
        link.setAttribute('as', 'style');
        link.setAttribute('data-owner', 'person@example.com');
        link.setAttribute('href', `${serverURL}/html/assets/style.css?masked`);
        link.onload = () => {
          link.onload = null;
          link.rel = 'stylesheet';
        };
        document.head.appendChild(link);

        record({
          inlineStylesheet: true,
          maskAllElementAttributes: true,
          emit: (window as unknown as IWindow).emit,
        });
      }, serverURL);

      await waitForCondition(() =>
        attributeMutations().find((m) => '_cssText' in m.attributes),
      );
      const emittedBytes = JSON.stringify(ctx.events);
      expect(emittedBytes).not.toContain('person@example.com');
      expect(emittedBytes).not.toContain('color: pink');
    });

    it('does not inline a late-loading stylesheet whose ancestor became blocked', async () => {
      await ctx.page.evaluate(async (serverURL) => {
        const { record } = (window as unknown as IWindow).rrweb;
        record({
          inlineStylesheet: true,
          emit: (window as unknown as IWindow).emit,
        });

        const wrapper = document.createElement('div');
        const link = document.createElement('link');
        link.setAttribute('rel', 'stylesheet');
        link.setAttribute('href', `${serverURL}/html/assets/style.css?late`);
        wrapper.appendChild(link);
        document.body.appendChild(wrapper);
        // let the add go out while the sheet is still loading
        await new Promise((resolve) => setTimeout(resolve, 20));
        wrapper.classList.add('rr-block');
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }, serverURL);

      expect(
        attributeMutations().find((m) => '_cssText' in m.attributes),
      ).toBeUndefined();
    });

    const changeHrefThen = (serverURL: string, afterChange: 'block' | 'stop') =>
      ctx.page.evaluate(
        async (serverURL, afterChange) => {
          const { record } = (window as unknown as IWindow).rrweb;
          const link = document.createElement('link');
          link.setAttribute('rel', 'stylesheet');
          link.setAttribute('href', `${serverURL}/html/assets/style.css?v=1`);
          await new Promise((resolve) => {
            link.onload = resolve;
            document.head.appendChild(link);
          });

          const stopRecording = record({
            inlineStylesheet: true,
            emit: (window as unknown as IWindow).emit,
          });

          link.setAttribute('href', `${serverURL}/html/assets/style.css?v=2`);
          // let the href mutation go out before the new sheet arrives
          await new Promise((resolve) => setTimeout(resolve, 20));
          if (afterChange === 'block') {
            link.classList.add('rr-block');
          } else {
            stopRecording?.();
          }
          await new Promise((resolve) => setTimeout(resolve, 1500));
        },
        serverURL,
        afterChange,
      );

    it('does not inline a changed stylesheet link that became blocked before its sheet loaded', async () => {
      await changeHrefThen(serverURL, 'block');

      expect(
        attributeMutations().find((m) => 'href' in m.attributes),
      ).toBeDefined();
      expect(
        attributeMutations().find((m) => '_cssText' in m.attributes),
      ).toBeUndefined();
    });

    it('does not track a changed stylesheet link when emit stops the recording', async () => {
      const loadListenersAddedAfterStop = await ctx.page.evaluate(
        async (serverURL) => {
          const { record } = (window as unknown as IWindow).rrweb;
          const link = document.createElement('link');
          link.setAttribute('rel', 'stylesheet');
          link.setAttribute('href', `${serverURL}/html/assets/style.css?v=1`);
          await new Promise((resolve) => {
            link.onload = resolve;
            document.head.appendChild(link);
          });

          let stopped = false;
          let loadListenersAfterStop = 0;
          const addEventListener = link.addEventListener.bind(link);
          link.addEventListener = ((type: string, ...rest: unknown[]) => {
            if (type === 'load' && stopped) loadListenersAfterStop += 1;
            return (addEventListener as (...args: unknown[]) => void)(
              type,
              ...rest,
            );
          }) as typeof link.addEventListener;

          const stopRecording = record({
            inlineStylesheet: true,
            emit: (event) => {
              (window as unknown as IWindow).emit(event);
              const changedAttributes = (
                event.data as { attributes?: { attributes: object }[] }
              ).attributes;
              if (
                !stopped &&
                changedAttributes?.some((m) => 'href' in m.attributes)
              ) {
                stopped = true;
                stopRecording?.();
              }
            },
          });

          link.setAttribute('href', `${serverURL}/html/assets/style.css?v=2`);
          await new Promise((resolve) => setTimeout(resolve, 50));
          return stopped ? loadListenersAfterStop : -1;
        },
        serverURL,
      );

      expect(loadListenersAddedAfterStop).toBe(0);
    });

    it('does not inline a changed stylesheet link after recording stops', async () => {
      await changeHrefThen(serverURL, 'stop');

      expect(
        attributeMutations().find((m) => 'href' in m.attributes),
      ).toBeDefined();
      expect(
        attributeMutations().find((m) => '_cssText' in m.attributes),
      ).toBeUndefined();
    });
  });

  it('captures CORS stylesheets that are still loading', async () => {
    const corsStylesheetURL =
      'https://cdn.jsdelivr.net/npm/pure@2.85.0/index.css';

    // do not `await` the following function, otherwise `waitForResponse` _might_ not be called
    void ctx.page.evaluate((corsStylesheetURL) => {
      const { record } = (window as unknown as IWindow).rrweb;

      record({
        inlineStylesheet: true,
        emit: (window as unknown as IWindow).emit,
      });

      const link1 = document.createElement('link');
      link1.setAttribute('rel', 'stylesheet');
      link1.setAttribute('href', corsStylesheetURL);
      document.head.appendChild(link1);
    }, corsStylesheetURL);

    await ctx.page.waitForResponse(corsStylesheetURL); // wait for stylesheet to be loaded
    await waitForRAF(ctx.page); // wait for rrweb to emit events

    await assertSnapshot(ctx.events);
  });

  it('captures adopted stylesheets in shadow doms and iframe', async () => {
    await ctx.page.evaluate(() => {
      return new Promise((resolve) => {
        document.body.innerHTML = `
        <div>div in outermost document</div>
        <div id="shadow-host1"></div>
        <div id="shadow-host2"></div>
        <iframe></iframe>
      `;

        const sheet = new CSSStyleSheet();
        sheet.replaceSync!(
          'div { color: yellow; } h2 { color: orange; } h3 { font-size: larger;}',
        );
        // Add stylesheet to a document.

        document.adoptedStyleSheets = [sheet];

        // Add stylesheet to a shadow host.
        const host = document.querySelector('#shadow-host1');
        const shadow = host!.attachShadow({ mode: 'open' });
        shadow.innerHTML =
          '<div>div in shadow dom 1</div><span>span in shadow dom 1</span>';
        const sheet2 = new CSSStyleSheet();

        sheet2.replaceSync!('span { color: red; }');

        shadow.adoptedStyleSheets = [sheet, sheet2];

        // Add stylesheet to an IFrame document.
        const iframe = document.querySelector('iframe');
        const sheet3 = new (
          iframe!.contentWindow! as IWindow & typeof globalThis
        ).CSSStyleSheet();
        sheet3.replaceSync!('h1 { color: blue; }');

        iframe!.contentDocument!.adoptedStyleSheets = [sheet3];

        const ele = iframe!.contentDocument!.createElement('h1');
        ele.innerText = 'h1 in iframe';
        iframe!.contentDocument!.body.appendChild(ele);

        (window as unknown as IWindow).rrweb.record({
          emit: (window.top as unknown as IWindow).emit,
        });

        // Make incremental changes to shadow dom.
        setTimeout(() => {
          const host = document.querySelector('#shadow-host2');
          const shadow = host!.attachShadow({ mode: 'open' });
          shadow.innerHTML =
            '<div>div in shadow dom 2</div><span>span in shadow dom 2</span>';
          const sheet4 = new CSSStyleSheet();
          sheet4.replaceSync!('span { color: green; }');
          shadow.adoptedStyleSheets = [sheet, sheet4];

          document.adoptedStyleSheets = [sheet4, sheet, sheet2];

          const sheet5 = new (
            iframe!.contentWindow! as IWindow & typeof globalThis
          ).CSSStyleSheet();
          sheet5.replaceSync!('h2 { color: purple; }');
          iframe!.contentDocument!.adoptedStyleSheets = [sheet5, sheet3];
        }, 10);

        setTimeout(() => {
          resolve(null);
        }, 20);
      });
    });
    await waitForRAF(ctx.page); // wait till events get sent

    await assertSnapshot(ctx.events);
  });
});

describe('record iframes', function (this: ISuite) {
  vi.setConfig({ testTimeout: 10_000 });

  const ctx: ISuite = setup.call(
    this,
    `
      <!DOCTYPE html>
      <html>
        <body>
          <iframe srcdoc="<button>Mysterious Button</button>" />
        </body>
      </html>
    `,
  );

  it('captures iframe content in correct order', async () => {
    // Let the initial viewport resize finish before counting recorder events.
    await waitForRAF(ctx.page);
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({
        emit: (window as unknown as IWindow).emit,
      });
    });
    await waitForRAF(ctx.page);
    // console.log(JSON.stringify(ctx.events));

    expect(ctx.events.length).toEqual(3);
    const eventTypes = ctx.events
      .filter(
        (e) =>
          e.type === EventType.IncrementalSnapshot ||
          e.type === EventType.FullSnapshot,
      )
      .map((e) => e.type);
    expect(eventTypes).toEqual([
      EventType.FullSnapshot,
      EventType.IncrementalSnapshot,
    ]);
  });

  it('captures each iframe mutation once after repeated full snapshots', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({ emit: (window as unknown as IWindow).emit });
    });
    await waitForRAF(ctx.page);
    for (let i = 0; i < 3; i++) {
      await ctx.page.evaluate(() => {
        (window as unknown as IWindow).rrweb.record.takeFullSnapshot(true);
      });
      await waitForRAF(ctx.page);
    }
    ctx.events = [];
    await ctx.page.evaluate(() => {
      document
        .querySelector('iframe')!
        .contentDocument!.querySelector('button')!.firstChild!.textContent =
        'changed once';
    });
    await waitForRAF(ctx.page);
    const textEvents = ctx.events.filter(
      (event) =>
        event.type === EventType.IncrementalSnapshot &&
        event.data.source === IncrementalSource.Mutation &&
        event.data.texts.some((text) => text.value === 'changed once'),
    );
    expect(textEvents).toHaveLength(1);

    await ctx.page.evaluate(() => {
      document
        .querySelector('iframe')!
        .contentDocument!.querySelector('button')!
        .click();
    });
    await waitForRAF(ctx.page);
    expect(
      ctx.events.filter(
        (event) =>
          event.type === EventType.IncrementalSnapshot &&
          event.data.source === IncrementalSource.MouseInteraction &&
          event.data.type === MouseInteractions.Click,
      ),
    ).toHaveLength(1);
  });

  it('releases old nodes and captures iframe clicks after same-document rewrites and repeated checkouts', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({ emit: (window as unknown as IWindow).emit });
    });
    await waitForRAF(ctx.page);

    for (let rewrite = 0; rewrite < 2; rewrite++) {
      const result = await ctx.page.evaluate(async () => {
        const iframe = document.querySelector('iframe')!;
        const doc = iframe.contentDocument!;
        const { mirror } = (
          window as unknown as { rrweb: typeof import('../src') }
        ).rrweb.record;
        const moved = doc.querySelector('button')!;
        const movedId = mirror.getId(moved);
        document.body.append(moved);
        const oldIds = mirror
          .getIds()
          .filter((id) => mirror.getNode(id)?.ownerDocument === doc);
        let pagehides = 0;
        iframe.contentWindow!.addEventListener('pagehide', () => pagehides++);
        const loaded = new Promise<void>((resolve) =>
          iframe.addEventListener('load', () => resolve(), { once: true }),
        );
        doc.open();
        // A named control masks form.childNodes during the next rewrite.
        doc.write(
          '<!DOCTYPE html><html><body><button>Rewritten</button>' +
            '<form><input name="childNodes"></form></body></html>',
        );
        doc.close();
        await loaded;
        return {
          sameDocument: doc === iframe.contentDocument,
          pagehides,
          movedButtonKept: mirror.getNode(movedId) === moved,
          oldCount: oldIds.length,
          retainedIds: oldIds.filter((id) => mirror.has(id)),
        };
      });
      expect(result.sameDocument).toBe(true);
      expect(result.pagehides).toBe(0);
      expect(result.movedButtonKept).toBe(true);
      expect(result.oldCount).toBeGreaterThan(0);
      expect(result.retainedIds).toEqual([]);
      await waitForRAF(ctx.page);
      ctx.events = [];
      const frame = (await ctx.page.$('iframe'))!;
      const content = (await frame.contentFrame())!;
      await content.click('button');
      await content.click('button');
      await waitForRAF(ctx.page);
      expect(
        ctx.events.filter(
          (event) =>
            event.type === EventType.IncrementalSnapshot &&
            event.data.source === IncrementalSource.MouseInteraction &&
            event.data.type === MouseInteractions.Click,
        ),
      ).toHaveLength(2);

      for (let checkout = 0; checkout < 3; checkout++) {
        await ctx.page.evaluate(() => {
          (window as unknown as IWindow).rrweb.record.takeFullSnapshot(true);
        });
        await waitForRAF(ctx.page);
      }

      ctx.events = [];
      await content.click('button');
      await content.click('button');
      await waitForRAF(ctx.page);
      expect(
        ctx.events.filter(
          (event) =>
            event.type === EventType.IncrementalSnapshot &&
            event.data.source === IncrementalSource.MouseInteraction &&
            event.data.type === MouseInteractions.Click,
        ),
      ).toHaveLength(2);

      await content.evaluate(() => {
        document.querySelector('button')!.firstChild!.textContent =
          'rewritten once';
      });
      await waitForRAF(ctx.page);
      expect(
        ctx.events.filter(
          (event) =>
            event.type === EventType.IncrementalSnapshot &&
            event.data.source === IncrementalSource.Mutation &&
            event.data.texts.some((text) => text.value === 'rewritten once'),
        ),
      ).toHaveLength(1);
    }
  });

  it('captures stylesheet mutations in iframes', async () => {
    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({
        // need to reference window.top for when we are in an iframe!
        emit: (window.top as unknown as IWindow).emit,
      });

      const iframe = document.querySelector('iframe');
      // outer timeout is needed to wait for initStyleSheetObserver on iframe to be set up
      setTimeout(() => {
        const idoc = (iframe as HTMLIFrameElement).contentDocument!;
        const styleElement = idoc.createElement('style');

        idoc.head.appendChild(styleElement);

        const styleSheet = <CSSStyleSheet>styleElement.sheet;
        styleSheet.insertRule('@media {}');
        const atMediaRule = styleSheet.cssRules[0] as CSSMediaRule;
        const atRuleIdx0 = atMediaRule.insertRule(
          'body { background: #000; }',
          0,
        );
        const ruleIdx0 = styleSheet.insertRule('body { background: #000; }'); // inserted before above
        // pre-serialization insert/delete above should be ignored
        setTimeout(() => {
          styleSheet.insertRule('body { color: #fff; }');
          atMediaRule.insertRule('body { color: #ccc; }', 0);
        }, 0);
        setTimeout(() => {
          styleSheet.deleteRule(ruleIdx0);
          (styleSheet.cssRules[0] as CSSStyleRule).style.setProperty(
            'color',
            'green',
          );
        }, 5);
        setTimeout(() => {
          atMediaRule.deleteRule(atRuleIdx0);
        }, 10);
      }, 10);
    });
    await ctx.page.waitForTimeout(50); // wait till setTimeout is called
    await waitForRAF(ctx.page); // wait till events get sent
    const styleRelatedEvents = ctx.events.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        (e.data.source === IncrementalSource.StyleSheetRule ||
          e.data.source === IncrementalSource.StyleDeclaration),
    );
    const addRuleCount = styleRelatedEvents.filter((e) =>
      Boolean((e.data as styleSheetRuleData).adds),
    ).length;
    const removeRuleCount = styleRelatedEvents.filter((e) =>
      Boolean((e.data as styleSheetRuleData).removes),
    ).length;
    expect(styleRelatedEvents.length).toEqual(5);
    expect(addRuleCount).toEqual(2);
    expect(removeRuleCount).toEqual(2);
    await assertSnapshot(ctx.events);
  });
});
