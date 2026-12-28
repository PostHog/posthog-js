/**
 * @vitest-environment jsdom
 */
import type { eventWithTime } from '@posthog/rrweb-types';
import type { recordOptions } from '../../src/types';
import record from '../../src/record';

describe('privacy class names with CSS punctuation', () => {
  let stop: (() => void) | undefined;
  let events: eventWithTime[];

  beforeEach(() => {
    events = [];
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
  });
  afterEach(() => {
    stop?.();
    stop = undefined;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  function start(html: string, options: recordOptions<eventWithTime>) {
    document.body.innerHTML = html;
    stop = record({ emit: (event) => events.push(event), ...options });
  }

  const classNames = ['private', 'sm:private', 'sm:hover', 'w-1/2', '2xl'];

  it.each(classNames)(
    'blocks input inside a parent that gets the class %s',
    (blockClass) => {
      start('<div><input></div>', { blockClass, maskAllInputs: false });
      document.querySelector('div')!.className = `box ${blockClass}`;
      const input = document.querySelector('input')!;
      input.value = 'secret';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      expect(JSON.stringify(events)).not.toContain('secret');
    },
  );

  it.each(classNames)(
    'masks text added inside a parent with the class %s',
    async (maskTextClass) => {
      start(
        `<div class="box ${maskTextClass}"><p></p></div><section><p></p></section>`,
        { maskTextClass, maskTextSelector: 'section' },
      );
      document
        .querySelectorAll('p')
        .forEach((p) => p.append(document.createTextNode('secret')));
      await new Promise((resolve) => setTimeout(resolve, 0));
      const recorded = JSON.stringify(events);
      expect(recorded).toContain('******');
      expect(recorded).not.toContain('secret');
    },
  );

  // jsdom matches any element when a quoted attribute value has a comma, so this does not use a list.
  it('keeps a maskTextClass that holds a selector working', async () => {
    start('<div class="private other"><p></p></div>', {
      maskTextClass: 'private.other',
    });
    document.querySelector('p')!.append(document.createTextNode('secret'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(JSON.stringify(events)).not.toContain('secret');
  });

  it('keeps an escaped maskTextClass working', async () => {
    start('<div class="sm:private"><p></p></div>', {
      maskTextClass: 'sm\\:private',
    });
    document.querySelector('p')!.append(document.createTextNode('secret'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(JSON.stringify(events)).not.toContain('secret');
  });

  it('caches invalid punctuated class selectors instead of throwing on every element', async () => {
    const closest = vi.spyOn(Element.prototype, 'closest');
    start('<div><p></p><p></p></div>', { maskTextClass: 'sm:not-a-selector' });
    const [first, second] = Array.from(document.querySelectorAll('p'));
    first.append(document.createTextNode('first'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    second.append(document.createTextNode('second'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const invalidCalls = closest.mock.calls.filter(
      ([selector]) => selector === '.sm:not-a-selector',
    );
    expect(invalidCalls).toHaveLength(1);
    expect(JSON.stringify(events)).toContain('second');
  });

  it('handles forms with controls named classList or closest without poisoning selector checks', async () => {
    start(
      '<form class="sm:private"><input name="classList"><input name="closest"><p></p></form><div class="other private"><p id="sel"></p></div>',
      { maskTextClass: 'sm:private', maskTextSelector: '.other.private' },
    );
    document.querySelector('form p')!.append(document.createTextNode('secret1'));
    document.querySelector('#sel')!.append(document.createTextNode('secret2'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const recorded = JSON.stringify(events);
    expect(recorded).not.toContain('secret1');
    expect(recorded).not.toContain('secret2');
  });

  it.each(['none, .private', '.none, .private', 'other .private'])(
    'masks and blocks by the selector %s in a full snapshot',
    (selector) => {
      const html =
        '<div class="other"><div class="private"><p>secret</p></div></div><div class="explicit"><p>selector-only</p></div><p>public</p>';
      for (const [options, hidesExplicit] of [
        [{ maskTextClass: selector }, false],
        [{ blockClass: selector }, false],
        [{ maskTextClass: selector, maskTextSelector: '.explicit' }, true],
        [{ blockClass: selector, blockSelector: '.explicit' }, true],
      ] as const) {
        events = [];
        start(html, options);
        stop?.();
        const recorded = JSON.stringify(events);
        expect(recorded).not.toContain('secret');
        if (hidesExplicit) expect(recorded).not.toContain('selector-only');
        else expect(recorded).toContain('selector-only');
        expect(recorded).toContain('public');
      }
    },
  );

  it.each(['private ', ' private'])(
    'masks and blocks a padded class name %j in a full snapshot',
    (padded) => {
      const html = '<div class="private"><p>secret</p></div><p>public</p>';
      for (const options of [{ maskTextClass: padded }, { blockClass: padded }]) {
        events = [];
        start(html, options);
        stop?.();
        const recorded = JSON.stringify(events);
        expect(recorded).not.toContain('secret');
        expect(recorded).toContain('public');
      }
    },
  );

  it('preserves non-ASCII whitespace characters in class names', () => {
    const className = 'private\u00a0';
    const html = `<div class="${className}"><p>secret</p></div><p>public</p>`;
    for (const options of [
      { maskTextClass: className },
      { blockClass: className },
    ]) {
      events = [];
      start(html, options);
      stop?.();
      const recorded = JSON.stringify(events);
      expect(recorded).not.toContain('secret');
      expect(recorded).toContain('public');
    }
  });

  it('does not record when a class option holds an invalid selector and names the class option', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    start('<p>secret</p>', { maskTextClass: 'private, ..other' });
    expect(events).toEqual([]);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('maskTextClass'),
      expect.anything(),
    );
  });

  it('names blockClass in the cross-origin iframe warning when blockClass holds a selector', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    start('<p>public</p>', {
      blockClass: 'none, .private',
      recordCrossOriginIframes: true,
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('blockClass'));
  });
});
