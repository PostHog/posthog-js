import { ErrorCoercer } from './coercers'
import { ErrorPropertiesBuilder } from './error-properties-builder'
import { chromeStackLineParser, createStackParser, nodeStackLineParser } from './parsers'
import { StackFrame } from './types'

describe('ErrorPropertiesBuilder', () => {
  describe('coerceUnknown', () => {
    const errorPropertiesBuilder = new ErrorPropertiesBuilder(
      [],
      createStackParser('web:javascript', chromeStackLineParser),
      []
    )

    function parseStack(error: Error): StackFrame[] | undefined {
      const ctx = { skipFirstLines: 1 }
      //@ts-expect-error: testing private method
      const exception = errorPropertiesBuilder.parseStacktrace(
        {
          type: 'Error',
          value: 'Whatever',
          stack: error.stack,
          synthetic: false,
        },
        ctx
      )
      return exception.stack
    }

    it('should parse stacktraces', () => {
      const syntheticError = new Error()
      const frames = parseStack(syntheticError)
      expect(frames).toBeDefined()
      // The test runner calls itself once per nested describe block, and the parser keeps one copy
      // of a repeated frame cycle, so those repeats count as a single frame here.
      expect(frames).toHaveLength(13)
    })
  })

  // An error a server throws can carry request input in its message. Read as a frame, a line of it would make the
  // Node SDK read source lines from any file the input names.
  it('parses no frame from the lines of a multiline message', () => {
    const builder = new ErrorPropertiesBuilder(
      [new ErrorCoercer()],
      createStackParser('node:javascript', nodeStackLineParser)
    )
    const error = new Error('Invalid name: x\n    at forged (/etc/passwd:1:1)')

    const frames = builder.buildFromUnknown(error).$exception_list[0]?.stacktrace?.frames ?? []

    expect(frames.map(({ filename }) => filename)).not.toContain('/etc/passwd')
    expect(frames.length).toBeGreaterThan(0)
  })
})
