import { Stream as OpenAIStream } from 'openai/streaming'
import { monitoredStreamTee, sdkStreamFactory } from '../src/stream'

interface TestStream<Item> extends AsyncIterable<Item> {
  controller?: AbortController
}

const createTestStream = <Item>(
  iterator: () => AsyncIterator<Item>,
  controller: AbortController
): TestStream<Item> => ({
  controller,
  [Symbol.asyncIterator]: iterator,
})

describe('monitorStream', () => {
  test('forwards throw and return while keeping the monitor in lockstep', async () => {
    const controller = new AbortController()
    const recovered = { sequence: 1 }
    const returned = { sequence: 2 }
    const sourceThrow = vi.fn().mockResolvedValue({ done: false, value: recovered })
    const sourceReturn = vi.fn().mockResolvedValue({ done: true, value: returned })
    const sourceIterator: AsyncIterator<{ sequence: number }> = {
      next: vi.fn().mockResolvedValue({ done: true, value: undefined }),
      throw: sourceThrow,
      return: sourceReturn,
    }
    const source = new OpenAIStream(() => sourceIterator, controller)
    const monitored: Array<{ sequence: number }> = []

    const [monitoringStream, wrapped] = monitoredStreamTee<{ sequence: number }, OpenAIStream<{ sequence: number }>>(
      source,
      (iterator, streamController) => new OpenAIStream(iterator, streamController)
    )
    const monitoringPromise = (async () => {
      for await (const item of monitoringStream) {
        monitored.push(item)
      }
    })()
    const iterator = wrapped[Symbol.asyncIterator]()
    const injectedError = new Error('injected by caller')

    await expect(iterator.throw?.(injectedError)).resolves.toEqual({ done: false, value: recovered })
    expect(sourceThrow).toHaveBeenCalledWith(injectedError)
    await expect(iterator.return?.(returned)).resolves.toEqual({ done: true, value: returned })
    expect(sourceReturn).toHaveBeenCalledWith(returned)
    await monitoringPromise
    expect(monitored).toEqual([recovered])
  })

  test('aborting the returned SDK stream cancels the source while next is in flight', async () => {
    const controller = new AbortController()
    let sourceFinalized = false
    const sourceIterator = (async function* () {
      try {
        yield 1
        await new Promise<void>((resolve) => {
          if (controller.signal.aborted) {
            resolve()
          } else {
            controller.signal.addEventListener('abort', () => resolve(), { once: true })
          }
        })
      } finally {
        sourceFinalized = true
      }
    })()
    const sourceReturn = vi.spyOn(sourceIterator, 'return')
    const source = new OpenAIStream<number>(() => sourceIterator, controller)
    const monitored: number[] = []

    const [monitoringStream, wrapped] = monitoredStreamTee<number, OpenAIStream<number>>(
      source,
      (iterator, streamController) => new OpenAIStream(iterator, streamController)
    )
    const monitoringPromise = (async () => {
      for await (const item of monitoringStream) {
        monitored.push(item)
      }
    })()
    const iterator = wrapped[Symbol.asyncIterator]()

    await expect(iterator.next()).resolves.toEqual({ done: false, value: 1 })
    const pendingNext = iterator.next()
    await new Promise<void>((resolve) => process.nextTick(resolve))
    wrapped.controller.abort()

    await expect(pendingNext).resolves.toEqual({ done: true, value: undefined })
    await monitoringPromise
    expect(monitored).toEqual([1])
    expect(sourceReturn).toHaveBeenCalledTimes(1)
    expect(sourceFinalized).toBe(true)
    expect(controller.signal.aborted).toBe(true)
  })

  test('return aborts the source while next is in flight', async () => {
    const controller = new AbortController()
    let sourceFinalized = false
    let markNextStarted: () => void = () => undefined
    const nextStarted = new Promise<void>((resolve) => {
      markNextStarted = resolve
    })
    const sourceIterator = (async function* () {
      try {
        yield 1
        await new Promise<void>((resolve) => {
          markNextStarted()
          if (controller.signal.aborted) {
            resolve()
          } else {
            controller.signal.addEventListener('abort', () => resolve(), { once: true })
          }
        })
      } finally {
        sourceFinalized = true
      }
    })()
    const sourceReturn = vi.spyOn(sourceIterator, 'return')
    const source = new OpenAIStream<number>(() => sourceIterator, controller)
    const monitored: number[] = []

    const [monitoringStream, wrapped] = monitoredStreamTee<number, OpenAIStream<number>>(
      source,
      (iterator, streamController) => new OpenAIStream(iterator, streamController)
    )
    const monitoringPromise = (async () => {
      for await (const item of monitoringStream) {
        monitored.push(item)
      }
    })()
    const iterator = wrapped[Symbol.asyncIterator]()

    await expect(iterator.next()).resolves.toEqual({ done: false, value: 1 })
    const pendingNext = iterator.next()
    await nextStarted
    const returnPromise = iterator.return?.()

    expect(controller.signal.aborted).toBe(true)
    await expect(pendingNext).resolves.toEqual({ done: true, value: undefined })
    await expect(returnPromise).resolves.toEqual({ done: true, value: undefined })
    await monitoringPromise
    expect(monitored).toEqual([1])
    expect(sourceReturn).toHaveBeenCalledTimes(1)
    expect(sourceFinalized).toBe(true)
  })

  test('keeps the monitor pending without reading ahead when the caller is abandoned', async () => {
    const sourceIterator = (async function* () {
      yield 1
      yield 2
    })()
    const sourceNext = vi.spyOn(sourceIterator, 'next')
    const source = createTestStream(() => sourceIterator, new AbortController())
    const [monitoringStream, wrapped] = monitoredStreamTee<number, TestStream<number>>(source, createTestStream)
    const monitoringIterator = monitoringStream[Symbol.asyncIterator]()
    const callerIterator = wrapped[Symbol.asyncIterator]()

    await expect(Promise.all([monitoringIterator.next(), callerIterator.next()])).resolves.toEqual([
      { done: false, value: 1 },
      { done: false, value: 1 },
    ])

    let monitorSettled = false
    const pendingMonitor = monitoringIterator.next().finally(() => {
      monitorSettled = true
    })
    await new Promise<void>((resolve) => process.nextTick(resolve))

    expect(sourceNext).toHaveBeenCalledTimes(1)
    expect(monitorSettled).toBe(false)

    // Clean up the deliberately abandoned caller after pinning the behavior.
    await expect(callerIterator.return?.()).resolves.toEqual({ done: true, value: undefined })
    await expect(pendingMonitor).resolves.toEqual({ done: true, value: undefined })
    expect(sourceNext).toHaveBeenCalledTimes(1)
  })

  test('resolves 3+ concurrent next calls in FIFO order without reading ahead of the monitor', async () => {
    const sourceIterator = (async function* () {
      yield 1
      yield 2
      yield 3
    })()
    const sourceNext = vi.spyOn(sourceIterator, 'next')
    const source = createTestStream(() => sourceIterator, new AbortController())
    const [monitoringStream, wrapped] = monitoredStreamTee<number, TestStream<number>>(source, createTestStream)
    const monitored: number[] = []
    const monitoringPromise = (async () => {
      for await (const item of monitoringStream) {
        monitored.push(item)
      }
    })()
    const iterator = wrapped[Symbol.asyncIterator]()

    const results = await Promise.all([
      iterator.next(),
      iterator.next(),
      iterator.next(),
      iterator.next(),
      iterator.next(),
    ])

    expect(results).toEqual([
      { done: false, value: 1 },
      { done: false, value: 2 },
      { done: false, value: 3 },
      { done: true, value: undefined },
      { done: true, value: undefined },
    ])
    await monitoringPromise
    expect(monitored).toEqual([1, 2, 3])
    expect(sourceNext).toHaveBeenCalledTimes(4)
  })

  test('settles every concurrent next call when the source stream is empty', async () => {
    const controller = new AbortController()
    const removeAbortListener = vi.spyOn(controller.signal, 'removeEventListener')
    const sourceNext = vi.fn().mockResolvedValue({ done: true, value: undefined })
    const source = createTestStream<number>(() => ({ next: sourceNext }), controller)
    const [monitoringStream, wrapped] = monitoredStreamTee(source, createTestStream)
    const monitoringPromise = (async () => {
      for await (const _item of monitoringStream) {
        // The source is empty.
      }
    })()
    const iterator = wrapped[Symbol.asyncIterator]()

    await expect(Promise.all([iterator.next(), iterator.next(), iterator.next(), iterator.next()])).resolves.toEqual([
      { done: true, value: undefined },
      { done: true, value: undefined },
      { done: true, value: undefined },
      { done: true, value: undefined },
    ])
    await monitoringPromise
    expect(sourceNext).toHaveBeenCalledTimes(1)
    expect(removeAbortListener).toHaveBeenCalledWith('abort', expect.any(Function))
  })

  test('rejects every concurrent next call when the source stream errors', async () => {
    const sourceError = new Error('source failed')
    const sourceNext = vi.fn().mockRejectedValue(sourceError)
    const source = createTestStream<number>(() => ({ next: sourceNext }), new AbortController())
    const [monitoringStream, wrapped] = monitoredStreamTee(source, createTestStream)
    const monitoringPromise = (async () => {
      try {
        for await (const _item of monitoringStream) {
          // The source errors before yielding.
        }
      } catch (error: unknown) {
        return error
      }
      return undefined
    })()
    const iterator = wrapped[Symbol.asyncIterator]()
    const pending = [iterator.next(), iterator.next(), iterator.next(), iterator.next()]

    await Promise.all(pending.map((result) => expect(result).rejects.toBe(sourceError)))
    await expect(monitoringPromise).resolves.toBe(sourceError)
    expect(sourceNext).toHaveBeenCalledTimes(1)
  })
})

describe('sdkStreamFactory', () => {
  const collect = async <Item>(stream: AsyncIterable<Item>): Promise<Item[]> => {
    const items: Item[] = []
    for await (const item of stream) {
      items.push(item)
    }
    return items
  }

  test('rebuilds an SDK Stream subclass', async () => {
    const controller = new AbortController()
    const source = new OpenAIStream(async function* () {
      yield 1
    }, controller)

    const rebuilt = sdkStreamFactory<number, OpenAIStream<number>>(source)(async function* () {
      yield 2
      yield 3
    }, controller)

    expect(rebuilt).toBeInstanceOf(OpenAIStream)
    expect(await collect(rebuilt)).toEqual([2, 3])
  })

  test('falls back to a plain async iterable for a bare generator', async () => {
    const controller = new AbortController()
    const source = Object.assign(
      (async function* () {
        yield 1
      })(),
      { controller }
    )

    const rebuilt = sdkStreamFactory<number, typeof source>(source)(async function* () {
      yield 2
    }, controller)

    expect(rebuilt).not.toBeInstanceOf(OpenAIStream)
    expect(rebuilt.controller).toBe(controller)
    expect(await collect(rebuilt)).toEqual([2])
  })
})
