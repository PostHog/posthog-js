import { readFileSync } from 'fs';
import { resolve } from 'path';
import type { Browser, Page } from 'puppeteer';
import type { eventWithTime } from '@posthog/rrweb-types';
import type { recordOptions } from '../../src/types';
import { launchPuppeteer } from '../utils';

type TestWindow = Window & { rrweb: typeof import('../../src') };
const code = readFileSync(
  resolve(__dirname, '../../dist/rrweb.umd.cjs'),
  'utf8',
);

describe('ignored input masking in a browser', () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    browser = await launchPuppeteer();
  });
  beforeEach(async () => {
    page = await browser.newPage();
  });
  afterEach(async () => {
    await page.close();
  });
  afterAll(async () => {
    await browser.close();
  });

  // Runs `change` while recording, then returns the recorded events as text.
  async function recordedWhile(
    change: () => void,
    options: Pick<
      recordOptions<eventWithTime>,
      'maskInputOptions' | 'ignoreClass'
    > = {},
  ): Promise<string> {
    await page.evaluate(code);
    await page.evaluate((options) => {
      const events: eventWithTime[] = [];
      Object.assign(window, { events });
      (window as unknown as TestWindow).rrweb.record({
        emit: (event) => events.push(event),
        ignoreClass: 'ignored',
        ...options,
      });
    }, options);
    await page.evaluate(change);
    await new Promise((resolve) => setTimeout(resolve, 100));
    return page.evaluate(() =>
      JSON.stringify((window as unknown as { events: unknown }).events),
    );
  }

  it.each(['', 'sandbox=""'])(
    'keeps srcdoc out of the recording (%s)',
    async (sandbox) => {
      const html = (marker: string) =>
        `<p>${marker}-visible</p><input class='ignored' value='${marker}'>`;
      await page.setContent(
        `<iframe ${sandbox} srcdoc="${html('marker-initial')}"></iframe>`,
      );
      const recorded = await recordedWhile(() => {
        document.querySelector('iframe')!.srcdoc =
          "<p>marker-changed-visible</p><input class='ignored' value='marker-changed'>";
      });
      expect(recorded).not.toContain("value='marker");
      expect(recorded).not.toContain('"value":"marker');
      // A readable frame still replays, from its own snapshot.
      if (!sandbox) expect(recorded).toContain('marker-changed-visible');
    },
  );

  it('masks textarea text added in an XHTML document', async () => {
    await page.goto(
      'data:application/xhtml+xml,' +
        encodeURIComponent(
          '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body><textarea class="ignored"></textarea></body></html>',
        ),
    );
    const recorded = await recordedWhile(() => {
      document.querySelector('textarea')!.append('marker-text');
    });
    expect(recorded).toContain('***********');
    expect(recorded).not.toContain('marker');
  });

  it('hides the choice in ignored radio, checkbox and select fields', async () => {
    await page.setContent(`
      <input id="radio" class="ignored" type="radio" name="group" value="marker-radio" checked>
      <input id="public" type="radio" name="group" value="public-radio">
      <input id="checkbox" class="ignored" type="checkbox" value="marker-checkbox" checked>
      <select class="ignored"><option value="a">A</option><option value="b" selected>B</option></select>`);
    const recorded = await recordedWhile(() => {
      document.querySelector<HTMLInputElement>('#public')!.click();
      document.querySelector('#checkbox')!.removeAttribute('checked');
      document.querySelector('#checkbox')!.setAttribute('checked', '');
      const [first, second] = document.querySelector('select')!.options;
      second.removeAttribute('selected');
      first.setAttribute('selected', 'selected');
    });
    expect(recorded).toContain('public-radio');
    expect(recorded).not.toContain('marker');
    expect(recorded).not.toContain('"checked"');
    expect(recorded).not.toContain('"selected"');
    expect(recorded).toContain(
      '"tagName":"select","attributes":{"class":"ignored","value":"","rr_maskedSelect":true}',
    );
  });

  it('drops text written to a textarea node after its removal', async () => {
    await page.setContent('<textarea class="ignored"></textarea>');
    await page.evaluate(() => {
      document.querySelector('textarea')!.append(document.createTextNode(''));
    });
    const recorded = await recordedWhile(() => {
      const text = document.querySelector('textarea')!.firstChild as Text;
      text.remove();
      text.data = 'marker-text';
    });
    expect(recorded).not.toContain('marker');
  });

  it('keeps the text mask on a field that used to be a password', async () => {
    await page.setContent('<input type="password">');
    const recorded = await recordedWhile(
      () => {
        const input = document.querySelector('input')!;
        input.type = 'text';
        setTimeout(() => {
          input.value = 'marker-typed';
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }, 20);
      },
      { maskInputOptions: { password: false, text: true } },
    );
    expect(recorded).toContain('************');
    expect(recorded).not.toContain('marker');
  });

  it.each([['other ignored'], [['other', 'ignored']]])(
    'matches any class in %j',
    async (ignoreClass) => {
      await page.setContent('<input class="ignored" value="marker">');
      const recorded = await recordedWhile(() => {}, {
        ignoreClass: ignoreClass as string,
      });
      expect(recorded).not.toContain('marker');
    },
  );
});
