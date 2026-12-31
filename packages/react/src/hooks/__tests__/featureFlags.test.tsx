import * as React from 'react'
import type { Mock } from 'vitest'
import { render, renderHook, act } from '@testing-library/react'
import { PostHogProvider, PostHog } from '../../context'
import { isUndefined } from '../../utils/type-utils'
import {
    useFeatureFlagPayload,
    useFeatureFlagVariantKey,
    useFeatureFlagEnabled,
    useFeatureFlagResult,
    useActiveFeatureFlags,
} from '../index'

const ACTIVE_FEATURE_FLAGS = ['example_feature_true', 'multivariate_feature', 'example_feature_payload']

const FEATURE_FLAG_STATUS: Record<string, string | boolean> = {
    example_feature_true: true,
    example_feature_false: false,
    multivariate_feature: 'string-value',
    example_feature_payload: 'test',
}

const FEATURE_FLAG_PAYLOADS: Record<string, any> = {
    example_feature_payload: {
        id: 1,
        name: 'example_feature_1_payload',
        key: 'example_feature_1_payload',
    },
}

describe('feature flag hooks', () => {
    let posthog: PostHog
    let renderProvider: React.FC<{ children: React.ReactNode }>

    beforeEach(() => {
        posthog = {
            isFeatureEnabled: (flag: string) =>
                isUndefined(FEATURE_FLAG_STATUS[flag]) ? undefined : !!FEATURE_FLAG_STATUS[flag],
            getFeatureFlag: (flag: string) => FEATURE_FLAG_STATUS[flag],
            getFeatureFlagPayload: (flag: string) => FEATURE_FLAG_PAYLOADS[flag],
            getFeatureFlagResult: (flag: string) => {
                const value = FEATURE_FLAG_STATUS[flag]
                if (isUndefined(value)) {
                    return undefined
                }
                return {
                    key: flag,
                    enabled: !!value,
                    variant: typeof value === 'string' ? value : undefined,
                    payload: FEATURE_FLAG_PAYLOADS[flag],
                }
            },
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
            featureFlags: {
                getFlags: () => ACTIVE_FEATURE_FLAGS,
                hasLoadedFlags: true,
            } as unknown as PostHog['featureFlags'],
        } as unknown as PostHog

        renderProvider = ({ children }) => <PostHogProvider client={posthog}>{children}</PostHogProvider>
    })

    it.each([
        ['example_feature_true', true],
        ['example_feature_false', false],
        ['missing', undefined],
        ['multivariate_feature', true],
        ['example_feature_payload', true],
    ])('should get the boolean feature flag', (flag, expected) => {
        const { result } = renderHook(() => useFeatureFlagEnabled(flag), {
            wrapper: renderProvider,
        })
        expect(result.current).toEqual(expected)
    })

    it.each([
        ['example_feature_true', undefined],
        ['example_feature_false', undefined],
        ['missing', undefined],
        ['multivariate_feature', undefined],
        ['example_feature_payload', FEATURE_FLAG_PAYLOADS.example_feature_payload],
    ])('should get the payload feature flag', (flag, expected) => {
        const getter = vi.spyOn(posthog, 'getFeatureFlagResult')
        const { result } = renderHook(() => useFeatureFlagPayload(flag), {
            wrapper: renderProvider,
        })
        expect(result.current).toEqual(expected)
        expect(getter).toHaveBeenCalledTimes(2)
        expect(getter).toHaveBeenNthCalledWith(1, flag, { send_event: false })
        expect(getter).toHaveBeenNthCalledWith(2, flag, { send_event: false })
    })

    it('should return the active feature flags', () => {
        const { result } = renderHook(() => useActiveFeatureFlags(), {
            wrapper: renderProvider,
        })
        expect(result.current).toEqual(['example_feature_true', 'multivariate_feature', 'example_feature_payload'])
    })

    it.each([
        ['enabled_flag', true],
        ['disabled_flag', false],
        ['multivariate_flag', true],
    ])('should report bootstrap feature flag %s active status as %s', (flag, expected) => {
        const client = {
            onFeatureFlags: () => () => {},
            config: {
                bootstrap: {
                    featureFlags: {
                        enabled_flag: true,
                        disabled_flag: false,
                        multivariate_flag: 'variant-a',
                    },
                },
            },
            featureFlags: {
                getFlags: () => [],
                hasLoadedFlags: false,
            } as unknown as PostHog['featureFlags'],
        } as unknown as PostHog

        const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
            <PostHogProvider client={client}>{children}</PostHogProvider>
        )

        const { result } = renderHook(() => useActiveFeatureFlags(), { wrapper })
        expect(result.current.includes(flag)).toBe(expected)
    })

    it.each([
        ['example_feature_true', true],
        ['example_feature_false', false],
        ['missing', undefined],
        ['multivariate_feature', 'string-value'],
    ])('should get the feature flag variant key', (flag, expected) => {
        const { result } = renderHook(() => useFeatureFlagVariantKey(flag), {
            wrapper: renderProvider,
        })
        expect(result.current).toEqual(expected)
    })

    describe('when the flag or the client changes', () => {
        type FlagValues = Record<string, { value: string | boolean; payload?: any }>

        // Never calls back, like a client that is still waiting for flags, so only a read during render
        // can return the new value
        const createClient = (flags: FlagValues) =>
            ({
                isFeatureEnabled: (flag: string) => (flags[flag] ? !!flags[flag].value : undefined),
                getFeatureFlag: (flag: string) => flags[flag]?.value,
                getFeatureFlagResult: (flag: string) =>
                    flags[flag] && {
                        key: flag,
                        enabled: !!flags[flag].value,
                        variant: typeof flags[flag].value === 'string' ? flags[flag].value : undefined,
                        payload: flags[flag].payload,
                    },
                onFeatureFlags: () => () => {},
                featureFlags: { hasLoadedFlags: true },
            }) as unknown as PostHog

        const clientA = createClient({
            flag_a: { value: 'variant-a', payload: { name: 'A' } },
            flag_b: { value: false },
        })
        const clientB = createClient({ flag_a: { value: false } })

        const hooks: [string, (flag: string) => unknown, { a: unknown; b: unknown; missing: unknown }][] = [
            ['useFeatureFlagEnabled', (flag) => useFeatureFlagEnabled(flag), { a: true, b: false, missing: undefined }],
            [
                'useFeatureFlagEnabled with a default',
                (flag) => useFeatureFlagEnabled(flag, true),
                { a: true, b: false, missing: true },
            ],
            ['useFeatureFlagVariantKey', useFeatureFlagVariantKey, { a: 'variant-a', b: false, missing: undefined }],
            ['useFeatureFlagPayload', useFeatureFlagPayload, { a: { name: 'A' }, b: undefined, missing: undefined }],
            [
                'useFeatureFlagResult',
                (flag) => {
                    const result = useFeatureFlagResult(flag)
                    return result && [result.key, result.enabled, result.variant, result.payload]
                },
                {
                    a: ['flag_a', true, 'variant-a', { name: 'A' }],
                    b: ['flag_b', false, undefined, undefined],
                    missing: undefined,
                },
            ],
        ]

        // Records the value of every render, not only the last one
        const renderRecorded = (useValue: (flag: string) => unknown) => {
            const seen: unknown[] = []
            const Reader = ({ flag }: { flag: string }) => {
                seen.push(useValue(flag))
                return null
            }
            const tree = (client: PostHog, flag: string) => (
                <PostHogProvider client={client}>
                    <Reader flag={flag} />
                </PostHogProvider>
            )
            const { rerender } = render(tree(clientA, 'flag_a'))
            return (client: PostHog, flag: string) => {
                seen.length = 0
                rerender(tree(client, flag))
                return seen
            }
        }

        const expectOnly = (seen: unknown[], expected: unknown) => {
            expect(seen.length).toBeGreaterThan(0)
            seen.forEach((value) => expect(value).toEqual(expected))
        }

        it.each(hooks)('%s returns the value of the new flag right away', (_name, useValue, expected) => {
            const change = renderRecorded(useValue)
            expectOnly([...change(clientA, 'flag_b')], expected.b)
            expectOnly([...change(clientA, 'missing')], expected.missing)
            expectOnly([...change(clientA, 'flag_a')], expected.a)
        })

        it.each(hooks)('%s returns the value of the new client right away', (_name, useValue, expected) => {
            const change = renderRecorded(useValue)
            expectOnly([...change(clientB, 'flag_b')], expected.missing)
            expectOnly([...change(clientA, 'flag_b')], expected.b)
        })

        it('never pairs the enabled state of one flag with the payload of another', () => {
            const change = renderRecorded((flag) => [useFeatureFlagEnabled(flag), useFeatureFlagPayload(flag)])
            expectOnly([...change(clientA, 'flag_b')], [false, undefined])
            expectOnly([...change(clientA, 'flag_a')], [true, { name: 'A' }])
        })
    })

    describe('useFeatureFlagEnabled defaultValue', () => {
        // A client whose flags have loaded but where isFeatureEnabled returns undefined,
        // i.e. the flag is absent from the payload. The default beforeEach mock coerces
        // every result with `!!`, so it can never produce the undefined we need here.
        function renderWithUnknownFlag() {
            const client = {
                isFeatureEnabled: () => undefined,
                onFeatureFlags: () => () => {},
                featureFlags: {
                    hasLoadedFlags: true,
                } as unknown as PostHog['featureFlags'],
            } as unknown as PostHog

            // oxlint-disable-next-line react-js/display-name
            return ({ children }: { children: React.ReactNode }) => (
                <PostHogProvider client={client}>{children}</PostHogProvider>
            )
        }

        it.each([
            [false as boolean | undefined, false],
            [true as boolean | undefined, true],
            [undefined, undefined],
        ])('returns %s for an unknown flag when defaultValue is %s', (defaultValue, expected) => {
            const { result } = renderHook(() => useFeatureFlagEnabled('missing', defaultValue as boolean), {
                wrapper: renderWithUnknownFlag(),
            })
            expect(result.current).toBe(expected)
        })

        it('prefers the real flag value over the default', () => {
            const { result } = renderHook(() => useFeatureFlagEnabled('example_feature_false', true), {
                wrapper: renderProvider,
            })
            expect(result.current).toBe(false)
        })

        it('applies the default in the bootstrap branch when the flag is absent', () => {
            const client = {
                isFeatureEnabled: () => undefined,
                onFeatureFlags: () => () => {},
                config: {
                    bootstrap: {
                        featureFlags: { other_flag: true },
                    },
                },
                featureFlags: {
                    hasLoadedFlags: false,
                } as unknown as PostHog['featureFlags'],
            } as unknown as PostHog

            const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
                <PostHogProvider client={client}>{children}</PostHogProvider>
            )

            const { result } = renderHook(() => useFeatureFlagEnabled('my_flag', false), { wrapper })
            expect(result.current).toBe(false)
        })
    })

    describe('useFeatureFlagResult', () => {
        describe('bootstrap fallback', () => {
            function renderWithBootstrap(
                bootstrapFlags: Record<string, string | boolean>,
                bootstrapPayloads?: Record<string, any>
            ) {
                const client = {
                    getFeatureFlagResult: () => undefined,
                    onFeatureFlags: () => () => {},
                    config: {
                        bootstrap: {
                            featureFlags: bootstrapFlags,
                            featureFlagPayloads: bootstrapPayloads,
                        },
                    },
                    featureFlags: {
                        hasLoadedFlags: false,
                    } as unknown as PostHog['featureFlags'],
                } as unknown as PostHog

                const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
                    <PostHogProvider client={client}>{children}</PostHogProvider>
                )

                return wrapper
            }

            it('returns result for a boolean bootstrap flag', () => {
                const wrapper = renderWithBootstrap({ my_flag: true })
                const { result } = renderHook(() => useFeatureFlagResult('my_flag'), { wrapper })
                expect(result.current).toEqual({
                    key: 'my_flag',
                    enabled: true,
                    variant: undefined,
                    payload: undefined,
                })
            })

            it('returns result for a multivariate bootstrap flag', () => {
                const wrapper = renderWithBootstrap({ my_flag: 'variant-a' })
                const { result } = renderHook(() => useFeatureFlagResult('my_flag'), { wrapper })
                expect(result.current).toEqual({
                    key: 'my_flag',
                    enabled: true,
                    variant: 'variant-a',
                    payload: undefined,
                })
            })

            it('returns result for a disabled bootstrap flag', () => {
                const wrapper = renderWithBootstrap({ my_flag: false })
                const { result } = renderHook(() => useFeatureFlagResult('my_flag'), { wrapper })
                expect(result.current).toEqual({
                    key: 'my_flag',
                    enabled: false,
                    variant: undefined,
                    payload: undefined,
                })
            })

            it('includes payload from bootstrap data', () => {
                const payload = { color: 'blue' }
                const wrapper = renderWithBootstrap({ my_flag: true }, { my_flag: payload })
                const { result } = renderHook(() => useFeatureFlagResult('my_flag'), { wrapper })
                expect(result.current).toEqual({
                    key: 'my_flag',
                    enabled: true,
                    variant: undefined,
                    payload,
                })
            })

            it('returns undefined for a missing flag', () => {
                const wrapper = renderWithBootstrap({ other_flag: true })
                const { result } = renderHook(() => useFeatureFlagResult('my_flag'), { wrapper })
                expect(result.current).toBeUndefined()
            })
        })

        describe('flag updates', () => {
            it('re-renders when onFeatureFlags fires', () => {
                let capturedCallback: (() => void) | undefined
                const client = {
                    getFeatureFlagResult: vi.fn().mockReturnValue({
                        key: 'flag',
                        enabled: true,
                        variant: undefined,
                        payload: undefined,
                    }),
                    onFeatureFlags: (cb: () => void) => {
                        capturedCallback = cb
                        return () => {}
                    },
                    featureFlags: {
                        hasLoadedFlags: true,
                    } as unknown as PostHog['featureFlags'],
                } as unknown as PostHog

                const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
                    <PostHogProvider client={client}>{children}</PostHogProvider>
                )

                const { result } = renderHook(() => useFeatureFlagResult('flag'), { wrapper })
                expect(result.current).toEqual({
                    key: 'flag',
                    enabled: true,
                    variant: undefined,
                    payload: undefined,
                })
                ;(client.getFeatureFlagResult as Mock).mockReturnValue({
                    key: 'flag',
                    enabled: true,
                    variant: 'new-variant',
                    payload: undefined,
                })

                act(() => {
                    capturedCallback!()
                })

                expect(result.current).toEqual({
                    key: 'flag',
                    enabled: true,
                    variant: 'new-variant',
                    payload: undefined,
                })
            })
        })

        describe('cleanup', () => {
            it('unsubscribes from onFeatureFlags on unmount', () => {
                const unsubscribe = vi.fn()
                const client = {
                    getFeatureFlagResult: () => undefined,
                    onFeatureFlags: () => unsubscribe,
                    featureFlags: {
                        hasLoadedFlags: true,
                    } as unknown as PostHog['featureFlags'],
                } as unknown as PostHog

                const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
                    <PostHogProvider client={client}>{children}</PostHogProvider>
                )

                const { unmount } = renderHook(() => useFeatureFlagResult('flag'), { wrapper })
                expect(unsubscribe).not.toHaveBeenCalled()

                unmount()
                expect(unsubscribe).toHaveBeenCalledTimes(1)
            })
        })
    })
})
