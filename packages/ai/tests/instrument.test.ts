import { instrument, isInstrumented, InterceptorTable } from '../src/instrument'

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
    const wrapped = instrument(new Client(), wrapTable())
    expect(wrapped.chat.completions.create({ a: 1 })).toEqual({ wrapped: { created: { a: 1 } } })
  })

  it('passes unlisted members through', () => {
    const client = new Client()
    const wrapped = instrument(client, wrapTable())
    expect(wrapped.files.create()).toBe('file')
    expect(wrapped.files).toBe(client.files)
  })

  it('binds client methods to the raw client so private fields work', () => {
    expect(instrument(new Client(), wrapTable()).readSecret()).toBe(1)
  })

  it('re-enters the handler from this.create inside a resource', () => {
    const wrapped = instrument(new Client(), wrapTable())
    expect(wrapped.chat.completions.helper()).toEqual({ wrapped: { created: { viaHelper: true } } })
  })

  it('re-enters the handler from this._client.<resource> inside a resource', () => {
    const calls: unknown[][] = []
    const wrapped = instrument(new Client(), wrapTable(calls))
    expect(wrapped.chat.completions.parse({})).toEqual({ wrapped: { created: { parsed: true } } })
    expect(calls).toHaveLength(1)
  })

  it('skips table paths the client does not have', () => {
    const wrapped = instrument(new Client(), () => ({ 'audio.transcriptions.create': () => 'x' }))
    expect(Reflect.get(wrapped, 'audio')).toBeUndefined()
  })

  it('returns the same resource proxy on every read', () => {
    const wrapped = instrument(new Client(), wrapTable())
    expect(wrapped.chat).toBe(wrapped.chat)
    expect(wrapped.chat.completions).toBe(wrapped.chat.completions)
  })

  it('looks the original up at call time', () => {
    const client = new Client()
    const wrapped = instrument(client, wrapTable())
    client.chat.completions.create = () => ({ created: { replaced: true } })
    expect(wrapped.chat.completions.create({})).toEqual({ wrapped: { created: { replaced: true } } })
  })

  it('is idempotent', () => {
    const client = new Client()
    const calls: unknown[][] = []
    const table = wrapTable(calls)
    const wrapped = instrument(client, table)
    expect(instrument(wrapped, table)).toBe(wrapped)
    wrapped.chat.completions.create({})
    expect(calls).toHaveLength(1)
    expect(isInstrumented(client)).toBe(false)
    expect(isInstrumented(wrapped)).toBe(true)
  })

  it('leaves a resource _client alone when it is not the wrapped client', () => {
    const wrapped = instrument(new GenAIClient(), () => ({ 'models.create': () => 'x' }))
    expect(wrapped.interactions.get()).toBe('v1')
    const listed = instrument(new GenAIClient(), () => ({ 'interactions.create': () => 'x' }))
    expect(listed.interactions.get()).toBe('v1')
  })

  it('instruments the client that withOptions returns', () => {
    const calls: unknown[][] = []
    const derived = instrument(new Client(), wrapTable(calls)).withOptions()
    expect(isInstrumented(derived)).toBe(true)
    expect(derived.chat.completions.create({ a: 1 })).toEqual({ wrapped: { created: { a: 1 } } })
    expect(calls).toEqual([[{ a: 1 }]])
  })

  it('builds the table from each client it instruments, including withOptions clones', () => {
    const root = new Client()
    const tableClients: Client[] = []
    const derived = instrument(root, (client) => {
      tableClients.push(client)
      return wrapTable()()
    }).withOptions()

    expect(tableClients).toHaveLength(2)
    expect(tableClients[0]).toBe(root)
    expect(tableClients[1]).not.toBe(root)
    expect(tableClients[1]).toBeInstanceOf(Client)
    expect(isInstrumented(derived)).toBe(true)
  })

  it('keeps constructor unbound', () => {
    expect(instrument(new Client(), wrapTable()).constructor).toBe(Client)
  })

  it('keeps instanceof', () => {
    expect(instrument(new Client(), wrapTable()) instanceof Client).toBe(true)
  })
})
