import type { Replayer } from '..';
import {
  CanvasContext,
  type canvasMutationCommand,
  type canvasMutationData,
  type canvasMutationParam,
} from '@posthog/rrweb-types';
import webglMutation from './webgl';
import canvas2DMutation from './2d';
import type { CanvasWork } from './deserialize-args';

type CanvasMutationOptions = {
  event: Parameters<Replayer['applyIncremental']>[0];
  mutation: canvasMutationData;
  target: HTMLCanvasElement;
  imageMap: Replayer['imageMap'];
  canvasEventMap: Replayer['canvasEventMap'];
  errorHandler: Replayer['warnCanvasMutationFailed'];
  work?: CanvasWork;
};

// The mutations of a canvas apply in the order replay starts them. Decoding
// is async and its duration differs for each event, so without this a frame
// that decodes slowly could draw over the frame that follows it.
//
// A mutation that waits to apply holds its decoded arguments, so only a few
// mutations of a canvas may be decoded and not yet applied. This list holds
// the last of them, each settled when it and all earlier ones are done.
const MAX_MUTATIONS_DECODED_AHEAD = 4;
const lastMutations: WeakMap<HTMLCanvasElement, Promise<void>[]> =
  new WeakMap();

export default function canvasMutation(
  options: CanvasMutationOptions,
): Promise<void> {
  let last = lastMutations.get(options.target);
  if (!last) {
    last = [];
    lastMutations.set(options.target, last);
  }
  const previous = last[last.length - 1] ?? Promise.resolve();
  const applied = applyCanvasMutation(
    options,
    last.length < MAX_MUTATIONS_DECODED_AHEAD ? Promise.resolve() : last[0],
    previous,
  );
  // A mutation that fails must not stop the ones after it, and it can fail
  // before the earlier ones are applied.
  const settled = applied.then(
    () => undefined,
    () => undefined,
  );
  last.push(previous.then(() => settled));
  if (last.length > MAX_MUTATIONS_DECODED_AHEAD) last.shift();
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
    work,
  }: CanvasMutationOptions,
  decodeAfter: Promise<void>,
  previousMutation: Promise<void>,
): Promise<void> {
  try {
    await decodeAfter;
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
      for (let i = 0; i < commands.length && !work?.isCancelled; i++) {
        const command = commands[i];
        await webglMutation({
          mutation: command,
          type: mutation.type,
          target,
          imageMap,
          errorHandler,
          work,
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
      work,
    });
  } catch (error) {
    errorHandler(mutation, error);
  }
}
