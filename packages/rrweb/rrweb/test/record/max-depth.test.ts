// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as snapshot from '@posthog/rrweb-snapshot';
import record from '../../src/record';
import {
  EventType,
  type eventWithTime,
  type serializedNodeWithId,
} from '@posthog/rrweb-types';

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const findById = (
  node: serializedNodeWithId,
  id: string,
): serializedNodeWithId | undefined => {
  if ('attributes' in node && node.attributes.id === id) return node;
  if (!('childNodes' in node)) return undefined;
  for (const child of node.childNodes) {
    const found = findById(child, id);
    if (found) return found;
  }
  return undefined;
};

describe('record maxDepth', () => {
  let stop: (() => void) | undefined;

  afterEach(() => {
    stop?.();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it.each([
    { maxDepth: undefined, deepestRecorded: false },
    { maxDepth: 100, deepestRecorded: true },
  ])(
    'full snapshot with maxDepth $maxDepth records content 70 levels deep: $deepestRecorded',
    async ({ maxDepth, deepestRecorded }) => {
      document.body.innerHTML = `${'<div>'.repeat(70)}<span id="deepest"></span>${'</div>'.repeat(70)}`;
      const events: eventWithTime[] = [];
      stop = record({ emit: (event) => events.push(event), maxDepth });
      await settle();

      const fullSnapshot = events.find(
        (event) => event.type === EventType.FullSnapshot,
      ) as Extract<eventWithTime, { type: typeof EventType.FullSnapshot }>;
      expect(!!findById(fullSnapshot.data.node, 'deepest')).toBe(
        deepestRecorded,
      );
    },
  );

  it('passes maxDepth to mutation serialization', async () => {
    const serialize = vi.spyOn(snapshot, 'serializeNodeWithId');
    stop = record({ emit: () => {}, maxDepth: 100 });
    await settle();
    serialize.mockClear();

    document.body.appendChild(document.createElement('p'));
    await settle();

    expect(serialize).toHaveBeenCalled();
    expect(
      serialize.mock.calls.every(([, options]) => options.maxDepth === 100),
    ).toBe(true);
  });
});
