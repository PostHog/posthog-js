import type { Replayer } from '..';
import {
  CanvasContext,
  type canvasMutationCommand,
  type canvasMutationData,
  type canvasMutationParam,
} from '@posthog/rrweb-types';
import webglMutation from './webgl';
import canvas2DMutation from './2d';

type CanvasMutationOptions = {
  event: Parameters<Replayer['applyIncremental']>[0];
  mutation: canvasMutationData;
  target: HTMLCanvasElement;
  imageMap: Replayer['imageMap'];
  canvasEventMap: Replayer['canvasEventMap'];
  errorHandler: Replayer['warnCanvasMutationFailed'];
};

// The mutations of a canvas apply in the order replay starts them. Decoding
// is async and its duration differs for each event, so without this a frame
// that decodes slowly could draw over the frame that follows it.
const lastMutation: WeakMap<HTMLCanvasElement, Promise<void>> = new WeakMap();

export default function canvasMutation(
  options: CanvasMutationOptions,
): Promise<void> {
  const applied = applyCanvasMutation(
    options,
    lastMutation.get(options.target) ?? Promise.resolve(),
  );
  // A mutation that rejected must not stop the ones after it.
  lastMutation.set(
    options.target,
    applied.then(
      () => undefined,
      () => undefined,
    ),
  );
  return applied;
}

async function applyCanvasMutation(
  {
    event,
    mutation,
    target,
    imageMap,
    canvasEventMap,
    errorHandler,
  }: CanvasMutationOptions,
  previousMutation: Promise<void>,
): Promise<void> {
  try {
    const precomputedMutation: canvasMutationParam =
      canvasEventMap.get(event) || mutation;

    const commands: canvasMutationCommand[] =
      'commands' in precomputedMutation
        ? precomputedMutation.commands
        : [precomputedMutation];
    if (!Array.isArray(commands)) {
      throw new Error('Canvas commands are not a list');
    }

    if ([CanvasContext.WebGL, CanvasContext.WebGL2].includes(mutation.type)) {
      // A WebGL command can refer to an object that an earlier one created.
      await previousMutation;
      for (let i = 0; i < commands.length; i++) {
        const command = commands[i];
        await webglMutation({
          mutation: command,
          type: mutation.type,
          target,
          imageMap,
          errorHandler,
        });
      }
      return;
    }
    // default is '2d' for backwards compatibility (rrweb below 1.1.x)
    await canvas2DMutation({
      event,
      mutations: commands,
      target,
      imageMap,
      errorHandler,
      applyAfter: previousMutation,
    });
  } catch (error) {
    errorHandler(mutation, error);
  }
}
