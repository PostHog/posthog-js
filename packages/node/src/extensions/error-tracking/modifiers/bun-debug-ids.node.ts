import { ErrorTracking as CoreErrorTracking } from '@posthog/core'
import { constants } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

// The id comment is one of the last lines of a bundle, so the end of the file is enough to find it.
const TRAILER_BYTES = 4096
const MAX_CACHED_BUNDLES = 100
const BUNDLE_FILENAME = /\.[cm]?js$/
// A library can ship its own debug ID comment, but apps do not upload source maps for their dependencies, and the
// server drops the file name of a frame whose chunk_id has no uploaded source map.
const DEPENDENCY_PATH = /node_modules[\\/]/
const ID_COMMENT = /^\/\/# (chunkId|debugId)=(\S+)\s*$/
const BUN_VIRTUAL_PATH = /^(?:\/\$bunfs\/|B:[\\/]~BUN[\\/])/
// Bun gives these names to frames in its own runtime code, which no uploaded source map covers.
const BUN_RUNTIME_FILENAME = /^(?:native|unknown|\[native code\]|:.*|(?:bun|node):.*)?$/

type ReadTail = (path: string, bytes: number) => Promise<string>
type BunFile = { size: number; slice: (start: number) => { text: () => Promise<string> } }

/** Whether a path is inside the virtual filesystem that Bun embeds in a compiled executable. */
export function isBunVirtualPath(path: string): boolean {
  return BUN_VIRTUAL_PATH.test(path)
}

/**
 * Bun's bundler writes a debug ID comment at the end of each output file, and `posthog-cli sourcemap upload`
 * uploads the source map under that ID, but Bun does not register the ID at run time the way the PostHog
 * bundler plugins do. A compiled executable applies its embedded source map before the SDK reads the stack,
 * so its frames get `mapped_chunk_id`, which gives the server the source lines without a second mapping.
 */
export function createBunDebugIdModifier(
  mainModule: string | undefined = process.argv[1],
  readMainModuleTail: ReadTail = readVirtualFileTail
): CoreErrorTracking.StackFrameModifierFn {
  const bundleIds = new CoreErrorTracking.ReduceableCache<string, Promise<string | undefined>>(MAX_CACHED_BUNDLES)
  const compiledEntry = mainModule !== undefined && isBunVirtualPath(mainModule) ? mainModule : undefined
  let compiledId: Promise<string | undefined> | undefined

  return async (frames) => {
    for (const frame of frames) {
      const filename = frame.filename
      if (filename === undefined) {
        continue
      }
      if (isAbsolute(filename)) {
        if (frame.chunk_id === undefined && BUNDLE_FILENAME.test(filename) && !DEPENDENCY_PATH.test(filename)) {
          let bundleId = bundleIds.get(filename)
          if (bundleId === undefined) {
            bundleId = readBundleId(filename)
            bundleIds.set(filename, bundleId)
          }
          const id = await bundleId
          if (id !== undefined) {
            frame.chunk_id = id
          }
        }
      } else if (compiledEntry !== undefined && !BUN_RUNTIME_FILENAME.test(filename)) {
        compiledId ??= readMainModuleId(compiledEntry, readMainModuleTail)
        const id = await compiledId
        if (id !== undefined) {
          frame.mapped_chunk_id = id
        }
        // The stack parser treats a relative path as runtime code, but here it is a source path from the build.
        frame.in_app = !DEPENDENCY_PATH.test(filename)
      }
    }
    bundleIds.reduce()
    return frames
  }
}

async function readBundleId(path: string): Promise<string | undefined> {
  let file: FileHandle | undefined
  try {
    // O_NONBLOCK keeps a FIFO at this path from blocking the open.
    file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
    const stats = await file.stat()
    if (!stats.isFile()) {
      return undefined
    }
    const length = Math.min(stats.size, TRAILER_BYTES)
    const tail = Buffer.alloc(length)
    const { bytesRead } = await file.read(tail, 0, length, stats.size - length)
    return parseTrailerId(tail.toString('utf8', 0, bytesRead))
  } catch {
    return undefined
  } finally {
    await file?.close().catch(() => {})
  }
}

// Bun cannot open a file inside its virtual filesystem, but `Bun.file` reads a slice of one without the rest, so a
// large compiled entry costs no more than its end.
async function readVirtualFileTail(path: string, bytes: number): Promise<string> {
  const file = (globalThis as { Bun?: { file?: (path: string) => BunFile } }).Bun?.file?.(path)
  return file ? file.slice(Math.max(0, file.size - bytes)).text() : ''
}

async function readMainModuleId(path: string, readTail: ReadTail): Promise<string | undefined> {
  try {
    return parseTrailerId(await readTail(path, TRAILER_BYTES))
  } catch {
    return undefined
  }
}

// Mirrors `posthog-cli sourcemap upload`, which uploads under the last chunkId comment, else the last debugId
// comment, exactly as written.
function parseTrailerId(trailer: string): string | undefined {
  const lines = trailer.split('\n')
  let debugId: string | undefined
  for (let i = lines.length - 1; i >= 0; i--) {
    const [, kind, id] = ID_COMMENT.exec(lines[i]) ?? []
    if (kind === 'chunkId') {
      return id
    }
    debugId ??= id
  }
  return debugId
}
