import { readFileSync } from 'fs';
import { resolve } from 'path';
import type { Browser, Page } from 'puppeteer';
import type { eventWithTime } from '@posthog/rrweb-types';
import { launchPuppeteer } from '../utils';

type TestWindow = Window & {
  rrweb: typeof import('../../src');
  events: eventWithTime[];
};
const code = readFileSync(
  resolve(__dirname, '../../dist/rrweb.umd.cjs'),
  'utf8',
);

// jsdom does not copy a typed value to the `value` attribute when the type changes.
describe('a password input that is reused as another type', () => {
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

  async function recordReuse(
    type: string,
    maskAllInputs: boolean,
    ignored = false,
  ) {
    await page.setContent(
      '<input id="reused" name="group" type="password"><input id="other" name="group" type="radio" value="public">',
    );
    await page.evaluate(code);
    return page.evaluate(
      async (type, maskAllInputs, ignored) => {
        const win = window as unknown as TestWindow;
        const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
        win.events = [];
        win.rrweb.record({
          emit: (event) => win.events.push(event),
          maskAllInputs,
          maskInputOptions: { password: true },
          ignoreClass: 'ignored',
          maskInputFn: ignored ? (text) => text : undefined,
        });
        const input = document.querySelector<HTMLInputElement>('#reused')!;
        input.classList.toggle('ignored', ignored);
        input.value = 'typed-password';
        await settle();
        input.type = type;
        input.checked = true;
        await settle();
        win.rrweb.record.takeFullSnapshot();
        document.querySelector<HTMLInputElement>('#other')!.click();
        await settle();
        const snapshot = win.events.filter((event) => event.type === 2).pop();
        return {
          attribute: input.getAttribute('value'),
          events: JSON.stringify(win.events),
          snapshot: JSON.stringify(snapshot),
        };
      },
      type,
      maskAllInputs,
      ignored,
    );
  }

  it('stays masked as an ignored radio when maskInputFn keeps the value', async () => {
    const { events } = await recordReuse('radio', true, true);
    expect(events).not.toContain('typed-password');
    expect(events).toContain('public');
  });

  it.each(
    ['checkbox', 'radio', 'submit', 'button'].flatMap((type) => [
      [type, true] as const,
      [type, false] as const,
    ]),
  )(
    'stays masked as a %s (maskAllInputs: %s)',
    async (type, maskAllInputs) => {
      const { attribute, events, snapshot } = await recordReuse(
        type,
        maskAllInputs,
      );
      expect(attribute).toBe('typed-password');
      expect(events).not.toContain('typed-password');
      expect(events).toContain('public');
      if (type === 'checkbox' || type === 'radio')
        expect(snapshot).toContain('"checked":true');
    },
  );
});
