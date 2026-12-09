import type { Replayer } from '../';
import type { canvasMutationCommand } from '@posthog/rrweb-types';
import {
  canvasContextMember,
  deserializeArgLists,
  type CanvasWork,
} from './deserialize-args';

export default async function canvasMutation({
  event,
  mutations,
  target,
  imageMap,
  errorHandler,
  applyAfter,
  work,
}: {
  event: Parameters<Replayer['applyIncremental']>[0];
  mutations: canvasMutationCommand[];
  target: HTMLCanvasElement;
  imageMap: Replayer['imageMap'];
  errorHandler: Replayer['warnCanvasMutationFailed'];
  // The earlier mutation of this canvas. This one decodes at once and
  // applies after it.
  applyAfter?: Promise<void>;
  work?: CanvasWork;
}): Promise<void> {
  const ctx = target.getContext('2d');

  if (!ctx) {
    errorHandler(mutations[0], new Error('Canvas context is null'));
    return;
  }

  const methods = mutations.map((mutation: canvasMutationCommand) =>
    mutation.setter
      ? undefined
      : canvasContextMember(ctx, '2d', mutation.property, 'method'),
  );
  // step 1, deserialize args, they may be async. Only a command with a method
  // to call is decoded: a setter takes its recorded value, and decoding the
  // arguments of an unknown method could load an image for a rejected command.
  const args = await deserializeArgLists(
    imageMap,
    ctx,
    mutations.map((mutation, index) => (methods[index] ? mutation.args : [])),
    undefined,
    undefined,
    work,
  );
  await applyAfter;
  if (work?.isCancelled) return;
  // step 2 apply all mutations
  args.forEach((args, index) => {
    const mutation = mutations[index];
    try {
      if (mutation.setter) {
        const setter = canvasContextMember(
          ctx,
          '2d',
          mutation.property,
          'setter',
        );
        setter?.call(ctx, mutation.args[0]);
        return;
      }
      const original = methods[index];
      if (!original) {
        throw new Error(`Unknown canvas method: ${String(mutation.property)}`);
      }

      /**
       * We have serialized the image source into base64 string during recording,
       * which has been preloaded before replay.
       * So we can get call drawImage SYNCHRONOUSLY which avoid some fragile cast.
       */
      if (
        mutation.property === 'drawImage' &&
        typeof mutation.args[0] === 'string'
      ) {
        imageMap.get(event);
        original.apply(ctx, mutation.args);
      } else {
        original.apply(ctx, args);
      }
    } catch (error) {
      errorHandler(mutation, error);
    }

    return;
  });
}
