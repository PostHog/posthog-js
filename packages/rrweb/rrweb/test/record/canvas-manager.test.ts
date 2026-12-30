import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMirror } from '@posthog/rrweb-snapshot';
import type { CanvasMaskRegion } from '@posthog/rrweb-types';
import { CanvasManager } from '../../src/record/observers/canvas/canvas-manager';
import MutationBuffer from '../../src/record/mutation';

// Exposes the context observer's restore function and WebGPU callbacks so tests
// can assert teardown and drive WebGPU capture deterministically without a GPU.
const contextObserverControl = vi.hoisted(() => ({
  reset: vi.fn(),
  onWebGPUTexture: undefined as ((canvas: HTMLCanvasElement) => void) | undefined,
}));

vi.mock('../../src/record/observers/canvas/canvas', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../src/record/observers/canvas/canvas')
  >()),
  default: (
    _win: unknown,
    _blockClass: unknown,
    _blockSelector: unknown,
    _setPreserveDrawingBufferToTrue: unknown,
    onWebGPUTexture?: (canvas: HTMLCanvasElement) => void,
  ) => {
    contextObserverControl.onWebGPUTexture = onWebGPUTexture;
    return contextObserverControl.reset;
  },
}));

vi.mock('../../src/record/observers/canvas/2d', () => ({
  default: () => () => {},
}));

vi.mock('../../src/record/observers/canvas/webgl', () => ({
  default: () => () => {},
}));

// Controls the mocked inline worker so individual tests can simulate a worker that fails to
// load — either by throwing at construction (synchronous importScripts failure) or by firing an
// error event (asynchronous blob-script load failure under a strict CSP).
const workerControl = vi.hoisted(() => ({
  throwOnConstruct: false,
  instances: [] as Array<{
    onmessage: ((e: MessageEvent) => void) | null;
    onerror: ((e: ErrorEvent) => void) | null;
    postMessage: (...args: unknown[]) => void;
    terminate: () => void;
  }>,
}));

vi.mock(
  '../../src/record/workers/image-bitmap-data-url-worker?worker&inline',
  () => ({
    default: class {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        if (workerControl.throwOnConstruct) {
          throw new DOMException(
            "Failed to execute 'importScripts' on 'WorkerGlobalScope'",
            'NetworkError',
          );
        }
        workerControl.instances.push(this);
      }
    },
  }),
);

