/**
 * @vitest-environment jsdom
 */
import { Replayer } from '../../src/replay';
import { NodeType } from '@posthog/rrweb-snapshot';
import {
  EventType,
  IncrementalSource,
  MouseInteractions,
  eventWithTime,
  incrementalSnapshotEvent,
} from '@posthog/rrweb-types';

const CLICKED_NODE_ID = 5;

const event = (): eventWithTime => ({
  timestamp: 1,
  type: EventType.DomContentLoaded,
  data: {},
});

const mouseInteraction = (
  type: MouseInteractions,
): incrementalSnapshotEvent & { timestamp: number } =>
  ({
    timestamp: 1,
    type: EventType.IncrementalSnapshot,
    data: {
      source: IncrementalSource.MouseInteraction,
      type,
      id: CLICKED_NODE_ID,
      x: 10,
      y: 20,
    },
  } as incrementalSnapshotEvent & { timestamp: number });

describe('click indicator', () => {
  let replayer: Replayer;
  let target: HTMLElement;
  let mouse: HTMLElement;
  let classesAtReflow: string[];

  beforeEach(() => {
    // Replayer needs at least 2 events.
    replayer = new Replayer([event(), event()], { mouseTail: false });
    target = document.createElement('button');
    document.body.appendChild(target);
    replayer.getMirror().add(target, {
      type: NodeType.Element,
      tagName: 'button',
      attributes: {},
      childNodes: [],
      id: CLICKED_NODE_ID,
    });

    mouse = (replayer as unknown as { mouse: HTMLElement }).mouse;
    classesAtReflow = [];
    // A reflow is what makes the browser notice the class went away, and a method call is the
    // only reflow the posthog-js minifier keeps: it deletes a bare read such as `offsetWidth`.
    vi.spyOn(mouse, 'getBoundingClientRect').mockImplementation(() => {
      classesAtReflow.push(mouse.className);
      return new DOMRect();
    });
  });

  afterEach(() => {
    replayer.destroy();
    target.remove();
    vi.restoreAllMocks();
  });

  const apply = (type: MouseInteractions): void =>
    (
      replayer as unknown as {
        applyIncremental: (
          e: incrementalSnapshotEvent & { timestamp: number },
          isSync: boolean,
        ) => void;
      }
    ).applyIncremental(mouseInteraction(type), false);

  it('restarts the click animation for every click, not only the first', () => {
    apply(MouseInteractions.Click);
    apply(MouseInteractions.Click);
    apply(MouseInteractions.Click);

    // One reflow per click, each with the class removed, so the class that is added back
    // afterwards starts the animation again.
    expect(classesAtReflow).toHaveLength(3);
    classesAtReflow.forEach((classes) =>
      expect(classes.split(' ')).not.toContain('active'),
    );
    expect(mouse.classList.contains('active')).toBe(true);
  });

  it('applies the touch position before the touch-active transition starts', () => {
    apply(MouseInteractions.TouchStart);

    expect(classesAtReflow).toHaveLength(1);
    expect(classesAtReflow[0].split(' ')).not.toContain('touch-active');
    expect(mouse.classList.contains('touch-active')).toBe(true);
  });
});
