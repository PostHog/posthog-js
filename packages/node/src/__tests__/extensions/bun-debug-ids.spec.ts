import { ErrorTracking as CoreErrorTracking } from '@posthog/core'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PostHog } from '@/entrypoints/index.node'
import { createBunDebugIdModifier } from '@/extensions/error-tracking/modifiers/bun-debug-ids.node'
import { routeByUrl } from '../utils/v1-wiring'

const BUN_DEBUG_ID = '2F89B27B4D96FD2364756E2164756E21'
const UUID_DEBUG_ID = '85314830-023f-4cf1-b267-535f4e37bb17'
const CHUNK_ID = '0197e8f6-55e1-7c32-9a6c-3d1b6f0a4e2b'
// Longer than the 4 KB that the modifier reads, so only a read from the end of the file finds the id comment.
const BUNDLE_CODE = `function o(){throw new Error("boom")}o();${'var a=1;'.repeat(1024)}\n`
const COMPILED_STACK = [
  'Error: helper failed',
  '    at helper (src/lib/helper.ts:8:15)',
  '    at map (native:1:11)',
  '    at Array.map ([native code])',
  '    at parse (unknown)',
  '    at <parse> (:0)',
  '    at new Database (bun:sqlite:262:28)',
  '    at readFileSync (node:fs:441:20)',
  '    at handle (node_modules/pkg/index.js:3:9)',
  '    at retry (node_modules\\retry\\index.js:7:2)',
  '    at run (./src/index.ts:4:5)',
  '    at <anonymous> (/$bunfs/root/app:2:38)',
].join('\n')

const parseStack = CoreErrorTracking.createStackParser('node:javascript', CoreErrorTracking.nodeStackLineParser)

