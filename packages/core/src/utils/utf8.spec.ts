import { utf8Length } from './utf8'

describe('utf8Length', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it.each([
    ['empty', '', 0],
    ['ASCII', 'hello world', 11],
    ['2-byte UTF-8', 'café', 5],
    ['3-byte UTF-8', '€100', 6],
    ['4-byte surrogate pair', '🦔', 4],
    ['multiple surrogate pairs', 'a🦔b🎉c', 11],
    ['lone high surrogate', 'a\uD800b', 5],
    ['lone low surrogate', '\uDC00', 3],
    ['high surrogate followed by non-low', '\uD800x', 4],
  ])('computes exact UTF-8 byte length for %s with and without TextEncoder', async (_label, input, expected) => {
    expect(utf8Length(input)).toBe(expected)

    vi.stubGlobal('TextEncoder', undefined)
    vi.resetModules()
    const mod = await import('./utf8')
    expect(mod.utf8Length(input)).toBe(expected)
  })
})
