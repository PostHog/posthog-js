import { instrument, isInstrumented, markInstrumented, InterceptorTable } from '../src/instrument'

class Client {
  #secret = 1
  chat = new Chat(this)
  files = new Files(this)
  readSecret() {
    return this.#secret
  }
  withOptions() {
    return new Client()
  }
}
class Chat {
  completions: Completions
  constructor(public _client: Client) {
    this.completions = new Completions(_client)
  }
}
class Completions {
  constructor(public _client: Client) {}
  create(body: object) {
    return { created: body }
  }
  parse(body: object) {
    return this._client.chat.completions.create({ ...body, parsed: true })
  }
  helper() {
    return this.create({ viaHelper: true })
  }
}
class Files {
  constructor(public _client: Client) {}
  create() {
    return 'file'
  }
}

const wrapTable = (calls?: unknown[][]) => (): InterceptorTable => ({
  'chat.completions.create': (original, target, args) => {
    calls?.push(args)
    return { wrapped: original.apply(target, args) }
  },
})

const KEY = 'posthog'

class ForeignRoot {
  apiVersion = 'v1'
}
class Interactions {
  _client = new ForeignRoot()
  get() {
    return this._client.apiVersion
  }
}
class GenAIClient {
  interactions = new Interactions()
  models = new Files(this)
}

describe('instrument', () => {
  it('routes a listed method through its handler', () => {
    const wrapped = instrument(new Client(), wrapTable(), KEY)
    expect(wrapped.chat.completions.create({ a: 1 })).toEqual({ wrapped: { created: { a: 1 } } })
  })

  it('passes unlisted members through', () => {
    const client = new Client()
    const wrapped = instrument(client, wrapTable(), KEY)
    expect(wrapped.files.create()).toBe('file')
    expect(wrapped.files).toBe(client.files)
  })

  it('binds client methods to the raw client so private fields work', () => {
    expect(instrument(new Client(), wrapTable(), KEY).readSecret()).toBe(1)
  })

  it('re-enters the handler from this.create inside a resource', () => {
    const wrapped = instrument(new Client(), wrapTable(), KEY)
    expect(wrapped.chat.completions.helper()).toEqual({ wrapped: { created: { viaHelper: true } } })
  })

  it('re-enters the handler from this._client.<resource> inside a resource', () => {
    const calls: unknown[][] = []
    const wrapped = instrument(new Client(), wrapTable(calls), KEY)
    expect(wrapped.chat.completions.parse({})).toEqual({ wrapped: { created: { parsed: true } } })
    expect(calls).toHaveLength(1)
  })

  it('skips table paths the client does not have', () => {
    const wrapped = instrument(new Client(), () => ({ 'audio.transcriptions.create': () => 'x' }), KEY)
    expect(Reflect.get(wrapped, 'audio')).toBeUndefined()
  })

  it('returns the same resource proxy on every read', () => {
    const wrapped = instrument(new Client(), wrapTable(), KEY)
    expect(wrapped.chat).toBe(wrapped.chat)
    expect(wrapped.chat.completions).toBe(wrapped.chat.completions)
  })

  it('looks the original up at call time', () => {
    const client = new Client()
    const wrapped = instrument(client, wrapTable(), KEY)
    client.chat.completions.create = () => ({ created: { replaced: true } })
    expect(wrapped.chat.completions.create({})).toEqual({ wrapped: { created: { replaced: true } } })
  })

  it('is idempotent', () => {
    const client = new Client()
    const calls: unknown[][] = []
    const table = wrapTable(calls)
    const wrapped = instrument(client, table, KEY)
    expect(instrument(wrapped, table, KEY)).toBe(wrapped)
    wrapped.chat.completions.create({})
    expect(calls).toHaveLength(1)
    expect(isInstrumented(client)).toBe(false)
    expect(isInstrumented(wrapped)).toBe(true)
  })

  it('leaves a resource _client alone when it is not the wrapped client', () => {
    const wrapped = instrument(new GenAIClient(), () => ({ 'models.create': () => 'x' }), KEY)
    expect(wrapped.interactions.get()).toBe('v1')
    const listed = instrument(new GenAIClient(), () => ({ 'interactions.create': () => 'x' }), KEY)
    expect(listed.interactions.get()).toBe('v1')
  })

  it('instruments the client that withOptions returns', () => {
    const calls: unknown[][] = []
    const derived = instrument(new Client(), wrapTable(calls), KEY).withOptions()
    expect(isInstrumented(derived)).toBe(true)
    expect(derived.chat.completions.create({ a: 1 })).toEqual({ wrapped: { created: { a: 1 } } })
    expect(calls).toEqual([[{ a: 1 }]])
  })

  it('builds the table from each client it instruments, including withOptions clones', () => {
    const root = new Client()
    const tableClients: Client[] = []
    const derived = instrument(
      root,
      (client) => {
        tableClients.push(client)
        return wrapTable()()
      },
      KEY
    ).withOptions()

    expect(tableClients).toHaveLength(2)
    expect(tableClients[0]).toBe(root)
    expect(tableClients[1]).not.toBe(root)
    expect(tableClients[1]).toBeInstanceOf(Client)
    expect(isInstrumented(derived)).toBe(true)
  })

  it('wraps a replaced resource rather than the one it saw first', () => {
    const client = new Client()
    const calls: unknown[][] = []
    const wrapped = instrument(client, wrapTable(calls), KEY)
    const first = wrapped.chat.completions
    const replacement = new Completions(client)
    replacement.create = () => ({ created: { replacement: true } })
    client.chat.completions = replacement

    expect(wrapped.chat.completions).not.toBe(first)
    expect(wrapped.chat.completions).toBe(wrapped.chat.completions)
    expect(wrapped.chat.completions.create({})).toEqual({ wrapped: { created: { replacement: true } } })
    expect(calls).toHaveLength(1)
  })

  it('leaves a listed member that is not a function as it is', () => {
    const wrapped = instrument(new Client(), () => ({ 'chat.completions.missing': () => 'x' }), KEY)
    expect(typeof Reflect.get(wrapped.chat.completions, 'missing')).toBe('undefined')
  })

  it('keeps a resource constructor unbound', () => {
    const client = new Client()
    expect(instrument(client, wrapTable(), KEY).chat.constructor).toBe(client.chat.constructor)
  })

  it('instruments the raw client afresh for another key and returns the same proxy for the same key', () => {
    const client = new Client()
    const first: unknown[][] = []
    const second: unknown[][] = []
    const wrapped = instrument(client, wrapTable(first), 'a')
    const rewrapped = instrument(wrapped, wrapTable(second), 'b')

    expect(rewrapped).not.toBe(wrapped)
    expect(rewrapped.chat.completions.create({ a: 1 })).toEqual({ wrapped: { created: { a: 1 } } })
    expect(first).toEqual([])
    expect(second).toEqual([[{ a: 1 }]])
    expect(instrument(wrapped, wrapTable(), 'a')).toBe(wrapped)
  })

  it('instruments the raw client afresh for another variant of the same key', () => {
    const first: unknown[][] = []
    const second: unknown[][] = []
    const wrapped = instrument(new Client(), wrapTable(first), KEY)
    const variant = instrument(wrapped, wrapTable(second), KEY, 'shim')

    expect(variant).not.toBe(wrapped)
    variant.chat.completions.create({ a: 1 })
    expect(first).toEqual([])
    expect(second).toEqual([[{ a: 1 }]])
    expect(instrument(variant, wrapTable(), KEY, 'shim')).toBe(variant)
  })

  it.each([
    ['a null marker', null],
    ['a marker without raw', { key: KEY }],
  ])('treats a client carrying %s as not instrumented', (_name, marker) => {
    const client = new Client()
    Object.defineProperty(client, Symbol.for('@posthog/ai.instrumented'), { value: marker })
    const calls: unknown[][] = []
    const wrapped = instrument(client, wrapTable(calls), KEY)

    expect(isInstrumented(client)).toBe(false)
    expect(wrapped).not.toBe(client)
    wrapped.chat.completions.create({ a: 1 })
    expect(calls).toEqual([[{ a: 1 }]])
  })

  it('treats a marked object as instrumented with its key', () => {
    const calls: unknown[][] = []
    const client = new Client()
    const own = instrument(client, wrapTable(calls), 'a')
    client.chat = own.chat
    markInstrumented(client, 'a')

    expect(isInstrumented(client)).toBe(true)
    expect(instrument(client, wrapTable(), 'a')).toBe(client)

    const other: unknown[][] = []
    instrument(client, wrapTable(other), 'b').chat.completions.create({ b: 1 })
    expect(calls).toEqual([])
    expect(other).toEqual([[{ b: 1 }]])
  })

  it('keeps constructor unbound', () => {
    expect(instrument(new Client(), wrapTable(), KEY).constructor).toBe(Client)
  })

  it('keeps instanceof', () => {
    expect(instrument(new Client(), wrapTable(), KEY) instanceof Client).toBe(true)
  })
})

