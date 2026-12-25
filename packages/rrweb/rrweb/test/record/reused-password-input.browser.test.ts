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
describe('a masked input that is reused as another type', () => {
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
    {
      attributes = 'type="password"',
      attributeFilter,
    }: { attributes?: string; attributeFilter?: string[] } = {},
  ) {
    await page.setContent(
      `<input id="reused" name="group" ${attributes}><input id="other" name="group" type="radio" value="public">`,
    );
    await page.evaluate(code);
    return page.evaluate(
      async (type, maskAllInputs, attributeFilter) => {
        const win = window as unknown as TestWindow;
        const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
        win.events = [];
        win.rrweb.record({
          emit: (event) => win.events.push(event),
          maskAllInputs,
          maskInputOptions: { password: true },
          ignoreClass: 'ignored',
          attributeFilter,
        });
        const input = document.querySelector<HTMLInputElement>('#reused')!;
        input.value = 'typed-password';
        await settle();
        input.type = type;
        input.checked = true;
        await settle();
        win.rrweb.record.takeFullSnapshot();
        document.querySelector<HTMLInputElement>('#other')!.click();
        await settle();
        const checkedTexts = win.events.flatMap(({ type, data }) =>
          type === 3 && data.source === 5 && data.isChecked ? [data.text] : [],
        );
        const snapshot = win.events.filter((event) => event.type === 2).pop();
        return {
          attribute: input.getAttribute('value'),
          checkedTexts,
          events: JSON.stringify(win.events),
          snapshot: JSON.stringify(snapshot),
        };
      },
      type,
      maskAllInputs,
      attributeFilter,
    );
  }

  it.each([
    ['a text field', 'type="text"', true],
    ['a field without a type', '', true],
    ['a field with an unknown type', 'type="phone"', true],
    ['a one-time code', 'autocomplete="one-time-code"', false],
    ['an ignored text field', 'class="ignored"', false],
    ['an ignored password', 'class="ignored" type="password"', false],
  ])(
    'masks %s that is reused as a checkbox, radio or button',
    async (_, attributes, maskAllInputs) => {
      for (const type of ['checkbox', 'radio', 'button']) {
        const { attribute, events } = await recordReuse(type, maskAllInputs, {
          attributes,
        });
        expect(attribute).toBe('typed-password');
        expect(events).not.toContain('typed-password');
        expect(events).toContain('public');
      }
    },
  );

  it.each(['type="text"', 'type="password"'])(
    'records the choice when an input with %s becomes a checkbox',
    async (attributes) => {
      const { checkedTexts } = await recordReuse('checkbox', true, {
        attributes,
      });
      expect(checkedTexts).toContain('*'.repeat('typed-password'.length));
    },
  );

  it('stays masked when attributeFilter leaves out type', async () => {
    const { events } = await recordReuse('checkbox', true, {
      attributeFilter: ['class', 'value'],
    });
    expect(events).not.toContain('typed-password');
  });

  it.each<[string, [string, string][], string[] | undefined]>([
    ['loses its hint', [['autocomplete', 'off']], undefined],
    ['loses its hint under attributeFilter', [['autocomplete', 'off']], ['id']],
    [
      'becomes a checkbox and then loses its hint',
      [
        ['type', 'checkbox'],
        ['autocomplete', 'off'],
      ],
      undefined,
    ],
    [
      'loses its hint and then becomes a checkbox',
      [
        ['autocomplete', 'off'],
        ['type', 'checkbox'],
      ],
      undefined,
    ],
  ])(
    'keeps a one-time code masked when the field %s',
    async (_, changes, attributeFilter) => {
      await page.setContent('<input type="text" autocomplete="one-time-code">');
      await page.evaluate(code);
      const events = await page.evaluate(
        async (changes, attributeFilter) => {
          const win = window as unknown as TestWindow;
          const settle = () =>
            new Promise((resolve) => setTimeout(resolve, 20));
          win.events = [];
          win.rrweb.record({
            emit: (event) => win.events.push(event),
            maskAllInputs: false,
            maskInputOptions: { password: true },
            attributeFilter,
          });
          const input = document.querySelector('input')!;
          input.value = 'typed-code';
          await settle();
          for (const [name, value] of changes) input.setAttribute(name, value);
          await settle();
          input.dispatchEvent(new Event('change', { bubbles: true }));
          win.rrweb.record.takeFullSnapshot();
          return JSON.stringify(win.events);
        },
        changes,
        attributeFilter,
      );
      expect(events).toContain('*'.repeat('typed-code'.length));
      expect(events).not.toContain('typed-code');
    },
  );

  it.each([
    ['class and type in one task', 'ignored', false, {}],
    ['type in the same task as an input event', '', true, { sync: true }],
    ['type while it is out of the page', '', true, { detach: true }],
    ['type after the page drops the marker', '', true, { unmark: true }],
    [
      'type when passwords are not masked',
      '',
      true,
      { options: { text: true, password: false } },
    ],
  ])(
    'stays masked when the page changes its %s',
    async (_, className, maskAllInputs, scenario) => {
      await page.setContent(
        `<main><input type="text" class="${className}"></main>`,
      );
      await page.evaluate(code);
      const result = await page.evaluate(
        async (maskAllInputs, scenario) => {
          const { sync, detach, unmark, options } = scenario as {
            sync?: boolean;
            detach?: boolean;
            unmark?: boolean;
            options?: { text: boolean; password: boolean };
          };
          const win = window as unknown as TestWindow;
          const settle = () =>
            new Promise((resolve) => setTimeout(resolve, 20));
          win.events = [];
          win.rrweb.record({
            emit: (event) => win.events.push(event),
            maskAllInputs: options ? false : maskAllInputs,
            maskInputOptions: options ?? { password: true },
            ignoreClass: 'ignored',
          });
          const input = document.querySelector('input')!;
          input.value = 'typed-text';
          await settle();
          if (detach) {
            input.remove();
            await settle();
          }
          input.className = 'toggle';
          input.type = 'checkbox';
          if (sync) {
            input.dispatchEvent(new Event('input', { bubbles: true }));
            win.rrweb.record.takeFullSnapshot();
          }
          if (detach) {
            await settle();
            document.querySelector('main')!.append(input);
          }
          await settle();
          if (unmark) input.removeAttribute('data-rr-is-password');
          await settle();
          input.click();
          win.rrweb.record.takeFullSnapshot();
          return {
            attribute: input.getAttribute('value'),
            events: JSON.stringify(win.events),
          };
        },
        maskAllInputs,
        scenario,
      );
      expect(result.attribute).toBe('typed-text');
      expect(result.events).not.toContain('typed-text');
    },
  );

  it.each<[string, string, string[], object, object?]>([
    [
      'an ignored field loses its class and passwords are not masked',
      '<input type="email" class="ignored">',
      ['unignore'],
      { maskInputOptions: { email: true, password: false } },
    ],
    [
      'an ignored field loses its class and maskInputFn keeps the text',
      '<input type="search" class="ignored">',
      ['unignore'],
      { maskAllInputs: true, maskInputFn: 'keep' },
    ],
    [
      'recording restarts with other options after the type changed',
      '<input type="email">',
      ['retype', 'restart'],
      { maskAllInputs: true },
      { maskInputOptions: { text: true, password: false } },
    ],
    [
      'an empty field is ignored, filled by a script and then loses its class',
      '<input type="text">',
      ['ignoreAndFill', 'unignore'],
      {},
    ],
    [
      'a prefilled field is cleared and becomes a checkbox',
      '<input type="text" value="typed-text">',
      ['clear', 'checkbox'],
      { maskAllInputs: true },
    ],
  ])('stays masked when %s', async (_, html, steps, options, restart) => {
    await page.setContent(html);
    await page.evaluate(code);
    const events = await page.evaluate(
      async (steps, options, restart) => {
        const win = window as unknown as TestWindow;
        const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
        win.events = [];
        const start = ({ maskInputFn, ...rest }: Record<string, unknown>) =>
          win.rrweb.record({
            emit: (event) => win.events.push(event),
            ignoreClass: 'ignored',
            maskAllInputs: false,
            ...rest,
            ...(maskInputFn ? { maskInputFn: (text: string) => text } : {}),
          });
        let stop = start(options as Record<string, unknown>);
        const input = document.querySelector('input')!;
        if (!steps.includes('ignoreAndFill')) input.value = 'typed-text';
        await settle();
        for (const step of steps) {
          if (step === 'ignoreAndFill') {
            input.className = 'ignored';
            input.setAttribute('value', 'typed-text');
          }
          if (step === 'unignore') input.className = '';
          if (step === 'retype') input.type = 'text';
          if (step === 'clear') input.value = '';
          if (step === 'checkbox') input.type = 'checkbox';
          if (step === 'restart') {
            stop?.();
            stop = start(restart as Record<string, unknown>);
          }
          await settle();
        }
        input.dispatchEvent(new Event('input', { bubbles: true }));
        win.rrweb.record.takeFullSnapshot();
        return JSON.stringify(win.events);
      },
      steps,
      options,
      restart,
    );
    expect(events).not.toContain('typed-text');
  });

  it('records the label of an empty text field that is reused as a button', async () => {
    await page.setContent('<input type="text">');
    await page.evaluate(code);
    const events = await page.evaluate(async () => {
      const win = window as unknown as TestWindow;
      const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
      win.events = [];
      win.rrweb.record({
        emit: (event) => win.events.push(event),
        maskAllInputs: true,
      });
      const input = document.querySelector('input')!;
      input.type = 'submit';
      input.value = 'Continue';
      await settle();
      win.rrweb.record.takeFullSnapshot();
      return JSON.stringify(win.events.slice(-1));
    });
    expect(events).toContain('Continue');
  });

  it.each(['textarea', 'input'])('keeps a cleared and retyped %s masked after it loses its one-time code hint', async (tagName) => {
    await page.setContent(`<${tagName} autocomplete="one-time-code">`);
    await page.evaluate(code);
    const events = await page.evaluate(async () => {
      const win = window as unknown as TestWindow;
      const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
      win.events = [];
      win.rrweb.record({
        emit: (event) => win.events.push(event),
        maskAllInputs: false,
        maskInputOptions: { password: true },
      });
      const field = document.querySelector<HTMLInputElement>('[autocomplete]')!;
      field.removeAttribute('autocomplete');
      for (const value of ['typed-code', '', 'typed-code']) {
        field.value = value;
        await settle();
      }
      win.rrweb.record.takeFullSnapshot();
      return JSON.stringify(win.events);
    });
    expect(events).toContain('*'.repeat('typed-code'.length));
    expect(events).not.toContain('typed-code');
  });

  it('keeps the label of a button that gets its type after it is added', async () => {
    await page.setContent('<main></main>');
    await page.evaluate(code);
    const events = await page.evaluate(async () => {
      const win = window as unknown as TestWindow;
      win.events = [];
      win.rrweb.record({
        emit: (event) => win.events.push(event),
        maskAllInputs: true,
      });
      const button = document.createElement('input');
      document.querySelector('main')!.append(button);
      button.type = 'button';
      button.value = 'Save changes';
      await new Promise((resolve) => setTimeout(resolve, 20));
      win.rrweb.record.takeFullSnapshot();
      return JSON.stringify(win.events.slice(-1));
    });
    expect(events).toContain('Save changes');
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
