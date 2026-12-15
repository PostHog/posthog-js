// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

// jsdom's ShadowRoot doesn't pass isNativeShadowDom's toString check.
vi.mock('@posthog/rrweb-snapshot', async () => {
  const actual = await vi.importActual('@posthog/rrweb-snapshot');
  return {
    ...actual,
    isNativeShadowDom: () => true,
  };
});

import type { eventWithTime } from '@posthog/rrweb-types';
import record from '../../src/record';

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('text masking in a shadow host added after recording starts', () => {
  let stop: (() => void) | undefined;

  afterEach(() => {
    stop?.();
    document.body.innerHTML = '';
  });

  it('masks shadow text under a masked host with no light-DOM children', async () => {
    const events: eventWithTime[] = [];
    stop = record({
      emit: (event) => events.push(event),
      maskTextClass: 'ph-mask',
    });
    await settle();

    const host = document.createElement('div');
    host.className = 'ph-mask';
    host.attachShadow({ mode: 'open' }).innerHTML = '<span>secret</span>';
    document.body.appendChild(host);
    await settle();

    const recorded = JSON.stringify(events);
    expect(recorded).not.toContain('secret');
    expect(recorded).toContain('******');
  });

  it('masks an update to text directly under the shadow root of a masked host', async () => {
    const host = document.createElement('div');
    host.className = 'ph-mask';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.appendChild(document.createTextNode('initial'));
    document.body.appendChild(host);

    const events: eventWithTime[] = [];
    stop = record({
      emit: (event) => events.push(event),
      maskTextClass: 'ph-mask',
    });
    await settle();

    (shadow.firstChild as Text).data = 'secret';
    await settle();

    expect(JSON.stringify(events)).not.toContain('secret');
  });
});