describe('instrument across two copies of the module', () => {
  // The CJS and ESM builds each carry their own copy of src/instrument.ts.
  const loadCopy = async (): Promise<typeof import('../src/instrument')> => {
    vi.resetModules()
    return import('../src/instrument')
  }

  it('recognises a client the other copy instrumented with the same key', async () => {
    const [esm, cjs] = [await loadCopy(), await loadCopy()]
    expect(esm.instrument).not.toBe(cjs.instrument)
    const calls: unknown[][] = []
    const wrapped = esm.instrument(new Client(), wrapTable(calls), KEY)

    expect(cjs.isInstrumented(wrapped)).toBe(true)
    expect(cjs.instrument(wrapped, wrapTable(calls), KEY)).toBe(wrapped)
    wrapped.chat.completions.create({})
    expect(calls).toHaveLength(1)
  })

  it('unwraps what the other copy instrumented for another key', async () => {
    const [esm, cjs] = [await loadCopy(), await loadCopy()]
    const first: unknown[][] = []
    const second: unknown[][] = []
    const client = new Client()
    const own = esm.instrument(client, wrapTable(first), 'a')
    client.chat = own.chat
    esm.markInstrumented(client, 'a')

    cjs.instrument(client, wrapTable(second), 'b').chat.completions.create({ b: 1 })
    expect(first).toEqual([])
    expect(second).toEqual([[{ b: 1 }]])
  })
})
