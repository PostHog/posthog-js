import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import initCanvasContextObserver, {
  initCanvasTransferObserver,
} from '../../src/record/observers/canvas/canvas';

class FakeCanvasElement {
  public nodeType = 1;
  public ELEMENT_NODE = 1;
  public classList = { contains: () => false };
  public __lastWebGPUConfigure?: { usage?: number };
  public __webgpuContext?: FakeGPUCanvasContext;

  closest() {
    return null;
  }

  matches() {
    return false;
  }

  getContext(contextType: string, ..._args: unknown[]) {
    if (contextType === 'webgpu') {
      if (!this.__webgpuContext) {
        this.__webgpuContext = new FakeGPUCanvasContext(this);
      }

      return this.__webgpuContext as unknown as RenderingContext;
    }

    return null;
  }

  transferControlToOffscreen() {
    return new FakeOffscreenCanvas();
  }
}

class FakeOffscreenCanvas {
  public __lastWebGPUConfigure?: { usage?: number };
}

class FakeGPUCanvasContext {
  constructor(public canvas: FakeCanvasElement | FakeOffscreenCanvas) {}

  configure(configuration: { usage?: number }) {
    this.canvas.__lastWebGPUConfigure = configuration;
  }

  getCurrentTexture() {
    return { label: 'fake-texture' };
  }
}

class FakeGPUQueue {
  submit(_commandBuffers: Iterable<unknown>) {
    // noop
  }
}

const createFakeWindow = () => ({
  HTMLCanvasElement: FakeCanvasElement,
  GPUCanvasContext: FakeGPUCanvasContext,
  GPUQueue: FakeGPUQueue,
  GPUTextureUsage: {
    COPY_SRC: 0x100,
    TEXTURE_BINDING: 0x400,
    RENDER_ATTACHMENT: 0x1000,
  },
});

