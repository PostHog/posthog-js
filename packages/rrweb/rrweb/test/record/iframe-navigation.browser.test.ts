import { readFileSync } from 'fs';
import { resolve } from 'path';
import type { Browser, Page } from 'puppeteer';
import { launchPuppeteer, waitForCondition } from '../utils';

describe('same-origin iframe navigation', () => {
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
      '<!DOCTYPE html><html><body><iframe srcdoc="<p>version-0</p>"></iframe></body></html>',
    );
    await page.evaluate(code);
  });
  afterEach(async () => {
    await page.close();
  });
  afterAll(async () => {
    await browser.close();
  });

  it.each([false, true])(
    'releases old documents across srcdoc navigations (document.open: %s)',
    async (rewrite) => {
      const client = await page.target().createCDPSession();
      const countDocuments = async () => {
        await client.send('HeapProfiler.collectGarbage');
        return (await client.send('Memory.getDOMCounters')).documents;
      };
      const captured = await page.evaluateHandle(() => {
        const { record } = (
          window as unknown as {
            rrweb: typeof import('../../src');
          }
        ).rrweb;
        const state = { version: '', edits: 0 };
        record({
          emit(event) {
            if (event.type !== 3 || event.data.source !== 0) return;
            // The parent's srcdoc attribute alone can't prove the child was recorded.
            if (event.data.isAttachIframe) {
              state.version =
                JSON.stringify(event.data.adds).match(/version-\d+/)?.[0] ?? '';
            }
            if (event.data.texts.some((text) => text.value === 'edited'))
              state.edits++;
          },
        });
        return state;
      });
      const waitForVersion = (version: number) =>
        waitForCondition(() =>
          captured.evaluate(
            (state, n) => state.version === `version-${n}`,
            version,
          ),
        );

      const navigateTo = async (version: number) => {
        await page.evaluate((n) => {
          document.querySelector('iframe')!.srcdoc = `<p>version-${n}</p>`;
        }, version);
        await waitForVersion(version);
      };

      await waitForVersion(0);
      const baseline = await countDocuments();
      if (rewrite) {
        // document.open clears Window listeners without firing pagehide.
        await page.evaluate(() => {
          const doc = document.querySelector('iframe')!.contentDocument!;
          doc.open();
          doc.write('<p>version-1</p>');
          doc.close();
        });
        await waitForVersion(1);
      }

      for (let i = 2; i <= 11; i++) {
        await navigateTo(i);
      }

      // The latest document must still have a working observer.
      await page.evaluate(() => {
        const doc = document.querySelector('iframe')!.contentDocument!;
        doc.querySelector('p')!.firstChild!.textContent = 'edited';
      });
      await waitForCondition(() =>
        captured.evaluate(({ edits }) => edits === 1),
      );
      // CDP counts the entire renderer. Allow two transient documents
      // while still catching a retained document per navigation.
      expect(await countDocuments()).toBeLessThanOrEqual(baseline + 2);
    },
    15_000,
  );
});
