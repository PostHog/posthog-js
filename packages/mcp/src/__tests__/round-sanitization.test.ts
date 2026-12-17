import { SCAN_MARGIN, sanitizeBounded, sanitizeInputRequests, sanitizeName } from '../extensions/round-sanitization'

describe('sanitizeBounded', () => {
  it.each([
    ['name', 256],
    ['message', 2048],
  ])('sanitizes no more of a 1 MB %s than its limit and the scan margin', (_kind, limit) => {
    const read: number[] = []
    sanitizeBounded('a1 2 3-4 '.repeat(110_000), limit, (text) => {
      read.push(text.length)
      return text
    })

    expect(read).not.toHaveLength(0)
    expect(Math.max(...read)).toBeLessThanOrEqual(limit + SCAN_MARGIN)
  })
})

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