describe('CanvasManager FPS observer', () => {
  let rafCallbacks: Map<number, FrameRequestCallback>;
  let nextRafId: number;

  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    rafCallbacks = new Map();
    nextRafId = 1;
    workerControl.throwOnConstruct = false;
    workerControl.instances = [];
    contextObserverControl.reset.mockClear();
    contextObserverControl.onWebGPUTexture = undefined;
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((cb: FrameRequestCallback) => {
        const id = nextRafId++;
        rafCallbacks.set(id, cb);
        return id;
      }),
    );

    vi.stubGlobal(
      'cancelAnimationFrame',
      vi.fn((id: number) => {
        rafCallbacks.delete(id);
      }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createCanvasManager(win: any, mutationCb?: any) {
    return new CanvasManager({
      recordCanvas: true,
      mutationCb: mutationCb || vi.fn(),
      win,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror: createMirror(),
      sampling: 4,
      dataURLOptions: {},
    });
  }

  function flushRaf(timestamp: number) {
    const callbacks = Array.from(rafCallbacks.entries());
    rafCallbacks.clear();
    callbacks.forEach(([, cb]) => cb(timestamp));
  }

  it('should not start the rAF loop when OffscreenCanvas is unavailable', () => {
    const win = { document: { querySelectorAll: vi.fn(() => []) } };

    createCanvasManager(win);

    expect(rafCallbacks.size).toBe(0);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('OffscreenCanvas'),
    );
  });

  it('should start the rAF loop when OffscreenCanvas is available', () => {
    const win = {
      document: { querySelectorAll: vi.fn(() => []) },
      OffscreenCanvas: class {},
    };

    createCanvasManager(win);

    expect(rafCallbacks.size).toBeGreaterThan(0);
  });

  it('should not throw and should not start the rAF loop when the worker fails to construct', () => {
    workerControl.throwOnConstruct = true;
    const win = {
      document: { querySelectorAll: vi.fn(() => []) },
      OffscreenCanvas: class {},
    };

    // A CSP-blocked blob worker throws NetworkError on construction; this must not escape.
    expect(() => createCanvasManager(win)).not.toThrow();
    expect(rafCallbacks.size).toBe(0);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('encode worker did not start'),
      expect.anything(),
    );
  });

  it('should restore the canvas context patch when the worker fails to construct', () => {
    workerControl.throwOnConstruct = true;
    const win = {
      document: { querySelectorAll: vi.fn(() => []) },
      OffscreenCanvas: class {},
    };

    createCanvasManager(win);

    expect(contextObserverControl.reset).toHaveBeenCalledTimes(1);
  });

  it('should keep tagging worker canvases in Firefox when the worker fails to construct', () => {
    // full snapshots still read canvases, so the tag must outlive frame capture
    workerControl.throwOnConstruct = true;
    class FakeCanvas {
      transferControlToOffscreen() {
        return {};
      }
    }
    const win = {
      document: { querySelectorAll: vi.fn(() => []) },
      OffscreenCanvas: class {},
      HTMLCanvasElement: FakeCanvas,
      navigator: {
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:162.0) Gecko/20100101 Firefox/162.0',
      },
    };

    const manager = createCanvasManager(win);
    const canvas = new FakeCanvas() as FakeCanvas & { __context?: string };
    canvas.transferControlToOffscreen();
    expect(canvas.__context).toBe('offscreen');

    manager.reset();
    const later = new FakeCanvas() as FakeCanvas & { __context?: string };
    later.transferControlToOffscreen();
    expect(later.__context).toBeUndefined();
  });

  it('should stop the rAF loop when the worker fires an error event', () => {
    const win = {
      document: { querySelectorAll: vi.fn(() => []) },
      OffscreenCanvas: class {},
    };

    createCanvasManager(win);
    expect(rafCallbacks.size).toBeGreaterThan(0);

    const worker = workerControl.instances[0];
    expect(worker).toBeDefined();
    expect(worker.onerror).toBeTypeOf('function');

    // Simulate the asynchronous blob-script load failure.
    worker.onerror!({ message: 'NetworkError' } as ErrorEvent);

    expect(worker.terminate).toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('encode worker failed'),
      expect.anything(),
    );
    // The capture loop must not schedule any further frames.
    flushRaf(1000);
    expect(rafCallbacks.size).toBe(0);
  });

  it('should terminate the worker on normal teardown, exactly once', () => {
    const win = {
      document: { querySelectorAll: vi.fn(() => []) },
      OffscreenCanvas: class {},
    };

    const manager = createCanvasManager(win);
    manager.acquire();
    const worker = workerControl.instances[0];
    expect(worker).toBeDefined();

    manager.reset();
    // A second reset must not double-terminate (teardown is latched).
    manager.reset();

    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(rafCallbacks.size).toBe(0);
  });

  it('should recover from createImageBitmap errors', async () => {
    const fakeCanvas = {
      width: 300,
      height: 150,
      clientWidth: 300,
      clientHeight: 150,
    } as unknown as HTMLCanvasElement;

    const mirror = createMirror();
    // @ts-expect-error -- using internal method to set up mirror state
    mirror.add(fakeCanvas, { id: 42 });

    const mutationCb = vi.fn();
    const win = {
      document: {
        querySelectorAll: vi.fn((selector: string) => {
          if (selector === 'canvas') return [fakeCanvas];
          return [];
        }),
      },
      OffscreenCanvas: class {},
      HTMLCanvasElement: { prototype: { getContext: vi.fn() } },
    };

    new CanvasManager({
      recordCanvas: true,
      mutationCb,
      win,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror,
      sampling: 4,
      dataURLOptions: {},
    });

    // First call: createImageBitmap throws
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockRejectedValueOnce(new Error('GPU context lost')),
    );

    // Trigger rAF with enough time elapsed for a snapshot
    flushRaf(1000);

    // Let the rejected promise settle
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Second call: createImageBitmap succeeds — canvas should NOT be stuck
    const fakeBitmap = { close: vi.fn() } as unknown as ImageBitmap;
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(fakeBitmap));

    flushRaf(2000);

    // Let the promise settle
    await new Promise((resolve) => setTimeout(resolve, 10));

    // The canvas should have been attempted again (not permanently stuck)
    expect(vi.mocked(createImageBitmap)).toHaveBeenCalled();
  });

  it('should warn once when snapshotting a canvas fails every frame', async () => {
    const fakeCanvas = {
      width: 300,
      height: 150,
      clientWidth: 300,
      clientHeight: 150,
      getContext: vi.fn(),
    } as unknown as HTMLCanvasElement;

    const mirror = createMirror();
    // @ts-expect-error -- using internal method to set up mirror state
    mirror.add(fakeCanvas, { id: 77 });

    const win = {
      document: {
        querySelectorAll: vi.fn((selector: string) =>
          selector === 'canvas' ? [fakeCanvas] : [],
        ),
      },
      OffscreenCanvas: class {},
      HTMLCanvasElement: { prototype: { getContext: vi.fn() } },
    };

    new CanvasManager({
      recordCanvas: true,
      mutationCb: vi.fn(),
      win,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror,
      sampling: 4,
      dataURLOptions: {},
    });

    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockRejectedValue(new Error('GPU context lost')),
    );

    flushRaf(1000);
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('snapshot failed'),
      expect.objectContaining({ message: 'GPU context lost' }),
    );

    flushRaf(2000);
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(warn).toHaveBeenCalledTimes(1);
    expect(workerControl.instances[0].postMessage).not.toHaveBeenCalled();
  });

  it('should skip WebGL canvases while the GL context is lost', async () => {
    const isContextLost = vi.fn().mockReturnValue(true);
    const getContextAttributes = vi.fn();
    const fakeContext = {
      isContextLost,
      getContextAttributes,
    } as unknown as WebGLRenderingContext;

    const fakeCanvas = {
      width: 300,
      height: 150,
      clientWidth: 300,
      clientHeight: 150,
      __context: 'webgl',
      getContext: vi.fn().mockReturnValue(fakeContext),
    } as unknown as HTMLCanvasElement;

    const mirror = createMirror();
    // @ts-expect-error -- using internal method to set up mirror state
    mirror.add(fakeCanvas, { id: 99 });

    const win = {
      document: {
        querySelectorAll: vi.fn((selector: string) => {
          if (selector === 'canvas') return [fakeCanvas];
          return [];
        }),
      },
      OffscreenCanvas: class {},
      HTMLCanvasElement: { prototype: { getContext: vi.fn() } },
    };

    new CanvasManager({
      recordCanvas: true,
      mutationCb: vi.fn(),
      win,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror,
      sampling: 4,
      dataURLOptions: {},
    });

    const createImageBitmapMock = vi.fn();
    vi.stubGlobal('createImageBitmap', createImageBitmapMock);

    // Tick the snapshot loop while the context is lost.
    flushRaf(1000);
    await new Promise((resolve) => setTimeout(resolve, 10));

    // While the context is lost we must not call createImageBitmap, otherwise
    // we capture a transparent bitmap and poison lastFingerprintMap.
    expect(isContextLost).toHaveBeenCalled();
    expect(createImageBitmapMock).not.toHaveBeenCalled();
    // The preserveDrawingBuffer attribute branch must not run either —
    // calling getContextAttributes on a lost context is wasted work.
    expect(getContextAttributes).not.toHaveBeenCalled();

    // Once the GL context is restored, the next tick should snapshot normally.
    isContextLost.mockReturnValue(false);
    getContextAttributes.mockReturnValue({ preserveDrawingBuffer: true });
    const fakeBitmap = { close: vi.fn() } as unknown as ImageBitmap;
    createImageBitmapMock.mockResolvedValue(fakeBitmap);

    flushRaf(2000);
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(createImageBitmapMock).toHaveBeenCalledTimes(1);
  });

  it('should drop a frame the mask provider cannot compute, then resume', async () => {
    const fakeCanvas = {
      width: 300,
      height: 150,
      clientWidth: 300,
      clientHeight: 150,
      getContext: vi.fn(),
    } as unknown as HTMLCanvasElement;

    const mirror = createMirror();
    // @ts-expect-error -- using internal method to set up mirror state
    mirror.add(fakeCanvas, { id: 101 });

    const win = {
      document: {
        querySelectorAll: vi.fn((selector: string) =>
          selector === 'canvas' ? [fakeCanvas] : [],
        ),
      },
      OffscreenCanvas: class {},
      HTMLCanvasElement: { prototype: { getContext: vi.fn() } },
    };

    let regions: CanvasMaskRegion[] | null = null;
    new CanvasManager({
      recordCanvas: true,
      mutationCb: vi.fn(),
      win,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror,
      sampling: 4,
      dataURLOptions: {},
      canvasMasking: { regionsFn: () => regions },
    });

    const createImageBitmapMock = vi.fn();
    vi.stubGlobal('createImageBitmap', createImageBitmapMock);

    flushRaf(1000);
    await new Promise((resolve) => setTimeout(resolve, 10));

    // an unmaskable frame is dropped before the bitmap is even created, so no
    // unmasked pixels can reach the encode worker
    expect(createImageBitmapMock).not.toHaveBeenCalled();
    expect(workerControl.instances[0].postMessage).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('mask provider'),
    );

    regions = [];
    const fakeBitmap = { close: vi.fn() } as unknown as ImageBitmap;
    createImageBitmapMock.mockResolvedValue(fakeBitmap);

    flushRaf(2000);
    await new Promise((resolve) => setTimeout(resolve, 10));

    // the dropped frame must not leave the canvas latched as in-progress
    expect(createImageBitmapMock).toHaveBeenCalledTimes(1);
    expect(workerControl.instances[0].postMessage).toHaveBeenCalledTimes(1);
  });

  it('posts a frame-dedup reset to the worker on a full snapshot', () => {
    const win = {
      document: { querySelectorAll: vi.fn(() => []) },
      OffscreenCanvas: class {},
    };

    const manager = createCanvasManager(win);
    manager.onFullSnapshot();

    expect(workerControl.instances[0].postMessage).toHaveBeenCalledWith({
      resetFrameDedup: true,
    });
  });

  it('onFullSnapshot is a no-op without an FPS worker', () => {
    const win = { document: { querySelectorAll: vi.fn(() => []) } };

    const manager = createCanvasManager(win);

    expect(workerControl.instances).toHaveLength(0);
    expect(() => manager.onFullSnapshot()).not.toThrow();
  });

  it('stops posting dedup resets after teardown', () => {
    const win = {
      document: { querySelectorAll: vi.fn(() => []) },
      OffscreenCanvas: class {},
    };

    const manager = createCanvasManager(win);
    manager.acquire();
    manager.reset();

    manager.onFullSnapshot();

    // the worker is terminated; a post-teardown snapshot must not message it
    expect(workerControl.instances[0].postMessage).not.toHaveBeenCalled();
  });

  it('should not snapshot a canvas the mirror does not know yet', async () => {
    const fakeCanvas = {
      width: 300,
      height: 150,
      clientWidth: 300,
      clientHeight: 150,
      getContext: vi.fn(),
    } as unknown as HTMLCanvasElement;

    const mirror = createMirror();

    const win = {
      document: {
        querySelectorAll: vi.fn((selector: string) =>
          selector === 'canvas' ? [fakeCanvas] : [],
        ),
      },
      OffscreenCanvas: class {},
      HTMLCanvasElement: { prototype: { getContext: vi.fn() } },
    };

    new CanvasManager({
      recordCanvas: true,
      mutationCb: vi.fn(),
      win,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror,
      sampling: 4,
      dataURLOptions: {},
    });

    const fakeBitmap = { close: vi.fn() } as unknown as ImageBitmap;
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(fakeBitmap));

    flushRaf(1000);
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(vi.mocked(createImageBitmap)).not.toHaveBeenCalled();
    expect(workerControl.instances[0].postMessage).not.toHaveBeenCalled();

    // @ts-expect-error -- using internal method to set up mirror state
    mirror.add(fakeCanvas, { id: 42 });
    flushRaf(2000);
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(workerControl.instances[0].postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 42, bitmap: fakeBitmap }),
      [fakeBitmap],
    );
  });

  it('should not read a canvas a worker renders to, and keep reading the others', async () => {
    const makeCanvas = (extra: object = {}) =>
      ({
        width: 300,
        height: 150,
        clientWidth: 300,
        clientHeight: 150,
        getContext: vi.fn(),
        ...extra,
      }) as unknown as HTMLCanvasElement;
    const offscreenCanvas = makeCanvas({ __context: 'offscreen' });
    const plainCanvas = makeCanvas();

    const mirror = createMirror();
    // @ts-expect-error -- using internal method to set up mirror state
    mirror.add(offscreenCanvas, { id: 1 });
    // @ts-expect-error -- using internal method to set up mirror state
    mirror.add(plainCanvas, { id: 2 });

    const win = {
      document: {
        querySelectorAll: vi.fn((selector: string) =>
          selector === 'canvas' ? [offscreenCanvas, plainCanvas] : [],
        ),
      },
      OffscreenCanvas: class {},
      HTMLCanvasElement: { prototype: { getContext: vi.fn() } },
    };

    new CanvasManager({
      recordCanvas: true,
      mutationCb: vi.fn(),
      win,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror,
      sampling: 4,
      dataURLOptions: {},
    });

    const fakeBitmap = { close: vi.fn() } as unknown as ImageBitmap;
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(fakeBitmap));

    flushRaf(1000);
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(vi.mocked(createImageBitmap)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createImageBitmap)).toHaveBeenCalledWith(
      plainCanvas,
      expect.anything(),
    );
    expect(workerControl.instances[0].postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 2 }),
      [fakeBitmap],
    );
  });

  it('should keep the rAF loop alive when getCanvas throws', async () => {
    const fakeCanvas = {
      width: 300,
      height: 150,
      clientWidth: 300,
      clientHeight: 150,
    } as unknown as HTMLCanvasElement;

    const mirror = createMirror();
    // @ts-expect-error -- using internal method to set up mirror state
    mirror.add(fakeCanvas, { id: 7 });

    let throwOnNextCall = true;
    const win = {
      document: {
        querySelectorAll: vi.fn((selector: string) => {
          if (throwOnNextCall) {
            throwOnNextCall = false;
            throw new Error('shadow root traversal blew up');
          }
          if (selector === 'canvas') return [fakeCanvas];
          return [];
        }),
      },
      OffscreenCanvas: class {},
      HTMLCanvasElement: { prototype: { getContext: vi.fn() } },
    };

    new CanvasManager({
      recordCanvas: true,
      mutationCb: vi.fn(),
      win,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror,
      sampling: 4,
      dataURLOptions: {},
    });

    const fakeBitmap = { close: vi.fn() } as unknown as ImageBitmap;
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue(fakeBitmap),
    );

    // First tick — querySelectorAll throws. The loop must survive.
    flushRaf(1000);
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Second tick — querySelectorAll behaves and returns the canvas.
    flushRaf(2000);
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(vi.mocked(createImageBitmap)).toHaveBeenCalled();
  });
});

