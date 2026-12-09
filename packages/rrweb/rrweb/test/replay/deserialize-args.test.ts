/**
 * @vitest-environment jsdom
 */

import { vi } from 'vitest';
import type { CanvasArg } from '@posthog/rrweb-types';
import { deserializeArg } from '../../src/replay/canvas/deserialize-args';
import { serializeArg } from '../../src/record/observers/canvas/serialize-args';
import { polyfillWebGLGlobals } from '../utils';
polyfillWebGLGlobals();

let context: WebGLRenderingContext | WebGL2RenderingContext;
describe('deserializeArg', () => {
  beforeEach(() => {
    context = new WebGL2RenderingContext();
  });
  it('should deserialize Float32Array values', async () => {
    expect(
      await deserializeArg(
        new Map(),
        context,
      )({
        rr_type: 'Float32Array',
        args: [[-1, -1, 3, -1, -1, 3]],
      }),
    ).toEqual(new Float32Array([-1, -1, 3, -1, -1, 3]));
  });

  it('should deserialize Float64Array values', async () => {
    expect(
      await deserializeArg(
        new Map(),
        context,
      )({
        rr_type: 'Float64Array',
        args: [[-1, -1, 3, -1, -1, 3]],
      }),
    ).toEqual(new Float64Array([-1, -1, 3, -1, -1, 3]));
  });

  it('should deserialize ArrayBuffer values', async () => {
    const contents = [1, 2, 0, 4];
    expect(
      await deserializeArg(
        new Map(),
        context,
      )({
        rr_type: 'ArrayBuffer',
        base64: 'AQIABA==',
      }),
    ).toStrictEqual(new Uint8Array(contents).buffer);
  });

  it('should deserialize DataView values', async () => {
    expect(
      await deserializeArg(
        new Map(),
        context,
      )({
        rr_type: 'DataView',
        args: [
          {
            rr_type: 'ArrayBuffer',
            base64: 'AAAAAAAAAAAAAAAAAAAAAA==',
          },
          0,
          16,
        ],
      }),
    ).toStrictEqual(new DataView(new ArrayBuffer(16), 0, 16));
  });

  it.each([
    ['Float32Array', new Float32Array([-1.5, 0, 3])],
    ['Float64Array', new Float64Array([-1.5, 0, 3])],
    ['Int8Array', new Int8Array([-1, 0, 3])],
    ['Int16Array', new Int16Array([-1, 0, 3])],
    ['Int32Array', new Int32Array([-1, 0, 3])],
    ['Uint8Array', new Uint8Array([1, 0, 3])],
    ['Uint8ClampedArray', new Uint8ClampedArray([1, 0, 255])],
    ['Uint16Array', new Uint16Array([1, 0, 3])],
    ['Uint32Array', new Uint32Array([1, 0, 3])],
    ['DataView', new DataView(new Uint8Array([1, 2, 0, 4]).buffer, 1, 2)],
    // JSON writes NaN as null, which the typed array reads back as 0.
    [
      'Float32Array with NaN',
      new Float32Array([NaN, 1]),
      new Float32Array([0, 1]),
    ],
    // Object.values also records enumerable properties a page added.
    [
      'Float32Array with an added property',
      Object.assign(new Float32Array([4, 2]), { unit: '3', meta: {} }),
      new Float32Array([4, 2, 3, NaN]),
    ],
    // An added property holding nested arrays reads as NaN, without the
    // recursive number conversion that would otherwise read it as 2.
    [
      'Float32Array with an added nested-array property',
      Object.assign(new Float32Array([1]), { meta: [[[2]]] }),
      new Float32Array([1, NaN]),
    ],
    // The recorder writes the subclass name of the browser Buffer polyfill.
    [
      'Buffer polyfill',
      new (class Buffer extends Uint8Array {})([1, 2]),
      new Uint8Array([1, 2]),
    ],
  ])(
    'round-trips a recorded %s through JSON',
    async (_name, value, expected: unknown = value) => {
      const recorded = JSON.parse(
        JSON.stringify(serializeArg(value, window as never, context, {})),
      );
      expect(
        await deserializeArg(new Map(), context)(recorded),
      ).toStrictEqual(expected);
    },
  );

  it('round-trips a recorded ImageData through JSON', async () => {
    // jsdom has no ImageData, so this stands in for the browser's class. The
    // recorder writes the constructor name, so the class keeps the real name.
    class ImageData {
      constructor(
        public data: Uint8ClampedArray,
        public width: number,
        public height: number,
      ) {}
    }
    const globals = globalThis as unknown as Record<string, unknown>;
    globals.ImageData = ImageData;
    try {
      const value = new ImageData(new Uint8ClampedArray([1, 2, 3, 4]), 1, 1);
      const recorded = JSON.parse(
        JSON.stringify(serializeArg(value, window as never, context, {})),
      );
      expect(await deserializeArg(new Map(), context)(recorded)).toStrictEqual(
        value,
      );
    } finally {
      delete globals.ImageData;
    }
  });

  it('resolves a reference to a type replay never registers without adding to the registry', async () => {
    const mapSet = vi.spyOn(Map.prototype, 'set');
    try {
      const result = await deserializeArg(
        new Map(),
        context,
      )({ rr_type: 'Path2D', index: 0 });
      expect(result).toBeUndefined();
      expect(mapSet).not.toHaveBeenCalled();
    } finally {
      mapSet.mockRestore();
    }
  });

  it('does not construct a global the recorder never serializes', async () => {
    const unexpectedGlobal = vi.fn();
    (window as unknown as Record<string, unknown>).UnexpectedGlobal =
      unexpectedGlobal;
    try {
      await expect(
        deserializeArg(
          new Map(),
          context,
        )({ rr_type: 'UnexpectedGlobal', args: ['value'] }),
      ).rejects.toThrow('Unsupported canvas argument');
      expect(unexpectedGlobal).not.toHaveBeenCalled();
    } finally {
      delete (window as unknown as Record<string, unknown>).UnexpectedGlobal;
    }
  });

  it('does not pass recorded options to createImageBitmap', async () => {
    const createImageBitmapMock = vi.fn();
    (global as any).createImageBitmap = createImageBitmapMock;
    await expect(
      deserializeArg(
        new Map(),
        context,
      )({
        rr_type: 'ImageBitmap',
        args: [
          { rr_type: 'Blob', data: [], type: 'image/webp' },
          { resizeWidth: 16384, resizeHeight: 16384 },
        ],
      } as CanvasArg),
    ).rejects.toThrow('Unsupported canvas argument');
    expect(createImageBitmapMock).not.toHaveBeenCalled();
  });

  it('does not decode an ImageBitmap in the data of another ImageBitmap', async () => {
    const createImageBitmapMock = vi.fn();
    (global as any).createImageBitmap = createImageBitmapMock;
    const bitmap = { rr_type: 'ImageBitmap', args: [{ rr_type: 'Blob', data: [] }] };
    await expect(
      deserializeArg(
        new Map(),
        context,
      )({ rr_type: 'ImageBitmap', args: [bitmap] } as CanvasArg),
    ).rejects.toThrow('Unsupported canvas argument');
    expect(createImageBitmapMock).not.toHaveBeenCalled();
  });

  it.each([
    ['a typed array given a length', { rr_type: 'Float32Array', args: [4] }],
    [
      'a DataView over a value that is not an ArrayBuffer',
      { rr_type: 'DataView', args: [[0, 0, 0, 0], 0, 4] },
    ],
    [
      'a variable reference with a non-numeric index',
      { rr_type: 'WebGLShader', index: 'length' },
    ],
    [
      'descriptors nested beyond the depth limit',
      Array.from({ length: 40 }).reduce<CanvasArg>((arg) => [arg], {
        rr_type: 'Float32Array',
        args: [[1]],
      }),
    ],
  ])('rejects %s', async (_name, arg) => {
    await expect(
      deserializeArg(new Map(), context)(arg as CanvasArg),
    ).rejects.toThrow('Unsupported canvas argument');
  });

  it('should leave arrays intact', async () => {
    const array = [1, 2, 3, 4];
    expect(await deserializeArg(new Map(), context)(array)).toEqual(array);
  });

  it('should deserialize complex objects', async () => {
    const serializedArg = [
      {
        rr_type: 'DataView',
        args: [
          {
            rr_type: 'ArrayBuffer',
            base64: 'AAAAAAAAAAAAAAAAAAAAAA==',
          },
          0,
          16,
        ],
      },
      5,
      6,
    ];
    expect(
      await deserializeArg(new Map(), context)(serializedArg),
    ).toStrictEqual([new DataView(new ArrayBuffer(16), 0, 16), 5, 6]);
  });

  it('should leave null as-is', async () => {
    expect(await deserializeArg(new Map(), context)(null)).toStrictEqual(null);
  });

  it('should support HTMLImageElements', async () => {
    const image = new Image();
    image.src = 'http://example.com/image.png';
    expect(
      await deserializeArg(
        new Map(),
        context,
      )({
        rr_type: 'HTMLImageElement',
        src: 'http://example.com/image.png',
      }),
    ).toStrictEqual(image);
  });

  it('should return image from imageMap for HTMLImageElements', async () => {
    const image = new Image();
    image.src = 'http://example.com/image.png';
    const imageMap = new Map();
    imageMap.set(image.src, image);

    expect(
      await deserializeArg(
        imageMap,
        context,
      )({
        rr_type: 'HTMLImageElement',
        src: 'http://example.com/image.png',
      }),
    ).toBe(image);
  });

  it.each([
    ['ImageBitmap', (image: unknown) => ({ rr_type: 'ImageBitmap', args: [image] })],
    ['DataView', (image: unknown) => ({ rr_type: 'DataView', args: [image, 0, 0] })],
    ['ImageData', (image: unknown) => ({ rr_type: 'ImageData', args: [image, 1, 1] })],
    ['Blob', (image: unknown) => ({ rr_type: 'Blob', data: [image] })],
  ])('rejects a recorded image in the data of a %s without creating it', async (_, wrap) => {
    const imageMap = new Map();

    await expect(
      deserializeArg(
        imageMap,
        context,
      )(wrap({ rr_type: 'HTMLImageElement', src: 'http://example.com/image.png' }) as any),
    ).rejects.toThrow('Unsupported canvas argument');
    expect(imageMap.size).toBe(0);
  });

  it('should support blobs', async () => {
    const arrayBuffer = new Uint8Array([1, 2, 0, 4]).buffer;
    const expected = new Blob([arrayBuffer], { type: 'image/png' });

    const deserialized = await deserializeArg(
      new Map(),
      context,
    )({
      rr_type: 'Blob',
      data: [
        {
          rr_type: 'ArrayBuffer',
          base64: 'AQIABA==',
        },
      ],
      type: 'image/png',
    });

    // `expect(blob).toEqual(otherBlob)` doesn't really do anything yet
    // jest hasn't implemented a propper way to compare blobs
    // more info: https://github.com/facebook/jest/issues/7372
    // because JSDOM doesn't support most functions needed for comparison:
    // more info: https://github.com/jsdom/jsdom/issues/2555
    expect(deserialized).toEqual(expected);
    // thats why we test size of the blob as well
    expect(deserialized.size).toEqual(expected.size);
  });

  describe('isUnchanged', () => {
    it('should set isUnchanged:true when non of the args are changed', async () => {
      const status = {
        isUnchanged: true,
      };

      await deserializeArg(new Map(), context, status)(true);
      expect(status.isUnchanged).toBeTruthy();
    });

    it('should set isUnchanged: false when args are deserialzed', async () => {
      const status = {
        isUnchanged: true,
      };

      await deserializeArg(
        new Map(),
        context,
        status,
      )({
        rr_type: 'Float64Array',
        args: [[-1, -1, 3, -1, -1, 3]],
      });
      expect(status.isUnchanged).toBeFalsy();
    });

    it('should set isUnchanged: false when nested args are deserialzed', async () => {
      const status = {
        isUnchanged: true,
      };

      await deserializeArg(
        new Map(),
        context,
        status,
      )([
        {
          rr_type: 'Float64Array',
          args: [[-1, -1, 3, -1, -1, 3]],
        },
      ]);
      expect(status.isUnchanged).toBeFalsy();
    });
  });
});
