import { decode } from 'base64-arraybuffer';
import type { Replayer } from '../';
import type { CanvasArg, SerializedCanvasArg } from '@posthog/rrweb-types';

// TODO: add ability to wipe this list
type GLVarMap = Map<string, any[]>;
const webGLVarMap: Map<
  CanvasRenderingContext2D | WebGLRenderingContext | WebGL2RenderingContext,
  GLVarMap
> = new Map();
export function variableListFor(
  ctx:
    | CanvasRenderingContext2D
    | WebGLRenderingContext
    | WebGL2RenderingContext,
  ctor: string,
) {
  let contextMap = webGLVarMap.get(ctx);
  if (!contextMap) {
    contextMap = new Map();
    webGLVarMap.set(ctx, contextMap);
  }
  if (!contextMap.has(ctor)) {
    contextMap.set(ctor, []);
  }
  return contextMap.get(ctor) as any[];
}

type DecodeNested = (arg: CanvasArg) => Promise<unknown>;
type ArgsDecoder = (args: unknown[], decodeNested: DecodeNested) => unknown;

// The recorder serializes a typed array with Object.values, which also picks
// up enumerable properties that a page added to the array. JSON turns NaN and
// Infinity into null. The typed array constructor converts each primitive to
// a number as it did before, so any primitive is accepted and objects are not.
function isRecordedNumberList(values: unknown): values is number[] {
  return (
    Array.isArray(values) &&
    values.every(
      (value) =>
        value === null ||
        ['number', 'string', 'boolean'].includes(typeof value),
    )
  );
}

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

// Throwing, rather than returning a placeholder, keeps the failure visible.
// Some WebGL calls accept null without an error, so a placeholder argument
// could clear a texture silently instead of reaching the error handler.
function unsupportedArg(): Error {
  return new Error('Unsupported canvas argument');
}

function typedArrayDecoder(
  TypedArray: new (values: ArrayLike<number>) => unknown,
): ArgsDecoder {
  return ([values]) => {
    if (!isRecordedNumberList(values)) throw unsupportedArg();
    return new TypedArray(values);
  };
}

// One decoder for each type that the recorder's serializeArg emits in the
// `{ rr_type, args }` form, and nothing else. Recorded events are untrusted
// input, so a type name must never select a global constructor, and each
// decoder checks the argument shape that the recorder writes for its type.
// The typed array decoders need a list of values, so a recorded length cannot
// make the replayer allocate memory that the event does not carry.
const ARGS_DECODERS: ReadonlyMap<string, ArgsDecoder> = new Map<
  string,
  ArgsDecoder
>([
  ['Float32Array', typedArrayDecoder(Float32Array)],
  ['Float64Array', typedArrayDecoder(Float64Array)],
  ['Int8Array', typedArrayDecoder(Int8Array)],
  ['Int16Array', typedArrayDecoder(Int16Array)],
  ['Int32Array', typedArrayDecoder(Int32Array)],
  ['Uint8Array', typedArrayDecoder(Uint8Array)],
  ['Uint8ClampedArray', typedArrayDecoder(Uint8ClampedArray)],
  ['Uint16Array', typedArrayDecoder(Uint16Array)],
  ['Uint32Array', typedArrayDecoder(Uint32Array)],
  // The recorder writes the constructor name, and the browser polyfill of
  // Node's Buffer is a Uint8Array subclass that pages pass to WebGL.
  ['Buffer', typedArrayDecoder(Uint8Array)],
  [
    'DataView',
    async ([buffer, byteOffset, byteLength], decodeNested) => {
      const decoded = await decodeNested(buffer as CanvasArg);
      if (
        !(decoded instanceof ArrayBuffer) ||
        !isNonNegativeInteger(byteOffset) ||
        !isNonNegativeInteger(byteLength)
      ) {
        throw unsupportedArg();
      }
      return new DataView(decoded, byteOffset, byteLength);
    },
  ],
  [
    'ImageData',
    async ([data, width, height], decodeNested) => {
      const decoded = await decodeNested(data as CanvasArg);
      if (
        !(decoded instanceof Uint8ClampedArray) ||
        !isNonNegativeInteger(width) ||
        !isNonNegativeInteger(height)
      ) {
        throw unsupportedArg();
      }
      return new ImageData(
        decoded as Uint8ClampedArray<ArrayBuffer>,
        width,
        height,
      );
    },
  ],
]);

// The deepest argument the recorder writes is an ImageBitmap built from a Blob
// of an ArrayBuffer, about five levels down. The limit leaves room for nested
// plain arrays and stops a crafted event from recursing without bound.
const MAX_ARG_DEPTH = 32;

