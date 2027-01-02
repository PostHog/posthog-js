import * as React from 'react'
import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { PostHogProvider, PostHog } from '../../context'
import { PostHogFeature } from '../'
import '@testing-library/jest-dom'

const FEATURE_FLAG_STATUS: Record<string, string | boolean> = {
    multivariate_feature: 'string-value',
    example_feature_payload: 'test',
    test: true,
    test_false: false,
}

const FEATURE_FLAG_PAYLOADS: Record<string, any> = {
    example_feature_payload: {
        id: 1,
        name: 'example_feature_1_payload',
        key: 'example_feature_1_payload',
    },
}

describe('PostHogFeature component', () => {
    let posthog: PostHog

    const renderWith = (instance: PostHog, flag = 'test', matchValue: string | boolean | undefined = true) =>
        render(
            <PostHogProvider client={instance}>
                <PostHogFeature flag={flag} match={matchValue}>
                    <div data-testid="helloDiv">Hello</div>
                </PostHogFeature>
            </PostHogProvider>
        )

    beforeEach(() => {
        // IntersectionObserver isn't available in test environment
        const mockIntersectionObserver = vi.fn()
        mockIntersectionObserver.mockReturnValue({
            observe: () => null,
            unobserve: () => null,
            disconnect: () => null,
        })

        // oxlint-disable-next-line compat/compat
        window.IntersectionObserver = mockIntersectionObserver

        posthog = {
            isFeatureEnabled: (flag: string) => !!FEATURE_FLAG_STATUS[flag],
            getFeatureFlag: (flag: string) => FEATURE_FLAG_STATUS[flag],
            getFeatureFlagPayload: (flag: string) => FEATURE_FLAG_PAYLOADS[flag],
            getFeatureFlagResult: (flag: string) => ({
                key: flag,
                enabled: !!FEATURE_FLAG_STATUS[flag],
                variant:
                    typeof FEATURE_FLAG_STATUS[flag] === 'string' ? (FEATURE_FLAG_STATUS[flag] as string) : undefined,
                payload: FEATURE_FLAG_PAYLOADS[flag],
            }),
            onFeatureFlags: (callback: any) => {
                const activeFlags: string[] = []
                for (const flag in FEATURE_FLAG_STATUS) {
                    if (FEATURE_FLAG_STATUS[flag]) {
                        activeFlags.push(flag)
                    }
                }
                callback(activeFlags)
                return () => {}
            },
            capture: vi.fn(),
            featureFlags: {
                hasLoadedFlags: true,
            },
        } as unknown as PostHog
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    const featureTree = (flag: string, props: Partial<React.ComponentProps<typeof PostHogFeature>> = {}) => (
        <PostHogProvider client={posthog}>
            <PostHogFeature flag={flag} {...props}>
                {props.children ?? <div data-testid="helloDiv">Hello</div>}
            </PostHogFeature>
        </PostHogProvider>
    )

    // Reports the element as visible as soon as it is observed
    const stubVisibleObserver = () =>
        vi.stubGlobal(
            'IntersectionObserver',
            vi.fn((callback) => ({
                observe: () => callback([{ isIntersecting: true }]),
                unobserve: () => null,
                disconnect: () => null,
            }))
        )

    const captured = () =>
        vi.mocked(posthog.capture).mock.calls.map(([event, properties]) => [event, properties?.feature_flag])

    it('should track interactions with the feature component', () => {
        renderWith(posthog)

        fireEvent.click(screen.getByTestId('helloDiv'))
        expect(posthog.capture).toHaveBeenCalledWith('$feature_interaction', {
            feature_flag: 'test',
            $set: { '$feature_interaction/test': true },
        })
        expect(posthog.capture).toHaveBeenCalledTimes(1)
    })

    it('should not fire for every interaction with the feature component', () => {
        renderWith(posthog)

        fireEvent.click(screen.getByTestId('helloDiv'))
        expect(posthog.capture).toHaveBeenCalledWith('$feature_interaction', {
            feature_flag: 'test',
            $set: { '$feature_interaction/test': true },
        })
        expect(posthog.capture).toHaveBeenCalledTimes(1)

        fireEvent.click(screen.getByTestId('helloDiv'))
        fireEvent.click(screen.getByTestId('helloDiv'))
        fireEvent.click(screen.getByTestId('helloDiv'))
        expect(posthog.capture).toHaveBeenCalledTimes(1)
    })

    it.each(['helloDiv', 'worldDiv'])('tracks the first interaction from %s once per component', (firstChild) => {
        render(
            <PostHogProvider client={posthog}>
                <PostHogFeature flag={'test'} match={true}>
                    <div data-testid="helloDiv">Hello</div>
                    <div data-testid="worldDiv">World!</div>
                </PostHogFeature>
            </PostHogProvider>
        )

        fireEvent.click(screen.getByTestId(firstChild))
        fireEvent.click(screen.getByTestId('helloDiv'))
        fireEvent.click(screen.getByTestId('worldDiv'))
        fireEvent.click(screen.getByTestId('worldDiv'))
        fireEvent.click(screen.getByTestId('worldDiv'))
        expect(posthog.capture).toHaveBeenCalledWith('$feature_interaction', {
            feature_flag: 'test',
            $set: { '$feature_interaction/test': true },
        })
        expect(posthog.capture).toHaveBeenCalledTimes(1)
    })

    it('should track interactions and call the onClick passed to the component', () => {
        const onClick = vi.fn()
        render(featureTree('test', { onClick }))

        fireEvent.click(screen.getByTestId('helloDiv'))
        fireEvent.click(screen.getByTestId('helloDiv'))
        expect(onClick).toHaveBeenCalledTimes(2)
        expect(posthog.capture).toHaveBeenCalledWith('$feature_interaction', {
            feature_flag: 'test',
            $set: { '$feature_interaction/test': true },
        })
        expect(posthog.capture).toHaveBeenCalledTimes(1)
    })

    it('should call the onClick passed to the component when interaction tracking is off', () => {
        const onClick = vi.fn()
        render(featureTree('test', { onClick, trackInteraction: false, trackView: false }))

        fireEvent.click(screen.getByTestId('helloDiv'))
        expect(onClick).toHaveBeenCalledTimes(1)
        expect(posthog.capture).not.toHaveBeenCalled()
    })

    it('should track views and interactions again when the flag prop changes', () => {
        stubVisibleObserver()

        const { rerender } = render(featureTree('test'))
        fireEvent.click(screen.getByTestId('helloDiv'))
        rerender(featureTree('multivariate_feature'))
        fireEvent.click(screen.getByTestId('helloDiv'))
        // Rendering the same flag again must not send the events twice
        rerender(featureTree('multivariate_feature'))
        fireEvent.click(screen.getByTestId('helloDiv'))

        expect(captured()).toEqual([
            ['$feature_view', 'test'],
            ['$feature_interaction', 'test'],
            ['$feature_view', 'multivariate_feature'],
            ['$feature_interaction', 'multivariate_feature'],
        ])
        expect(posthog.capture).toHaveBeenNthCalledWith(3, '$feature_view', {
            feature_flag: 'multivariate_feature',
            feature_flag_variant: 'string-value',
            $set: { '$feature_view/multivariate_feature': 'string-value' },
        })
        expect(posthog.capture).toHaveBeenNthCalledWith(4, '$feature_interaction', {
            feature_flag: 'multivariate_feature',
            feature_flag_variant: 'string-value',
            $set: { '$feature_interaction/multivariate_feature': 'string-value' },
        })
    })

    it('should track a flag again when it comes back after another flag that was not clicked', () => {
        const { rerender } = render(featureTree('test'))
        fireEvent.click(screen.getByTestId('helloDiv'))
        rerender(featureTree('multivariate_feature'))
        rerender(featureTree('test'))
        fireEvent.click(screen.getByTestId('helloDiv'))

        expect(captured()).toEqual([
            ['$feature_interaction', 'test'],
            ['$feature_interaction', 'test'],
        ])
    })

    it('should not track again when Activity hides and shows the same flag', () => {
        let notifyVisible: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null
        vi.stubGlobal(
            'IntersectionObserver',
            vi.fn((callback) => ({
                observe: () => {
                    notifyVisible = callback
                },
                unobserve: () => null,
                disconnect: () => {
                    if (notifyVisible === callback) notifyVisible = null
                },
            }))
        )
        const activityTree = (mode: 'visible' | 'hidden') => (
            <React.Activity mode={mode}>{featureTree('test')}</React.Activity>
        )

        const { rerender } = render(activityTree('visible'))
        notifyVisible!([{ isIntersecting: true }])
        fireEvent.click(screen.getByTestId('helloDiv'))
        rerender(activityTree('hidden'))
        expect(notifyVisible).toBeNull()
        rerender(activityTree('visible'))
        notifyVisible!([{ isIntersecting: true }])
        fireEvent.click(screen.getByTestId('helloDiv'))

        expect(captured()).toEqual([
            ['$feature_view', 'test'],
            ['$feature_interaction', 'test'],
        ])
    })

    it('should track each flag once in StrictMode', () => {
        stubVisibleObserver()

        const { rerender } = render(<React.StrictMode>{featureTree('test')}</React.StrictMode>)
        rerender(<React.StrictMode>{featureTree('multivariate_feature')}</React.StrictMode>)

        expect(captured()).toEqual([
            ['$feature_view', 'test'],
            ['$feature_view', 'multivariate_feature'],
        ])
    })

    it('should show the fallback and track nothing when the flag prop changes to a disabled flag', () => {
        stubVisibleObserver()
        const fallback = <div data-testid="fallback">Nope</div>

        const { rerender } = render(featureTree('test', { fallback }))
        rerender(featureTree('test_false', { fallback }))
        fireEvent.click(screen.getByTestId('fallback'))

        expect(screen.queryByTestId('helloDiv')).not.toBeInTheDocument()
        expect(captured()).toEqual([['$feature_view', 'test']])
    })

    it('should never pass the payload of the previous flag to children', () => {
        const children = vi.fn(() => null)

        const { rerender } = render(featureTree('example_feature_payload', { children }))
        expect(children).toHaveBeenLastCalledWith(FEATURE_FLAG_PAYLOADS.example_feature_payload)
        children.mockClear()
        rerender(featureTree('test', { children }))

        expect(children).toHaveBeenCalled()
        expect(children).not.toHaveBeenCalledWith(FEATURE_FLAG_PAYLOADS.example_feature_payload)
    })

    it.each([
        { slot: 'children', from: 'test', to: 'multivariate_feature' },
        { slot: 'fallback', from: 'test_false', to: 'nonexistent_flag' },
    ])('should keep the state of $slot when the flag prop changes', ({ slot, from, to }) => {
        const onMount = vi.fn()
        const Counter = () => {
            const [count, setCount] = useState(0)
            React.useEffect(onMount, [])
            return (
                <button data-testid="counter" onClick={() => setCount((c) => c + 1)}>
                    {count}
                </button>
            )
        }

        const { rerender } = render(featureTree(from, { [slot]: <Counter /> }))
        fireEvent.click(screen.getByTestId('counter'))
        rerender(featureTree(to, { [slot]: <Counter /> }))

        expect(screen.getByTestId('counter')).toHaveTextContent('1')
        expect(onMount).toHaveBeenCalledTimes(1)
    })

    it('should not fire events when interaction is disabled', () => {
        render(
            <PostHogProvider client={posthog}>
                <PostHogFeature flag={'test'} match={true} trackInteraction={false}>
                    <div data-testid="helloDiv">Hello</div>
                </PostHogFeature>
            </PostHogProvider>
        )

        fireEvent.click(screen.getByTestId('helloDiv'))
        expect(posthog.capture).not.toHaveBeenCalled()

        fireEvent.click(screen.getByTestId('helloDiv'))
        fireEvent.click(screen.getByTestId('helloDiv'))
        fireEvent.click(screen.getByTestId('helloDiv'))
        expect(posthog.capture).not.toHaveBeenCalled()
    })

    it('should fire events when interaction is disabled but re-enabled after', () => {
        const DynamicUpdateComponent = () => {
            const [trackInteraction, setTrackInteraction] = useState(false)

            return (
                <>
                    <div
                        data-testid="clicker"
                        onClick={() => {
                            setTrackInteraction(true)
                        }}
                    >
                        Click me
                    </div>
                    <PostHogFeature flag={'test'} match={true} trackInteraction={trackInteraction}>
                        <div data-testid="helloDiv">Hello</div>
                    </PostHogFeature>
                </>
            )
        }

        render(
            <PostHogProvider client={posthog}>
                <DynamicUpdateComponent />
            </PostHogProvider>
        )

        fireEvent.click(screen.getByTestId('helloDiv'))
        expect(posthog.capture).not.toHaveBeenCalled()

        fireEvent.click(screen.getByTestId('clicker'))
        fireEvent.click(screen.getByTestId('helloDiv'))
        fireEvent.click(screen.getByTestId('helloDiv'))
        expect(posthog.capture).toHaveBeenCalledWith('$feature_interaction', {
            feature_flag: 'test',
            $set: { '$feature_interaction/test': true },
        })
        expect(posthog.capture).toHaveBeenCalledTimes(1)
    })

    it('should not show the feature component if the flag is not enabled', () => {
        const { container } = renderWith(posthog, 'test_value')
        expect(screen.queryByTestId('helloDiv')).not.toBeInTheDocument()
        expect(posthog.capture).not.toHaveBeenCalled()
        expect(container).toBeEmptyDOMElement()
    })

    it('should fallback when provided', () => {
        render(
            <PostHogProvider client={posthog}>
                <PostHogFeature flag={'test_false'} match={true} fallback={<div data-testid="nope">Nope</div>}>
                    <div data-testid="helloDiv">Hello</div>
                </PostHogFeature>
            </PostHogProvider>
        )

        expect(screen.queryByTestId('helloDiv')).not.toBeInTheDocument()
        expect(posthog.capture).not.toHaveBeenCalled()

        fireEvent.click(screen.getByTestId('nope'))
        expect(posthog.capture).not.toHaveBeenCalled()
    })

    it('should handle showing multivariate flags with bool match', () => {
        renderWith(posthog, 'multivariate_feature')

        expect(screen.queryByTestId('helloDiv')).not.toBeInTheDocument()
        expect(posthog.capture).not.toHaveBeenCalled()
    })

    it('should handle showing multivariate flags with incorrect match', () => {
        renderWith(posthog, 'multivariate_feature', 'string-valueCXCC')

        expect(screen.queryByTestId('helloDiv')).not.toBeInTheDocument()
        expect(posthog.capture).not.toHaveBeenCalled()
    })

    it('should handle showing multivariate flags', () => {
        renderWith(posthog, 'multivariate_feature', 'string-value')

        expect(screen.queryByTestId('helloDiv')).toBeInTheDocument()
        expect(posthog.capture).not.toHaveBeenCalled()

        fireEvent.click(screen.getByTestId('helloDiv'))
        expect(posthog.capture).toHaveBeenCalledWith('$feature_interaction', {
            feature_flag: 'multivariate_feature',
            feature_flag_variant: 'string-value',
            $set: { '$feature_interaction/multivariate_feature': 'string-value' },
        })
        expect(posthog.capture).toHaveBeenCalledTimes(1)
    })

    it('should handle payload flags', () => {
        render(
            <PostHogProvider client={posthog}>
                <PostHogFeature flag={'example_feature_payload'} match={'test'}>
                    {(payload: any) => {
                        return <div data-testid={`hi_${payload.name}`}>Hullo</div>
                    }}
                </PostHogFeature>
            </PostHogProvider>
        )

        expect(screen.queryByTestId('hi_example_feature_1_payload')).toBeInTheDocument()
        expect(posthog.capture).not.toHaveBeenCalled()

        fireEvent.click(screen.getByTestId('hi_example_feature_1_payload'))
        expect(posthog.capture).toHaveBeenCalledTimes(1)
    })

    it('should not render when flag does not exist and no match is specified', () => {
        render(
            <PostHogProvider client={posthog}>
                <PostHogFeature flag={'nonexistent_flag'}>
                    <div data-testid="helloDiv">Hello</div>
                </PostHogFeature>
            </PostHogProvider>
        )

        expect(screen.queryByTestId('helloDiv')).not.toBeInTheDocument()
        expect(posthog.capture).not.toHaveBeenCalled()
    })

    it('should render fallback when flag does not exist (like new-cta example)', () => {
        render(
            <PostHogProvider client={posthog}>
                <PostHogFeature flag={'new-cta'} fallback={<div data-testid="oldButton">Old Button</div>}>
                    <div data-testid="newButton">New Button</div>
                </PostHogFeature>
            </PostHogProvider>
        )

        expect(screen.queryByTestId('newButton')).not.toBeInTheDocument()
        expect(screen.queryByTestId('oldButton')).toBeInTheDocument()
        expect(posthog.capture).not.toHaveBeenCalled()
    })

    it('should render fallback when the flag evaluates to false and no match is specified', () => {
        render(
            <PostHogProvider client={posthog}>
                <PostHogFeature flag={'test_false'} fallback={<div data-testid="oldButton">Old Button</div>}>
                    <div data-testid="newButton">New Button</div>
                </PostHogFeature>
            </PostHogProvider>
        )

        expect(screen.queryByTestId('newButton')).not.toBeInTheDocument()
        expect(screen.queryByTestId('oldButton')).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('oldButton'))
        expect(posthog.capture).not.toHaveBeenCalled()
    })

    it('should render content for any enabled value when no match is specified', () => {
        render(
            <PostHogProvider client={posthog}>
                <PostHogFeature flag={'test'}>
                    <div data-testid="booleanFlag">Boolean flag</div>
                </PostHogFeature>
                <PostHogFeature flag={'multivariate_feature'}>
                    <div data-testid="multivariateFlag">Multivariate flag</div>
                </PostHogFeature>
            </PostHogProvider>
        )

        expect(screen.queryByTestId('booleanFlag')).toBeInTheDocument()
        expect(screen.queryByTestId('multivariateFlag')).toBeInTheDocument()
    })

    it('should render content when match=false and flag variant is false', () => {
        render(
            <PostHogProvider client={posthog}>
                <PostHogFeature flag={'test_false'} match={false}>
                    <div data-testid="disabledUI">Show when disabled</div>
                </PostHogFeature>
            </PostHogProvider>
        )

        expect(screen.queryByTestId('disabledUI')).toBeInTheDocument()
    })
})
