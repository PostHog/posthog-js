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
    change: () => void | Promise<void>,
    options: Pick<
      recordOptions<eventWithTime>,
      'maskInputOptions' | 'ignoreClass'
    > & { keepsInput?: boolean } = {},
  ): Promise<string> {
    await page.evaluate(code);
    await page.evaluate(({ keepsInput, ...options }) => {
      const events: eventWithTime[] = [];
      Object.assign(window, { events });
      (window as unknown as TestWindow).rrweb.record({
        // The page address can hold the test markup.
        emit: (event) => event.type !== 4 && events.push(event),
        ignoreClass: 'ignored',
        maskInputFn: keepsInput ? (text) => text : undefined,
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

  it.each(['', 'h:'])(
    'masks fields in an XHTML document (prefix=%s)',
    async (prefix) => {
    await page.goto(
      'data:application/xhtml+xml,' +
        encodeURIComponent(
          `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:h="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body><${prefix}textarea class="ignored"></${prefix}textarea><${prefix}textarea class="ignored">marker-initial</${prefix}textarea><${prefix}input class="ignored" value="marker-input"/><${prefix}select class="ignored" value="marker-select"><${prefix}option>A</${prefix}option><${prefix}option selected="selected">B</${prefix}option></${prefix}select><${prefix}iframe srcdoc="&lt;input class='ignored' value='marker-frame'/>"/></body></html>`,
        ),
    );
    const recorded = await recordedWhile(() => {
      document.querySelector('textarea')!.append('marker-text');
      document.querySelector('input')!.setAttribute('value', 'marker-set');
      document.querySelector('select')!.setAttribute('value', 'marker-set');
      document
        .querySelector('iframe')!
        .setAttribute('srcdoc', '<input class="ignored" value="marker-frame-changed"/>');
    });
    expect(recorded).toContain('***********');
    expect(recorded).not.toContain('marker');
    },
  );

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

  it('hides the choice in an ignored customizable select', async () => {
    await page.setContent(
      '<select class="ignored"><option value="public">Public</option></select>',
    );
    await page.evaluate(() => {
      const content = document.createElement('selectedcontent');
      content.append('marker-initial');
      document.querySelector('select')!.prepend(content);
    });
    const recorded = await recordedWhile(() => {
      const content = document.querySelector('selectedcontent')!;
      content.firstChild!.nodeValue = 'marker-changed';
      content.append('marker-added');
      document.querySelector('select')!.setAttribute('value', 'public');
    });
    expect(recorded).toContain('"tagName":"selectedcontent"');
    expect(recorded).not.toContain('marker');
    expect(recorded).not.toContain('"value":"******"');
  });

  it('masks a new default value of a cleared field when maskInputFn keeps the value', async () => {
    await page.setContent('<input type="email"><textarea></textarea>');
    const recorded = await recordedWhile(
      () => {
        const input = document.querySelector('input')!;
        const textarea = document.querySelector('textarea')!;
        for (const field of [input, textarea]) {
          field.value = 'typed';
          field.value = '';
        }
        input.setAttribute('value', 'marker-input');
        textarea.textContent = 'marker-textarea';
      },
      { maskInputOptions: { email: true, textarea: true }, keepsInput: true },
    );
    expect(recorded).toContain('"value":"*****"');
    expect(recorded).not.toContain('marker');
  });

  it('leaves ARIA state out of ignored fields', async () => {
    await page.setContent(`
      <input class="ignored" type="checkbox" aria-checked="true" aria-activedescendant="choice" checked>
      <input id="number" class="ignored" type="number" value="1" aria-valuenow="1" aria-valuetext="one">
      <select class="ignored"><option aria-selected="true" selected>A</option></select>`);
    const recorded = await recordedWhile(() => {
      document.querySelector('input')!.setAttribute('aria-checked', 'false');
      document.querySelector('#number')!.setAttribute('aria-valuenow', '2');
      document.querySelector('option')!.setAttribute('aria-selected', 'false');
    });
    expect(recorded).toContain('"tagName":"option"');
    expect(recorded).not.toContain('aria-');
  });

  it('masks input fired while a password field is being revealed', async () => {
    await page.setContent('<input type="password">');
    const recorded = await recordedWhile(
      () => {
        const input = document.querySelector('input')!;
        input.type = 'text';
        input.value = 'marker-password';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      },
      { maskInputOptions: { password: true } },
    );
    expect(recorded).toContain('***************');
    expect(recorded).not.toContain('marker');
  });

  it('masks input fired while a field reused for a password is revealed', async () => {
    await page.setContent('<input>');
    const recorded = await recordedWhile(
      () => {
        const input = document.querySelector('input')!;
        input.type = 'password';
        setTimeout(() => {
          input.value = 'marker-password';
          input.type = 'text';
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }, 20);
      },
      { maskInputOptions: { password: true } },
    );
    expect(recorded).toContain('***************');
    expect(recorded).not.toContain('marker');
  });

  it.each(['document', 'shadow root'])(
    'masks a password set and revealed in the same task (%s)',
    async (place) => {
      await page.setContent('<div></div>');
      await page.evaluate((place) => {
        const host = document.querySelector('div')!;
        const root =
          place === 'document' ? host : host.attachShadow({ mode: 'open' });
        root.innerHTML = '<input><input>';
        Object.assign(window, { root });
      }, place);
      const recorded = await recordedWhile(
        () => {
          const { root } = window as unknown as { root: ParentNode };
          const [typed, attribute] = Array.from(root.querySelectorAll('input'));
          typed.type = 'password';
          typed.value = 'marker-password';
          typed.type = 'text';
          typed.dispatchEvent(
            new Event('input', { bubbles: true, composed: true }),
          );
          attribute.type = 'password';
          attribute.setAttribute('value', 'marker-attribute');
          attribute.type = 'text';
        },
        { maskInputOptions: { password: true } },
      );
      expect(recorded).toContain('"text":"***************"');
      expect(recorded).toContain('"value":"****************"');
      expect(recorded).not.toContain('marker');
    },
  );

  it.each(['new shadow root', 'detached shadow root', 'full snapshot'])(
    'masks a password set and revealed in the same task as a %s',
    async (moment) => {
      await page.setContent('<div></div>');
      await page.evaluate((moment) => {
        Object.assign(window, { moment });
        if (moment === 'full snapshot')
          document
            .querySelector('div')!
            .attachShadow({ mode: 'open' })
            .append(document.createElement('input'));
      }, moment);
      const recorded = await recordedWhile(
        () => {
          const win = window as unknown as TestWindow & { moment: string };
          let host = document.querySelector('div')!;
          if (win.moment !== 'full snapshot') {
            host = document.createElement('div');
            if (win.moment === 'new shadow root') document.body.append(host);
            host
              .attachShadow({ mode: 'open' })
              .append(document.createElement('input'));
            document.body.append(host);
          }
          const input = host.shadowRoot!.querySelector('input')!;
          input.type = 'password';
          input.value = 'marker-password';
          input.type = 'text';
          if (win.moment === 'full snapshot')
            win.rrweb.record.takeFullSnapshot();
        },
        { maskInputOptions: { password: true } },
      );
      expect(recorded).toContain('"value":"***************"');
      expect(recorded).not.toContain('marker');
    },
  );

  it('masks a password revealed when a component is added after a full snapshot', async () => {
    await page.setContent('<div></div>');
    await page.evaluate(() => {
      document.querySelector('div')!.attachShadow({ mode: 'open' });
    });
    const recorded = await recordedWhile(
      async () => {
        const host = document.createElement('section');
        const input = document.createElement('input');
        input.type = 'password';
        // Setting the property would make the recorder read the type early.
        input.setAttribute('value', 'marker-password');
        host.attachShadow({ mode: 'open' }).append(input);
        (window as unknown as TestWindow).rrweb.record.takeFullSnapshot();
        await new Promise((resolve) => setTimeout(resolve, 20));
        document.body.append(host);
        input.type = 'text';
      },
      { maskInputOptions: { password: true } },
    );
    expect(recorded).toContain('"value":"***************"');
    expect(recorded).not.toContain('marker');
  });

  it.each(['checkbox', 'radio', 'submit', 'button'])(
    'masks a password input that is reused as a %s',
    async (type) => {
      await page.setContent('<input type="password">');
      await page.evaluate((type) => Object.assign(window, { type }), type);
      const recorded = await recordedWhile(
        async () => {
          const input = document.querySelector('input')!;
          input.value = 'marker-password';
          await new Promise((resolve) => setTimeout(resolve, 20));
          input.type = (window as unknown as { type: string }).type;
          await new Promise((resolve) => setTimeout(resolve, 20));
          (window as unknown as TestWindow).rrweb.record.takeFullSnapshot();
        },
        { maskInputOptions: { password: true } },
      );
      expect(recorded).toContain(`"type":"${type}"`);
      expect(recorded).not.toContain('marker');
    },
  );

  it('records the same value for every choice in a masked select', async () => {
    await page.setContent(
      '<select><option value="">None</option><option value="a">Alpha</option></select>',
    );
    const recorded = await recordedWhile(
      () => {
        const select = document.querySelector('select')!;
        for (const value of ['a', '']) {
          select.value = value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
      },
      { maskInputOptions: { select: true } },
    );
    const select = /"tagName":"select","attributes":({[^}]*})/.exec(recorded);
    expect(select?.[1]).toContain('"value":"*****"');
    expect(recorded).not.toContain('"text":""');
  });

  it('keeps the text mask on prefixed XHTML textareas and iframes', async () => {
    await page.goto(
      'data:application/xhtml+xml,' +
        encodeURIComponent(
          '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:h="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body><h:textarea class="rr-mask">marker-text</h:textarea><h:iframe class="rr-mask" srcdoc="&lt;p>marker-frame&lt;/p>"/></body></html>',
        ),
    );
    const recorded = await recordedWhile(() => {
      const textarea = document.querySelector('textarea')!;
      textarea.append('marker-added');
      textarea.setAttribute('value', 'marker-attribute');
      textarea.setAttribute('aria-activedescendant', 'marker-id');
    });
    expect(recorded).toContain('***********');
    expect(recorded).not.toContain('marker');
  });

  it('masks text typed into an empty prefixed textarea with a text mask', async () => {
    await page.goto(
      'data:application/xhtml+xml,' +
        encodeURIComponent(
          '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:h="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body><h:textarea class="rr-mask"></h:textarea><div class="rr-mask"></div></body></html>',
        ),
    );
    await page.evaluate(() => {
      document.querySelector('textarea')!.value = 'marker-typed';
    });
    const recorded = await recordedWhile(() => {
      const added = document.querySelector('textarea')!.cloneNode();
      (added as HTMLTextAreaElement).value = 'marker-added';
      document.querySelector('div')!.append(added);
      const typed = document.querySelector('textarea')!;
      typed.value = 'marker-changed';
      typed.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(recorded).toContain('************');
    expect(recorded).not.toContain('marker');
  });

  it.each([false, true])('leaves copies of the value out of masked fields (maskInputFn: %s)', async (keepsInput) => {
    await page.setContent(`
      <input type="number" value="1" aria-valuenow="1" aria-valuetext="marker-one">
      <select aria-activedescendant="marker-id">
        <button><selectedcontent>marker-copy</selectedcontent></button>
        <option value="a">Alpha</option>
        <option value="four" aria-selected="true" selected>Beta</option>
      </select>`);
    // Browsers without customizable selects drop the button, so add the copy by hand.
    await page.evaluate(() => {
      const select = document.querySelector('select')!;
      if (select.querySelector('selectedcontent')) return;
      const copy = document.createElement('selectedcontent');
      copy.textContent = 'marker-copy';
      select.prepend(copy);
    });
    const recorded = await recordedWhile(
      () => {
        const number = document.querySelector('input')!;
        number.setAttribute('aria-valuenow', '2');
        number.setAttribute('aria-valuetext', 'marker-two');
        const [first, second] = Array.from(document.querySelectorAll('option'));
        first.setAttribute('aria-selected', 'true');
        second.removeAttribute('aria-selected');
        document
          .querySelector('selectedcontent')!
          .replaceChildren('marker-changed');
      },
      { maskInputOptions: { number: true, select: true }, keepsInput },
    );
    expect(recorded).toContain('Beta');
    if (!keepsInput) {
      expect(recorded).toContain('"value":"*****"');
      expect(recorded).not.toContain('"value":"****"');
    }
    expect(recorded).not.toContain('aria-');
    expect(recorded).not.toContain('marker');
  });

  it.each([
    ['iframe', 'src', 'text/html'],
    ['object', 'data', 'text/html'],
    ['embed', 'src', 'text/html'],
    ['object', 'data', 'image/svg+xml'],
    ['embed', 'src', 'image/SVG+xml'],
  ])('keeps markup in a data: URL out of the recording (%s, %s, %s)', async (tag, attribute, type) => {
    await page.setContent(
      `<${tag} ${attribute}="${' '.repeat(100)}d${'\t'.repeat(100)}ata:${type},<input value='marker-initial'>"></${tag}>`,
    );
    await page.evaluate(
      (names) => Object.assign(window, { names }),
      [tag, attribute, type],
    );
    const recorded = await recordedWhile(() => {
      const [tag, attribute, type] = (window as unknown as { names: string[] }).names;
      document
        .querySelector(tag)!
        .setAttribute(attribute, `data:${type},<input value='marker-changed'>`);
    });
    expect(recorded).toContain(`"tagName":"${tag}"`);
    expect(recorded).not.toContain('marker');
  });

  it('runs maskInputFn on the live value only', async () => {
    await page.setContent('<textarea>initial</textarea><input type="email">');
    const recorded = await recordedWhile(
      () => {
        const textarea = document.querySelector('textarea')!;
        const input = document.querySelector('input')!;
        textarea.value = 'live-textarea';
        input.value = 'live-input';
        for (const field of [textarea, input])
          field.dispatchEvent(new Event('input', { bubbles: true }));
        textarea.textContent = 'marker-textarea';
        input.setAttribute('value', 'marker-input');
      },
      { maskInputOptions: { email: true, textarea: true }, keepsInput: true },
    );
    expect(recorded).toContain('live-textarea');
    expect(recorded).toContain('live-input');
    expect(recorded).not.toContain('marker');
  });

  it('hides the length of an ignored value when the site has a maskInputFn', async () => {
    await page.setContent('<input class="ignored" value="marker-length">');
    const recorded = await recordedWhile(() => {}, { keepsInput: true });
    expect(recorded).toContain('"value":"*****"');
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

  it.each<[string | string[], string]>([
    ['other ignored', 'ignored'],
    [['other', 'ignored'], 'ignored'],
    ['non\u00a0breaking', 'non\u00a0breaking'],
  ])(
    'matches any class in %j',
    async (ignoreClass, className) => {
      await page.setContent(`<input class="${className}" value="marker">`);
      const recorded = await recordedWhile(() => {}, {
        ignoreClass: ignoreClass as string,
      });
      expect(recorded).not.toContain('marker');
    },
  );
});
