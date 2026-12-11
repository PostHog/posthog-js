import * as fs from 'fs';
import * as path from 'path';
import type * as puppeteer from 'puppeteer';
import { vi } from 'vitest';
import type { recordOptions } from '../../src/types';
import { FULL_SNAPSHOT_REQUEST_MESSAGE_TYPE } from '../../src/record/iframe-manager';
import type {
  listenerHandler,
  eventWithTime,
  mutationData,
} from '@posthog/rrweb-types';
import { EventType, IncrementalSource } from '@posthog/rrweb-types';
import {
  assertSnapshot,
  getServerURL,
  launchPuppeteer,
  startServer,
  waitForCondition,
  waitForRAF,
  waitForIFrameLoad,
} from '../utils';
import type * as http from 'http';

interface ISuite {
  code: string;
  browser: puppeteer.Browser;
  page: puppeteer.Page;
  events: eventWithTime[];
  server: http.Server;
  serverURL: string;
}

interface IWindow extends Window {
  rrweb: {
    record: (
      options: recordOptions<eventWithTime>,
    ) => listenerHandler | undefined;
    addCustomEvent<T>(tag: string, payload: T): void;
    pack: (e: eventWithTime) => string;
  };
  emit: (e: eventWithTime) => undefined;
  snapshots: eventWithTime[];
  nonInteractive: boolean[];
  checkouts: (boolean | undefined)[];
  stopRecording?: listenerHandler;
  startRecording?: () => void;
}
type ExtraOptions = {
  checkoutEveryNth?: number;
  checkoutEveryNms?: number;
  usePackFn?: boolean;
  selectMasking?: boolean;
};

async function injectRecordScript(
  frame: puppeteer.Frame,
  options?: ExtraOptions,
  retryCount = 0,
) {
  const MAX_RETRIES = 5;
  try {
    await frame.addScriptTag({
      path: path.resolve(__dirname, '../../dist/rrweb.umd.cjs'),
    });
  } catch (e) {
    const retryableErrors = [
      'DOM.resolveNode',
      'DOM.describeNode',
      'Execution context was destroyed',
    ];
    const isRetryable = retryableErrors.some((error) =>
      e.message.includes(error),
    );
    if (isRetryable && retryCount < MAX_RETRIES) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await injectRecordScript(frame, options, retryCount + 1);
      return;
    }
    throw e;
  }
  options = options || {};
  await frame.evaluate((options) => {
    (window as unknown as IWindow).snapshots = [];
    (window as unknown as IWindow).nonInteractive = [];
    (window as unknown as IWindow).checkouts = [];
    const { record } = (window as unknown as IWindow).rrweb;
    const config: recordOptions<eventWithTime> = {
      recordCrossOriginIframes: true,
      recordCanvas: true,
      emit(event, isCheckout, nonInteractive) {
        (window as unknown as IWindow).snapshots.push(event);
        (window as unknown as IWindow).checkouts.push(isCheckout);
        (window as unknown as IWindow).nonInteractive.push(
          nonInteractive === true,
        );
        (window as unknown as IWindow).emit(event);
      },
    };
    if (options.selectMasking) config.selectMaskingFn = () => 'masked';
    if (options.checkoutEveryNth && window === window.top)
      config.checkoutEveryNth = options.checkoutEveryNth;
    if (options.checkoutEveryNms && window === window.top)
      config.checkoutEveryNms = options.checkoutEveryNms;
    const start = () => {
      (window as unknown as IWindow).stopRecording = record(config);
    };
    (window as unknown as IWindow).startRecording = start;
    start();
  }, options);

  for (const child of frame.childFrames()) {
    await injectRecordScript(child, options);
  }
}

const setup = function (
  this: ISuite,
  content: string,
  options?: ExtraOptions,
): ISuite {
  const ctx = {} as ISuite & {
    serverB: http.Server;
    serverBURL: string;
  };

  beforeAll(async () => {
    ctx.browser = await launchPuppeteer();
    ctx.server = await startServer();
    ctx.serverURL = getServerURL(ctx.server);
    ctx.serverB = await startServer();
    ctx.serverBURL = getServerURL(ctx.serverB);

    const bundlePath = path.resolve(__dirname, '../../dist/rrweb.umd.cjs');
    ctx.code = fs.readFileSync(bundlePath, 'utf8');
  });

  beforeEach(async () => {
    ctx.page = await ctx.browser.newPage();
    await ctx.page.goto('about:blank');
    await ctx.page.setContent(
      content.replace(/\{SERVER_URL\}/g, ctx.serverURL),
    );
    // await ctx.page.evaluate(ctx.code);
    ctx.events = [];
    await ctx.page.exposeFunction('emit', (e: eventWithTime) => {
      if (e.type === EventType.DomContentLoaded || e.type === EventType.Load) {
        return;
      }
      ctx.events.push(e);
    });

    ctx.page.on('console', (msg) => console.log('PAGE LOG:', msg.text()));
    await injectRecordScript(ctx.page.mainFrame(), options);
  });

  afterEach(async () => {
    await ctx.page.close();
  });

  afterAll(async () => {
    await ctx.browser?.close();
    ctx.server?.close();
    ctx.serverB?.close();
  });

  return ctx;
};

const FULL_SNAPSHOT_REQUEST = { type: FULL_SNAPSHOT_REQUEST_MESSAGE_TYPE };

// For each iframe attach since the parent's last full snapshot, whether it holds the marker.
function attachesSinceLastCheckout(page: puppeteer.Page, marker: string) {
  return page.evaluate(
    ({ marker, fullSnapshot, incrementalSnapshot }) => {
      const { snapshots } = window as unknown as IWindow;
      let last = -1;
      snapshots.forEach((e, i) => {
        if (e.type === fullSnapshot) last = i;
      });
      return snapshots
        .slice(last + 1)
        .filter(
          (e) =>
            e.type === incrementalSnapshot &&
            (e.data as mutationData).isAttachIframe,
        )
        .map((e) => JSON.stringify(e).includes(marker));
    },
    {
      marker,
      fullSnapshot: EventType.FullSnapshot,
      incrementalSnapshot: EventType.IncrementalSnapshot,
    },
  );
}

function countParentFullSnapshots(page: puppeteer.Page) {
  return page.evaluate(
    (fullSnapshot) =>
      (window as unknown as IWindow).snapshots.filter(
        (e) => e.type === fullSnapshot,
      ).length,
    EventType.FullSnapshot,
  );
}

function countIframeAttaches(page: puppeteer.Page) {
  return page.evaluate(
    (incrementalSnapshot) =>
      (window as unknown as IWindow).snapshots.filter(
        (e) =>
          e.type === incrementalSnapshot &&
          (e.data as mutationData).isAttachIframe,
      ).length,
    EventType.IncrementalSnapshot,
  );
}

