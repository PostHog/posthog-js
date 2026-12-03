import { readFileSync } from 'fs';
import { resolve } from 'path';
import type { Browser, Page } from 'puppeteer';
import type { eventWithTime } from '@posthog/rrweb-types';
import { launchPuppeteer } from '../utils';

describe('deep content in a same-origin iframe after a checkout', () => {
  let browser: Browser;
  let page: Page;
  const code = readFileSync(
    resolve(__dirname, '../../dist/rrweb.umd.cjs'),
    'utf8',
  );

  // The iframe sits deep enough in the host page that the two depths added
  // together pass the serializer's limit of 50 in both cases below.
  const HOST_NESTING = 20;

  beforeAll(async () => {
    browser = await launchPuppeteer();
  });
  beforeEach(async () => {
    page = await browser.newPage();
    await page.setContent(
      `<!DOCTYPE html><html><body>${'<div>'.repeat(
        HOST_NESTING,
      )}<iframe id="frame"></iframe>${'</div>'.repeat(
        HOST_NESTING,
      )}</body></html>`,
    );
    await page.evaluate(code);
  });
  afterEach(async () => {
    await page.close();
  });
  afterAll(async () => {
    await browser.close();
  });

  it.each([
    [30, 'is replayed in full'],
    // deeper than the limit on its own, so the iframe document is still cut
    [60, 'is cut at the limit'],
  ] as const)(
    'iframe content nested %i levels deep %s',
    async (contentNesting, outcome) => {
      const deepestIsReplayed = outcome === 'is replayed in full';
      const result = await page.evaluate(async (contentNesting) => {
        const { record, Replayer } = (
          window as unknown as {
            rrweb: typeof import('../../src');
          }
        ).rrweb;
        const tick = () => new Promise((resolve) => setTimeout(resolve, 50));
        const replayedFrame = (events: eventWithTime[]) => {
          const replayer = new Replayer(events);
          replayer.pause(
            events[events.length - 1].timestamp - events[0].timestamp + 1,
          );
          const frameDocument =
            replayer.iframe.contentDocument!.querySelector(
              'iframe',
            )!.contentDocument!;
          const found = {
            shallowest: !!frameDocument.querySelector('[data-level="1"]'),
            deepest: frameDocument.querySelector('#deepest')?.textContent,
          };
          replayer.destroy();
          return found;
        };

        const events: eventWithTime[] = [];
        const stop = record({ emit: (event) => events.push(event) })!;
        await tick();

        // The content arrives after the iframe was first attached, as it does
        // when an app renders into an iframe it has just created.
        const frameDocument =
          document.querySelector('iframe')!.contentDocument!;
        let parent: HTMLElement = frameDocument.body;
        for (let level = 1; level <= contentNesting; level++) {
          const child = frameDocument.createElement('div');
          child.setAttribute('data-level', String(level));
          parent.appendChild(child);
          parent = child;
        }
        parent.id = 'deepest';
        parent.textContent = 'deepest';
        await tick();
        const beforeCheckout = replayedFrame(events);

        record.takeFullSnapshot(true);
        await tick();
        stop();

        return { beforeCheckout, afterCheckout: replayedFrame(events) };
      }, contentNesting);

      expect(result.beforeCheckout).toEqual({
        shallowest: true,
        deepest: 'deepest',
      });
      expect(result.afterCheckout).toEqual({
        shallowest: true,
        deepest: deepestIsReplayed ? 'deepest' : undefined,
      });
    },
  );
});
