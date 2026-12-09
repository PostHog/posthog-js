import { decode } from 'base64-arraybuffer';
import type { Replayer } from '../';
import type { CanvasArg, SerializedCanvasArg } from '@posthog/rrweb-types';
import { isCanvasApiMember, type CanvasApi } from './api-members';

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

// The only types that replay registers in variableListFor.
export const WebGLVariableConstructorsNames: ReadonlyArray<string> = [
  'WebGLActiveInfo',
  'WebGLBuffer',
  'WebGLFramebuffer',
  'WebGLProgram',
  'WebGLRenderbuffer',
  'WebGLShader',
  'WebGLShaderPrecisionFormat',
  'WebGLTexture',
  'WebGLUniformLocation',
  'WebGLVertexArrayObject',
];

// A recorded variable reference reads the registry and never adds to it, so a
// recording cannot grow the registry with type names that replay never saves.
// A missing reference still resolves to undefined. A recording that starts
// after the page created its WebGL objects references objects that replay
// never created, and passing undefined (which WebGL reads as null) keeps the
// binding behavior replay always had. A missing WebGL object is added to
// missingReferences so that the WebGL dispatcher can report it. Other
// references, such as a Path2D passed to a 2D method, are never registered
// by replay and are not reported.
function lookupVariable(
  ctx:
    | CanvasRenderingContext2D
    | WebGLRenderingContext
    | WebGL2RenderingContext,
  name: string,
  index: number,
  missingReferences: string[] | undefined,
): unknown {
  if (!WebGLVariableConstructorsNames.includes(name)) return undefined;
  const variables = webGLVarMap.get(ctx)?.get(name);
  if (!variables || index >= variables.length) {
    missingReferences?.push(name);
    return undefined;
  }
  return variables[index];
}

type DecodeNested = (arg: CanvasArg) => Promise<unknown>;
type ArgsDecoder = (args: unknown[], decodeNested: DecodeNested) => unknown;

// The recorder serializes a typed array with Object.values, which also picks
// up enumerable properties that a page added to the array, and JSON turns NaN
// and Infinity into null. A list is required: a length instead of a list
// would make the replayer allocate memory that the event does not carry.
// Primitive entries keep the typed array's own number conversion. Any other
// entry becomes NaN, because converting an array or object to a number
// recurses through its contents outside the depth limit. Entries go straight
// into the typed array, so a large payload is not also held as a second list.
function typedArrayDecoder(
  TypedArray: new (length: number) => { [index: number]: number },
): ArgsDecoder {
  return ([values]) => {
    if (!Array.isArray(values)) throw unsupportedArg();
    const decoded = new TypedArray(values.length);
    for (let index = 0; index < values.length; index++) {
      const value: unknown = values[index];
      decoded[index] = (
        value === null ||
        typeof value === 'number' ||
        typeof value === 'string' ||
        typeof value === 'boolean'
          ? value
          : NaN
      ) as number;
    }
    return decoded;
  };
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

// One decoder for each type that the recorder's serializeArg emits in the
// `{ rr_type, args }` form, and nothing else. Recorded events are untrusted
// input, so a type name must never select a global constructor, and each
// decoder checks the argument shape that the recorder writes for its type.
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
 * This returns the method, or the setter of an accessor, that the context's
 * API prototypes define for that name, and undefined for anything else.
 *
 * The name must be a member of the canvas API, so a member an integration
 * adds to a context prototype under its own name is never used.
 * The walk starts at the context's prototype, so members an integration adds
 * to the context object itself are never used, even when they shadow an API
 * member. Callers invoke the returned function directly for the same reason.
 * The walk stops before the root prototype, so members inherited from
 * `Object.prototype` are refused. It walks to a null prototype instead of
 * comparing with `Object.prototype`, because a canvas in the replay iframe has
 * the iframe's own `Object.prototype`.
 */
export function canvasContextMember(
  ctx: object,
  api: CanvasApi,
  property: unknown,
  kind: 'method' | 'setter',
): ((this: unknown, ...args: unknown[]) => unknown) | undefined {
  if (!isCanvasApiMember(api, property, kind)) return undefined;
  let owner = Object.getPrototypeOf(ctx) as object | null;
  while (owner && Object.getPrototypeOf(owner) !== null) {
    const descriptor = Object.getOwnPropertyDescriptor(owner, property);
    if (descriptor) {
      const member = kind === 'method' ? descriptor.value : descriptor.set;
      return typeof member === 'function' ? member : undefined;
    }
    owner = Object.getPrototypeOf(owner) as object | null;
  }
  return undefined;
}

export function isSerializedArg(arg: unknown): arg is SerializedCanvasArg {
  return Boolean(arg && typeof arg === 'object' && 'rr_type' in arg);
}

type CanvasContextOrNull =
  | CanvasRenderingContext2D
  | WebGLRenderingContext
  | WebGL2RenderingContext
  | null;

// What a preload pass reports back, and how its caller limits the work.
export type CanvasPreloadStatus = {
  isUnchanged: boolean;
  // Runs the decode of one recorded ImageBitmap, or resolves to undefined to
  // leave it as recorded. The decoder then sets skippedBitmap.
  decodeBitmap?: (
    decode: () => Promise<ImageBitmap>,
  ) => Promise<ImageBitmap | undefined>;
  skippedBitmap?: boolean;
};

// Owned by the replayer, which cancels it when it is destroyed. Canvas work
// that finishes later must not load an image or fill a map again.
export type CanvasWork = { isCancelled: boolean };

// Stands for a recorded image until every argument that was decoded with it
// is known to be supported. Creating the image starts a request for its URL,
// and a command that replay rejects must not start one.
class DeferredImage {
  constructor(readonly src: string) {}
}

function loadImages(imageMap: Replayer['imageMap'], value: unknown): unknown {
  if (value instanceof DeferredImage) {
    let image = imageMap.get(value.src);
    if (!image) {
      image = new Image();
      image.src = value.src;
      imageMap.set(value.src, image);
    }
    return image;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      value[index] = loadImages(imageMap, value[index]);
    }
  }
  return value;
}