describe('initCanvasContextObserver', () => {
  const originalGPUTextureUsage = (
    globalThis as typeof globalThis & {
      GPUTextureUsage?: {
        COPY_SRC: number;
        RENDER_ATTACHMENT: number;
        TEXTURE_BINDING: number;
      };
    }
  ).GPUTextureUsage;

  beforeEach(() => {
    (
      globalThis as typeof globalThis & {
        GPUTextureUsage?: {
          COPY_SRC: number;
          RENDER_ATTACHMENT: number;
          TEXTURE_BINDING: number;
        };
      }
    ).GPUTextureUsage = {
      COPY_SRC: 0x01,
      TEXTURE_BINDING: 0x04,
      RENDER_ATTACHMENT: 0x10,
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();

    (
      globalThis as typeof globalThis & {
        GPUTextureUsage?: {
          COPY_SRC: number;
          RENDER_ATTACHMENT: number;
          TEXTURE_BINDING: number;
        };
      }
    ).GPUTextureUsage = originalGPUTextureUsage;
  });

  it('adds the snapshot-safe usage flags when webgpu contexts are configured', () => {
    const win = createFakeWindow();
    const getContextSpy = vi.spyOn(FakeCanvasElement.prototype, 'getContext');

    const restore = initCanvasContextObserver(
      win as unknown as Parameters<typeof initCanvasContextObserver>[0],
      'rr-block',
      null,
      true,
    );

    const canvas = new FakeCanvasElement();
    const context = canvas.getContext('webgpu') as FakeGPUCanvasContext;
    const { GPUTextureUsage: textureUsage } = win;

    context.configure({
      usage: textureUsage.TEXTURE_BINDING,
    });

    expect(
      (canvas as FakeCanvasElement & { __context?: string }).__context,
    ).toBe('webgpu');
    expect(getContextSpy).toHaveBeenCalledWith('webgpu');
    expect(canvas.__lastWebGPUConfigure).toEqual({
      usage:
        textureUsage.TEXTURE_BINDING |
        textureUsage.COPY_SRC |
        textureUsage.RENDER_ATTACHMENT,
    });

    restore();
  });

  it('patches webgpu contexts created before the observer starts', () => {
    const win = createFakeWindow();
    const canvas = new FakeCanvasElement();
    const context = canvas.getContext('webgpu') as FakeGPUCanvasContext;
    const { GPUTextureUsage: textureUsage } = win;

    const restore = initCanvasContextObserver(
      win as unknown as Parameters<typeof initCanvasContextObserver>[0],
      'rr-block',
      null,
      true,
    );

    context.configure({
      usage: textureUsage.TEXTURE_BINDING,
    });

    expect(
      (canvas as FakeCanvasElement & { __context?: string }).__context,
    ).toBe('webgpu');
    expect(canvas.__lastWebGPUConfigure).toEqual({
      usage:
        textureUsage.TEXTURE_BINDING |
        textureUsage.COPY_SRC |
        textureUsage.RENDER_ATTACHMENT,
    });

    restore();
  });

  it('patches webgpu contexts backed by offscreen canvases', () => {
    const win = createFakeWindow();
    const canvas = new FakeOffscreenCanvas();
    const context = new FakeGPUCanvasContext(canvas);
    const { GPUTextureUsage: textureUsage } = win;

    const restore = initCanvasContextObserver(
      win as unknown as Parameters<typeof initCanvasContextObserver>[0],
      'rr-block',
      null,
      true,
    );

    context.configure({
      usage: textureUsage.TEXTURE_BINDING,
    });

    expect(canvas.__lastWebGPUConfigure).toEqual({
      usage:
        textureUsage.TEXTURE_BINDING |
        textureUsage.COPY_SRC |
        textureUsage.RENDER_ATTACHMENT,
    });

    restore();
  });

  it('warns instead of logging an error when observer setup fails', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const win = {
      get HTMLCanvasElement() {
        throw new Error('canvas is unavailable');
      },
    };

    const restore = initCanvasContextObserver(
      win as unknown as Parameters<typeof initCanvasContextObserver>[0],
      'rr-block',
      null,
      false,
    );

    expect(warn).toHaveBeenCalledWith(
      'failed to patch HTMLCanvasElement.prototype.getContext',
    );
    expect(error).not.toHaveBeenCalled();
    expect(restore).not.toThrow();
  });

  describe('initCanvasTransferObserver', () => {
    const FIREFOX_UA =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:162.0) Gecko/20100101 Firefox/162.0';
    const CHROME_UA =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

    const observe = (userAgent: string) =>
      initCanvasTransferObserver({
        HTMLCanvasElement: FakeCanvasElement,
        navigator: { userAgent },
      } as unknown as Parameters<typeof initCanvasTransferObserver>[0]);

    const contextOf = (canvas: FakeCanvasElement) =>
      (canvas as FakeCanvasElement & { __context?: string }).__context;

    it('tags them in Firefox, and stops once the observer is restored', () => {
      const restore = observe(FIREFOX_UA);

      const canvas = new FakeCanvasElement();
      const offscreen = canvas.transferControlToOffscreen();

      expect(offscreen).toBeInstanceOf(FakeOffscreenCanvas);
      expect(contextOf(canvas)).toBe('offscreen');

      restore();

      const later = new FakeCanvasElement();
      later.transferControlToOffscreen();
      expect(contextOf(later)).toBeUndefined();
    });

    it('leaves them untagged in other browsers', () => {
      const restore = observe(CHROME_UA);

      const canvas = new FakeCanvasElement();
      canvas.transferControlToOffscreen();

      expect(contextOf(canvas)).toBeUndefined();

      restore();
    });

    it('leaves a canvas untagged when the transfer throws', () => {
      vi.spyOn(
        FakeCanvasElement.prototype,
        'transferControlToOffscreen',
      ).mockImplementation(() => {
        throw new DOMException('already has a context', 'InvalidStateError');
      });
      const restore = observe(FIREFOX_UA);

      const canvas = new FakeCanvasElement();

      expect(() => canvas.transferControlToOffscreen()).toThrow(
        'already has a context',
      );
      expect(contextOf(canvas)).toBeUndefined();

      restore();
    });
  });

  it('leaves other contexts unchanged', () => {
    const contextAttributes: WebGLContextAttributes = {};
    const win = {
      HTMLCanvasElement: FakeCanvasElement,
    };
    const getContext = vi
      .spyOn(FakeCanvasElement.prototype, 'getContext')
      .mockReturnValue({} as RenderingContext);
    const restore = initCanvasContextObserver(
      win as unknown as Parameters<typeof initCanvasContextObserver>[0],
      'rr-block',
      null,
      true,
    );

    const canvas = new FakeCanvasElement();
    canvas.getContext('webgl', contextAttributes);

    expect(
      (canvas as FakeCanvasElement & { __context?: string }).__context,
    ).toBe('webgl');
    expect(contextAttributes.preserveDrawingBuffer).toBe(true);
    expect(getContext).toHaveBeenCalledWith('webgl', contextAttributes);

    restore();
  });

  it('observes getCurrentTexture and GPUQueue.submit and restores both on teardown', () => {
    const win = createFakeWindow();
    const originalGetCurrentTexture =
      FakeGPUCanvasContext.prototype.getCurrentTexture;
    const originalSubmit = FakeGPUQueue.prototype.submit;
    const onTexture = vi.fn();
    const onSubmit = vi.fn();

    const restore = initCanvasContextObserver(
      win as unknown as Parameters<typeof initCanvasContextObserver>[0],
      'rr-block',
      null,
      true,
      onTexture,
      onSubmit,
    );

    const canvas = new FakeCanvasElement();
    const context = canvas.getContext('webgpu') as FakeGPUCanvasContext;
    const queue = new FakeGPUQueue();

    const texture = context.getCurrentTexture();
    expect(texture).toEqual({ label: 'fake-texture' });
    expect(onTexture).toHaveBeenCalledTimes(1);
    expect(onTexture).toHaveBeenCalledWith(canvas);

    queue.submit([]);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    // OffscreenCanvas-backed contexts are ignored by onTexture.
    const offscreenContext = new FakeGPUCanvasContext(
      new FakeOffscreenCanvas(),
    );
    offscreenContext.getCurrentTexture();
    expect(onTexture).toHaveBeenCalledTimes(1);

    restore();

    expect(FakeGPUCanvasContext.prototype.getCurrentTexture).toBe(
      originalGetCurrentTexture,
    );
    expect(FakeGPUQueue.prototype.submit).toBe(originalSubmit);
  });

  it('does not break host WebGPU calls when observer callbacks throw', () => {
    const win = createFakeWindow();
    const restore = initCanvasContextObserver(
      win as unknown as Parameters<typeof initCanvasContextObserver>[0],
      'rr-block',
      null,
      true,
      () => {
        throw new Error('texture callback error');
      },
      () => {
        throw new Error('submit callback error');
      },
    );

    const canvas = new FakeCanvasElement();
    const context = canvas.getContext('webgpu') as FakeGPUCanvasContext;
    const queue = new FakeGPUQueue();

    expect(() => context.getCurrentTexture()).not.toThrow();
    expect(() => queue.submit([])).not.toThrow();

    restore();
  });
});
