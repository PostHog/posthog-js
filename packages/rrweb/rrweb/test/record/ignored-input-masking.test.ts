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
      'an ignored submit button',
      `<input type="submit" class="${ignoreClass}" value="VALUE">`,
      {},
    ],
    [
      'an ignored button input',
      `<input type="button" class="${ignoreClass}" value="VALUE">`,
      {},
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
  ])('never records the value of %s', async (_, html, options) => {
    expect(await recordedMarkers(html, { ignoreClass, ...options })).toEqual(
      [],
    );
  });

  it.each([
    [
      'an ignored input',
      `<input class="${ignoreClass}" value="marker-default">`,
    ],
    [
      'an ignored textarea',
      `<textarea class="${ignoreClass}">marker-default</textarea>`,
    ],
    [
      'a one-time code',
      '<input autocomplete="one-time-code" value="marker-default">',
    ],
    ['a masked type', '<input type="email" value="marker-default">'],
    [
      'an ignored textarea with a value attribute',
      `<textarea class="${ignoreClass}" value="marker-default"></textarea>`,
    ],
    [
      'a masked textarea with a value attribute',
      '<textarea value="marker-default"></textarea>',
    ],
  ])('masks the default value of %s that was cleared', (_, html) => {
    const events: eventWithTime[] = [];
    document.body.innerHTML = html;
    document.querySelector<HTMLInputElement>('input, textarea')!.value = '';
    stop = record({
      emit: (event) => events.push(event),
      maskAllInputs: false,
      maskInputOptions: { password: true, email: true, textarea: true },
      ignoreClass,
    });
    const recorded = JSON.stringify(events);
    expect(recorded).not.toContain('marker-default');
    expect(recorded).toContain('"value":"**************"');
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

  it('masks text set in a recorded textarea that becomes ignored', async () => {
    const events: eventWithTime[] = [];
    document.body.innerHTML = '<textarea></textarea>';
    const textarea = document.querySelector('textarea')!;
    const text = document.createTextNode('');
    textarea.appendChild(text);
    stop = record({
      emit: (event) => events.push(event),
      maskAllInputs: false,
      ignoreClass,
    });
    textarea.classList.add(ignoreClass);
    text.data = 'marker-filled';
    await settle();
    expect(JSON.stringify(events)).not.toContain('marker-filled');
  });

  it('masks the default value of a cleared field when maskInputFn keeps the value', () => {
    const events: eventWithTime[] = [];
    document.body.innerHTML =
      '<textarea class="ph-mask">marker-default</textarea>';
    document.querySelector('textarea')!.value = '';
    stop = record({
      emit: (event) => events.push(event),
      maskAllInputs: true,
      maskInputFn: (text) => text,
      maskTextClass: 'ph-mask',
    });
    expect(JSON.stringify(events)).not.toContain('marker-default');
  });

  it('does not record text set on a masked textarea node that is then removed', async () => {
    const events: eventWithTime[] = [];
    document.body.innerHTML = '<textarea></textarea>';
    const text = document.createTextNode('');
    document.querySelector('textarea')!.appendChild(text);
    stop = record({
      emit: (event) => events.push(event),
      maskAllInputs: true,
    });
    text.data = 'marker-removed';
    text.remove();
    await settle();
    expect(JSON.stringify(events)).not.toContain('marker-removed');
  });

  it('does not record the value of a blocked radio when another in its group is picked', () => {
    const events: eventWithTime[] = [];
    document.body.innerHTML =
      '<input type="radio" name="group" value="public"><input type="radio" name="group" value="marker-blocked" class="ph-no-capture">';
    stop = record({
      emit: (event) => events.push(event),
      blockClass: 'ph-no-capture',
    });
    document.querySelector('input')!.click();
    const recorded = JSON.stringify(events);
    expect(recorded).toContain('"text":"public","isChecked":true');
    expect(recorded).not.toContain('marker-blocked');
  });

  it('keeps recording when ignoreClass is an array', () => {
    const events: eventWithTime[] = [];
    document.body.innerHTML = `<input class="${ignoreClass}" value="marker-default">`;
    stop = record({
      emit: (event) => events.push(event),
      maskAllInputs: false,
      ignoreClass: [ignoreClass] as unknown as string,
    });
    const recorded = JSON.stringify(events);
    expect(recorded).toContain('"tagName":"input"');
    expect(recorded).not.toContain('marker-default');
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
});