export function deserializeArg(
  imageMap: Replayer['imageMap'],
  ctx: CanvasContextOrNull,
  preload?: CanvasPreloadStatus,
  missingReferences?: string[],
): (arg: CanvasArg) => Promise<any> {
  const decode = deserializeArgAtDepth(
    ctx,
    preload,
    missingReferences,
    0,
    true,
  );
  return async (arg) => loadImages(imageMap, await decode(arg));
}

/**
 * Decodes the argument lists of the commands that replay applies together.
 * Recorded images start to load only after every list decoded, so one
 * unsupported argument stops the image requests of the whole group.
 */
export async function deserializeArgLists(
  imageMap: Replayer['imageMap'],
  ctx: CanvasContextOrNull,
  argLists: unknown[][],
  preload?: CanvasPreloadStatus,
  missingReferences?: string[],
  work?: CanvasWork,
): Promise<any[][]> {
  const decode = deserializeArgAtDepth(
    ctx,
    preload,
    missingReferences,
    0,
    true,
  );
  // Checked before any list decodes, so a later malformed list cannot throw
  // while the decode of an earlier one is still pending and unobserved.
  if (!argLists.every(Array.isArray)) throw unsupportedArg();
  const pending = argLists.map((args) => (args as CanvasArg[]).map(decode));
  // Every argument settles before the group rejects. A caller that limits
  // decodes must not count a group as done while one of its bitmaps decodes.
  await Promise.all(
    pending.map((list) =>
      Promise.all(list.map((arg) => arg.catch(() => undefined))),
    ),
  );
  const decoded = await Promise.all(pending.map((list) => Promise.all(list)));
  // The caller keeps nothing from a pass that skipped a bitmap, because
  // playback decodes the event again, and applies nothing once the work is
  // cancelled. No image loads in either case.
  if (preload?.skippedBitmap || work?.isCancelled) return decoded;
  return decoded.map((args) => loadImages(imageMap, args) as any[]);
}

// A malformed or unsupported argument rejects. The dispatchers report it
// through their error handler and skip the mutation (for 2D, the commands of
// that event), and playback continues.
// A recorded image or bitmap is supported as an argument, or in a list of
// arguments, and not inside the data of another type. The recorder never
// writes one there, and the types that take data reject it.
function deserializeArgAtDepth(
  ctx: CanvasContextOrNull,
  preload: CanvasPreloadStatus | undefined,
  missingReferences: string[] | undefined,
  depth: number,
  allowImage: boolean,
): (arg: CanvasArg) => Promise<any> {
  return async (arg: CanvasArg): Promise<any> => {
    if (depth > MAX_ARG_DEPTH) throw unsupportedArg();
    const decodeNested = deserializeArgAtDepth(
      ctx,
      preload,
      missingReferences,
      depth + 1,
      allowImage,
    );
    const decodeData = deserializeArgAtDepth(
      ctx,
      preload,
      missingReferences,
      depth + 1,
      false,
    );
    if (arg && typeof arg === 'object' && 'rr_type' in arg) {
      if (preload) preload.isUnchanged = false;
      if (arg.rr_type === 'ImageBitmap' && 'args' in arg) {
        if (!Array.isArray(arg.args) || !allowImage) throw unsupportedArg();
        const bitmapArgs = arg.args;
        const decodeBitmap = async (): Promise<ImageBitmap> => {
          const args = (await decodeData(bitmapArgs)) as unknown[];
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
        };
        if (!preload?.decodeBitmap) return await decodeBitmap();
        const bitmap = await preload.decodeBitmap(decodeBitmap);
        if (!bitmap) {
          preload.skippedBitmap = true;
          return arg;
        }
        return bitmap;
      } else if ('index' in arg) {
        const { rr_type: name, index } = arg;
        if (!isNonNegativeInteger(index)) throw unsupportedArg();
        if (preload || ctx === null) return arg; // we are preloading, ctx is unknown
        return lookupVariable(ctx, name, index, missingReferences);
      } else if ('args' in arg) {
        const { rr_type: name, args } = arg;
        const decodeArgs = ARGS_DECODERS.get(name);
        if (!decodeArgs || !Array.isArray(args)) throw unsupportedArg();
        return await decodeArgs(args, decodeData);
      } else if ('base64' in arg) {
        if (typeof arg.base64 !== 'string') throw unsupportedArg();
        return decode(arg.base64);
      } else if ('src' in arg) {
        if (typeof arg.src !== 'string' || !allowImage) throw unsupportedArg();
        return new DeferredImage(arg.src);
      } else if ('data' in arg && arg.rr_type === 'Blob') {
        if (!Array.isArray(arg.data)) throw unsupportedArg();
        const blobContents = await Promise.all(arg.data.map(decodeData));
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
