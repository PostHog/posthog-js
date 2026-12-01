import { normalizeRequestPath } from '@/extensions/url-utils'

describe('url-utils', () => {
  describe('normalizeRequestPath', () => {
    it.each([
      {
        name: 'always strips search and preserves hash by default',
        input: '/api/items?token=secret#details',
        disableCaptureUrlHashes: false,
        expected: '/api/items#details',
      },
      {
        name: 'always strips search and strips hash when disableCaptureUrlHashes is enabled',
        input: '/api/items?token=secret#details',
        disableCaptureUrlHashes: true,
        expected: '/api/items',
      },
      {
        name: 'strips search without a hash by default',
        input: '/api/items?token=secret',
        disableCaptureUrlHashes: false,
        expected: '/api/items',
      },
      {
        name: 'strips search without a hash when disableCaptureUrlHashes is enabled',
        input: '/api/items?token=secret',
        disableCaptureUrlHashes: true,
        expected: '/api/items',
      },
      {
        name: 'keeps an encoded question mark in the path',
        input: '/files/a%3Fb?x=1',
        disableCaptureUrlHashes: false,
        expected: '/files/a%3Fb',
      },
      {
        name: 'does not treat hashes before question marks as search params by default',
        input: '/api/items#details?token=secret',
        disableCaptureUrlHashes: false,
        expected: '/api/items#details?token=secret',
      },
      {
        name: 'strips hash before question marks when disableCaptureUrlHashes is enabled',
        input: '/api/items#details?token=secret',
        disableCaptureUrlHashes: true,
        expected: '/api/items',
      },
      {
        name: 'passes through undefined when hash stripping is disabled',
        input: undefined,
        disableCaptureUrlHashes: false,
        expected: undefined,
      },
      {
        name: 'passes through undefined when hash stripping is enabled',
        input: undefined,
        disableCaptureUrlHashes: true,
        expected: undefined,
      },
    ])('$name', ({ input, disableCaptureUrlHashes, expected }) => {
      expect(normalizeRequestPath(input, disableCaptureUrlHashes)).toBe(expected)
    })
  })
})
