/**
 * @vitest-environment jsdom
 */
import { polyfillWebGLGlobals } from '../utils';
polyfillWebGLGlobals();

import { Replayer } from '../../src/replay';
import {
  CanvasContext,
  CanvasArg,
  IncrementalSource,
  EventType,
  eventWithTime,
} from '@posthog/rrweb-types';

let replayer: Replayer;

const canvasMutationEventWithArgs = (args: CanvasArg[]): eventWithTime => {
  return {
    timestamp: 100,
    type: EventType.IncrementalSnapshot,
    data: {
      source: IncrementalSource.CanvasMutation,
      property: 'x',
      args,
      id: 1,
      type: CanvasContext.WebGL,
    },
  };
};

const event = (): eventWithTime => {
  return {
    timestamp: 1,
    type: EventType.DomContentLoaded,
    data: {},
  };
};

describe('preloadAllImages', () => {
  beforeEach(() => {
    replayer = new Replayer(
      // Get around the error "Replayer need at least 2 events."
      [event(), event()],
    );
  });

  it('leaves an event with an unsupported argument for playback to report', async () => {
    const malformed = canvasMutationEventWithArgs([
      { rr_type: 'UnexpectedGlobal', args: [] },
    ]);
    replayer.service.state.context.events = [malformed];

    await expect((replayer as any).preloadAllImages()).resolves.toBeDefined();
    expect((replayer as any).canvasEventMap.has(malformed)).toBe(false);
  });

  it('keeps preloading later events after a drawImage command without arguments', async () => {
    const malformed = canvasMutationEventWithArgs([]);
    (malformed.data as { property: string }).property = 'drawImage';
    delete (malformed.data as { args?: unknown }).args;
    replayer.service.state.context.events = [
      malformed,
      canvasMutationEventWithArgs([
        { rr_type: 'HTMLImageElement', src: 'http://example.com' },
      ]),
    ];

    await (replayer as any).preloadAllImages();

    expect((replayer as any).imageMap.has('http://example.com')).toBe(true);
  });

  it('loads the image of a WebGL command when another command of the event is unsupported', async () => {
    const event = canvasMutationEventWithArgs([]);
    event.data = {
      source: IncrementalSource.CanvasMutation,
      id: 1,
      type: CanvasContext.WebGL,
      commands: [
        {
          property: 'texImage2D',
          args: [{ rr_type: 'HTMLImageElement', src: 'http://example.com' }],
        },
        { property: 'bufferData', args: [{ rr_type: 'UnexpectedGlobal', args: [] }] },
      ],
    };
    replayer.service.state.context.events = [event];

    await (replayer as any).preloadAllImages();

    expect((replayer as any).imageMap.has('http://example.com')).toBe(true);
    expect((replayer as any).canvasEventMap.has(event)).toBe(false);
  });

  it.each([
    ['an unsupported type', { rr_type: 'UnexpectedGlobal', args: [] }],
    ['a reference with an invalid index', { rr_type: 'WebGLTexture', index: -1 }],
  ])('does not load an image when another argument of the command is %s', async (_, unsupported) => {
    replayer.service.state.context.events = [
      canvasMutationEventWithArgs([
        { rr_type: 'HTMLImageElement', src: 'http://example.com' },
        unsupported,
      ]),
    ];

    await (replayer as any).preloadAllImages();

    expect((replayer as any).imageMap.size).toBe(0);
  });

  it('should preload image', async () => {
    replayer.service.state.context.events = [
      canvasMutationEventWithArgs([
        {
          rr_type: 'HTMLImageElement',
          src: 'http://example.com',
        },
      ]),
    ];

    await (replayer as any).preloadAllImages();

    const expectedImage = new Image();
    expectedImage.src = 'http://example.com';
    expect((replayer as any).imageMap.get('http://example.com')).toEqual(
      expectedImage,
    );
  });

  it('should preload nested image', async () => {
    replayer.service.state.context.events = [
      canvasMutationEventWithArgs([
        [
          {
            rr_type: 'HTMLImageElement',
            src: 'http://example.com',
          },
        ],
      ]),
    ];

    await (replayer as any).preloadAllImages();

    const expectedImage = new Image();
    expectedImage.src = 'http://example.com';

    expect((replayer as any).imageMap.get('http://example.com')).toEqual(
      expectedImage,
    );
  });

  it('should preload multiple images', async () => {
    replayer.service.state.context.events = [
      canvasMutationEventWithArgs([
        {
          rr_type: 'HTMLImageElement',
          src: 'http://example.com/img1.png',
        },
        {
          rr_type: 'HTMLImageElement',
          src: 'http://example.com/img2.png',
        },
      ]),
    ];

    await (replayer as any).preloadAllImages();

    const expectedImage1 = new Image();
    expectedImage1.src = 'http://example.com/img1.png';

    expect(
      (replayer as any).imageMap.get('http://example.com/img1.png'),
    ).toEqual(expectedImage1);

    const expectedImage2 = new Image();
    expectedImage1.src = 'http://example.com/img2.png';

    expect(
      (replayer as any).imageMap.get('http://example.com/img2.png'),
    ).toEqual(expectedImage1);
  });
});