function countMarkerAttaches(page: puppeteer.Page, marker: string) {
  return page.evaluate(
    ({ marker, incrementalSnapshot }) =>
      (window as unknown as IWindow).snapshots.filter(
        (e) =>
          e.type === incrementalSnapshot &&
          (e.data as mutationData).isAttachIframe &&
          JSON.stringify(e).includes(marker),
      ).length,
    { marker, incrementalSnapshot: EventType.IncrementalSnapshot },
  );
}

async function appendMarker(frame: puppeteer.Frame, marker: string) {
  await frame.evaluate((marker) => {
    const p = document.createElement('p');
    p.textContent = marker;
    document.body.appendChild(p);
  }, marker);
}

async function waitForFreshAttach(page: puppeteer.Page, marker: string) {
  return waitForCondition(async () => {
    const attaches = await attachesSinceLastCheckout(page, marker);
    return attaches.includes(true) ? attaches : null;
  });
}

function takeParentFullSnapshot(page: puppeteer.Page, times = 1) {
  return page.evaluate((times) => {
    const { record } = (window as unknown as IWindow).rrweb;
    for (let i = 0; i < times; i++)
      (
        record as unknown as { takeFullSnapshot: () => void }
      ).takeFullSnapshot();
  }, times);
}

describe('cross origin iframes', function (this: ISuite) {
  vi.setConfig({ testTimeout: 100_000 });

  describe('form.html', function (this: ISuite) {
    const ctx: ISuite = setup.call(
      this,
      `
        <!DOCTYPE html>
        <html>
          <body>
            <iframe src="{SERVER_URL}/html/form.html" style="width: 400px; height: 400px;"></iframe>
          </body>
        </html>
      `,
    );

    it("won't emit events if it isn't in the top level iframe", async () => {
      const el = (await ctx.page.$(
        'body > iframe',
      )) as puppeteer.ElementHandle<Element>;

      const frame = await el.contentFrame();
      const events = await frame?.evaluate(
        () => (window as unknown as IWindow).snapshots,
      );
      expect(events).toMatchObject([]);
    });

    it('will emit events if it is in the top level iframe', async () => {
      const events = await ctx.page.evaluate(
        () => (window as unknown as IWindow).snapshots,
      );
      expect(events.length).not.toBe(0);
    });

    it('should emit contents of iframe', async () => {
      const events = await ctx.page.evaluate(
        () => (window as unknown as IWindow).snapshots,
      );
      await waitForRAF(ctx.page);
      // two events (full snapshot + meta) from main frame, and one full snapshot from iframe
      expect(events.length).toBe(3);
    });

    it('should emit full snapshot event from iframe as mutation event', async () => {
      const events = await ctx.page.evaluate(
        () => (window as unknown as IWindow).snapshots,
      );
      await waitForRAF(ctx.page);
      // two events from main frame, and two from iframe
      expect(events[events.length - 1]).toMatchObject({
        type: EventType.IncrementalSnapshot,
        data: {
          source: IncrementalSource.Mutation,
          adds: [
            {
              parentId: expect.any(Number),
              node: {
                id: expect.any(Number),
              },
            },
          ],
        },
      });
    });

    it('should use unique id for child of iframes', async () => {
      const events: eventWithTime[] = await ctx.page.evaluate(
        () => (window as unknown as IWindow).snapshots,
      );
      await waitForRAF(ctx.page);
      expect(
        (events[events.length - 1].data as mutationData).adds[0].node.id,
      ).not.toBe(1);
    });

    it('should replace the existing DOM nodes on iframe navigation with `isAttachIframe`', async () => {
      await ctx.page.evaluate((url) => {
        const iframe = document.querySelector('iframe') as HTMLIFrameElement;
        iframe.src = `${url}/html/form.html?2`;
      }, ctx.serverURL);

      await waitForIFrameLoad(ctx.page, 'iframe');
      await ctx.page.waitForTimeout(100);

      await injectRecordScript(ctx.page.mainFrame().childFrames()[0]); // injects script into new iframe

      const events: eventWithTime[] = await ctx.page.evaluate(
        () => (window as unknown as IWindow).snapshots,
      );
      expect(
        (events[events.length - 1].data as mutationData).removes,
      ).toMatchObject([]);
      expect(
        (events[events.length - 1].data as mutationData).isAttachIframe,
      ).toBeTruthy();
    });

    it('should preserve iframe attachments after full snapshot', async () => {
      await waitForRAF(ctx.page);

      // Get initial events - should include iframe attachment
      const initialEvents: eventWithTime[] = await ctx.page.evaluate(
        () => (window as unknown as IWindow).snapshots,
      );
      const initialAttachmentEvents = initialEvents.filter(
        (e) =>
          e.type === EventType.IncrementalSnapshot &&
          (e.data as mutationData).isAttachIframe,
      );
      expect(initialAttachmentEvents.length).toBeGreaterThan(0);

      // Trigger a full snapshot
      await ctx.page.evaluate(() => {
        const { record } = (window as unknown as IWindow).rrweb;
        (record as any).takeFullSnapshot();
      });
      await waitForRAF(ctx.page);

      // Get events after full snapshot
      const eventsAfterSnapshot: eventWithTime[] = await ctx.page.evaluate(
        () => (window as unknown as IWindow).snapshots,
      );

      // Should have a new full snapshot event
      const fullSnapshots = eventsAfterSnapshot.filter(
        (e) => e.type === EventType.FullSnapshot,
      );
      expect(fullSnapshots.length).toBe(2); // Initial + new one

      // Should have re-emitted iframe attachment AFTER the full snapshot
      const attachmentEventsAfter = eventsAfterSnapshot.filter(
        (e) =>
          e.type === EventType.IncrementalSnapshot &&
          (e.data as mutationData).isAttachIframe,
      );
      expect(attachmentEventsAfter.length).toBeGreaterThan(
        initialAttachmentEvents.length,
      );

      // Verify the last attachment event came after the last full snapshot
      let lastFullSnapshotIndex = -1;
      let lastAttachmentIndex = -1;
      for (let i = eventsAfterSnapshot.length - 1; i >= 0; i--) {
        const e = eventsAfterSnapshot[i];
        if (lastFullSnapshotIndex === -1 && e.type === EventType.FullSnapshot) {
          lastFullSnapshotIndex = i;
        }
        if (
          lastAttachmentIndex === -1 &&
          e.type === EventType.IncrementalSnapshot &&
          (e.data as mutationData).isAttachIframe
        ) {
          lastAttachmentIndex = i;
        }
        if (lastFullSnapshotIndex !== -1 && lastAttachmentIndex !== -1) {
          break;
        }
      }
      expect(lastAttachmentIndex).toBeGreaterThan(lastFullSnapshotIndex);
    });

    it('should map input events correctly', async () => {
      const frame = ctx.page.mainFrame().childFrames()[0];
      await frame.type('input[type="text"]', 'test');
      await frame.click('input[type="radio"]');
      await frame.click('input[type="checkbox"]');
      await frame.type('input[type="password"]', 'password');
      await frame.type('textarea', 'textarea test');
      await frame.select('select', '1');

      // Wait for all input events to be processed
      await ctx.page.waitForTimeout(100);

      const snapshots = (await ctx.page.evaluate(
        'window.snapshots',
      )) as eventWithTime[];
      await assertSnapshot(snapshots);
    });

    it.each(['play', 'seek', 'seek-real'])(
      'maps selected option IDs through the iframe mirror (%s)',
      async (mode) => {
        const iframe = await ctx.page.$('iframe[src]');
        const frame = (await iframe!.contentFrame())!;
        expect(
          await frame.evaluate(() => {
            try {
              void window.parent.document;
              return false;
            } catch (error) {
              return (
                error instanceof DOMException && error.name === 'SecurityError'
              );
            }
          }),
        ).toBe(true);
        await frame.evaluate(async () => {
          const select = document.createElement('select');
          select.id = 'multiple';
          select.multiple = true;
          select.innerHTML =
            '<option value="a" selected>A</option><option value="b">B</option><option value="c" selected>C</option>';
          document.body.appendChild(select);
          await new Promise((resolve) => setTimeout(resolve, 20));
          select.options[0].selected = false;
          select.options[1].selected = true;
        });
        await ctx.page.waitForFunction(() =>
          (window as unknown as IWindow).snapshots.some(
            (event) =>
              event.type === 3 &&
              event.data.source === 5 &&
              event.data.selectedOptionIds,
          ),
        );
        const live = await frame.evaluate(() =>
          Array.from(
            (document.querySelector('#multiple') as HTMLSelectElement)
              .selectedOptions,
            (option) => option.value,
          ),
        );
        expect(live).toEqual(['b', 'c']);
        await ctx.page.evaluate(() =>
          (window as unknown as IWindow).rrweb.addCustomEvent('end', null),
        );
        const events = await ctx.page.evaluate(
          () => (window as unknown as IWindow).snapshots,
        );
        await ctx.page.goto('about:blank');
        await ctx.page.evaluate(ctx.code);
        const replayed = await ctx.page.evaluate(
          async ({ events, mode }) => {
            const { Replayer } = (
              window as unknown as { rrweb: typeof import('../../src') }
            ).rrweb;
            const replayer = new Replayer(events, {
              useVirtualDom: mode !== 'seek-real',
            });
            if (mode === 'play') {
              await new Promise<void>((resolve) => {
                replayer.on('finish', () => resolve());
                replayer.play();
              });
            } else {
              replayer.pause(
                events[events.length - 1].timestamp - events[0].timestamp + 1,
              );
            }
            await new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            );
            const doc =
              replayer.iframe.contentDocument!.querySelector(
                'iframe',
              )!.contentDocument!;
            const select = doc.querySelector('#multiple') as HTMLSelectElement;
            const values = Array.from(
              select.selectedOptions,
              (option) => option.value,
            );
            replayer.destroy();
            return values;
          },
          { events, mode },
        );
        expect(replayed).toEqual(['b', 'c']);
      },
    );

    it('should map scroll events correctly', async () => {
      // force scrollbars in iframe
      ctx.page.evaluate(() => {
        const iframe = document.querySelector('iframe') as HTMLIFrameElement;
        iframe.style.width = '50px';
        iframe.style.height = '50px';
      });

      await waitForRAF(ctx.page);
      const frame = ctx.page.mainFrame().childFrames()[0];

      // scroll a little
      frame.evaluate(() => {
        window.scrollTo(0, 10);
      });
      await waitForRAF(ctx.page);

      const snapshots = (await ctx.page.evaluate(
        'window.snapshots',
      )) as eventWithTime[];
      await assertSnapshot(snapshots);
    });
  });

  describe('move-node.html', function (this: ISuite) {
    const ctx: ISuite = setup.call(
      this,
      `
        <!DOCTYPE html>
        <html>
          <body>
            <iframe src="{SERVER_URL}/html/move-node.html"></iframe>
          </body>
        </html>
      `,
    );

    it('should record DOM node movement', async () => {
      const frame = ctx.page.mainFrame().childFrames()[0];
      await frame.evaluate(() => {
        const div = document.createElement('div');
        const span = document.querySelector('span')!;
        document.body.appendChild(div);
        div.appendChild(span);
      });
      const snapshots = (await ctx.page.evaluate(
        'window.snapshots',
      )) as eventWithTime[];
      await assertSnapshot(snapshots);
    });

    it('should record DOM node removal', async () => {
      const frame = ctx.page.mainFrame().childFrames()[0];
      await frame.evaluate(() => {
        const span = document.querySelector('span')!;
        span.remove();
      });
      const snapshots = (await ctx.page.evaluate(
        'window.snapshots',
      )) as eventWithTime[];
      await assertSnapshot(snapshots);
    });

    it('should record DOM attribute changes', async () => {
      const frame = ctx.page.mainFrame().childFrames()[0];
      await frame.evaluate(() => {
        const span = document.querySelector('span')!;
        span.className = 'added-class-name';
      });
      const snapshots = (await ctx.page.evaluate(
        'window.snapshots',
      )) as eventWithTime[];
      await assertSnapshot(snapshots);
    });

    it('should record DOM text changes', async () => {
      const frame = ctx.page.mainFrame().childFrames()[0];
      await frame.evaluate(() => {
        const b = document.querySelector('b')!;
        b.childNodes[0].textContent = 'replaced text';
      });
      const snapshots = (await ctx.page.evaluate(
        'window.snapshots',
      )) as eventWithTime[];
      await assertSnapshot(snapshots);
    });

    it('should record canvas elements', async () => {
      const frame = ctx.page.mainFrame().childFrames()[0];
      await frame.evaluate(() => {
        var canvas = document.createElement('canvas');
        var gl = canvas.getContext('webgl')!;
        var program = gl.createProgram()!;
        gl.linkProgram(program);
        gl.clear(gl.COLOR_BUFFER_BIT);
        document.body.appendChild(canvas);
      });
      await waitForRAF(ctx.page);
      const snapshots = (await ctx.page.evaluate(
        'window.snapshots',
      )) as eventWithTime[];
      await assertSnapshot(snapshots);
    });

    it('should record custom events', async () => {
      const frame = ctx.page.mainFrame().childFrames()[0];
      await frame.evaluate(() => {
        (window as unknown as IWindow).rrweb.addCustomEvent('test', {
          id: 1,
          parentId: 1,
          nextId: 2,
        });
      });
      await waitForRAF(ctx.page);
      const snapshots = (await ctx.page.evaluate(
        'window.snapshots',
      )) as eventWithTime[];
      await assertSnapshot(snapshots);
    });

    it('captures mutations on adopted stylesheets', async () => {
      const frame = ctx.page.mainFrame().childFrames()[0];
      await ctx.page.evaluate(() => {
        const sheet = new CSSStyleSheet();
        // Add stylesheet to a document.
        document.adoptedStyleSheets = [sheet];
      });
      await frame.evaluate(() => {
        const sheet = new CSSStyleSheet();
        // Add stylesheet to a document.
        document.adoptedStyleSheets = [sheet];
      });
      await waitForRAF(ctx.page);
      await ctx.page.evaluate(() => {
        document.adoptedStyleSheets![0].replace!('div { color: yellow; }');
      });
      await frame.evaluate(() => {
        document.adoptedStyleSheets![0].replace!('h1 { color: blue; }');
      });
      await waitForRAF(ctx.page);
      await ctx.page.evaluate(() => {
        document.adoptedStyleSheets![0].replaceSync!(
          'div { display: inline ; }',
        );
      });
      await frame.evaluate(() => {
        document.adoptedStyleSheets![0].replaceSync!(
          'h1 { font-size: large; }',
        );
      });
      await waitForRAF(ctx.page);
      await ctx.page.evaluate(() => {
        (
          document.adoptedStyleSheets![0].cssRules[0] as CSSStyleRule
        ).style.setProperty('color', 'green');
        (
          document.adoptedStyleSheets![0].cssRules[0] as CSSStyleRule
        ).style.removeProperty('display');
      });
      await frame.evaluate(() => {
        (
          document.adoptedStyleSheets![0].cssRules[0] as CSSStyleRule
        ).style.setProperty('font-size', 'medium', 'important');
        document.adoptedStyleSheets![0].insertRule('h2 { color: red; }');
      });
      await waitForRAF(ctx.page);
      await ctx.page.evaluate(() => {
        document.adoptedStyleSheets![0].insertRule(
          'body { border: 2px solid blue; }',
          1,
        );
      });
      await frame.evaluate(() => {
        document.adoptedStyleSheets![0].deleteRule(0);
      });
      await waitForRAF(ctx.page);

      const snapshots = (await ctx.page.evaluate(
        'window.snapshots',
      )) as eventWithTime[];
      await assertSnapshot(snapshots);
    });

    it('captures mutations on stylesheets', async () => {
      const frame = ctx.page.mainFrame().childFrames()[0];
      await ctx.page.evaluate(() => {
        // Add stylesheet to a document.
        const style = document.createElement('style');
        document.head.appendChild(style);
      });
      await frame.evaluate(() => {
        // Add stylesheet to a document.
        const style = document.createElement('style');
        document.head.appendChild(style);
      });
      await waitForRAF(ctx.page);
      await ctx.page.evaluate(() => {
        document.styleSheets[0].insertRule('div { color: yellow; }');
      });
      await frame.evaluate(() => {
        document.styleSheets[0].insertRule('h1 { color: blue; }');
      });
      await waitForRAF(ctx.page);
      await ctx.page.evaluate(() => {
        (document.styleSheets[0].cssRules[0] as CSSStyleRule).style.setProperty(
          'color',
          'green',
        );
        (
          document.styleSheets[0].cssRules[0] as CSSStyleRule
        ).style.removeProperty('display');
      });
      await frame.evaluate(() => {
        (document.styleSheets[0].cssRules[0] as CSSStyleRule).style.setProperty(
          'font-size',
          'medium',
          'important',
        );
        document.styleSheets[0].insertRule('h2 { color: red; }');
      });
      await waitForRAF(ctx.page);
      await ctx.page.evaluate(() => {
        document.styleSheets[0].insertRule(
          'body { border: 2px solid blue; }',
          1,
        );
      });
      await frame.evaluate(() => {
        document.styleSheets[0].deleteRule(0);
      });
      await waitForRAF(ctx.page);

      const snapshots = (await ctx.page.evaluate(
        'window.snapshots',
      )) as eventWithTime[];
      await assertSnapshot(snapshots);
    });
  });

  describe('fresh snapshot on parent checkout', function (this: ISuite) {
    const ctx: ISuite = setup.call(
      this,
      `
        <!DOCTYPE html>
        <html>
          <body>
            <iframe src="{SERVER_URL}/html/move-node.html"></iframe>
          </body>
        </html>
      `,
    );

    const childFrame = () => ctx.page.mainFrame().childFrames()[0];
    const postRequestToChild = (times = 1) =>
      ctx.page.evaluate(
        ({ request, times }) => {
          const iframe = document.querySelector('iframe')!;
          for (let i = 0; i < times; i++)
            iframe.contentWindow!.postMessage(request, '*');
        },
        { request: FULL_SNAPSHOT_REQUEST, times },
      );

    const childRecorded = () =>
      waitForCondition(async () => (await countIframeAttaches(ctx.page)) > 0);

    it('re-attaches the child content as it is now, after the stored copy', async () => {
      await childRecorded();
      const marker = 'fresh-after-parent-checkout';
      await appendMarker(childFrame(), marker);

      await takeParentFullSnapshot(ctx.page);

      const attaches = await waitForFreshAttach(ctx.page, marker);
      expect(attaches[0]).toBe(false);
      expect(attaches).toContain(true);
    });

    it('relays the fresh snapshot as a non-checkout so the parent keeps its segment', async () => {
      await childRecorded();
      const marker = 'fresh-not-a-checkout';
      await appendMarker(childFrame(), marker);

      await takeParentFullSnapshot(ctx.page);
      await waitForFreshAttach(ctx.page, marker);

      const checkoutFlags = await ctx.page.evaluate(
        ({ marker, incrementalSnapshot }) => {
          const { snapshots, checkouts } = window as unknown as IWindow;
          return snapshots
            .map((e, i) => ({ e, i }))
            .filter(
              ({ e }) =>
                e.type === incrementalSnapshot &&
                (e.data as mutationData).isAttachIframe &&
                JSON.stringify(e).includes(marker),
            )
            .map(({ i }) => checkouts[i]);
        },
        { marker, incrementalSnapshot: EventType.IncrementalSnapshot },
      );
      expect(checkoutFlags.length).toBeGreaterThan(0);
      expect(checkoutFlags.every((flag) => !flag)).toBe(true);
    });

    it('answers once for parent checkouts that happen back to back', async () => {
      await childRecorded();
      const marker = 'fresh-back-to-back';
      await appendMarker(childFrame(), marker);

      await takeParentFullSnapshot(ctx.page, 2);

      await waitForCondition(
        async () => (await countMarkerAttaches(ctx.page, marker)) > 0,
      );
      await ctx.page.waitForTimeout(1300);
      expect(await countMarkerAttaches(ctx.page, marker)).toBe(1);
    });

    it('answers a flood of requests at most about once a second, ending with a trailing snapshot', async () => {
      await childRecorded();
      const marker = 'fresh-flood';
      await appendMarker(childFrame(), marker);

      await ctx.page.evaluate(async (request) => {
        const iframe = document.querySelector('iframe')!;
        for (let i = 0; i < 20; i++) {
          iframe.contentWindow!.postMessage(request, '*');
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
      }, FULL_SNAPSHOT_REQUEST);
      const duringBurst = await countMarkerAttaches(ctx.page, marker);
      expect(duringBurst).toBeLessThanOrEqual(2);

      await waitForCondition(
        async () => (await countMarkerAttaches(ctx.page, marker)) > duringBurst,
      );
      await ctx.page.waitForTimeout(1300);
      expect(await countMarkerAttaches(ctx.page, marker)).toBeLessThanOrEqual(
        2,
      );
    });

    it('answers within the floor after the wall clock steps back', async () => {
      await childRecorded();
      const marker = 'fresh-clock-back';
      await appendMarker(childFrame(), marker);
      await postRequestToChild();
      await waitForCondition(
        async () => (await countMarkerAttaches(ctx.page, marker)) > 0,
      );

      await childFrame().evaluate(() => {
        const realNow = Date.now.bind(Date);
        Date.now = () => realNow() - 60 * 60 * 1000;
      });
      await postRequestToChild();
      await ctx.page.waitForTimeout(1300);
      expect(await countMarkerAttaches(ctx.page, marker)).toBe(2);
    });

    it('ignores a request that does not come from an ancestor frame', async () => {
      await childRecorded();
      const before = await countIframeAttaches(ctx.page);
      await childFrame().evaluate((request) => {
        window.postMessage(request, '*');
      }, FULL_SNAPSHOT_REQUEST);
      await ctx.page.waitForTimeout(300);
      expect(await countIframeAttaches(ctx.page)).toBe(before);
    });

    it('stops answering once the child recorder is stopped', async () => {
      await childRecorded();
      await childFrame().evaluate(() => {
        (window as unknown as IWindow).stopRecording?.();
      });
      const before = await countIframeAttaches(ctx.page);
      await postRequestToChild();
      await ctx.page.waitForTimeout(300);
      expect(await countIframeAttaches(ctx.page)).toBe(before);
    });

    it('drops a pending answer when the child recorder is stopped and restarted', async () => {
      await childRecorded();
      const marker = 'fresh-restart';
      await appendMarker(childFrame(), marker);
      const before = await countMarkerAttaches(ctx.page, marker);

      await childFrame().evaluate((request) => {
        const w = window as unknown as IWindow;
        window.dispatchEvent(
          new MessageEvent('message', { data: request, source: window.parent }),
        );
        w.stopRecording?.();
        w.startRecording?.();
      }, FULL_SNAPSHOT_REQUEST);

      await ctx.page.waitForTimeout(500);
      // only the restarted recorder's own initial snapshot
      expect(await countMarkerAttaches(ctx.page, marker)).toBe(before + 1);
    });

    it('re-attaches an already recording child after the parent recorder restarts', async () => {
      await childRecorded();
      const marker = 'fresh-after-parent-restart';
      await appendMarker(childFrame(), marker);

      await ctx.page.evaluate(() => {
        const w = window as unknown as IWindow;
        w.stopRecording?.();
        w.startRecording?.();
      });

      const attaches = await waitForFreshAttach(ctx.page, marker);
      expect(attaches).toContain(true);
    });

    it('reports an error thrown while answering a request to the error handler', async () => {
      await childRecorded();
      await childFrame().evaluate(() => {
        const w = window as unknown as IWindow & {
          handledErrors: string[];
          failSnapshots: boolean;
        };
        w.stopRecording?.();
        w.handledErrors = [];
        w.failSnapshots = false;
        w.stopRecording = w.rrweb.record({
          recordCrossOriginIframes: true,
          errorHandler: (error) => {
            w.handledErrors.push(String(error));
            return true;
          },
          plugins: [
            {
              name: 'throwing-processor',
              options: {},
              eventProcessor: (event) => {
                if (w.failSnapshots) throw new Error('snapshot processor failed');
                return event;
              },
            },
          ],
        });
        w.failSnapshots = true;
      });

      await postRequestToChild();

      await waitForCondition(async () =>
        (
          await childFrame().evaluate(
            () =>
              (window as unknown as { handledErrors: string[] }).handledErrors,
          )
        ).some((e) => e.includes('snapshot processor failed')),
      );
    });

    it('does not relay the child Meta event, which carries its raw URL', async () => {
      await childRecorded();
      await ctx.page.evaluate((meta) => {
        const w = window as unknown as { relayedMetas: unknown[] };
        w.relayedMetas = [];
        window.addEventListener('message', (event) => {
          if (event.data?.type === 'rrweb' && event.data.event?.type === meta)
            w.relayedMetas.push(event.data.event);
        });
      }, EventType.Meta);
      await childFrame().evaluate(() => {
        history.pushState({}, '', '?token=SECRET#frag-secret');
      });
      const marker = 'fresh-no-meta';
      await appendMarker(childFrame(), marker);

      await postRequestToChild();
      await waitForCondition(
        async () => (await countMarkerAttaches(ctx.page, marker)) > 0,
      );

      const relayedMetas = await ctx.page.evaluate(
        () => (window as unknown as { relayedMetas: unknown[] }).relayedMetas,
      );
      expect(relayedMetas).toEqual([]);
    });

    it('stays idle for several times the duration of a slow requested snapshot', async () => {
      await childRecorded();
      const marker = 'fresh-slow-snapshot';
      await childFrame().evaluate((marker) => {
        const realToDataURL = HTMLCanvasElement.prototype.toDataURL;
        HTMLCanvasElement.prototype.toDataURL = function (
          this: HTMLCanvasElement,
          ...args: Parameters<HTMLCanvasElement['toDataURL']>
        ) {
          const until = performance.now() + 300;
          while (performance.now() < until) {
            // busy: a snapshot that blocks the main thread
          }
          return realToDataURL.apply(this, args);
        };
        const canvas = document.createElement('canvas');
        canvas.width = 10;
        canvas.height = 10;
        canvas.getContext('2d')!.fillRect(0, 0, 5, 5);
        document.body.appendChild(canvas);
        const p = document.createElement('p');
        p.textContent = marker;
        document.body.appendChild(p);
      }, marker);

      await ctx.page.evaluate(async (request) => {
        const iframe = document.querySelector('iframe')!;
        const end = Date.now() + 4000;
        while (Date.now() < end) {
          iframe.contentWindow!.postMessage(request, '*');
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }, FULL_SNAPSHOT_REQUEST);

      expect(await countMarkerAttaches(ctx.page, marker)).toBeLessThanOrEqual(
        2,
      );
    });

    it('still applies the cooldown when a requested snapshot throws', async () => {
      await childRecorded();
      const marker = 'fresh-recover-after-throw';
      await childFrame().evaluate(() => {
        const w = window as unknown as IWindow & {
          failSnapshots: boolean;
          attempts: number;
        };
        w.stopRecording?.();
        w.failSnapshots = false;
        w.attempts = 0;
        w.stopRecording = w.rrweb.record({
          recordCrossOriginIframes: true,
          errorHandler: () => true,
          plugins: [
            {
              name: 'throwing-processor',
              options: {},
              eventProcessor: (event) => {
                if (w.failSnapshots && event.type === 2) {
                  w.attempts++;
                  throw new Error('snapshot processor failed');
                }
                return event;
              },
            },
          ],
        });
        // Armed after record() returns, or the initial snapshot throws inside record().
        w.attempts = 0;
        w.failSnapshots = true;
      });

      await ctx.page.evaluate(async (request) => {
        const iframe = document.querySelector('iframe')!;
        const end = Date.now() + 3000;
        while (Date.now() < end) {
          iframe.contentWindow!.postMessage(request, '*');
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
      }, FULL_SNAPSHOT_REQUEST);

      const attempts = await childFrame().evaluate(
        () => (window as unknown as { attempts: number }).attempts,
      );
      await childFrame().evaluate(() => {
        (window as unknown as { failSnapshots: boolean }).failSnapshots = false;
      });
      await appendMarker(childFrame(), marker);
      await postRequestToChild();
      await waitForCondition(
        async () => (await countMarkerAttaches(ctx.page, marker)) > 0,
      );

      expect(attempts).toBeGreaterThanOrEqual(2);

      expect(attempts).toBeLessThanOrEqual(4);
    });

    it('falls back to the stored copy when the child ignores the request', async () => {
      await childRecorded();
      const attachesBefore = await countIframeAttaches(ctx.page);
      // Registered before the recorder's own listener, which is also a capture listener.
      await childFrame().evaluate((type) => {
        const w = window as unknown as IWindow;
        w.stopRecording?.();
        window.addEventListener(
          'message',
          (event) => {
            if (event.data?.type === type) event.stopImmediatePropagation();
          },
          true,
        );
        w.startRecording?.();
      }, FULL_SNAPSHOT_REQUEST_MESSAGE_TYPE);
      await waitForCondition(
        async () => (await countIframeAttaches(ctx.page)) > attachesBefore,
      );
      const marker = 'fresh-never-sent';
      await appendMarker(childFrame(), marker);

      await takeParentFullSnapshot(ctx.page);
      await ctx.page.waitForTimeout(500);

      const attaches = await attachesSinceLastCheckout(ctx.page, marker);
      expect(attaches.length).toBeGreaterThan(0);
      expect(attaches).not.toContain(true);
    });
  });

  describe('checkoutEveryNth with a child that has adopted stylesheets', function (this: ISuite) {
    const ctx: ISuite = setup.call(
      this,
      `
        <!DOCTYPE html>
        <html>
          <body>
            <iframe src="{SERVER_URL}/html/move-node.html"></iframe>
          </body>
        </html>
      `,
      { checkoutEveryNth: 1 },
    );

    it('does not loop checkouts on the snapshot events a child relays', async () => {
      await waitForCondition(
        async () => (await countIframeAttaches(ctx.page)) > 0,
      );
      await ctx.page.mainFrame().childFrames()[0].evaluate(() => {
        document.adoptedStyleSheets = [new CSSStyleSheet()];
      });
      await ctx.page.waitForTimeout(3000);

      const settled = await countParentFullSnapshots(ctx.page);
      await ctx.page.waitForTimeout(2500);

      expect(await countParentFullSnapshots(ctx.page)).toBe(settled);
    });
  });

  describe('checkoutEveryNth with a child that refreshes its canvas after a requested snapshot', function (this: ISuite) {
    const ctx: ISuite = setup.call(
      this,
      `
        <!DOCTYPE html>
        <html>
          <body>
            <iframe src="{SERVER_URL}/html/move-node.html"></iframe>
          </body>
        </html>
      `,
      { checkoutEveryNth: 1 },
    );

    it('does not loop checkouts on the follow-up events a child relays', async () => {
      await waitForCondition(
        async () => (await countIframeAttaches(ctx.page)) > 0,
      );
      await ctx.page.mainFrame().childFrames()[0].evaluate(() => {
        const w = window as unknown as IWindow;
        const canvas = document.createElement('canvas');
        canvas.width = 50;
        canvas.height = 50;
        const context = canvas.getContext('2d')!;
        context.fillStyle = 'red';
        context.fillRect(5, 5, 30, 30);
        document.body.appendChild(canvas);
        w.stopRecording?.();
        w.stopRecording = w.rrweb.record({
          recordCrossOriginIframes: true,
          recordCanvas: true,
          sampling: { canvas: 4 },
          emit(e) {
            w.snapshots.push(e);
            w.emit(e);
          },
        });
      });

      const samples: number[] = [];
      for (let i = 0; i < 6; i++) {
        await ctx.page.waitForTimeout(1500);
        samples.push(await countParentFullSnapshots(ctx.page));
      }
      expect(samples[5]).toBe(samples[2]);
    });
  });

  describe('checkoutEveryNms with a cross-origin child', function (this: ISuite) {
    const ctx: ISuite = setup.call(
      this,
      `
        <!DOCTYPE html>
        <html>
          <body>
            <iframe src="{SERVER_URL}/html/move-node.html"></iframe>
          </body>
        </html>
      `,
      { checkoutEveryNms: 1500 },
    );

    it('takes a checkout on a relayed child event once the time threshold has passed', async () => {
      await waitForCondition(
        async () => (await countIframeAttaches(ctx.page)) > 0,
      );
      await ctx.page.waitForTimeout(2000);
      const before = await countParentFullSnapshots(ctx.page);

      await appendMarker(
        ctx.page.mainFrame().childFrames()[0],
        'relayed-after-threshold',
      );

      await waitForCondition(
        async () => (await countParentFullSnapshots(ctx.page)) > before,
      );
    });
  });

  describe('audio.html', function (this: ISuite) {
    vi.setConfig({ testTimeout: 100_000 });

    const ctx: ISuite = setup.call(
      this,
      `
      <!DOCTYPE html>
      <html>
        <body>
          <iframe src="{SERVER_URL}/html/audio.html"></iframe>
        </body>
      </html>
    `,
    );

    it('should emit contents of iframe once', async () => {
      const frame = ctx.page.mainFrame().childFrames()[0];
      await frame.evaluate(() => {
        const el = document.querySelector('audio')!;
        el.play();
      });
      await waitForRAF(ctx.page);
      const snapshots = (await ctx.page.evaluate(
        'window.snapshots',
      )) as eventWithTime[];
      await assertSnapshot(snapshots);
    });
  });

  describe('blank.html', function (this: ISuite) {
    const content = `
    <!DOCTYPE html>
    <html>
      <body>
        <iframe src="{SERVER_URL}/html/blank.html"></iframe>
      </body>
    </html>
  `;
    const ctx = setup.call(this, content) as ISuite & {
      serverBURL: string;
    };

    it('should record same-origin iframe in cross-origin iframe', async () => {
      const frame = ctx.page.mainFrame().childFrames()[0];
      await frame.evaluate(() => {
        const iframe2 = document.createElement('iframe');
        // Append a same-origin iframe in a cross-origin iframe.
        document.body.appendChild(iframe2);
        iframe2.contentDocument!.body.appendChild(
          document.createTextNode('Same-origin iframe in cross-origin iframe'),
        );
      });

      await waitForRAF(ctx.page);
      const snapshots = (await ctx.page.evaluate(
        'window.snapshots',
      )) as eventWithTime[];
      await assertSnapshot(snapshots);
    });

    it('should filter out forwarded cross origin rrweb messages', async () => {
      const frame = ctx.page.mainFrame().childFrames()[0];
      const iframe2URL = `${ctx.serverBURL}/html/blank.html`;
      await frame.evaluate((iframe2URL) => {
        // Add a message proxy to forward messages from child frames to its parent frame.
        window.addEventListener('message', (event) => {
          if (event.source !== window)
            window.parent.postMessage(event.data, '*');
        });
        const iframe2 = document.createElement('iframe');
        iframe2.src = iframe2URL;
        document.body.appendChild(iframe2);
      }, iframe2URL);

      // Wait for iframe2 to load
      await ctx.page.waitForFrame(iframe2URL);
      const iframe2 = frame.childFrames()[0];
      // Record iframe2
      await injectRecordScript(iframe2);

      await waitForRAF(iframe2);
      const snapshots = (await ctx.page.evaluate(
        'window.snapshots',
      )) as eventWithTime[];
      await assertSnapshot(snapshots);
    });

    it("continues relaying after an iframe navigates through the parent's origin", async () => {
      await ctx.page.goto(`${ctx.serverURL}/html/blank.html`);
      await injectRecordScript(ctx.page.mainFrame());

      await ctx.page.evaluate((url) => {
        const iframe = document.createElement('iframe');
        iframe.src = url;
        document.body.appendChild(iframe);
        return new Promise((resolve) => {
          iframe.onload = resolve;
        });
      }, `${ctx.serverBURL}/html/blank.html`);

      const iframe = ctx.page.mainFrame().childFrames()[0];
      await injectRecordScript(iframe);
      await waitForCondition(() =>
        ctx.page.evaluate(
          (incrementalSnapshotType) =>
            (window as unknown as IWindow).snapshots.some(
              (event) =>
                event.type === incrementalSnapshotType &&
                (event.data as mutationData).isAttachIframe,
            ),
          EventType.IncrementalSnapshot,
        ),
      );

      await iframe.goto(`${ctx.serverURL}/html/hello-world.html`);
      await waitForCondition(() =>
        ctx.page.evaluate(
          (incrementalSnapshotType) =>
            (window as unknown as IWindow).snapshots.filter(
              (event) =>
                event.type === incrementalSnapshotType &&
                (event.data as mutationData).isAttachIframe,
            ).length >= 2,
          EventType.IncrementalSnapshot,
        ),
      );

      await ctx.page.evaluate(() => {
        (window as unknown as IWindow).snapshots = [];
      });
      await iframe.goto(`${ctx.serverBURL}/html/form.html`);
      await injectRecordScript(iframe);

      const attachment = await waitForCondition(() =>
        ctx.page.evaluate(
          (incrementalSnapshotType) =>
            (window as unknown as IWindow).snapshots.find(
              (event) =>
                event.type === incrementalSnapshotType &&
                (event.data as mutationData).isAttachIframe,
            ),
          EventType.IncrementalSnapshot,
        ),
      );
      expect(JSON.stringify(attachment)).toContain('"tagName":"form"');
    });
  });

  describe('cross-origin chain', function (this: ISuite) {
    const ctx = setup.call(
      this,
      `
        <!DOCTYPE html>
        <html>
          <body>
            <iframe src="{SERVER_URL}/html/blank.html"></iframe>
          </body>
        </html>
      `,
    ) as ISuite & { serverBURL: string };

    it('refreshes a cross-origin iframe nested in a cross-origin iframe on checkout', async () => {
      const frameB = ctx.page.mainFrame().childFrames()[0];
      const frameCURL = `${ctx.serverBURL}/html/blank.html`;
      await frameB.evaluate((url) => {
        const iframe = document.createElement('iframe');
        iframe.src = url;
        document.body.appendChild(iframe);
        return new Promise((resolve) => {
          iframe.onload = resolve;
        });
      }, frameCURL);
      const frameC = frameB.childFrames()[0];
      await appendMarker(frameC, 'chain-initial');
      await injectRecordScript(frameC);
      await waitForCondition(
        async () => (await countMarkerAttaches(ctx.page, 'chain-initial')) > 0,
      );
      const marker = 'fresh-chain-after-parent-checkout';
      await appendMarker(frameC, marker);

      await takeParentFullSnapshot(ctx.page);

      const attaches = await waitForFreshAttach(ctx.page, marker);
      expect(attaches).toContain(true);
    });
  });

  describe('select masking policy', function (this: ISuite) {
    const ctx: ISuite = setup.call(
      this,
      `
        <!DOCTYPE html>
        <html>
          <body>
            <iframe src="{SERVER_URL}/html/form.html" style="width: 400px; height: 400px;"></iframe>
          </body>
        </html>
      `,
      { selectMasking: true },
    );

    async function relayedSelectInputs(
      action: (select: HTMLSelectElement) => void,
    ) {
      const frame = ctx.page.mainFrame().childFrames()[0];
      await ctx.page.evaluate(() => {
        (window as unknown as IWindow).snapshots = [];
        (window as unknown as IWindow).nonInteractive = [];
      });
      await frame.evaluate(
        `(${action.toString()})(document.querySelector('select'))`,
      );
      await waitForCondition(
        () =>
          ctx.page.evaluate(() =>
            (window as unknown as IWindow).snapshots.some(
              (event) => event.type === 3 && event.data.source === 5,
            ),
          ),
        { timeout: 5_000 },
      );
      return ctx.page.evaluate(() => {
        const { snapshots, nonInteractive } = window as unknown as IWindow;
        return snapshots.flatMap((event, index) =>
          event.type === 3 && event.data.source === 5
            ? [nonInteractive[index]]
            : [],
        );
      });
    }

    it('relays non-interactive mutation-derived select inputs', async () => {
      const inputs = await relayedSelectInputs((select) => {
        select.dataset.layout = 'ready';
      });
      expect(inputs.length).toBeGreaterThan(0);
      expect(inputs.every(Boolean)).toBe(true);
    });

    it('keeps relayed native select changes interactive', async () => {
      const inputs = await relayedSelectInputs((select) => {
        select.selectedIndex = 1;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(inputs).toEqual([false]);
    });
  });
});

describe('same origin iframes', function (this: ISuite) {
  vi.setConfig({ testTimeout: 100_000 });

  const ctx: ISuite = setup.call(
    this,
    `
      <!DOCTYPE html>
      <html>
        <body>
          <iframe src="about:blank"></iframe>
        </body>
      </html>
    `,
  );

  it('should emit contents of iframe once', async () => {
    const events = await ctx.page.evaluate(
      () => (window as unknown as IWindow).snapshots,
    );
    await waitForRAF(ctx.page);
    // two events (full snapshot + meta) from main frame,
    // and two (full snapshot + mutation) from iframe
    expect(events.length).toBe(4);
    await assertSnapshot(events);
  });

  it('should record cross-origin iframe in same-origin iframe', async () => {
    const sameOriginIframe = ctx.page.mainFrame().childFrames()[0];
    await sameOriginIframe.evaluate((serverUrl) => {
      /**
       * Create a cross-origin iframe in this same-origin iframe.
       */
      const crossOriginIframe = document.createElement('iframe');
      document.body.appendChild(crossOriginIframe);
      crossOriginIframe.src = `${serverUrl}/html/blank.html`;
      return new Promise((resolve) => {
        crossOriginIframe.onload = resolve;
      });
    }, ctx.serverURL);
    const crossOriginIframe = sameOriginIframe.childFrames()[0];
    // Inject recording script into this cross-origin iframe
    await injectRecordScript(crossOriginIframe);

    await waitForRAF(ctx.page);
    const snapshots = (await ctx.page.evaluate(
      'window.snapshots',
    )) as eventWithTime[];
    await assertSnapshot(snapshots);
  });

  it('refreshes a cross-origin iframe nested in a same-origin iframe on checkout', async () => {
    const sameOriginIframe = ctx.page.mainFrame().childFrames()[0];
    await sameOriginIframe.evaluate((serverUrl) => {
      const crossOriginIframe = document.createElement('iframe');
      document.body.appendChild(crossOriginIframe);
      crossOriginIframe.src = `${serverUrl}/html/blank.html`;
      return new Promise((resolve) => {
        crossOriginIframe.onload = resolve;
      });
    }, ctx.serverURL);
    const crossOriginIframe = sameOriginIframe.childFrames()[0];
    await injectRecordScript(crossOriginIframe);
    const marker = 'fresh-nested-after-parent-checkout';
    await waitForCondition(async () =>
      (await attachesSinceLastCheckout(ctx.page, marker)).length > 0,
    );
    await appendMarker(crossOriginIframe, marker);
    await crossOriginIframe.evaluate((type) => {
      const w = window as unknown as { requestsSeen: number };
      w.requestsSeen = 0;
      window.addEventListener('message', (event) => {
        if (event.data?.type === type) w.requestsSeen++;
      });
    }, FULL_SNAPSHOT_REQUEST_MESSAGE_TYPE);

    await takeParentFullSnapshot(ctx.page);

    const attaches = await waitForFreshAttach(ctx.page, marker);
    expect(attaches).toContain(true);
    await ctx.page.waitForTimeout(300);
    expect(
      await crossOriginIframe.evaluate(
        () => (window as unknown as { requestsSeen: number }).requestsSeen,
      ),
    ).toBe(1);
  });

  it('refreshes a cross-origin iframe nested in a same-origin iframe after the parent recorder restarts', async () => {
    const sameOriginIframe = ctx.page.mainFrame().childFrames()[0];
    await sameOriginIframe.evaluate((serverUrl) => {
      const crossOriginIframe = document.createElement('iframe');
      document.body.appendChild(crossOriginIframe);
      crossOriginIframe.src = `${serverUrl}/html/blank.html`;
      return new Promise((resolve) => {
        crossOriginIframe.onload = resolve;
      });
    }, ctx.serverURL);
    const crossOriginIframe = sameOriginIframe.childFrames()[0];
    await injectRecordScript(crossOriginIframe);
    const marker = 'fresh-nested-after-parent-restart';
    await waitForCondition(async () =>
      (await attachesSinceLastCheckout(ctx.page, marker)).length > 0,
    );
    await appendMarker(crossOriginIframe, marker);

    await ctx.page.evaluate(() => {
      const w = window as unknown as IWindow;
      w.stopRecording?.();
      w.startRecording?.();
    });

    const attaches = await waitForFreshAttach(ctx.page, marker);
    expect(attaches).toContain(true);
  });

  it('should clean up iframe from attachedIframes Map when removed from DOM', async () => {
    await waitForRAF(ctx.page);

    // Get initial event count
    const initialEvents: eventWithTime[] = await ctx.page.evaluate(
      () => (window as unknown as IWindow).snapshots,
    );
    const initialEventCount = initialEvents.length;

    // Dynamically create and add an iframe
    const sameOriginIframe = ctx.page.mainFrame().childFrames()[0];
    await sameOriginIframe.evaluate(() => {
      const newIframe = document.createElement('iframe');
      newIframe.id = 'test-iframe-to-remove';
      newIframe.src = 'about:blank';
      document.body.appendChild(newIframe);
    });

    await waitForRAF(ctx.page);

    // Get events after adding iframe - should have mutation events
    const eventsAfterAdd: eventWithTime[] = await ctx.page.evaluate(
      () => (window as unknown as IWindow).snapshots,
    );
    expect(eventsAfterAdd.length).toBeGreaterThan(initialEventCount);

    // Find the iframe's ID from mutation events
    const addMutations = eventsAfterAdd.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        e.data.source === IncrementalSource.Mutation &&
        (e.data as mutationData).adds?.some(
          (add) => add.node.tagName === 'iframe',
        ),
    );
    expect(addMutations.length).toBeGreaterThan(0);

    // Remove the iframe from DOM
    await sameOriginIframe.evaluate(() => {
      const iframeToRemove = document.getElementById('test-iframe-to-remove');
      if (iframeToRemove) {
        iframeToRemove.remove();
      }
    });

    await waitForRAF(ctx.page);

    // Verify removal mutation event was emitted
    const eventsAfterRemove: eventWithTime[] = await ctx.page.evaluate(
      () => (window as unknown as IWindow).snapshots,
    );

    const removeMutations = eventsAfterRemove.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        e.data.source === IncrementalSource.Mutation &&
        (e.data as mutationData).removes &&
        (e.data as mutationData).removes.length > 0,
    );

    expect(removeMutations.length).toBeGreaterThan(0);
    // The cleanup happens in wrappedMutationEmit, so we can't directly verify
    // the Map was cleaned, but we've verified the mutation event was emitted
    // which triggers the cleanup logic
  });
});
