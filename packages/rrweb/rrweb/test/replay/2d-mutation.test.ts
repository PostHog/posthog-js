/**
 * @vitest-environment jsdom
 */
import { vi } from 'vitest';
import { polyfillWebGLGlobals } from '../utils';
polyfillWebGLGlobals();

import canvas2DMutation from '../../src/replay/canvas/2d';
import canvasMutation from '../../src/replay/canvas';
import { Replayer } from '../../src/replay';
import { CanvasContext, type eventWithTime } from '@posthog/rrweb-types';

let canvas: HTMLCanvasElement;
describe('canvas2DMutation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    canvas = document.createElement('canvas');
  });
  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('should execute all mutations after args are parsed', async () => {
    let resolve: (value: unknown) => void;
    const promise = new Promise((r) => {
      resolve = r;
    });
    // Replay calls only members of the context's prototype, as on a real context.
    const context = Object.create({
      clearRect: vi.fn(),
      drawImage: vi.fn(),
    }) as CanvasRenderingContext2D;
    vi.spyOn(canvas, 'getContext').mockImplementation(() => {
      return context;
    });

    const createImageBitmapMock = vi.fn(() => {
      return new Promise((r) => {
        setTimeout(r, 1000);
      });
    });

    (global as any).createImageBitmap = createImageBitmapMock;

    const mutation = canvas2DMutation({
      event: {} as Parameters<Replayer['applyIncremental']>[0],
      mutations: [
        {
          property: 'clearRect',
          args: [0, 0, 1000, 1000],
        },
        {
          property: 'drawImage',
          args: [
            {
              rr_type: 'ImageBitmap',
              args: [],
            },
            0,
            0,
          ],
        },
      ],
      target: canvas,
      imageMap: new Map(),
      errorHandler: () => {},
    });

    await vi.advanceTimersByTimeAsync(100);

    await expect(createImageBitmapMock).toHaveBeenCalled();

    expect(context.clearRect).not.toBeCalled();
    expect(context.drawImage).not.toBeCalled();

    await vi.advanceTimersByTimeAsync(1000);

    await mutation;

    expect(context.clearRect).toHaveBeenCalledWith(0, 0, 1000, 1000);
    expect(context.drawImage).toHaveBeenCalled();
  });

  // PostHog's canvas plugin preloads events itself and passes the result to
  // the exported dispatcher in canvasEventMap.
  it('decodes a precomputed event from canvasEventMap with the same closed decoder', async () => {
    const unexpectedGlobal = vi.fn();
    const errorHandler = vi.fn();
    (window as unknown as Record<string, unknown>).UnexpectedGlobal =
      unexpectedGlobal;
    const context = Object.create({
      putImageData: vi.fn(),
    }) as CanvasRenderingContext2D;
    vi.spyOn(canvas, 'getContext').mockImplementation(() => context);
    const event = {} as eventWithTime;
    const command = {
      property: 'putImageData',
      args: [{ rr_type: 'UnexpectedGlobal', args: ['value'] }, 0, 0],
    };
    try {
      await canvasMutation({
        event,
        mutation: { source: 9, id: 1, type: CanvasContext['2D'], ...command },
        target: canvas,
        imageMap: new Map(),
        canvasEventMap: new Map([
          [
            event,
            {
              source: 9,
              id: 1,
              type: CanvasContext['2D'],
              commands: [command],
            },
          ],
        ]) as unknown as Replayer['canvasEventMap'],
        errorHandler,
      });
      expect(unexpectedGlobal).not.toHaveBeenCalled();
      expect(context.putImageData).not.toHaveBeenCalled();
      expect(errorHandler).toHaveBeenCalledTimes(1);
    } finally {
      delete (window as unknown as Record<string, unknown>).UnexpectedGlobal;
    }
  });

  describe('a mutation that names a member an integration added to the context prototype', () => {
    it('is neither called nor assigned, and its image argument is not loaded', async () => {
      const helper = vi.fn();
      const setViewerState = vi.fn();
      class FakeContext {
        helper(...args: unknown[]) {
          helper(...args);
        }
        set viewerState(value: unknown) {
          setViewerState(value);
        }
      }
      vi.spyOn(canvas, 'getContext').mockImplementation(
        () => new FakeContext() as unknown as CanvasRenderingContext2D,
      );
      const imageMap = new Map();
      const errorHandler = vi.fn();

      await canvas2DMutation({
        event: {} as Parameters<Replayer['applyIncremental']>[0],
        mutations: [
          {
            property: 'helper',
            args: [{ rr_type: 'HTMLImageElement', src: 'http://example.com/a.png' }],
          },
          { property: 'viewerState', args: ['recorded'], setter: true },
        ],
        target: canvas,
        imageMap,
        errorHandler,
      });

      expect(helper).not.toHaveBeenCalled();
      expect(setViewerState).not.toHaveBeenCalled();
      expect(imageMap.size).toBe(0);
      expect(errorHandler).toHaveBeenCalledTimes(1);
    });
  });

  it('does not load the image argument of a command with an unknown method', async () => {
    const context = Object.create({ drawImage: vi.fn() }) as CanvasRenderingContext2D;
    vi.spyOn(canvas, 'getContext').mockImplementation(() => context);
    const imageMap = new Map();
    const errorHandler = vi.fn();

    await canvas2DMutation({
      event: {} as Parameters<Replayer['applyIncremental']>[0],
      mutations: [
        {
          property: 'missing',
          args: [{ rr_type: 'HTMLImageElement', src: 'http://example.com/a.png' }],
        },
      ],
      target: canvas,
      imageMap,
      errorHandler,
    });

    expect(imageMap.size).toBe(0);
    expect(errorHandler).toHaveBeenCalledTimes(1);
  });

  it('rejects an event once when one command is unsupported and a later one has no argument list', async () => {
    const context = Object.create({
      fillRect: vi.fn(),
      putImageData: vi.fn(),
    }) as CanvasRenderingContext2D;
    vi.spyOn(canvas, 'getContext').mockImplementation(() => context);
    const createImageBitmapMock = vi.fn();
    (global as any).createImageBitmap = createImageBitmapMock;

    await expect(
      canvas2DMutation({
        event: {} as Parameters<Replayer['applyIncremental']>[0],
        mutations: [
          {
            property: 'putImageData',
            args: [{ rr_type: 'ImageBitmap', args: [{ rr_type: 'Blob', data: [] }] }],
          },
          { property: 'fillRect', args: null as unknown as unknown[] },
        ],
        target: canvas,
        imageMap: new Map(),
        errorHandler: () => {},
      }),
    ).rejects.toThrow('Unsupported canvas argument');

    // No argument of the event starts to decode.
    expect(createImageBitmapMock).not.toHaveBeenCalled();
    expect(context.putImageData).not.toHaveBeenCalled();
  });

  it('does not load a recorded image when another command of the event is unsupported', async () => {
    const context = Object.create({
      drawImage: vi.fn(),
      putImageData: vi.fn(),
    }) as CanvasRenderingContext2D;
    vi.spyOn(canvas, 'getContext').mockImplementation(() => context);
    const imageMap = new Map();

    await expect(
      canvas2DMutation({
        event: {} as Parameters<Replayer['applyIncremental']>[0],
        mutations: [
          {
            property: 'drawImage',
            args: [{ rr_type: 'HTMLImageElement', src: 'http://example.com/a.png' }, 0, 0],
          },
          { property: 'putImageData', args: [{ rr_type: 'UnexpectedGlobal', args: [] }, 0, 0] },
        ],
        target: canvas,
        imageMap,
        errorHandler: () => {},
      }),
    ).rejects.toThrow('Unsupported canvas argument');

    expect(imageMap.size).toBe(0);
    expect(context.drawImage).not.toHaveBeenCalled();
  });

  it('applies the frames of a canvas in order when an earlier frame decodes more slowly', async () => {
    const context = Object.create({ drawImage: vi.fn() }) as CanvasRenderingContext2D;
    vi.spyOn(canvas, 'getContext').mockImplementation(() => context);
    const decodeTimes = [1000, 10];
    const bitmaps = ['slow first frame', 'fast second frame'];
    (global as any).createImageBitmap = vi.fn(() => {
      const bitmap = bitmaps.shift();
      return new Promise((resolve) => setTimeout(() => resolve(bitmap), decodeTimes.shift()));
    });
    const replayFrame = () =>
      canvasMutation({
        event: {} as eventWithTime as Parameters<Replayer['applyIncremental']>[0],
        mutation: {
          source: 9,
          id: 1,
          type: CanvasContext['2D'],
          property: 'drawImage',
          args: [
            { rr_type: 'ImageBitmap', args: [{ rr_type: 'Blob', data: [], type: 'image/webp' }] },
            0,
            0,
          ],
        },
        target: canvas,
        imageMap: new Map(),
        canvasEventMap: new Map() as unknown as Replayer['canvasEventMap'],
        errorHandler: () => {},
      });

    const frames = [replayFrame(), replayFrame()];
    // The second frame does not wait for the first one to decode.
    await vi.advanceTimersByTimeAsync(0);
    expect((global as any).createImageBitmap).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000);
    await Promise.all(frames);

    expect(vi.mocked(context.drawImage).mock.calls.map(([bitmap]) => bitmap)).toEqual([
      'slow first frame',
      'fast second frame',
    ]);
  });

  it.each([
    ['2D', CanvasContext['2D'], 'drawImage'],
    ['WebGL', CanvasContext.WebGL, 'texImage2D'],
  ])('loads no image and applies nothing for a %s mutation that decodes while the replayer is destroyed', async (_, type, property) => {
    const applied = vi.fn();
    const context = Object.create({ [property]: applied }) as CanvasRenderingContext2D;
    vi.spyOn(canvas, 'getContext').mockImplementation(() => context);
    (global as any).createImageBitmap = vi.fn(
      () => new Promise((resolve) => setTimeout(() => resolve('frame'), 1000)),
    );
    const replayer = new Replayer([
      { timestamp: 1, type: 0, data: {} },
      { timestamp: 2, type: 0, data: {} },
    ] as eventWithTime[]);
    const imageMap = new Map();

    const mutation = canvasMutation({
      event: {} as eventWithTime as Parameters<Replayer['applyIncremental']>[0],
      mutation: {
        source: 9,
        id: 1,
        type,
        property,
        args: [
          { rr_type: 'ImageBitmap', args: [{ rr_type: 'Blob', data: [] }] },
          { rr_type: 'HTMLImageElement', src: 'http://example.com/a.png' },
        ],
      },
      target: canvas,
      imageMap,
      canvasEventMap: new Map() as unknown as Replayer['canvasEventMap'],
      errorHandler: () => {},
      work: (replayer as any).canvasWork,
    });
    await vi.advanceTimersByTimeAsync(100);
    replayer.destroy();
    await vi.advanceTimersByTimeAsync(2000);
    await mutation;

    expect(imageMap.size).toBe(0);
    expect(applied).not.toHaveBeenCalled();
  });

  it('decodes only a few frames of a canvas ahead of the frame that waits to apply', async () => {
    const context = Object.create({ drawImage: vi.fn() }) as CanvasRenderingContext2D;
    vi.spyOn(canvas, 'getContext').mockImplementation(() => context);
    let decoded = 0;
    const createImageBitmapMock = vi.fn(() => {
      const frame = decoded++;
      // The first frame is the slow one, so the others wait for it to apply.
      return new Promise((resolve) => setTimeout(() => resolve(frame), frame === 0 ? 1000 : 1));
    });
    (global as any).createImageBitmap = createImageBitmapMock;
    const frames = Array.from({ length: 10 }, () =>
      canvasMutation({
        event: {} as eventWithTime as Parameters<Replayer['applyIncremental']>[0],
        mutation: {
          source: 9,
          id: 1,
          type: CanvasContext['2D'],
          property: 'drawImage',
          args: [{ rr_type: 'ImageBitmap', args: [{ rr_type: 'Blob', data: [] }] }, 0, 0],
        },
        target: canvas,
        imageMap: new Map(),
        canvasEventMap: new Map() as unknown as Replayer['canvasEventMap'],
        errorHandler: () => {},
      }),
    );

    await vi.advanceTimersByTimeAsync(500);
    expect(createImageBitmapMock).toHaveBeenCalledTimes(4);

    await vi.advanceTimersByTimeAsync(2000);
    await Promise.all(frames);
    expect(vi.mocked(context.drawImage).mock.calls.map(([frame]) => frame)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
  });

  it('rejects an event with an unsupported argument only after its bitmap decodes', async () => {
    const context = Object.create({ drawImage: vi.fn() }) as CanvasRenderingContext2D;
    vi.spyOn(canvas, 'getContext').mockImplementation(() => context);
    (global as any).createImageBitmap = vi.fn(
      () => new Promise((resolve) => setTimeout(() => resolve('frame'), 1000)),
    );
    let isRejected = false;
    const mutation = canvas2DMutation({
      event: {} as Parameters<Replayer['applyIncremental']>[0],
      mutations: [
        {
          property: 'drawImage',
          args: [
            { rr_type: 'ImageBitmap', args: [{ rr_type: 'Blob', data: [] }] },
            { rr_type: 'UnexpectedGlobal', args: [] },
          ],
        },
      ],
      target: canvas,
      imageMap: new Map(),
      errorHandler: () => {},
    }).catch(() => {
      isRejected = true;
    });

    await vi.advanceTimersByTimeAsync(500);
    expect(isRejected).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    await mutation;
    expect(isRejected).toBe(true);
  });

  it('applies a mutation after an earlier slow one when the mutation between them fails', async () => {
    const applied: string[] = [];
    const context = Object.create({
      drawImage: () => applied.push('drawImage'),
      fillRect: () => applied.push('fillRect'),
      putImageData: () => applied.push('putImageData'),
    }) as CanvasRenderingContext2D;
    vi.spyOn(canvas, 'getContext').mockImplementation(() => context);
    (global as any).createImageBitmap = vi.fn(
      () => new Promise((resolve) => setTimeout(() => resolve('frame'), 1000)),
    );
    const replay = (property: string, args: unknown[]) =>
      canvasMutation({
        event: {} as eventWithTime as Parameters<Replayer['applyIncremental']>[0],
        mutation: { source: 9, id: 1, type: CanvasContext['2D'], property, args },
        target: canvas,
        imageMap: new Map(),
        canvasEventMap: new Map() as unknown as Replayer['canvasEventMap'],
        errorHandler: () => {},
      });

    const mutations = [
      replay('drawImage', [{ rr_type: 'ImageBitmap', args: [{ rr_type: 'Blob', data: [] }] }, 0, 0]),
      replay('putImageData', [{ rr_type: 'UnexpectedGlobal', args: [] }, 0, 0]),
      replay('fillRect', [0, 0, 1, 1]),
    ];
    await vi.advanceTimersByTimeAsync(2000);
    await Promise.all(mutations);

    expect(applied).toEqual(['drawImage', 'fillRect']);
  });

  // A downscaled capture records a small source frame but the canvas's true display
  // dimensions as the drawImage destination, so replay must stretch the small frame back
  // to those display dimensions — this is what keeps playback the right size and aspect
  // ratio even though we captured fewer pixels.
  it('stretches a downscaled frame back to the recorded display dimensions on replay', async () => {
    // Replay calls only members of the context's prototype, as on a real context.
    const context = Object.create({
      clearRect: vi.fn(),
      drawImage: vi.fn(),
    }) as CanvasRenderingContext2D;
    vi.spyOn(canvas, 'getContext').mockImplementation(() => context);

    // the source bitmap is smaller than the display size (i.e. it was captured downscaled)
    const downscaledBitmap = { width: 500, height: 375 } as unknown as ImageBitmap;
    (global as any).createImageBitmap = vi.fn(() => Promise.resolve(downscaledBitmap));

    const displayWidth = 1000;
    const displayHeight = 750;

    const mutation = canvas2DMutation({
      event: {} as Parameters<Replayer['applyIncremental']>[0],
      mutations: [
        {
          property: 'clearRect',
          args: [0, 0, displayWidth, displayHeight],
        },
        {
          property: 'drawImage',
          // recorded as the 5-arg form: [image, dx, dy, dWidth, dHeight]
          args: [{ rr_type: 'ImageBitmap', args: [] }, 0, 0, displayWidth, displayHeight],
        },
      ],
      target: canvas,
      imageMap: new Map(),
      errorHandler: () => {},
    });

    await vi.advanceTimersByTimeAsync(100);
    await mutation;

    // the canvas is wiped at the display size, and the smaller frame is drawn stretched to
    // the full display dimensions (not its own 500x375 source size)
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, displayWidth, displayHeight);
    expect(context.drawImage).toHaveBeenCalledWith(
      downscaledBitmap,
      0,
      0,
      displayWidth,
      displayHeight,
    );
  });
});
