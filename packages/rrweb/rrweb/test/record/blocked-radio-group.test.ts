/**
 * @vitest-environment jsdom
 */
import type { eventWithTime } from '@posthog/rrweb-types';
import record from '../../src/record';

describe('radio groups with a blocked radio button', () => {
  let stop: (() => void) | undefined;

  beforeEach(() => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
  });
  afterEach(() => {
    stop?.();
    stop = undefined;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it.each([
    ['its class', '<input class="blocked" type="radio" name="g" value="secret">'],
    [
      'blockSelector',
      '<input data-private type="radio" name="g" value="secret">',
    ],
  ])(
    'does not record a radio button blocked by %s when another is picked',
    (_, blocked) => {
      const events: eventWithTime[] = [];
      document.body.innerHTML = `${blocked}
        <input type="radio" name="g" value="previous" checked>
        <input id="picked" type="radio" name="g" value="picked">`;
      stop = record({
        emit: (event) => events.push(event),
        blockClass: 'blocked',
        blockSelector: '[data-private]',
      });

      document.querySelector<HTMLInputElement>('#picked')!.click();

      const recorded = JSON.stringify(events);
      expect(recorded).not.toContain('secret');
      expect(recorded).toContain('"text":"previous","isChecked":false');
    },
  );

  it('skips a radio button inside a parent that gets blocked, and records it again once unblocked', () => {
    const events: eventWithTime[] = [];
    document.body.innerHTML = `<label><input id="a" type="radio" name="g" value="first"></label>
      <input id="b" type="radio" name="g" value="second">`;
    stop = record({
      emit: (event) => events.push(event),
      blockClass: 'blocked',
    });
    const parent = document.querySelector('label')!;
    const pick = (id: string) => {
      events.length = 0;
      document.querySelector<HTMLInputElement>(`#${id}`)!.click();
      return JSON.stringify(events);
    };

    pick('a');
    parent.className = 'blocked';
    expect(pick('b')).not.toContain('first');
    parent.className = '';
    expect(pick('a')).toContain('"text":"first","isChecked":true');
  });
});
