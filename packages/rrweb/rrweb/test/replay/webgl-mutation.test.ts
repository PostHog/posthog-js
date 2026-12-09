/**
 * @vitest-environment jsdom
 */
import { vi } from 'vitest';
import { polyfillWebGLGlobals } from '../utils';
polyfillWebGLGlobals();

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
    const context = {
      createShader: createShaderMock,
    } as unknown as WebGLRenderingContext;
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
});
