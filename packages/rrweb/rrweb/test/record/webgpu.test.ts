import * as path from 'path';
import type * as puppeteer from 'puppeteer';
import { describe, expect, it, vi } from 'vitest';
import type { recordOptions } from '../../src/types';
import {
  listenerHandler,
  eventWithTime,
  EventType,
  IncrementalSource,
  CanvasContext,
} from '@posthog/rrweb-types';
import { launchPuppeteer, waitForCondition } from '../utils';

interface ISuite {
  browser: puppeteer.Browser;
  page: puppeteer.Page;
  events: eventWithTime[];
}

interface IWindow extends Window {
  rrweb: {
    record: (
      options: recordOptions<eventWithTime>,
    ) => listenerHandler | undefined;
  };
  emit: (e: eventWithTime) => undefined;
}

const setup = function (this: ISuite, content: string): ISuite {
  const ctx = {} as ISuite;

  beforeAll(async () => {
    ctx.browser = await launchPuppeteer({
      args: ['--no-sandbox', '--enable-unsafe-webgpu'],
    });
  });

  beforeEach(async () => {
    ctx.page = await ctx.browser.newPage();
    await ctx.page.goto('about:blank');
    await ctx.page.setContent(content);

    await ctx.page.evaluate(() => {
      class FakeGPUCanvasContext {
        constructor(
          public canvas: HTMLCanvasElement & {
            __lastWebGPUConfigure?: { usage?: number };
            __fakeWebGPUContext?: FakeGPUCanvasContext;
          },
        ) {}

        configure(configuration: { usage?: number }) {
          this.canvas.__lastWebGPUConfigure = configuration;
        }
      }

      (
        globalThis as typeof globalThis & {
          GPUTextureUsage?: {
            COPY_SRC: number;
            TEXTURE_BINDING: number;
            RENDER_ATTACHMENT: number;
          };
          GPUCanvasContext?: typeof FakeGPUCanvasContext;
          __originalCreateImageBitmap?: typeof createImageBitmap;
          __preExistingWebGPUContext?: FakeGPUCanvasContext;
        }
      ).GPUTextureUsage = {
        COPY_SRC: 0x01,
        TEXTURE_BINDING: 0x04,
        RENDER_ATTACHMENT: 0x10,
      };
      (
        globalThis as typeof globalThis & {
          GPUCanvasContext?: typeof FakeGPUCanvasContext;
        }
      ).GPUCanvasContext = FakeGPUCanvasContext;

      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        contextType: string,
        ...args: unknown[]
      ) {
        if (contextType === 'webgpu') {
          const canvas = this as HTMLCanvasElement & {
            __lastWebGPUConfigure?: { usage?: number };
            __fakeWebGPUContext?: FakeGPUCanvasContext;
          };

          if (!canvas.__fakeWebGPUContext) {
            canvas.__fakeWebGPUContext = new FakeGPUCanvasContext(canvas);
          }

          return canvas.__fakeWebGPUContext as unknown as RenderingContext;
        }

        return originalGetContext.call(this, contextType, ...args);
      };

      const canvas = document.getElementById('canvas') as HTMLCanvasElement & {
        __fakeWebGPUContext?: FakeGPUCanvasContext;
      };
      (
        globalThis as typeof globalThis & {
          __preExistingWebGPUContext?: FakeGPUCanvasContext;
        }
      ).__preExistingWebGPUContext = canvas.getContext(
        'webgpu',
      ) as unknown as FakeGPUCanvasContext;

      const originalCreateImageBitmap = createImageBitmap.bind(window);
      (
        globalThis as typeof globalThis & {
          __originalCreateImageBitmap?: typeof createImageBitmap;
        }
      ).__originalCreateImageBitmap = originalCreateImageBitmap;
      window.createImageBitmap = async (source) => {
        const sourceCanvas = source as HTMLCanvasElement & {
          __lastWebGPUConfigure?: { usage?: number };
          __fakeWebGPUContext?: FakeGPUCanvasContext;
        };

        if (sourceCanvas.__fakeWebGPUContext) {
          const requiredUsage =
            GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT;
          const configuredUsage = sourceCanvas.__lastWebGPUConfigure?.usage;

          if (
            typeof configuredUsage !== 'number' ||
            (configuredUsage & requiredUsage) !== requiredUsage
          ) {
            throw new Error('WebGPU canvas missing snapshot-safe usage');
          }
        }

        const bitmapSourceCanvas = document.createElement('canvas');
        bitmapSourceCanvas.width = 4;
        bitmapSourceCanvas.height = 4;
        const sourceContext = bitmapSourceCanvas.getContext('2d')!;
        sourceContext.fillStyle = 'rgb(0, 128, 0)';
        sourceContext.fillRect(0, 0, 4, 4);
        return await originalCreateImageBitmap(bitmapSourceCanvas);
      };
    });

    await ctx.page.addScriptTag({
      path: path.resolve(__dirname, '../../dist/rrweb.umd.cjs'),
    });
    ctx.events = [];
    await ctx.page.exposeFunction('emit', (e: eventWithTime) => {
      if (e.type === EventType.DomContentLoaded || e.type === EventType.Load) {
        return;
      }
      ctx.events.push(e);
    });

    await ctx.page.evaluate(() => {
      const { record } = (window as unknown as IWindow).rrweb;
      record({
        recordCanvas: true,
        sampling: {
          canvas: 60,
        },
        emit: (window as unknown as IWindow).emit,
      });
    });
  });

  afterEach(async () => {
    await ctx.page.close();
  });

  afterAll(async () => {
    await ctx.browser?.close();
  });

  return ctx;
};

