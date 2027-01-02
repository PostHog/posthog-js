import React, { FunctionComponent } from 'react'
import { PostHogContext } from '../context'
import { addReactComponentStack } from '../helpers/react-component-stack'
import { isFunction } from '../utils/type-utils'

export type Properties = Record<string, any>

export type PostHogErrorBoundaryFallbackProps = {
    error: unknown
    exceptionEvent: unknown
    componentStack: string
    /** Retry rendering after the application repairs the error. This does not reset PostHog identity or session. */
    resetError?: () => void
}

export type PostHogErrorBoundaryProps = {
    children?: React.ReactNode | (() => React.ReactNode)
    fallback?: React.ReactNode | FunctionComponent<PostHogErrorBoundaryFallbackProps>
    additionalProperties?: Properties | ((error: unknown, errorInfo: React.ErrorInfo) => Properties)
}

type PostHogErrorBoundaryState = {
    componentStack: string | null
    exceptionEvent: unknown
    error: unknown
}

const INITIAL_STATE: PostHogErrorBoundaryState = {
    componentStack: null,
    exceptionEvent: null,
    error: null,
}

export const __POSTHOG_ERROR_MESSAGES = {
    INVALID_FALLBACK:
        '[PostHog.js][PostHogErrorBoundary] Invalid fallback prop, provide a valid React element or a function that returns a valid React element.',
}

export class PostHogErrorBoundary extends React.Component<PostHogErrorBoundaryProps, PostHogErrorBoundaryState> {
    static readonly __isPostHogErrorBoundary = true
    static contextType = PostHogContext
    declare context: React.ContextType<typeof PostHogContext>

    constructor(props: PostHogErrorBoundaryProps) {
        super(props)
        this.state = INITIAL_STATE
    }

    componentDidCatch(error: unknown, errorInfo: React.ErrorInfo) {
        const { additionalProperties } = this.props
        let currentProperties
        if (isFunction(additionalProperties)) {
            currentProperties = additionalProperties(error, errorInfo)
        } else if (typeof additionalProperties === 'object') {
            currentProperties = additionalProperties
        }
        const { client } = this.context
        const { componentStack } = errorInfo
        const exceptionEvent = client.captureException(addReactComponentStack(error, componentStack), currentProperties)
        this.setState({
            error,
            componentStack: componentStack ?? null,
            exceptionEvent,
        })
    }

    private _resetError = (): void => {
        this.setState(INITIAL_STATE)
    }

    public render(): React.ReactNode {
        const { children, fallback } = this.props
        const state = this.state

        if (state.componentStack == null) {
            return isFunction(children) ? children() : children
        }

        const element = isFunction(fallback)
            ? (React.createElement(fallback, {
                  error: state.error,
                  componentStack: state.componentStack,
                  exceptionEvent: state.exceptionEvent,
                  resetError: this._resetError,
              }) as React.ReactNode)
            : fallback

        if (React.isValidElement(element)) {
            return element as React.ReactElement
        }
        //oxlint-disable-next-line no-console
        console.warn(__POSTHOG_ERROR_MESSAGES.INVALID_FALLBACK)
        return <></>
    }
}
