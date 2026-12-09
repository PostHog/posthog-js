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
      property: 'texImage2D',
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
    (malformed.data as { type: CanvasContext }).type = CanvasContext['2D'];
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

  it.each([
    ['is not a canvas API method', 'helper'],
    ['belongs to another context type', 'texImage3D'],
  ])('does not load the image of a command whose method %s', async (_, property) => {
    const unknownMethod = canvasMutationEventWithArgs([
      { rr_type: 'HTMLImageElement', src: 'http://example.com' },
    ]);
    (unknownMethod.data as { property: string }).property = property;
    replayer.service.state.context.events = [unknownMethod];

    await (replayer as any).preloadAllImages();

    expect((replayer as any).imageMap.size).toBe(0);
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

  it('does not load an image for a sweep that finishes after the replayer is destroyed', async () => {
    replayer.service.state.context.events = [
      canvasMutationEventWithArgs([
        { rr_type: 'HTMLImageElement', src: 'http://example.com' },
      ]),
    ];

    const sweep = (replayer as any).preloadAllImages();
    replayer.destroy();
    await sweep;

    expect((replayer as any).imageMap.size).toBe(0);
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

  describe('recorded bitmap frames', () => {
    const frameEvent = (frames = 1): eventWithTime => ({
      timestamp: 100,
      type: EventType.IncrementalSnapshot,
      data: {
        source: IncrementalSource.CanvasMutation,
        id: 1,
        type: CanvasContext['2D'],
        commands: Array.from({ length: frames }, () => ({
          property: 'drawImage',
          args: [
            {
              rr_type: 'ImageBitmap',
              args: [
                {
                  rr_type: 'Blob',
                  data: [{ rr_type: 'ArrayBuffer', base64: 'AQIABA==' }],
                  type: 'image/webp',
                },
              ],
            },
            0,
            0,
          ],
        })),
      },
    });
    const originalCreateImageBitmap = (global as any).createImageBitmap;
    afterEach(() => {
      (global as any).createImageBitmap = originalCreateImageBitmap;
    });

    it('decodes a few bitmaps at a time, across events and inside one event', async () => {
      let decoding = 0;
      let mostDecoding = 0;
      (global as any).createImageBitmap = vi.fn(async () => {
        mostDecoding = Math.max(mostDecoding, ++decoding);
        await new Promise((resolve) => setTimeout(resolve, 0));
        decoding--;
        return { width: 1, height: 1, close: () => {} };
      });
      const events = [frameEvent(6), ...Array.from({ length: 6 }, () => frameEvent())];
      replayer.service.state.context.events = events;

      await (replayer as any).preloadAllImages();

      expect(mostDecoding).toBe(4);
      expect((replayer as any).canvasEventMap.size).toBe(events.length);
    });

    it('stops keeping decoded frames at the bitmap budget and reports it once', async () => {
      // Two frames of this size fill the budget exactly.
      const close = vi.fn();
      const createImageBitmapMock = vi.fn(async () => ({
        width: 8192,
        height: 8192,
        close,
      }));
      (global as any).createImageBitmap = createImageBitmapMock;
      const warn = vi.spyOn(replayer as any, 'warn').mockImplementation(() => {});
      const events = Array.from({ length: 12 }, () => frameEvent());
      replayer.service.state.context.events = events;

      await (replayer as any).preloadAllImages();

      const kept = events.filter((e) => (replayer as any).canvasEventMap.has(e));
      expect(kept).toHaveLength(2);
      // The warning is a message alone, because an event holds frame data.
      expect(warn.mock.calls).toEqual([[expect.any(String)]]);
      // Frames past the budget are closed, and later ones are not decoded.
      const decoded = createImageBitmapMock.mock.calls.length;
      expect(close).toHaveBeenCalledTimes(decoded - 2);
      expect(decoded).toBeLessThan(events.length);
    });

    it('does not load the image of an event whose bitmap is past the budget', async () => {
      (global as any).createImageBitmap = vi.fn(async () => ({
        width: 16384,
        height: 16384,
        close: () => {},
      }));
      vi.spyOn(replayer as any, 'warn').mockImplementation(() => {});
      const event = frameEvent();
      (event.data as any).commands.push({
        property: 'drawImage',
        args: [{ rr_type: 'HTMLImageElement', src: 'http://example.com' }, 0, 0],
      });
      replayer.service.state.context.events = [event];

      await (replayer as any).preloadAllImages();

      expect((replayer as any).canvasEventMap.has(event)).toBe(false);
      expect((replayer as any).imageMap.size).toBe(0);
    });

    it('keeps later frames again after an event that crossed the budget is dropped', async () => {
      let size = 8192;
      (global as any).createImageBitmap = vi.fn(async () => ({
        width: size,
        height: size,
        close: () => {},
      }));
      vi.spyOn(replayer as any, 'warn').mockImplementation(() => {});
      const largeEvent = frameEvent(5);
      const smallEvent = frameEvent();

      replayer.service.state.context.events = [largeEvent];
      await (replayer as any).preloadAllImages();
      size = 1;
      replayer.service.state.context.events = [smallEvent];
      await (replayer as any).preloadAllImages();

      expect((replayer as any).canvasEventMap.has(largeEvent)).toBe(false);
      expect((replayer as any).canvasEventMap.has(smallEvent)).toBe(true);
    });

    it('keeps nothing from a sweep that finishes after the replayer is destroyed', async () => {
      const close = vi.fn();
      (global as any).createImageBitmap = vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        return { width: 1, height: 1, close };
      });
      const events = Array.from({ length: 6 }, () => frameEvent());
      replayer.service.state.context.events = events;

      const sweep = (replayer as any).preloadAllImages();
      replayer.destroy();
      await sweep;

      expect((replayer as any).canvasEventMap.size).toBe(0);
      expect(close).toHaveBeenCalledTimes(
        (global as any).createImageBitmap.mock.calls.length,
      );
    });

    it('does not decode an event again while an earlier sweep still decodes it', async () => {
      const createImageBitmapMock = vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        return { width: 1, height: 1, close: () => {} };
      });
      (global as any).createImageBitmap = createImageBitmapMock;
      replayer.service.state.context.events = [frameEvent()];

      await Promise.all([
        (replayer as any).preloadAllImages(),
        (replayer as any).preloadAllImages(),
      ]);

      expect(createImageBitmapMock).toHaveBeenCalledTimes(1);
    });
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
