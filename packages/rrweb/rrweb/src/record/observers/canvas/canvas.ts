import type { ICanvas } from '@posthog/rrweb-snapshot';
import type {
  blockClass,
  IWindow,
  listenerHandler,
} from '@posthog/rrweb-types';
import { isBlocked } from '../../../utils';
import { patch } from '@posthog/rrweb-utils';

const WEBGL_CONTEXT_NAMES = ['webgl', 'webgl2'];

// `__context` of a canvas whose rendering a worker owns, tagged in Firefox only
export const OFFSCREEN_CONTEXT = 'offscreen';

function isFirefox(win: IWindow): boolean {
  return /Firefox\//.test(win.navigator?.userAgent ?? '');
}

type GPUCanvasConfigurationLike = {
  usage?: number;
};

type GPUTextureUsageLike = {
  COPY_SRC: number;
  RENDER_ATTACHMENT: number;
};

type WebGPUCanvasLike = {
  nodeType?: number;
  __context?: string;
};

type WebGPUCanvasContextLike = {
  canvas?: unknown;
  configure?: (configuration: GPUCanvasConfigurationLike) => void;
  getCurrentTexture?: () => unknown;
};

type WebGPUQueueLike = {
  submit?: (commandBuffers: Iterable<unknown>) => void;
};

function getNormalizedContextName(contextType: string) {
  return contextType === 'experimental-webgl' ? 'webgl' : contextType;
}

function getRequiredWebGPUTextureUsage(win: IWindow) {
  const textureUsage = (
    win as IWindow & { GPUTextureUsage?: GPUTextureUsageLike }
  ).GPUTextureUsage;

  if (!textureUsage) {
    return null;
  }

  return textureUsage.COPY_SRC | textureUsage.RENDER_ATTACHMENT;
}

function getCanvasFromWebGPUContext(
  context: WebGPUCanvasContextLike,
): WebGPUCanvasLike | null {
  const { canvas } = context;

  if (!canvas || typeof canvas !== 'object') {
    return null;
  }

  return canvas as WebGPUCanvasLike;
}

function isCanvasNode(
  canvas: WebGPUCanvasLike,
): canvas is ICanvas | HTMLCanvasElement {
  return 'nodeType' in canvas;
}

function initCanvasWebGPUContextObserver(
  win: IWindow,
  blockClass: blockClass,
  blockSelector: string | null,
  handlers: listenerHandler[],
  onTexture?: (canvas: HTMLCanvasElement) => void,
  onSubmit?: () => void,
): void {
  const { GPUCanvasContext, GPUQueue } = win as IWindow & {
    GPUCanvasContext?: {
      prototype?: WebGPUCanvasContextLike;
    };
    GPUQueue?: {
      prototype?: WebGPUQueueLike;
    };
  };

  if (
    !GPUCanvasContext?.prototype ||
    typeof GPUCanvasContext.prototype.configure !== 'function'
  ) {
    return;
  }

  if (
    onTexture &&
    typeof GPUCanvasContext.prototype.getCurrentTexture === 'function'
  ) {
    handlers.push(
      patch(
        GPUCanvasContext.prototype,
        'getCurrentTexture',
        (original: () => unknown) =>
          function (this: WebGPUCanvasContextLike) {
            const texture = original.call(this);
            try {
              const canvas = getCanvasFromWebGPUContext(this);
              if (canvas && isCanvasNode(canvas)) onTexture(canvas);
            } catch {
              // Never break the host page's WebGPU rendering.
            }
            return texture;
          },
      ),
    );
  }

  if (onSubmit && typeof GPUQueue?.prototype?.submit === 'function') {
    handlers.push(
      patch(
        GPUQueue.prototype,
        'submit',
        (
          original: (
            this: WebGPUQueueLike,
            commandBuffers: Iterable<unknown>,
          ) => void,
        ) =>
          function (this: WebGPUQueueLike, commandBuffers: Iterable<unknown>) {
            const result = original.call(this, commandBuffers);
            try {
              onSubmit();
            } catch {
              // Never break the host page's WebGPU submission.
            }
            return result;
          },
      ),
    );
  }

  const restoreConfigure = patch(
    GPUCanvasContext.prototype,
    'configure',
    function (
      original: (
        this: WebGPUCanvasContextLike,
        configuration: GPUCanvasConfigurationLike,
      ) => void,
    ) {
      return function (
        this: WebGPUCanvasContextLike,
        configuration: GPUCanvasConfigurationLike,
      ) {
        const canvas = getCanvasFromWebGPUContext(this);

        if (
          !canvas ||
          (isCanvasNode(canvas) &&
            isBlocked(canvas, blockClass, blockSelector, true))
        ) {
          return original.call(this, configuration);
        }

        if (isCanvasNode(canvas) && !('__context' in canvas)) {
          (canvas as ICanvas).__context = 'webgpu';
        }

        const requiredUsage = getRequiredWebGPUTextureUsage(win);
        if (requiredUsage === null || !configuration) {
          return original.call(this, configuration);
        }

        return original.call(this, {
          ...configuration,
          // WebGPU does not implicitly keep RENDER_ATTACHMENT when usage is set,
          // so include both flags needed for drawing and snapshot reads.
          usage:
            typeof configuration.usage === 'number'
              ? configuration.usage | requiredUsage
              : requiredUsage,
        });
      };
    },
  );
  handlers.push(restoreConfigure);
}

