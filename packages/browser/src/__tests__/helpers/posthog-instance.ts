// The library depends on having the module initialized before it can be used.
import '../../entrypoints/default-extensions'

import { PostHog, init_as_module } from '../../posthog-core'
import { PostHogConfig, RemoteConfig } from '../../types'
import { PostHogPersistence } from '../../posthog-persistence'
import { assignableWindow } from '../../utils/globals'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'

export const createPosthogInstance = async (
    // Use a random UUID for the token, such that we don't have to worry
    // about collisions between test cases.
    token: string = uuidv7(),
    config: Partial<PostHogConfig> = {},
    remoteConfig: Partial<RemoteConfig> = {}
): Promise<PostHog> => {
    // We need to create a new instance of the library for each test, to ensure
    // that they are isolated from each other. The way the library is currently
    // written, we first create an instance, then call init on it which then
    // creates another instance.
    const posthog = new PostHog()

    // NOTE: Temporary change whilst testing remote config
    assignableWindow._POSTHOG_REMOTE_CONFIG = {
        [token]: {
            config: createRemoteConfig({ autocapture_opt_out: false, ...remoteConfig }),
            siteApps: [],
        },
    }

    return await new Promise<PostHog>((resolve) =>
        posthog.init(
            token,
            {
                request_batching: false,
                api_host: 'http://localhost',
                disable_surveys: true,
                disable_surveys_automatic_display: false,
                disable_conversations: true,
                before_send: () => {
                    // if we don't return null here, requests will be sent
                    // but can't go anywhere, and we get console output in tests,
                    // but it's just noise
                    return null
                },
                ...config,
                loaded: (p) => {
                    config.loaded?.(p)

                    resolve(requirePostHogInstance(p))
                },
            },
            'test-' + token
        )
    )
}

export function createRemoteConfig(overrides: Partial<RemoteConfig> = {}): RemoteConfig {
    return {
        supportedCompression: [],
        toolbarParams: {},
        toolbarVersion: 'toolbar',
        isAuthenticated: false,
        siteApps: [],
        ...overrides,
    }
}

export function requirePostHogInstance(instance: unknown): PostHog {
    if (!(instance instanceof PostHog)) {
        throw new Error('Expected a real PostHog instance')
    }
    return instance
}

const posthog = init_as_module()
export const defaultPostHog = (): PostHog => posthog

export const createMockPostHog = (overrides: Partial<PostHog> = {}): PostHog =>
    ({
        config: {
            token: 'test-token',
            api_host: 'https://test.com',
        } as PostHogConfig,
        get_distinct_id: () => 'test-distinct-id',
        capture: vi.fn(),
        is_capturing: vi.fn(() => true),
        has_opted_out_capturing: vi.fn(() => false),
        reloadFeatureFlags: vi.fn(),
        _send_request: vi.fn(),
        onFeatureFlags: vi.fn().mockReturnValue(() => {}),
        ...overrides,
    }) as PostHog

export const createMockConfig = (overrides: Partial<PostHogConfig> = {}): PostHogConfig =>
    ({
        token: 'test-token',
        api_host: 'https://test.com',
        ...overrides,
    }) as PostHogConfig

export const createMockPersistence = (overrides: Partial<PostHogPersistence> = {}): PostHogPersistence =>
    ({
        register: vi.fn(),
        props: {},
        ...overrides,
    }) as PostHogPersistence
