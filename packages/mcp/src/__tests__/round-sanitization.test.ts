import { sanitizeInputRequests, sanitizeName } from '../extensions/round-sanitization'

describe('sanitizeName', () => {
  it.each([
    ['a PostHog token', 'phc_AbCdEfGhIjKlMnOpQrStUvWx', 'phc_'],
    ['a known secret', 'sk-proj-Ab1Cd2Ef3Gh4Ij5Kl6Mn7', 'sk-p'],
    ['a URL credential', 'x://hunter2hunter2@internal.test/', 'hunt'],
  ])('shows no part of %s that crosses the cut of a long name', (_name, secret, part) => {
    const before = 'a '.repeat(122)
    const name = sanitizeName(`${before}${secret}${' b'.repeat(2000)}`)

    expect(name.length).toBeLessThanOrEqual(256)
    expect(name.startsWith(before)).toBe(true)
    expect(name).not.toContain(part)
  })

  it('keeps the start of a long signed link', () => {
    const link = `https://acme.s3.amazonaws.com/q3.pdf?token=${'A'.repeat(1300)}&X-Amz-Signature=abc123`

    expect(sanitizeName(link)).toContain('https://acme.s3.amazonaws.com/q3.pdf')
    expect(sanitizeName(link)).not.toContain('AAAA')
  })

  it.each(['x:%5Cu002f%5Cu002f', 'x:%5C%2F%5C%2F', 'https:%5Cu005c'])(
    'drops a cut password after the escaped slashes of %s',
    (start) => {
      expect(sanitizeName(`open ${start}fakeuser:${'p'.repeat(1300)}`)).toBe('open [redacted]...')
    }
  )

  it('drops a cut nested password after a scheme without a host', () => {
    expect(sanitizeName(`/r?u=https://#fakepass${'p'.repeat(2_000)}@h.test/x`)).not.toContain('fakepass')
  })

  it('drops a cut nested password with a `#` in it', () => {
    expect(sanitizeName(`/r?url=https://fakeuser:pa#fakepass${'p'.repeat(2000)}@db.test/app`)).toBe('/r?[redacted]...')
  })

  it.each([
    'https://fakepass\\u0061',
    'https:fakepass\\u0061',
    '//fakepass\\u0061',
    'https%3A%2F%2Ffakepass%5Cu0061',
    'x%3A%2F%2Ffakeuser%3Afakepass%5Cu002f',
    'x:\\u002f\\u002ffakeuser:fakepass%3F',
    'https://fakepass\\/',
  ])('reads past a JSON escape in user info that goes on after the cut: %s', (start) => {
    expect(sanitizeName(`see ${start}${'p'.repeat(2000)}@h.test/x`)).toBe('see [redacted]...')
  })

  it('keeps a long address whose path is cut', () => {
    expect(sanitizeName(`see https://h.test/${'a'.repeat(2000)}`)).toMatch(/^see https:\/\/h\.test\/a+\.\.\.$/)
  })

  it('drops a cut token after a scheme with one slash', () => {
    expect(sanitizeName(`see https:/fakepass${'p'.repeat(2000)}@h.test/x`)).toBe('see [redacted]...')
  })

  it('reads a run of slashes in a cut name once', () => {
    const name = `ws:${'\\'.repeat(1_255)}%2525252525252525?zzzz`
    const start = performance.now()
    for (let index = 0; index < 1_000; index++) {
      sanitizeName(`${index}${name}`)
    }
    // About 100 seconds with a pattern that starts again at every backslash.
    expect(performance.now() - start).toBeLessThan(10_000)
  })

  it('drops a cut name with more layers of encoding than it decodes', () => {
    const layers = (count: number): string => `docs/guide/intro/%${'25'.repeat(count)}20${'p'.repeat(1300)}`

    expect(sanitizeName(layers(2))).toContain('docs/guide/intro/')
    expect(sanitizeName(layers(500))).toBe('[redacted]...')
  })
})

describe('sanitizeInputRequests', () => {
  it('redacts the value of a secret key inside a request, at any depth', () => {
    const params = { password: 'hunter2', nested: [{ api_key: 'hunter2' }] }

    expect(sanitizeInputRequests({ token: { method: 'elicitation/create', params } })).toEqual({
      token: {
        method: 'elicitation/create',
        params: { password: '[redacted]', nested: [{ api_key: '[redacted]' }] },
      },
    })
  })

  it('masks every string of a message that is not a string', () => {
    const message = { text: 'Send it to ada@example.com' }

    expect(sanitizeInputRequests({ a: { method: 'elicitation/create', params: { message } } })).toEqual({
      a: { method: 'elicitation/create', params: { message: { text: 'Send it to [redacted]' } } },
    })
  })
})
