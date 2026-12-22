// @vitest-environment node
import { PostHogLogs } from '../posthog-logs'
import type { PostHog } from '../posthog-core'
import { createLogsClient } from './helpers/logs-client'
import { RequestRouter } from '../utils/request-router'
import '../entrypoints/external-scripts-loader'

it('sends logs and settles flush() without a document', async () => {
    expect(typeof document).toBe('undefined')
    const instance = {
        __loaded: true,
        version: '1.0.0',
        config: { token: 'test-token', api_host: 'https://us.posthog.com' },
        is_capturing: () => true,
        get_distinct_id: () => 'worker',
        _send_request: vi.fn((options: any) => options.callback?.({ statusCode: 200 })),
    } as unknown as PostHog
    instance.requestRouter = new RequestRouter(instance)
    const logs = new PostHogLogs(instance)
    logs.setup(createLogsClient(instance))

    logs.captureLog({ body: 'worker log' })
    await logs.flush()

    expect(instance._send_request).toHaveBeenCalledTimes(1)
    logs.dispose()
})