/**
 * Recorded canvas mutations name the context property to call or assign.
 * This accepts only members that the context or its API prototypes define. It
 * stops before the root prototype, so members inherited from `Object.prototype`
 * are refused. The check walks to a null prototype instead of comparing with
 * `Object.prototype`, because a canvas in the replay iframe has the iframe's
 * own `Object.prototype`.
 */
export function isCanvasContextMember(
  ctx: object,
  property: unknown,
  kind: 'method' | 'setter',
): boolean {
  if (typeof property !== 'string' || property === 'constructor') return false;
  let owner: object | null = ctx;
  while (owner && Object.getPrototypeOf(owner) !== null) {
    const descriptor = Object.getOwnPropertyDescriptor(owner, property);
    if (descriptor) {
      if (kind === 'method') return typeof descriptor.value === 'function';
      return (
        typeof descriptor.set === 'function' ||
        (descriptor.writable === true && typeof descriptor.value !== 'function')
      );
    }
    owner = Object.getPrototypeOf(owner) as object | null;
  }
  return false;
}

export function isSerializedArg(arg: unknown): arg is SerializedCanvasArg {
  return Boolean(arg && typeof arg === 'object' && 'rr_type' in arg);
}

type CanvasContextOrNull =
  | CanvasRenderingContext2D
  | WebGLRenderingContext
  | WebGL2RenderingContext
  | null;

export function deserializeArg(
  imageMap: Replayer['imageMap'],
  ctx: CanvasContextOrNull,
  preload?: {
    isUnchanged: boolean;
  },
): (arg: CanvasArg) => Promise<any> {
  return deserializeArgAtDepth(imageMap, ctx, preload, 0);
}

// A malformed or unsupported argument rejects. The dispatchers report it
// through their error handler and skip the mutation (for 2D, the commands of
// that event), and playback continues.
function deserializeArgAtDepth(
  imageMap: Replayer['imageMap'],
  ctx: CanvasContextOrNull,
  preload: { isUnchanged: boolean } | undefined,
  depth: number,
): (arg: CanvasArg) => Promise<any> {
  return async (arg: CanvasArg): Promise<any> => {
    if (depth > MAX_ARG_DEPTH) throw unsupportedArg();
    const decodeNested = deserializeArgAtDepth(
      imageMap,
      ctx,
      preload,
      depth + 1,
    );
    if (arg && typeof arg === 'object' && 'rr_type' in arg) {
      if (preload) preload.isUnchanged = false;
      if (arg.rr_type === 'ImageBitmap' && 'args' in arg) {
        if (!Array.isArray(arg.args)) throw unsupportedArg();
        const args = (await decodeNested(arg.args)) as unknown[];
        // The recorder builds an ImageBitmap from a Blob only. Refusing any
        // other argument keeps recorded resize options from sizing the bitmap.
        if (!args.every((value) => value instanceof Blob)) {
          throw unsupportedArg();
        }
        // oxlint-disable-next-line prefer-spread
        return await createImageBitmap.apply(
          null,
          args as unknown as Parameters<typeof createImageBitmap>,
        );
      } else if ('index' in arg) {
        if (preload || ctx === null) return arg; // we are preloading, ctx is unknown
        const { rr_type: name, index } = arg;
        if (!isNonNegativeInteger(index)) throw unsupportedArg();
        return variableListFor(ctx, name)[index];
      } else if ('args' in arg) {
        const { rr_type: name, args } = arg;
        const decodeArgs = ARGS_DECODERS.get(name);
        if (!decodeArgs || !Array.isArray(args)) throw unsupportedArg();
        return await decodeArgs(args, decodeNested);
      } else if ('base64' in arg) {
        if (typeof arg.base64 !== 'string') throw unsupportedArg();
        return decode(arg.base64);
      } else if ('src' in arg) {
        if (typeof arg.src !== 'string') throw unsupportedArg();
        const image = imageMap.get(arg.src);
        if (image) {
          return image;
        } else {
          const image = new Image();
          image.src = arg.src;
          imageMap.set(arg.src, image);
          return image;
        }
      } else if ('data' in arg && arg.rr_type === 'Blob') {
        if (!Array.isArray(arg.data)) throw unsupportedArg();
        const blobContents = await Promise.all(arg.data.map(decodeNested));
        const blob = new Blob(blobContents, {
          type: typeof arg.type === 'string' ? arg.type : undefined,
        });
        return blob;
      }
    } else if (Array.isArray(arg)) {
      const result = await Promise.all(arg.map(decodeNested));
      return result;
    }
    return arg;
  };
}