describe('record webgpu snapshots', function (this: ISuite) {
  vi.setConfig({ testTimeout: 100_000 });

  const ctx: ISuite = setup.call(
    this,
    `
      <!DOCTYPE html>
      <html>
        <body>
          <canvas id="canvas" width="8" height="8" style="width: 8px; height: 8px;"></canvas>
        </body>
      </html>
    `,
  );

  it('records a replayable snapshot event for webgpu contexts created before recording starts', async () => {
    const { configuredUsage, contextName } = await ctx.page.evaluate(() => {
      const canvas = document.getElementById('canvas') as HTMLCanvasElement & {
        __lastWebGPUConfigure?: { usage?: number };
        __context?: string;
      };
      const textureUsage = (
        globalThis as typeof globalThis & {
          GPUTextureUsage: {
            COPY_SRC: number;
            TEXTURE_BINDING: number;
            RENDER_ATTACHMENT: number;
          };
          __preExistingWebGPUContext?: {
            configure: (configuration: { usage?: number }) => void;
          };
        }
      ).GPUTextureUsage;

      const context = (
        globalThis as typeof globalThis & {
          __preExistingWebGPUContext?: {
            configure: (configuration: { usage?: number }) => void;
          };
        }
      ).__preExistingWebGPUContext!;
      context.configure({
        usage: textureUsage.TEXTURE_BINDING,
      });

      return {
        configuredUsage: canvas.__lastWebGPUConfigure?.usage ?? null,
        contextName: canvas.__context ?? null,
      };
    });

    expect(configuredUsage).toBe(0x15);
    expect(contextName).toBe('webgpu');

    const snapshotEvent = await waitForCondition(() =>
      ctx.events.find(
        (event) =>
          event.type === EventType.IncrementalSnapshot &&
          event.data.source === IncrementalSource.CanvasMutation &&
          event.data.type === CanvasContext['2D'],
      ),
    );

    expect(snapshotEvent).toMatchObject({
      data: {
        source: IncrementalSource.CanvasMutation,
        type: CanvasContext['2D'],
        displayWidth: 8,
        displayHeight: 8,
        commands: [
          {
            property: 'clearRect',
          },
          {
            property: 'drawImage',
          },
        ],
      },
    });
  });
});