// A single root tearing down must not stop canvas recording for the whole page.
describe('CanvasManager reference-counted teardown', () => {
  const makeManager = (): {
    manager: CanvasManager;
    resetObservers: ReturnType<typeof vi.fn>;
  } => {
    const manager = new CanvasManager({
      recordCanvas: false, // skip real observer setup; we inject a spy below
      mutationCb: vi.fn(),
      win: {} as never,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror: {} as never,
      dataURLOptions: {},
    });
    const resetObservers = vi.fn();
    (manager as unknown as { resetObservers: () => void }).resetObservers =
      resetObservers;
    return { manager, resetObservers };
  };

  it.each([
    ['one acquire, one reset', (m: CanvasManager) => m.reset()],
    [
      'extra resets are clamped',
      (m: CanvasManager) => {
        m.reset();
        m.reset();
        m.reset();
      },
    ],
  ])('tears down exactly once: %s', (_label, releaseAll) => {
    const { manager, resetObservers } = makeManager();
    manager.acquire();

    releaseAll(manager);

    expect(resetObservers).toHaveBeenCalledTimes(1);
  });

  it('does not tear down while other consumers are still attached', () => {
    const { manager, resetObservers } = makeManager();
    manager.acquire(); // main document
    manager.acquire(); // e.g. an iframe / shadow root

    manager.reset(); // secondary root torn down

    expect(resetObservers).not.toHaveBeenCalled();

    manager.reset(); // last consumer (main document) released

    expect(resetObservers).toHaveBeenCalledTimes(1);
  });
});

