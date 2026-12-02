import { readFileSync } from 'fs';
import { resolve } from 'path';
import type { Browser, Page } from 'puppeteer';
import type { eventWithTime } from '@posthog/rrweb-types';
import { launchPuppeteer } from '../utils';

describe('same-origin iframe content after a checkout', () => {
  let browser: Browser;
  let page: Page;
  const code = readFileSync(
    resolve(__dirname, '../../dist/rrweb.umd.cjs'),
    'utf8',
  );

  beforeAll(async () => {
    browser = await launchPuppeteer();
  });
  beforeEach(async () => {
    page = await browser.newPage();
    await page.setContent(
      '<!DOCTYPE html><html><body><iframe id="frame"></iframe></body></html>',
    );
    await page.evaluate(code);
  });
  afterEach(async () => {
    await page.close();
  });
  afterAll(async () => {
    await browser.close();
  });

  const streams = [
    // With recordCrossOriginIframes on, the recorder sends the copy of the
    // iframe document from the previous attach just ahead of the current one.
    [true, 'as recorded'],
    [false, 'as recorded'],
    // The same order of events, whatever the recorder sends.
    [false, 'with the earlier copy sent again'],
  ] as const;
  const players = [
    // the PostHog app plays live on the real DOM
    'playing live on the real DOM',
    'seeking on the real DOM',
    'seeking in the virtual DOM',
  ] as const;

  it.each(
    streams.flatMap(([recordCrossOriginIframes, stream]) =>
      players.map(
        (player) => [recordCrossOriginIframes, stream, player] as const,
      ),
    ),
  )(
    'replays the iframe as it is after the checkout (recordCrossOriginIframes: %s, %s, %s)',
    async (recordCrossOriginIframes, stream, player) => {
      const result = await page.evaluate(
        async (recordCrossOriginIframes, resendEarlierCopy, player) => {
          const { record, Replayer } = (
            window as unknown as {
              rrweb: typeof import('../../src');
            }
          ).rrweb;
          const tick = () => new Promise((resolve) => setTimeout(resolve, 50));
          const isAttach = (event: eventWithTime) =>
            event.type === 3 &&
            event.data.source === 0 &&
            event.data.isAttachIframe === true;

          const events: eventWithTime[] = [];
          const stop = record({
            recordCrossOriginIframes,
            emit: (event) => events.push(event),
          })!;
          await tick();
          const firstAttach = events.find(isAttach);

          // Styles are inserted into the stylesheet object, as CSS-in-JS
          // libraries do in production, after the iframe was first attached.
          const frame = document.querySelector('iframe')!;
          const frameDocument = frame.contentDocument!;
          const style = frameDocument.createElement('style');
          frameDocument.head.appendChild(style);
          style.sheet!.insertRule('.before { color: rgb(1, 2, 3); }', 0);
          frameDocument.body.innerHTML = '<p class="before">before</p>';
          await tick();

          record.takeFullSnapshot(true);
          await tick();

          style.sheet!.insertRule('.after { color: rgb(4, 5, 6); }', 1);
          const after = frameDocument.createElement('p');
          after.className = 'after';
          after.textContent = 'after';
          frameDocument.body.appendChild(after);
          await tick();
          stop();

          const lastFullSnapshot = events.reduce(
            (last, event, index) => (event.type === 2 ? index : last),
            -1,
          );

          const replayed = [...events];
          if (resendEarlierCopy && firstAttach) {
            replayed.splice(lastFullSnapshot + 1, 0, {
              ...firstAttach,
              timestamp: events[lastFullSnapshot].timestamp,
            });
          }
          const replayer = new Replayer(replayed, {
            useVirtualDom: player === 'seeking in the virtual DOM',
          });
          const duration =
            replayed[replayed.length - 1].timestamp - replayed[0].timestamp;
          if (player === 'playing live on the real DOM') {
            replayer.play(0);
            await new Promise((resolve) => setTimeout(resolve, duration + 500));
          } else {
            replayer.pause(duration + 1);
          }
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
          const replayedDocument =
            replayer.iframe.contentDocument!.querySelector(
              'iframe',
            )!.contentDocument!;
          const paragraphs = Array.from(
            replayedDocument.querySelectorAll('p'),
            (p) => [p.textContent, getComputedStyle(p).color],
          );
          replayer.destroy();
          return {
            hadFirstAttach: !!firstAttach,
            paragraphs,
          };
        },
        recordCrossOriginIframes,
        stream !== 'as recorded',
        player,
      );

      expect(result.hadFirstAttach).toBe(true);
      expect(result.paragraphs).toEqual([
        ['before', 'rgb(1, 2, 3)'],
        ['after', 'rgb(4, 5, 6)'],
      ]);
    },
  );
});
