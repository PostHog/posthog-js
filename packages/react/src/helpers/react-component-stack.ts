import { isUndefined } from '../utils/type-utils'

type ErrorWithCause = Error & { cause?: unknown }

const isError = (value: unknown): value is ErrorWithCause => {
    const tag = Object.prototype.toString.call(value)
    return (
        value instanceof Error ||
        tag === '[object Error]' ||
        tag === '[object Exception]' ||
        tag === '[object DOMException]' ||
        tag === '[object DOMError]'
    )
}

/**
 * Sets `error.name` in a way that also holds on pages where a browser extension has made
 * `Error.prototype.name` non-writable, where a plain `error.name = ...` throws in strict mode.
 * An own property on the instance shadows the prototype property. The descriptor matches what
 * a plain assignment produces, so the error is unchanged everywhere else.
 */
const defineErrorName = (error: Error, name: string): void => {
    try {
        Object.defineProperty(error, 'name', { value: name, writable: true, enumerable: true, configurable: true })
    } catch {
        // a page hostile enough to harden `Error.prototype` can also patch `Object.defineProperty`
    }
}

const setCause = (error: ErrorWithCause, cause: ErrorWithCause): void => {
    const seenErrors = new WeakSet<ErrorWithCause>()
    let currentError = error

    while (!seenErrors.has(currentError)) {
        seenErrors.add(currentError)

        if (!isError(currentError.cause)) {
            if (!isUndefined(currentError.cause)) {
                cause.cause = currentError.cause
            }
            try {
                currentError.cause = cause
            } catch {
                // Frozen or non-extensible errors cannot have `cause` assigned; keep the original error.
            }
            return
        }

        currentError = currentError.cause
    }
}

// Model React's component stack as a linked error so existing exception parsing and rendering can handle it.
export const addReactComponentStack = (error: unknown, componentStack?: string | null): unknown => {
    if (!componentStack) {
        return error
    }

    const componentStackError = new Error(
        isError(error) ? error.message : `Primitive value captured as exception: ${String(error)}`
    )
    defineErrorName(componentStackError, `React ErrorBoundary ${isError(error) ? error.name : 'Error'}`)
    componentStackError.stack = componentStack

    if (isError(error)) {
        setCause(error, componentStackError)
        return error
    }

    return componentStackError
}