export default function initCanvasContextObserver(
  win: IWindow,
  blockClass: blockClass,
  blockSelector: string | null,
  setPreserveDrawingBufferToTrue: boolean,
  onWebGPUTexture?: (canvas: HTMLCanvasElement) => void,
  onWebGPUSubmit?: () => void,
): listenerHandler {
  const handlers: listenerHandler[] = [];
  try {
    if (setPreserveDrawingBufferToTrue) {
      initCanvasWebGPUContextObserver(
        win,
        blockClass,
        blockSelector,
        handlers,
        onWebGPUTexture,
        onWebGPUSubmit,
      );
    }

    const restoreHandler = patch(
      win.HTMLCanvasElement.prototype,
      'getContext',
      function (
        original: (
          this: ICanvas | HTMLCanvasElement,
          contextType: string,
          ...args: Array<unknown>
        ) => void,
      ) {
        return function (
          this: ICanvas | HTMLCanvasElement,
          contextType: string,
          ...args: Array<unknown>
        ) {
          const ctxName = getNormalizedContextName(contextType);
          if (!isBlocked(this, blockClass, blockSelector, true)) {
            if (!('__context' in this)) (this as ICanvas).__context = ctxName;

            if (
              setPreserveDrawingBufferToTrue &&
              WEBGL_CONTEXT_NAMES.includes(ctxName)
            ) {
              if (args[0] && typeof args[0] === 'object') {
                const contextAttributes = args[0] as WebGLContextAttributes;
                if (!contextAttributes.preserveDrawingBuffer) {
                  contextAttributes.preserveDrawingBuffer = true;
                }
              } else {
                args.splice(0, 1, {
                  preserveDrawingBuffer: true,
                });
              }
            }
          }

          return original.apply(this, [contextType, ...args]);
        };
      },
    );
    handlers.push(restoreHandler);
  } catch {
    console.warn('failed to patch HTMLCanvasElement.prototype.getContext');
  }
  return () => {
    handlers.forEach((h) => h());
  };
}

// In Firefox, reading a canvas that a worker renders to, with createImageBitmap
// or toDataURL, can block the main thread for about 10 seconds while the worker
// is drawing (Mozilla bug 2102952). Tag those canvases so the recorder never
// reads them. Other browsers read them safely, so they stay untagged and keep
// being recorded. This stays separate from the context observer so the tag
// keeps protecting full snapshots when frame capture fails to start.
export function initCanvasTransferObserver(win: IWindow): listenerHandler {
  if (!isFirefox(win)) return () => {};
  try {
    return patch(
      win.HTMLCanvasElement.prototype,
      'transferControlToOffscreen',
      function (original: (this: ICanvas) => OffscreenCanvas) {
        return function (this: ICanvas) {
          const offscreen = original.call(this);
          this.__context = OFFSCREEN_CONTEXT;
          return offscreen;
        };
      },
    );
  } catch {
    console.warn(
      'failed to patch HTMLCanvasElement.prototype.transferControlToOffscreen',
    );
    return () => {};
  }
}
