import type { Replayer } from '../';
import {
  CanvasContext,
  type canvasMutationCommand,
} from '@posthog/rrweb-types';
import { canvasApiFor } from './api-members';
import {
  canvasContextMember,
  deserializeArgLists,
  type CanvasWork,
  variableListFor,
  WebGLVariableConstructorsNames,
} from './deserialize-args';

function getContext(
  target: HTMLCanvasElement,
  type: CanvasContext,
): WebGLRenderingContext | WebGL2RenderingContext | null {
  // Note to whomever is going to implement support for `contextAttributes`:
  // if `preserveDrawingBuffer` is set to true,
  // you might have to do `ctx.flush()` before every webgl canvas event
  try {
    if (type === CanvasContext.WebGL) {
      return (
        target.getContext('webgl')! || target.getContext('experimental-webgl')
      );
    }
    return target.getContext('webgl2')!;
  } catch (e) {
    return null;
  }
}

function saveToWebGLVarMap(
  ctx: WebGLRenderingContext | WebGL2RenderingContext,
  result: any,
) {
  if (!result?.constructor) return; // probably null or undefined

  const { name } = result.constructor;
  if (!WebGLVariableConstructorsNames.includes(name)) return; // not a WebGL variable

  const variables = variableListFor(ctx, name);
  if (!variables.includes(result)) variables.push(result);
}

// A recording that starts after the page set up WebGL refers to the same
// missing objects on every frame, so each type is reported once per context.
const reportedMissingTypes: WeakMap<object, Set<string>> = new WeakMap();

function reportMissingReferences(
  ctx: WebGLRenderingContext | WebGL2RenderingContext,
  mutation: canvasMutationCommand,
  missingReferences: string[],
  errorHandler: Replayer['warnCanvasMutationFailed'],
): void {
  let reported = reportedMissingTypes.get(ctx);
  if (!reported) {
    reported = new Set();
    reportedMissingTypes.set(ctx, reported);
  }
  const newTypes = Array.from(new Set(missingReferences)).filter(
    (name) => !reported!.has(name),
  );
  if (newTypes.length === 0) return;
  newTypes.forEach((name) => reported!.add(name));
  errorHandler(
    mutation,
    new Error(`Missing WebGL object reference: ${newTypes.join(', ')}`),
  );
}

export default async function webglMutation({
  mutation,
  target,
  type,
  imageMap,
  errorHandler,
  work,
}: {
  mutation: canvasMutationCommand;
  target: HTMLCanvasElement;
  type: CanvasContext;
  imageMap: Replayer['imageMap'];
  errorHandler: Replayer['warnCanvasMutationFailed'];
  work?: CanvasWork;
}): Promise<void> {
  try {
    const ctx = getContext(target, type);
    if (!ctx) return;

    // NOTE: if `preserveDrawingBuffer` is set to true,
    // we must flush the buffers on every new canvas event
    // if (mutation.newFrame) ctx.flush();

    if (mutation.setter) {
      const setter = canvasContextMember(
        ctx,
        canvasApiFor(type),
        mutation.property,
        'setter',
      );
      setter?.call(ctx, mutation.args[0]);
      return;
    }
    const original = canvasContextMember(
      ctx,
      canvasApiFor(type),
      mutation.property,
      'method',
    );
    if (!original) {
      throw new Error(`Unknown WebGL method: ${String(mutation.property)}`);
    }

    const missingReferences: string[] = [];
    const [args] = await deserializeArgLists(
      imageMap,
      ctx,
      [mutation.args],
      undefined,
      missingReferences,
      work,
    );
    if (work?.isCancelled) return;
    // Reported before the call, because methods whose object parameter is not
    // nullable throw on the missing object and would hide the cause. A handler
    // that throws must not stop a command that replay can still apply.
    try {
      reportMissingReferences(ctx, mutation, missingReferences, errorHandler);
    } catch {
      // The report is best-effort.
    }
    const result = original.apply(ctx, args);
    saveToWebGLVarMap(ctx, result);

    // Slows down replay considerably, only use for debugging
    const debugMode = false;
    if (debugMode) {
      if (mutation.property === 'compileShader') {
        if (!ctx.getShaderParameter(args[0], ctx.COMPILE_STATUS))
          console.warn(
            'something went wrong in replay',
            ctx.getShaderInfoLog(args[0]),
          );
      } else if (mutation.property === 'linkProgram') {
        ctx.validateProgram(args[0]);
        if (!ctx.getProgramParameter(args[0], ctx.LINK_STATUS))
          console.warn(
            'something went wrong in replay',
            ctx.getProgramInfoLog(args[0]),
          );
      }
      const webglError = ctx.getError();
      if (webglError !== ctx.NO_ERROR) {
        console.warn(
          'WEBGL ERROR',
          webglError,
          'on command:',
          mutation.property,
          ...args,
        );
      }
    }
  } catch (error) {
    errorHandler(mutation, error);
  }
}
