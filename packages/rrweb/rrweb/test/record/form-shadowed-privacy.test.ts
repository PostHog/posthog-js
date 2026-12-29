/**
 * @vitest-environment jsdom
 */
import type { eventWithTime } from '@posthog/rrweb-types';
import type { recordOptions } from '../../src/types';
import record from '../../src/record';

describe('privacy matchers on forms with shadowed DOM properties', () => {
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
    // jsdom@22 does not implement HTMLFormElement named-property shadowing,
    // so mirror the real browser behavior where named controls shadow DOM properties on the form.
    const form = document.querySelector('form')!;
    for (const prop of [
      'classList',
      'closest',
      'matches',
      'nodeType',
    ] as const) {
      const control = form.querySelector(`input[name="${prop}"]`)!;
      Object.defineProperty(form, prop, { value: control, configurable: true });
      expect((form as unknown as Record<string, unknown>)[prop]).toBe(control);
    }
    stop = record({
      emit: (event) => events.push(event),
      maskAllInputs: false,
      ...options,
    });
  }

  const formControls =
    '<input name="classList"><input name="closest"><input name="matches"><input name="nodeType">';

  it.each<[string, recordOptions<eventWithTime>]>([
    ['blockClass string', { blockClass: 'private' }],
    ['blockClass RegExp', { blockClass: /^private$/ }],
    ['blockSelector', { blockSelector: '[data-private]' }],
  ])(
    'blocks a form with controls named classList/closest/matches via %s',
    (_, options) => {
      start(
        `<form class="private" data-private>${formControls}<p>secret-snapshot</p><input id="field"></form><p>public</p>`,
        options,
      );
      const input = document.querySelector<HTMLInputElement>('#field')!;
      input.value = 'secret-typed';
      input.dispatchEvent(new Event('input', { bubbles: true }));

      const recorded = JSON.stringify(events);
      expect(recorded).not.toContain('secret-snapshot');
      expect(recorded).not.toContain('secret-typed');
      expect(recorded).toContain('public');
    },
  );

  it.each<[string, recordOptions<eventWithTime>]>([
    ['maskTextClass string', { maskTextClass: 'private' }],
    ['maskTextClass RegExp', { maskTextClass: /^private$/ }],
    ['maskTextSelector', { maskTextSelector: '[data-private]' }],
  ])(
    'masks text inside a form with controls named classList/closest/matches via %s',
    async (_, options) => {
      start(
        `<form class="private" data-private>${formControls}<p>secret-snapshot</p></form><p>public</p>`,
        options,
      );
      document
        .querySelector('form')!
        .append(document.createTextNode('secret-live'));
      await new Promise((resolve) => setTimeout(resolve, 0));

      const recorded = JSON.stringify(events);
      expect(recorded).not.toContain('secret-snapshot');
      expect(recorded).not.toContain('secret-live');
      expect(recorded).toContain('public');
    },
  );
});