it.each([
  'continuous rendering',
  'cached queue.submit',
  'direct queue writes without submit',
  'unrelated submission before the draw',
  'one draw per change starting on the first frame',
  'drawing inside ResizeObserver',
  'drawing inside pre-existing ResizeObserver',
  'an animation that stops inside the sampling interval',
] as const)('replays changing WebGPU pixels with %s', async (scenario) => {
  // SwiftShader Vulkan + ANGLE runs Chromium's real WebGPU API and 2D/ImageBitmap
  // readback on GPU-less Linux CI hosts.
  const args =
    process.platform === 'linux'
      ? [
          '--no-sandbox',
          '--enable-unsafe-webgpu',
          '--enable-features=Vulkan',
          '--use-vulkan=swiftshader',
          '--use-gl=angle',
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader',
          '--disable-gpu-sandbox',
        ]
      : ['--no-sandbox', '--enable-unsafe-webgpu'];
  const browser = await launchPuppeteer({ args });
  try {
    const page = await browser.newPage();
    const consoleMessages: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'warning' || msg.type() === 'error') {
        consoleMessages.push(`${msg.type()}: ${msg.text()}`);
      }
    });
    page.on('pageerror', (err) => {
      consoleMessages.push(`pageerror: ${err.message}`);
    });
    // WebGPU requires a secure context.
    await page.setRequestInterception(true);
    page.on('request', (request) =>
      request.respond({
        contentType: 'text/html',
        body: '<!doctype html><canvas width="32" height="32"></canvas>',
      }),
    );
    await page.goto('http://localhost/');
    await page.addScriptTag({
      path: path.resolve(__dirname, '../../dist/rrweb.umd.cjs'),
    });

    const result = await page.evaluate(async (scenario) => {
      const { rrweb } = window as unknown as {
        rrweb: IWindow['rrweb'] & {
          Replayer: typeof import('../../src/replay').Replayer;
        };
      };
      const adapter =
        (await navigator.gpu?.requestAdapter()) ??
        (await navigator.gpu?.requestAdapter({ forceFallbackAdapter: true }));
      if (!adapter) throw new Error('WebGPU adapter unavailable');
      const device = await adapter.requestDevice();
      const events: eventWithTime[] = [];
      let canvasEventCount = 0;
      const originalGetCurrentTexture =
        GPUCanvasContext.prototype.getCurrentTexture;
      const originalResizeObserver = window.ResizeObserver;
      const cachedSubmit = device.queue.submit.bind(device.queue);
      const onDemand =
        scenario === 'one draw per change starting on the first frame';
      const stopsEarly =
        scenario === 'an animation that stops inside the sampling interval';
      const resizeDriven =
        scenario === 'drawing inside ResizeObserver' ||
        scenario === 'drawing inside pre-existing ResizeObserver';
      const preExistingResizeObserver =
        scenario === 'drawing inside pre-existing ResizeObserver';
      const canvasEl = document.querySelector('canvas')!;
      const context = canvasEl.getContext('webgpu')!;
      const direct = scenario === 'direct queue writes without submit';
      context.configure({
        device,
        format: direct ? 'rgba8unorm' : navigator.gpu.getPreferredCanvasFormat(),
        usage: direct
          ? GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST
          : GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });

      const windowErrors: string[] = [];
      window.addEventListener('error', (event) => {
        windowErrors.push(event.message);
      });

      let phase: 'red' | 'green' = 'red';
      let draws = 0;
      const drawResizeFrame = async () => {
        draws++;
        const isGreen = phase === 'green';
        const view = context.getCurrentTexture().createView();
        // Verify async microtask continuation inside ResizeObserver still
        // completes before the detached depth-256 sentinel captures the frame.
        if (isGreen) await Promise.resolve();
        const encoder = device.createCommandEncoder();
        encoder
          .beginRenderPass({
            colorAttachments: [
              {
                view,
                loadOp: 'clear',
                storeOp: 'store',
                clearValue: isGreen ? [0, 1, 0, 1] : [1, 0, 0, 1],
              },
            ],
          })
          .end();
        device.queue.submit([encoder.finish()]);
      };

      const preExistingRO = preExistingResizeObserver
        ? new ResizeObserver(drawResizeFrame)
        : null;
      if (preExistingRO) {
        preExistingRO.observe(canvasEl);
        await new Promise((resolve) => requestAnimationFrame(resolve));
        draws = 0;
      }

      const stop = rrweb.record({
        recordCanvas: true,
        sampling: { canvas: 10 },
        dataURLOptions: { type: 'image/png' },
        canvasMasking: {
          configured: () => true,
          regionsFn: () => [{ x: 0, y: 0, width: 8, height: 32 }],
        },
        emit: (event) => {
          events.push(event);
          if (
            event.type === 3 &&
            (event.data as { source?: number }).source === 9
          ) {
            canvasEventCount += 1;
          }
        },
      })!;
      if (window.ResizeObserver !== originalResizeObserver) {
        throw new Error('Recorder should not patch window.ResizeObserver');
      }
      if (!preExistingResizeObserver) {
        context.configure({
          device,
          format: direct
            ? 'rgba8unorm'
            : navigator.gpu.getPreferredCanvasFormat(),
          usage: direct
            ? GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST
            : undefined,
        });
      }
      const source = direct ? new OffscreenCanvas(32, 32) : null;
      const sourceCtx = source?.getContext('2d');
      if (sourceCtx) {
        sourceCtx.fillStyle = '#00ff00';
        sourceCtx.fillRect(0, 0, 32, 32);
      }
      const red = new Uint8Array(direct ? 32 * 32 * 4 : 0);
      for (let i = 0; i < red.length; i += 4) {
        red[i] = 255;
        red[i + 3] = 255;
      }

      // Register after rrweb so that sampling at the start of rAF would
      // read the discarded previous texture before the app submits its draw.
      // Drive the phase transition from emitted canvas events rather than
      // wall-clock time so slow software-rendered CI runners always emit both
      // red and green frames before stop() terminates the encode worker.
      // For the green phase, await a resolved promise between getCurrentTexture()
      // and queue.submit() to verify capture waits for deferred submission.
      const captureDeadline = performance.now() + 8000;
      let redEmittedAt: number | null = null;
      let greenStartCount: number | null = null;
      if (resizeDriven) {
        await new Promise<void>((resolve) => {
          const ro = preExistingRO ?? new ResizeObserver(drawResizeFrame);
          if (!preExistingRO) {
            ro.observe(canvasEl);
          } else {
            // Trigger initial red resize after recording starts.
            canvasEl.style.width = '33px';
          }
          function poll() {
            const now = performance.now();
            if (redEmittedAt === null && canvasEventCount >= 1) {
              redEmittedAt = now;
            }
            if (
              greenStartCount === null &&
              redEmittedAt !== null &&
              now - redEmittedAt >= 250
            ) {
              greenStartCount = canvasEventCount;
              phase = 'green';
              canvasEl.style.width = '34px';
            }
            if (
              (greenStartCount !== null &&
                canvasEventCount > greenStartCount) ||
              now > captureDeadline
            ) {
              ro.disconnect();
              resolve();
            } else {
              requestAnimationFrame(poll);
            }
          }
          requestAnimationFrame(poll);
        });
      } else {
        await new Promise<void>((resolve) => {
          async function render() {
            const now = performance.now();
            if (redEmittedAt === null && canvasEventCount >= 1) {
              redEmittedAt = now;
            }
            if (
              greenStartCount === null &&
              redEmittedAt !== null &&
              now - redEmittedAt >= 250
            ) {
              greenStartCount = canvasEventCount;
            }
            // Green is drawn on the frame after red, then nothing draws again:
            // the recorder only has the frame it kept from that draw.
            const isGreen = stopsEarly ? draws >= 1 : greenStartCount !== null;
            const finished = stopsEarly
              ? canvasEventCount >= 2
              : greenStartCount !== null && canvasEventCount > greenStartCount;
            if (finished || now > captureDeadline) {
              resolve();
              return;
            }
            // Poll for encoded frames without drawing the same colour again.
            if (
              (onDemand || direct || stopsEarly) &&
              draws === (isGreen ? 2 : 1)
            ) {
              requestAnimationFrame(render);
              return;
            }
            draws++;
            const texture = context.getCurrentTexture();
            if (source) {
              // Both writes update the canvas without any command buffer submission.
              if (isGreen) {
                device.queue.copyExternalImageToTexture(
                  { source },
                  { texture },
                  [32, 32],
                );
              } else {
                device.queue.writeTexture(
                  { texture },
                  red,
                  { bytesPerRow: 32 * 4 },
                  [32, 32],
                );
              }
              requestAnimationFrame(render);
              return;
            }
            const view = texture.createView();
            if (scenario === 'unrelated submission before the draw') {
              device.queue.submit([]);
              await Promise.resolve();
            }
            if (isGreen) await Promise.resolve();
            const encoder = device.createCommandEncoder();
            encoder
              .beginRenderPass({
                colorAttachments: [
                  {
                    view,
                    loadOp: 'clear',
                    storeOp: 'store',
                    clearValue: isGreen ? [0, 1, 0, 1] : [1, 0, 0, 1],
                  },
                ],
              })
              .end();
            if (scenario === 'cached queue.submit') {
              cachedSubmit([encoder.finish()]);
            } else {
              device.queue.submit([encoder.finish()]);
            }
            requestAnimationFrame(render);
          }
          requestAnimationFrame(render);
        });
      }
      stop();
      device.destroy();
      if (
        GPUCanvasContext.prototype.getCurrentTexture !==
        originalGetCurrentTexture
      ) {
        throw new Error('Recorder did not restore getCurrentTexture');
      }
      if (window.ResizeObserver !== originalResizeObserver) {
        throw new Error('Recorder did not restore ResizeObserver');
      }

      if (canvasEventCount < 2) {
        throw new Error(`Expected two WebGPU frames, got ${canvasEventCount} from ${draws} draws`);
      }
      const player = new rrweb.Replayer(events, { UNSAFE_replayCanvas: true });
      const seen: string[] = [];
      let lastPixel: number[] = [];
      const recordingDuration =
        events.length >= 2
          ? events[events.length - 1].timestamp - events[0].timestamp
          : 0;
      player.play();
      await new Promise<void>((resolve) => {
        const deadline = performance.now() + recordingDuration + 5000;
        function check() {
          const canvas = player.iframe.contentDocument?.querySelector('canvas');
          const ctx = canvas?.getContext('2d');
          if (ctx) {
            const [r, g, b, a] = ctx.getImageData(16, 16, 1, 1).data;
            lastPixel = [r, g, b, a];
            if (a === 255 && b === 0) {
              const masked = ctx.getImageData(4, 16, 1, 1).data;
              if (masked.join() !== '0,0,0,255') seen.push('unmasked');
              if (r === 255 && g === 0 && !seen.length) seen.push('red');
              if (g === 255 && r === 0) seen.push('green');
            }
          }
          if (seen.includes('green') || performance.now() > deadline) resolve();
          else requestAnimationFrame(check);
        }
        check();
      });
      player.destroy();
      return { seen, canvasEventCount, lastPixel, windowErrors };
    }, scenario);
    expect({ ...result, consoleMessages }).toEqual({
      seen: ['red', 'green'],
      canvasEventCount: expect.any(Number),
      lastPixel: expect.any(Array),
      windowErrors: [],
      consoleMessages: [],
    });
  } finally {
    await browser.close();
  }
}, 25000);