describe('MutationBuffer canvas reference balance', () => {
  const makeBuffer = (): {
    buffer: MutationBuffer;
    canvasManager: {
      acquire: ReturnType<typeof vi.fn>;
      reset: ReturnType<typeof vi.fn>;
    };
    shadowDomManager: { reset: ReturnType<typeof vi.fn> };
  } => {
    const canvasManager = { acquire: vi.fn(), reset: vi.fn() };
    const shadowDomManager = { reset: vi.fn() };
    const buffer = new MutationBuffer();
    buffer.init({ canvasManager, shadowDomManager } as never);
    return { buffer, canvasManager, shadowDomManager };
  };

  it('acquires the canvas manager exactly once on init', () => {
    const { canvasManager } = makeBuffer();

    expect(canvasManager.acquire).toHaveBeenCalledTimes(1);
  });

  it('releases the canvas manager only once even if reset runs multiple times', () => {
    const { buffer, canvasManager } = makeBuffer();

    buffer.reset();
    buffer.reset();

    expect(canvasManager.reset).toHaveBeenCalledTimes(1);
  });

  it('releaseCanvasManager is idempotent with reset', () => {
    const { buffer, canvasManager } = makeBuffer();

    buffer.releaseCanvasManager();
    buffer.reset();

    expect(canvasManager.reset).toHaveBeenCalledTimes(1);
  });
});

