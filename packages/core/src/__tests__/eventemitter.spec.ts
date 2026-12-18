import { SimpleEventEmitter } from '../eventemitter'

describe('SimpleEventEmitter', () => {
  it('catches throwing listeners and still invokes remaining listeners', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const emitter = new SimpleEventEmitter()
      const boom = new Error('listener boom')
      const secondListener = vi.fn()
      const wildcardListener = vi.fn()

      emitter.on('capture', () => {
        throw boom
      })
      emitter.on('capture', secondListener)
      emitter.on('*', wildcardListener)

      expect(() => emitter.emit('capture', { event: 'test' })).not.toThrow()
      expect(secondListener).toHaveBeenCalledWith({ event: 'test' })
      expect(wildcardListener).toHaveBeenCalledWith('capture', { event: 'test' })
      expect(errorSpy).toHaveBeenCalledWith('[PostHog]', 'Error in "capture" event listener', boom)
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('catches throwing wildcard listeners and still invokes remaining wildcard listeners', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const emitter = new SimpleEventEmitter()
      const boom = new Error('wildcard boom')
      const secondWildcard = vi.fn()

      emitter.on('*', () => {
        throw boom
      })
      emitter.on('*', secondWildcard)

      expect(() => emitter.emit('capture', { event: 'test' })).not.toThrow()
      expect(secondWildcard).toHaveBeenCalledWith('capture', { event: 'test' })
      expect(errorSpy).toHaveBeenCalledWith('[PostHog]', 'Error in "capture" event listener', boom)
    } finally {
      errorSpy.mockRestore()
    }
  })
})