it('preserves host ResizeObserver this binding and constructor validation while recording canvases', async () => {
  const browser = await launchPuppeteer({
    args: ['--no-sandbox'],
  });
  try {
    const page = await browser.newPage();
    await page.setContent('<div id="box" style="width:10px;height:10px"></div>');
    await page.addScriptTag({
      path: path.resolve(__dirname, '../../dist/rrweb.umd.cjs'),
    });
    const outcome = await page.evaluate(async () => {
      const { rrweb } = window as unknown as IWindow;
      const stop = rrweb.record({
        recordCanvas: true,
        sampling: { canvas: 10 },
        emit: () => {},
      })!;
      let threwSyncOnNull = false;
      try {
        // @ts-expect-error testing native WebIDL validation
        new ResizeObserver(null);
      } catch (err) {
        threwSyncOnNull = err instanceof TypeError;
      }
      const box = document.getElementById('box')!;
      const result = await new Promise<{
        seenThisIsObserver: boolean;
        disconnectedViaThis: boolean;
        caughtError: string | null;
      }>((resolve) => {
        const ro = new ResizeObserver(function (this: ResizeObserver) {
          try {
            const seenThisIsObserver = this === ro;
            this.disconnect();
            resolve({
              seenThisIsObserver,
              disconnectedViaThis: true,
              caughtError: null,
            });
          } catch (err) {
            resolve({
              seenThisIsObserver: false,
              disconnectedViaThis: false,
              caughtError: String(err),
            });
          }
        });
        ro.observe(box);
      });
      stop();
      return { threwSyncOnNull, ...result };
    });
    expect(outcome).toEqual({
      threwSyncOnNull: true,
      seenThisIsObserver: true,
      disconnectedViaThis: true,
      caughtError: null,
    });
  } finally {
    await browser.close();
  }
}, 20000);
