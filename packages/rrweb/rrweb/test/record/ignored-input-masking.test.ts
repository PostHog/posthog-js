/**
 * @vitest-environment jsdom
 */
import type { eventWithTime } from '@posthog/rrweb-types';
import type { recordOptions } from '../../src/types';
import record from '../../src/record';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const ignoreClass = 'ph-ignore-input';

describe('ignored and credential input masking', () => {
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

  // Covers each path that serializes a value: snapshot, added node, attribute change and typing.
  async function recordedMarkers(
    html: string,
    options: recordOptions<eventWithTime>,
  ): Promise<string[]> {
    const events: eventWithTime[] = [];
    document.body.innerHTML = html.replace('VALUE', 'marker-initial');
    stop = record({
      emit: (event) => events.push(event),
      maskAllInputs: false,
      ...options,
    });

    const added = document.createElement('div');
    added.innerHTML = html.replace('VALUE', 'marker-added');
    document.body.appendChild(added);
    await settle();

    const field = document.querySelector<HTMLInputElement>('input, textarea')!;
    if (field.tagName === 'TEXTAREA') field.textContent = 'marker-changed';
    else field.setAttribute('value', 'marker-changed');
    await settle();

    field.value = 'marker-typed';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();

    return [...new Set(JSON.stringify(events).match(/marker-\w+/g) ?? [])];
  }

  it.each<[string, string, recordOptions<eventWithTime>]>([
    ['an ignored input', `<input class="${ignoreClass}" value="VALUE">`, {}],
    [
      'an ignored textarea',
      `<textarea class="${ignoreClass}">VALUE</textarea>`,
      {},
    ],
    [
      'an input whose class matches a RegExp ignoreClass',
      '<input class="private-field" value="VALUE">',
      { ignoreClass: /^private-/ },
    ],
    [
      'an input that matches ignoreSelector',
      '<input data-private value="VALUE">',
      { ignoreSelector: '[data-private]' },
    ],
    [
      'an ignored input when maskInputFn keeps the value',
      `<input class="${ignoreClass}" value="VALUE">`,
      { maskAllInputs: true, maskInputFn: (text) => text },
    ],
    [
      'a one-time code',
      '<input autocomplete="one-time-code" value="VALUE">',
      {},
    ],
    [
      'a current password shown as text',
      '<input autocomplete="section-login Current-Password webauthn" value="VALUE">',
      {},
    ],
    [
      'a new password shown as text',
      '<input autocomplete="new-password" value="VALUE">',
      {},
    ],
    [
      'a one-time code whose own type is masked when password masking is off',
      '<input type="tel" autocomplete="one-time-code" value="VALUE">',
      { maskInputOptions: { password: false, tel: true } },
    ],
    [
      'an ignored button',
      `<input type="button" class="${ignoreClass}" value="VALUE">`,
      {},
    ],
  ])('never records the value of %s', async (_, html, options) => {
    expect(await recordedMarkers(html, { ignoreClass, ...options })).toEqual(
      [],
    );
  });

  it.each<[string, string, recordOptions<eventWithTime>]>([
    [
      'an ignored input',
      `<input class="${ignoreClass}" value="marker-default">`,
      {},
    ],
    [
      'an ignored textarea',
      `<textarea class="${ignoreClass}">marker-default</textarea>`,
      {},
    ],
    [
      'a one-time code',
      '<input autocomplete="one-time-code" value="marker-default">',
      {},
    ],
    [
      'an input that is masked by default',
      '<input value="marker-default">',
      { maskAllInputs: true },
    ],
    [
      'a masked textarea when maskInputFn keeps the value',
      '<textarea class="rr-mask">marker-default</textarea>',
      { maskAllInputs: true, maskInputFn: (text) => text },
    ],
  ])('records %s that was cleared as empty', (_, html, options) => {
    const events: eventWithTime[] = [];
    document.body.innerHTML = html;
    document.querySelector<HTMLInputElement>('input, textarea')!.value = '';
    stop = record({
      emit: (event) => events.push(event),
      maskAllInputs: false,
      ignoreClass,
      ...options,
    });
    const recorded = JSON.stringify(events);
    expect(recorded).toContain('"value":""');
    expect(recorded).not.toContain('marker-default');
  });

  it('does not show the length of an ignored value', () => {
    const events: eventWithTime[] = [];
    document.body.innerHTML = `<input class="${ignoreClass}" value="1234"><input class="${ignoreClass}" value="123456789012">`;
    stop = record({ emit: (event) => events.push(event), ignoreClass });
    const values = JSON.stringify(events).match(/"value":"[^"]*"/g);
    expect(values).toHaveLength(2);
    expect(new Set(values).size).toBe(1);
  });

  it('does not record a value attribute set on an ignored textarea', async () => {
    const events: eventWithTime[] = [];
    document.body.innerHTML = `<textarea class="${ignoreClass}"></textarea>`;
    stop = record({
      emit: (event) => events.push(event),
      maskAllInputs: false,
      ignoreClass,
    });
    document.querySelector('textarea')!.setAttribute('value', 'marker-set');
    await settle();
    expect(JSON.stringify(events)).not.toContain('marker-set');
  });

  it('does not record text set on the empty text node of an ignored textarea', async () => {
    const events: eventWithTime[] = [];
    document.body.innerHTML = `<textarea class="${ignoreClass}"></textarea>`;
    const text = document.createTextNode('');
    document.querySelector('textarea')!.appendChild(text);
    stop = record({
      emit: (event) => events.push(event),
      maskAllInputs: false,
      ignoreClass,
    });
    text.data = 'marker-filled';
    await settle();
    expect(JSON.stringify(events)).not.toContain('marker-filled');
  });

  it.each<[string, string, recordOptions<eventWithTime>]>([
    ['any other input', '<input autocomplete="email" value="VALUE">', {}],
    [
      'a one-time code when password masking is off',
      '<input autocomplete="one-time-code" value="VALUE">',
      { maskInputOptions: { password: false } },
    ],
  ])('records the value of %s', async (_, html, options) => {
    expect(await recordedMarkers(html, { ignoreClass, ...options })).toEqual([
      'marker-initial',
      'marker-added',
      'marker-changed',
      'marker-typed',
    ]);
  });

  it('does not apply the autocomplete rule to a select', () => {
    const events: eventWithTime[] = [];
    document.body.innerHTML =
      '<select autocomplete="one-time-code"><option value="marker-option" selected></option></select>';
    stop = record({ emit: (event) => events.push(event), maskAllInputs: false });
    // The snapshot marks the chosen option, so masking only the value would not hide the choice.
    expect(JSON.stringify(events)).toContain(
      '"autocomplete":"one-time-code","value":"marker-option"',
    );
  });
});