describe('CanvasManager WebGPU capture guards', () => {
  beforeEach(() => {
    workerControl.throwOnConstruct = false;
    workerControl.instances = [];
    contextObserverControl.reset.mockClear();
    contextObserverControl.onWebGPUTexture = undefined;
    vi.stubGlobal('Node', { ELEMENT_NODE: 1, DOCUMENT_FRAGMENT_NODE: 11 });
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ close: vi.fn() })),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const makeWebGPUCanvas = (ownerDocument: unknown) =>
    ({
      nodeType: 1,
      ELEMENT_NODE: 1,
      width: 32,
      height: 32,
      clientWidth: 32,
      clientHeight: 32,
      isConnected: true,
      ownerDocument,
      parentNode: null,
      classList: { contains: () => false },
      closest: () => null,
      matches: () => false,
    }) as unknown as HTMLCanvasElement;

  const flushMicrotasks = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  it('skips WebGPU canvases mounted in a different document (e.g. a blocked iframe)', async () => {
    const mainDoc = { hidden: false, querySelectorAll: vi.fn(() => []) };
    const iframeDoc = { hidden: false, querySelectorAll: vi.fn(() => []) };
    const win = {
      document: mainDoc,
      OffscreenCanvas: class {},
    };
    const mirror = createMirror();
    const iframeCanvas = makeWebGPUCanvas(iframeDoc);
    mirror.add(iframeCanvas, { id: 42, type: 2, tagName: 'canvas', attributes: {}, childNodes: [] });

    new CanvasManager({
      recordCanvas: true,
      mutationCb: vi.fn(),
      win: win as never,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror,
      sampling: 10,
      dataURLOptions: {},
    });

    contextObserverControl.onWebGPUTexture!(iframeCanvas);
    await flushMicrotasks();

    expect(createImageBitmap).not.toHaveBeenCalled();
    expect(workerControl.instances[0].postMessage).not.toHaveBeenCalled();
  });

  it('coalesces texture reads until after animation callbacks and disconnects on teardown', async () => {
    const doc = { hidden: false, documentElement: {}, querySelectorAll: vi.fn(() => []) };
    let deliver!: () => void;
    const observe = vi.fn();
    const disconnect = vi.fn();
    const win = {
      ResizeObserver: class {
        constructor(callback: () => void) {
          deliver = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
      document: doc,
      OffscreenCanvas: class {},
    };
    const mirror = createMirror();
    const canvas = makeWebGPUCanvas(doc);
    mirror.add(canvas, { id: 7, type: 2, tagName: 'canvas', attributes: {}, childNodes: [] });

    const manager = new CanvasManager({
      recordCanvas: true,
      mutationCb: vi.fn(),
      win: win as never,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror,
      sampling: 10,
      dataURLOptions: {},
    });

    contextObserverControl.onWebGPUTexture!(canvas);
    contextObserverControl.onWebGPUTexture!(canvas);
    expect(observe).toHaveBeenCalledTimes(1);
    expect(observe).toHaveBeenCalledWith(doc.documentElement);
    await flushMicrotasks();
    expect(createImageBitmap).not.toHaveBeenCalled();

    deliver();
    await flushMicrotasks();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(createImageBitmap).toHaveBeenCalledTimes(1);
    expect(workerControl.instances[0].postMessage).toHaveBeenCalledTimes(1);

    const second = makeWebGPUCanvas(doc);
    mirror.add(second, { id: 8, type: 2, tagName: 'canvas', attributes: {}, childNodes: [] });
    contextObserverControl.onWebGPUTexture!(second);
    expect(observe).toHaveBeenCalledTimes(2);

    // No submit follows. Removing the canvas before paint must drop this
    // acquisition, even if the same element is reattached in a later frame.
    let connected = false;
    Object.defineProperty(second, 'isConnected', { get: () => connected });
    deliver();
    expect(disconnect).toHaveBeenCalledTimes(2);
    connected = true;
    deliver();
    expect(createImageBitmap).toHaveBeenCalledTimes(1);

    contextObserverControl.onWebGPUTexture!(second);
    expect(observe).toHaveBeenCalledTimes(3);
    disconnect.mockClear();
    manager.reset();
    expect(disconnect).toHaveBeenCalledTimes(1);
    deliver();
    expect(createImageBitmap).toHaveBeenCalledTimes(1);
  });

  it('pauses WebGPU capture while the document is hidden and resumes when visible', async () => {
    const doc = { hidden: true, querySelectorAll: vi.fn(() => []) };
    const win = {
      document: doc,
      OffscreenCanvas: class {},
    };
    const mirror = createMirror();
    const canvas = makeWebGPUCanvas(doc);
    mirror.add(canvas, { id: 9, type: 2, tagName: 'canvas', attributes: {}, childNodes: [] });

    new CanvasManager({
      recordCanvas: true,
      mutationCb: vi.fn(),
      win: win as never,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror,
      sampling: 1,
      dataURLOptions: {},
    });

    contextObserverControl.onWebGPUTexture!(canvas);
    await flushMicrotasks();
    expect(createImageBitmap).not.toHaveBeenCalled();

    // Becoming visible immediately captures the next frame without waiting on a throttle window.
    doc.hidden = false;
    contextObserverControl.onWebGPUTexture!(canvas);
    await flushMicrotasks();
    expect(createImageBitmap).toHaveBeenCalledTimes(1);
  });

  it('invalidates pending reads and throttles re-checks when a WebGPU canvas is blocked during acquisition', async () => {
    const doc = {
      hidden: false,
      documentElement: {},
      querySelectorAll: vi.fn(() => []),
    };
    let deliver!: () => void;
    const observe = vi.fn();
    const disconnect = vi.fn();
    const win = {
      ResizeObserver: class {
        constructor(callback: () => void) {
          deliver = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
      document: doc,
      OffscreenCanvas: class {},
    };
    const mirror = createMirror();
    let blocked = false;
    const canvas = makeWebGPUCanvas(doc);
    (canvas as unknown as { classList: { contains: () => boolean } }).classList =
      { contains: () => blocked };
    mirror.add(canvas, {
      id: 11,
      type: 2,
      tagName: 'canvas',
      attributes: {},
      childNodes: [],
    });

    new CanvasManager({
      recordCanvas: true,
      mutationCb: vi.fn(),
      win: win as never,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror,
      sampling: 1,
      dataURLOptions: {},
    });

    // Queue a pending frame, then block and acquire a private frame, then unblock before paint.
    contextObserverControl.onWebGPUTexture!(canvas);
    expect(observe).toHaveBeenCalledTimes(1);

    blocked = true;
    contextObserverControl.onWebGPUTexture!(canvas);
    expect(disconnect).toHaveBeenCalledTimes(1);

    // Subsequent blocked frames within the FPS window must not re-observe or re-check.
    contextObserverControl.onWebGPUTexture!(canvas);
    expect(observe).toHaveBeenCalledTimes(1);

    blocked = false;
    deliver();
    await flushMicrotasks();
    expect(createImageBitmap).not.toHaveBeenCalled();
  });

  it('flushes via microtask instead of observing documentElement when drawing inside ResizeObserver', async () => {
    const doc = {
      hidden: false,
      documentElement: {},
      querySelectorAll: vi.fn(() => []),
    };
    const callbacks: ResizeObserverCallback[] = [];
    const observe = vi.fn();
    const disconnect = vi.fn();
    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb);
      }
      observe = observe;
      disconnect = disconnect;
    }
    const win = {
      ResizeObserver: FakeResizeObserver,
      document: doc,
      OffscreenCanvas: class {},
    };
    const mirror = createMirror();
    const canvas = makeWebGPUCanvas(doc);
    mirror.add(canvas, {
      id: 12,
      type: 2,
      tagName: 'canvas',
      attributes: {},
      childNodes: [],
    });

    const manager = new CanvasManager({
      recordCanvas: true,
      mutationCb: vi.fn(),
      win: win as never,
      blockClass: 'rr-block',
      blockSelector: null,
      mirror,
      sampling: 10,
      dataURLOptions: {},
    });

    // App creates a ResizeObserver that draws on the WebGPU canvas inside its callback.
    const appObserver = new win.ResizeObserver(() => {
      contextObserverControl.onWebGPUTexture!(canvas);
    });
    expect(appObserver).toBeInstanceOf(FakeResizeObserver);

    // Deliver the app's ResizeObserver callback.
    callbacks[0]([], appObserver as unknown as ResizeObserver);
    expect(observe).not.toHaveBeenCalled();

    await flushMicrotasks();
    expect(createImageBitmap).toHaveBeenCalledTimes(1);
    expect(workerControl.instances[0].postMessage).toHaveBeenCalledTimes(1);

    manager.reset();
    expect(win.ResizeObserver).toBe(FakeResizeObserver);
  });
});
