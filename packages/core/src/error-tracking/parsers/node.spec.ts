import { nodeStackLineParser } from './node'

describe('nodeStackLineParser', () => {
  it.each([
    ['C:\\app\\node_modules\\dep\\index.js', false],
    ['C:/app/node_modules/dep/index.js', false],
    ['/app/node_modules/dep/index.js', false],
    ['C:\\app\\src\\index.js', true],
    ['/app/my_node_modules/src/index.js', true],
  ])('classifies %s by its path segments', (filename, inApp) => {
    expect(nodeStackLineParser(`at run (${filename}:12:4)`, 'node:javascript')).toMatchObject({
      filename,
      in_app: inApp,
    })
  })

  it.each([
    ['at async Promise.all (index 3)', 'Promise.all'],
    ['at async Promise.all (index 472)', 'Promise.all'],
    ['at async Promise.any (index 11)', 'Promise.any'],
  ])('canonicalizes the V8 Promise index in %s', (line, functionName) => {
    expect(nodeStackLineParser(line, 'node:javascript')).toEqual({
      filename: 'node:internal/promise',
      module: undefined,
      function: functionName,
      lineno: undefined,
      colno: undefined,
      in_app: false,
      platform: 'node:javascript',
    })
  })

  it.each([
    ['at async (/app/server/api/handler.ts:91:27)', 'async'],
    ['at async (work) (/app/server/api/handler.ts:91:27)', '(work)'],
  ])('parses the function name and filename in %s', (line, functionName) => {
    expect(nodeStackLineParser(line, 'node:javascript')).toEqual({
      filename: '/app/server/api/handler.ts',
      module: undefined,
      function: functionName,
      lineno: 91,
      colno: 27,
      in_app: true,
      platform: 'node:javascript',
    })
  })

  it.each([
    ['at handler (/srv/app/100%/handler.js:10:5)', '/srv/app/100%/handler.js'],
    ['at handler (/srv/app/50%off/handler.js:10:5)', '/srv/app/50%off/handler.js'],
    ['at handler (file:///srv/my%20app/handler.js:10:5)', '/srv/my app/handler.js'],
  ])('keeps the frame when the path has a percent sign in %s', (line, filename) => {
    expect(nodeStackLineParser(line, 'node:javascript')).toEqual({
      filename,
      module: undefined,
      function: 'handler',
      lineno: 10,
      colno: 5,
      in_app: true,
      platform: 'node:javascript',
    })
  })
})
