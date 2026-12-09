/**
 * @vitest-environment jsdom
 */
import { vi } from 'vitest';
import { polyfillWebGLGlobals } from '../utils';
polyfillWebGLGlobals();

import canvasMutation from '../../src/replay/canvas';
import webglMutation from '../../src/replay/canvas/webgl';
import { CanvasContext } from '@posthog/rrweb-types';
import { variableListFor } from '../../src/replay/canvas/deserialize-args';

let canvas: HTMLCanvasElement;
describe('webglMutation', () => {
  beforeEach(() => {
    canvas = document.createElement('canvas');
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should create webgl variables', async () => {
    const createShaderMock = vi.fn().mockImplementation(() => {
      return new WebGLShader();
    });
    // Replay calls only members of the context's prototype, as on a real context.
    const context = Object.create({
      createShader: createShaderMock,
    }) as WebGLRenderingContext;
    vi.spyOn(canvas, 'getContext').mockImplementation(() => {
      return context;
    });

    expect(variableListFor(context, 'WebGLShader')).toHaveLength(0);

    await webglMutation({
      mutation: {
        property: 'createShader',
        args: [35633],
      },
      type: CanvasContext.WebGL,
      target: canvas,
      imageMap: new Map(),
      errorHandler: () => {},
    });

    expect(createShaderMock).toHaveBeenCalledWith(35633);
    expect(variableListFor(context, 'WebGLShader')).toHaveLength(1);
  });

  describe('a mutation that names a member inherited from Object', () => {
    class FakeWebGLContext {
      createShader() {
        return new WebGLShader();
      }
    }
    let context: FakeWebGLContext;
    beforeEach(() => {
      context = new FakeWebGLContext();
      vi.spyOn(canvas, 'getContext').mockImplementation(
        () => context as unknown as WebGLRenderingContext,
      );
    });

    it('is not called as a method', async () => {
      const errorHandler = vi.fn();
      await webglMutation({
        mutation: { property: 'hasOwnProperty', args: ['createShader'] },
        type: CanvasContext.WebGL,
        target: canvas,
        imageMap: new Map(),
        errorHandler,
      });
      expect(errorHandler).toHaveBeenCalledTimes(1);
    });

    it('is not assigned as a setter', async () => {
      await webglMutation({
        mutation: { property: '__proto__', args: [{}], setter: true },
        type: CanvasContext.WebGL,
        target: canvas,
        imageMap: new Map(),
        errorHandler: () => {},
      });
      expect(Object.getPrototypeOf(context)).toBe(FakeWebGLContext.prototype);
    });
  });

  describe('a mutation that names a member an integration added to the context', () => {
    class FakeWebGLContext {}

    it('is neither called nor overwritten', async () => {
      const context = new FakeWebGLContext() as FakeWebGLContext & {
        helper: ReturnType<typeof vi.fn>;
        label: string;
      };
      context.helper = vi.fn();
      context.label = 'viewer';
      vi.spyOn(canvas, 'getContext').mockImplementation(
        () => context as unknown as WebGLRenderingContext,
      );
      const errorHandler = vi.fn();
      const replay = (mutation: Parameters<typeof webglMutation>[0]['mutation']) =>
        webglMutation({
          mutation,
          type: CanvasContext.WebGL,
          target: canvas,
          imageMap: new Map(),
          errorHandler,
        });

      await replay({ property: 'helper', args: [] });
      await replay({ property: 'label', args: ['recorded'], setter: true });

      expect(context.helper).not.toHaveBeenCalled();
      expect(context.label).toBe('viewer');
      expect(errorHandler).toHaveBeenCalledTimes(1);
    });
  });

  describe('a mutation that names a member an integration added to the context prototype', () => {
    it('is neither called nor assigned', async () => {
      const helper = vi.fn();
      const setViewerState = vi.fn();
      class FakeWebGLContext {
        helper(...args: unknown[]) {
          helper(...args);
        }
        set viewerState(value: unknown) {
          setViewerState(value);
        }
      }
      const context = new FakeWebGLContext();
      vi.spyOn(canvas, 'getContext').mockImplementation(
        () => context as unknown as WebGLRenderingContext,
      );
      const errorHandler = vi.fn();
      const replay = (mutation: Parameters<typeof webglMutation>[0]['mutation']) =>
        webglMutation({
          mutation,
          type: CanvasContext.WebGL,
          target: canvas,
          imageMap: new Map(),
          errorHandler,
        });

      await replay({ property: 'helper', args: [] });
      await replay({ property: 'viewerState', args: ['recorded'], setter: true });

      expect(helper).not.toHaveBeenCalled();
      expect(setViewerState).not.toHaveBeenCalled();
      expect(errorHandler).toHaveBeenCalledTimes(1);
    });
  });

  // A recording that starts after the page created its WebGL objects refers to
  // objects replay never saw. The command still runs with null, as before.
  it('reports a reference to a WebGL object that replay never created', async () => {
    class FakeWebGLContext {
      useProgram() {}
    }
    const context = new FakeWebGLContext();
    const useProgram = vi.spyOn(FakeWebGLContext.prototype, 'useProgram');
    vi.spyOn(canvas, 'getContext').mockImplementation(
      () => context as unknown as WebGLRenderingContext,
    );
    const errorHandler = vi.fn();
    const replayFrame = () =>
      webglMutation({
        mutation: {
          property: 'useProgram',
          args: [{ rr_type: 'WebGLProgram', index: 0 }],
        },
        type: CanvasContext.WebGL,
        target: canvas,
        imageMap: new Map(),
        errorHandler,
      });

    await replayFrame();
    await replayFrame();

    expect(useProgram).toHaveBeenNthCalledWith(2, undefined);
    expect(errorHandler).toHaveBeenCalledTimes(1);
  });

  it('names the missing WebGL object when the call then throws', async () => {
    class FakeWebGLContext {
      attachShader(_program: unknown, shader: unknown) {
        if (!shader) throw new TypeError('parameter 2 is not a WebGLShader');
      }
    }
    vi.spyOn(canvas, 'getContext').mockImplementation(
      () => new FakeWebGLContext() as unknown as WebGLRenderingContext,
    );
    const errorHandler = vi.fn();

    await webglMutation({
      mutation: {
        property: 'attachShader',
        args: [null, { rr_type: 'WebGLShader', index: 0 }],
      },
      type: CanvasContext.WebGL,
      target: canvas,
      imageMap: new Map(),
      errorHandler,
    });

    expect(errorHandler).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        message: 'Missing WebGL object reference: WebGLShader',
      }),
    );
  });

  it('names a missing WebGL object type once for a command that repeats it', async () => {
    class FakeWebGLContext {
      attachShader() {}
    }
    vi.spyOn(canvas, 'getContext').mockImplementation(
      () => new FakeWebGLContext() as unknown as WebGLRenderingContext,
    );
    const errorHandler = vi.fn();

    await webglMutation({
      mutation: {
        property: 'attachShader',
        args: [
          { rr_type: 'WebGLShader', index: 0 },
          { rr_type: 'WebGLShader', index: 1 },
        ],
      },
      type: CanvasContext.WebGL,
      target: canvas,
      imageMap: new Map(),
      errorHandler,
    });

    expect(errorHandler).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        message: 'Missing WebGL object reference: WebGLShader',
      }),
    );
  });

  it('applies a command with a missing reference when the error handler throws', async () => {
    class FakeWebGLContext {
      useProgram() {}
    }
    const useProgram = vi.spyOn(FakeWebGLContext.prototype, 'useProgram');
    vi.spyOn(canvas, 'getContext').mockImplementation(
      () => new FakeWebGLContext() as unknown as WebGLRenderingContext,
    );

    await webglMutation({
      mutation: {
        property: 'useProgram',
        args: [{ rr_type: 'WebGLProgram', index: 0 }],
      },
      type: CanvasContext.WebGL,
      target: canvas,
      imageMap: new Map(),
      errorHandler: () => {
        throw new Error('logger failed');
      },
    });

    expect(useProgram).toHaveBeenCalledWith(undefined);
  });

  it('reports a WebGL event whose commands are not a list', async () => {
    const getContext = vi.spyOn(canvas, 'getContext');
    const errorHandler = vi.fn();
    const mutation = {
      source: 9,
      id: 1,
      type: CanvasContext.WebGL,
      commands: { length: 3 },
    } as never;

    await canvasMutation({
      event: {} as never,
      mutation,
      target: canvas,
      imageMap: new Map(),
      canvasEventMap: new Map(),
      errorHandler,
    });

    expect(errorHandler).toHaveBeenCalledTimes(1);
    expect(getContext).not.toHaveBeenCalled();
  });
});