describe('Bun debug id modifier', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'posthog-bun-debug-ids-'))
  })

  afterEach(async () => {
    delete (process.versions as Record<string, string | undefined>).bun
    delete (globalThis as { Bun?: unknown }).Bun
    await rm(directory, { recursive: true, force: true })
  })

  it('reads only the end of a compiled entry, however large it is', async () => {
    const size = 512 * 1024 * 1024
    const slices: number[] = []
    ;(globalThis as { Bun?: unknown }).Bun = {
      file: () => ({
        size,
        slice: (start: number) => {
          slices.push(start)
          return { text: async () => `//# debugId=${BUN_DEBUG_ID}\n` }
        },
      }),
    }

    const frames = await createBunDebugIdModifier('/$bunfs/root/app')(parseStack(COMPILED_STACK))

    expect(slices).toEqual([size - 4096])
    expect(frames.find(({ filename }) => filename === 'src/lib/helper.ts')?.mapped_chunk_id).toBe(BUN_DEBUG_ID)
  })

  async function writeBundle(trailer: string, path = 'index.js'): Promise<string> {
    const bundle = join(directory, path)
    await mkdir(dirname(bundle), { recursive: true })
    await writeFile(bundle, BUNDLE_CODE + trailer)
    return bundle
  }

  it.each([
    { label: 'a Bun debug id', trailer: `//# debugId=${BUN_DEBUG_ID}\n`, expected: BUN_DEBUG_ID },
    {
      label: 'a debug id followed by a source map URL',
      trailer: `//# debugId=${BUN_DEBUG_ID}\n//# sourceMappingURL=index.js.map\n`,
      expected: BUN_DEBUG_ID,
    },
    {
      label: 'a hyphenated debug id',
      trailer: `//# sourceMappingURL=index.js.map\n//# debugId=${UUID_DEBUG_ID}`,
      expected: UUID_DEBUG_ID,
    },
    { label: 'a chunk id', trailer: `//# chunkId=${CHUNK_ID}\n`, expected: CHUNK_ID },
    {
      label: 'the chunk id that posthog-cli uploads under instead of the debug id',
      trailer: `//# debugId=${BUN_DEBUG_ID}\n//# sourceMappingURL=index.js.map\n//# chunkId=${CHUNK_ID}\n`,
      expected: CHUNK_ID,
    },
    { label: 'no id without an id comment', trailer: '//# sourceMappingURL=index.js.map\n', expected: undefined },
    { label: 'no id when the bundle file is gone', trailer: undefined, expected: undefined },
    {
      label: 'no id from a dependency that ships its own debug id',
      path: 'node_modules/pkg/index.js',
      trailer: `//# debugId=${BUN_DEBUG_ID}\n`,
      expected: undefined,
    },
    {
      label: 'no id from a dependency at a Windows path',
      path: 'node_modules\\pkg\\index.js',
      trailer: `//# debugId=${BUN_DEBUG_ID}\n`,
      expected: undefined,
    },
  ])('reads $label from the end of a bundle', async ({ path, trailer, expected }) => {
    const bundle = trailer === undefined ? join(directory, 'deleted.js') : await writeBundle(trailer, path)

    const [frame] = await createBunDebugIdModifier()(parseStack(`Error: boom\n    at o (${bundle}:1:20)`))

    expect(frame.chunk_id).toBe(expected)
  })

  it.each([
    { mainModule: '/$bunfs/root/app', id: BUN_DEBUG_ID },
    { mainModule: 'B:/~BUN/root/app.exe', id: BUN_DEBUG_ID },
    { mainModule: 'B:\\~BUN\\root\\app.exe', id: BUN_DEBUG_ID },
    { mainModule: '/$bunfs/root/unreadable', id: undefined },
  ])('marks the source-mapped frames of the executable compiled to $mainModule', async ({ mainModule, id }) => {
    const readMainModuleTail = async (path: string): Promise<string> => {
      if (path !== mainModule || id === undefined) {
        throw new Error(`ENOENT: no such file or directory, open '${path}'`)
      }
      return `${BUNDLE_CODE}//# debugId=${id}\n`
    }

    const frames = await createBunDebugIdModifier(mainModule, readMainModuleTail)(parseStack(COMPILED_STACK))

    expect(
      Object.fromEntries(
        frames.map(({ filename, in_app, chunk_id, mapped_chunk_id }) => [
          filename,
          { in_app, chunk_id, mapped_chunk_id },
        ])
      )
    ).toEqual({
      'src/lib/helper.ts': { in_app: true, mapped_chunk_id: id },
      './src/index.ts': { in_app: true, mapped_chunk_id: id },
      'node_modules/pkg/index.js': { in_app: false, mapped_chunk_id: id },
      'node_modules\\retry\\index.js': { in_app: false, mapped_chunk_id: id },
      native: { in_app: false },
      '[native code]': { in_app: false },
      unknown: { in_app: false },
      ':0': { in_app: false },
      'bun:sqlite': { in_app: false },
      'node:fs': { in_app: false },
      '/$bunfs/root/app': { in_app: true },
    })
  })

  it.each([
    { runtime: 'Bun', bunVersion: '1.4.2', expected: BUN_DEBUG_ID },
    { runtime: 'Node.js', bunVersion: undefined, expected: undefined },
  ])('sends the bundle debug id of an exception captured on $runtime', async ({ bunVersion, expected }) => {
    const bundle = await writeBundle(`//# debugId=${BUN_DEBUG_ID}\n`)
    if (bunVersion !== undefined) {
      Object.defineProperty(process.versions, 'bun', { value: bunVersion, configurable: true })
    }
    const requests: Record<string, any>[] = []
    const client = new PostHog('phc_test', {
      host: 'http://example.test',
      disableCompression: true,
      fetchRetryCount: 0,
      fetch: async (url, options) => {
        requests.push(JSON.parse(options.body as string))
        return routeByUrl(url)
      },
    })
    const error = new Error('boom')
    error.stack = `Error: boom\n    at o (${bundle}:1:20)`

    await client.captureExceptionImmediate(error, { distinctId: 'user' })
    await client.shutdown()

    expect(requests[0].batch[0].properties.$exception_list[0].stacktrace.frames[0].chunk_id).toBe(expected)
  })
})
