import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { lookup } from 'node:dns/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { routes, failure } from './binding.mjs'

export const protocol = 'sdk-compliance-v2-draft2'
const maxTimeout = 60000
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
function requireRequest(condition, message) {
    if (!condition) throw new Error(message)
}
function timeout(value) {
    requireRequest(Number.isInteger(value) && value > 0 && value <= maxTimeout, 'Invalid timeout_ms')
    return value
}
function identifier(value) {
    requireRequest(typeof value === 'string' && value.length > 0, 'Nonempty identifier required')
    return value
}

function decimal(token) {
    const [mantissa, exponent = '0'] = token.toLowerCase().split('e')
    const [whole, fraction = ''] = mantissa.split('.')
    const digits = (whole.replace('-', '') + fraction).replace(/^0+/, '')
    if (!digits) return '0'
    const coefficient = digits.replace(/0+$/, '')
    return `${whole.startsWith('-') ? '-' : ''}${coefficient}e${Number(exponent) - fraction.length + digits.length - coefficient.length}`
}

function parseRequest(body) {
    let lossless = true
    const data = JSON.parse(body, (_key, value, context) => {
        if (typeof value === 'number') {
            // Check the original token before parsing or JSON IPC can hide precision loss.
            lossless &&=
                Number.isFinite(value) &&
                !Object.is(value, -0) &&
                (!Number.isInteger(value) || Number.isSafeInteger(value)) &&
                decimal(context.source) === decimal(String(value))
        }
        return value
    })
    return { data, lossless }
}

class Fixture {
    constructor(consumer, format) {
        const worker = new URL('./worker.mjs', import.meta.url).href
        const load =
            format === 'esm'
                ? "await import('posthog-node')"
                : "createRequire(process.cwd() + '/package.json')('posthog-node')"
        this.child = spawn(
            process.execPath,
            [
                '--input-type=module',
                '--eval',
                `import { createRequire } from 'node:module'; const { PostHog } = ${load}; const { start } = await import(${JSON.stringify(worker)}); start(PostHog)`,
            ],
            {
                cwd: consumer,
                stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
            }
        )
        this.calls = new Set()
        this.busy = false
        this.dead = false
        this.child.on('error', () => {
            this.dead = true
        })
        this.child.on('exit', () => {
            this.dead = true
        })
    }
    async exchange(message, milliseconds) {
        requireRequest(!this.dead && !this.busy, 'Fixture unavailable or busy')
        this.busy = true
        try {
            return await new Promise((resolveReply, reject) => {
                const cleanup = () => {
                    clearTimeout(timer)
                    this.child.off('message', reply)
                    this.child.off('error', failed)
                    this.child.off('exit', exited)
                }
                const failed = () => {
                    cleanup()
                    reject(new Error('SDK process failed'))
                }
                const exited = () => {
                    cleanup()
                    reject(new Error('SDK process exited'))
                }
                const reply = (response) => {
                    cleanup()
                    if (response.error) reject(new Error(response.error))
                    else resolveReply(response)
                }
                const timer = setTimeout(() => {
                    cleanup()
                    reject(new Error('SDK process deadline exceeded'))
                }, milliseconds)
                this.child.once('message', reply)
                this.child.once('error', failed)
                this.child.once('exit', exited)
                if (message)
                    this.child.send(message, (error) => {
                        if (error) failed()
                    })
            })
        } catch (error) {
            await this.stop()
            throw error
        } finally {
            this.busy = false
        }
    }
    async stop() {
        this.dead = true
        if (!this.child.pid || this.child.exitCode !== null || this.child.signalCode !== null) return
        const exited = once(this.child, 'exit').catch(() => {})
        this.child.kill('SIGKILL')
        await exited
    }
}

// The installed client's own /flags version decides the capability. Clients without the
// response format method, and consumers that cannot load, send the default v=2.
function requestsFlagsV4(consumer) {
    try {
        const { PostHog } = createRequire(resolve(consumer, 'package.json'))('posthog-node')
        return PostHog.prototype.getFlagsResponseFormat?.().version === 4
    } catch {
        return false
    }
}

// The installed client's own definitions request decides the capability: a client that sends
// exactly one v=2 evaluates config version 2 flags locally. The probe client takes public options
// only, and its fetch answers locally, so it never reaches the network.
async function requestsDefinitionsV2(consumer) {
    try {
        const { PostHog } = createRequire(resolve(consumer, 'package.json'))('posthog-node')
        if (typeof PostHog?.prototype?.reloadFeatureFlags !== 'function') return false
        const versions = []
        const client = new PostHog('phc_probe', {
            host: 'http://127.0.0.1:9',
            personalApiKey: 'phx_probe',
            featureFlagsPollingInterval: null,
            fetch: async (url) => {
                const { pathname, searchParams } = new URL(url)
                if (pathname === '/flags/definitions') versions.push(searchParams.getAll('v'))
                return { status: 503, headers: new Headers(), text: async () => '', json: async () => ({}) }
            },
        })
        try {
            await client.reloadFeatureFlags()
        } finally {
            await client.shutdown(5000)
        }
        return versions.length > 0 && versions.every((values) => values.length === 1 && values[0] === '2')
    } catch {
        return false
    }
}

export async function startServer({ consumer, format = 'cjs', host = '127.0.0.1', port = 8080 }) {
    requireRequest(['cjs', 'esm'].includes(format), 'Invalid POSTHOG_NODE_MODULE')
    requireRequest(typeof consumer === 'string' && consumer.length > 0, 'POSTHOG_NODE_CONSUMER required')
    requireRequest(Number.isInteger(port) && port >= 0 && port <= 65535, 'Invalid PORT')
    const localEvaluationV2 = await requestsDefinitionsV2(consumer)
    const profile = {
        id: 'node-analytics-v1',
        sdk_type: 'server',
        sdk_capabilities: [
            'capture_v1',
            'encoding_gzip',
            'flags_v2',
            ...(requestsFlagsV4(consumer) ? ['flags_response_v4'] : []),
            'flags_getter_remote_uncached',
            // Metadata only: setup and getters preserve omitted disableGeoip options.
            'flags_geoip_default_disabled',
            // The legacy payload getter returns the decoded JSON payload.
            'feature_flag_payloads',
            'flag_snapshot_value_scalar',
            'flag_snapshot_payload_decoded',
            'flag_snapshot_missing_undefined',
            'flag_snapshot_exposure_missing_absent',
            'flag_snapshot_enablement_default',
            'feature_flags_local_evaluation_v1',
            ...(localEvaluationV2 ? ['feature_flags_local_evaluation_v2'] : []),
            'feature_flags_known_absent_v1',
        ],
        fixture_capabilities: ['storage.empty.v1'],
    }
    const fixtures = new Map()
    let closing = false
    async function dispatch(path, data, lossless) {
        requireRequest(!closing, 'Adapter shutting down')
        requireRequest(object(data), 'JSON object required')
        requireRequest(path === '/v2/invoke' || lossless, 'Lossy JSON number')
        if (path === '/v2/negotiate') {
            requireRequest(data.protocol === protocol, 'Unsupported protocol')
            return {
                protocol,
                supported_routes: routes,
                profiles: [profile],
                max_timeout_ms: maxTimeout,
            }
        }
        const id = identifier(data.fixture_id)
        const milliseconds = timeout(data.timeout_ms)
        if (path === '/v2/fixtures/allocate') {
            identifier(data.case_id)
            requireRequest(data.profile_id === profile.id, 'Unknown profile')
            requireRequest(!fixtures.has(id), 'Duplicate fixture_id')
            const fixture = new Fixture(resolve(consumer), format)
            fixtures.set(id, fixture)
            const ready = await fixture.exchange(null, milliseconds)
            requireRequest(ready.ready === true, 'SDK process not ready')
            return { fixture_id: id }
        }
        const fixture = fixtures.get(id)
        requireRequest(fixture, 'Unknown fixture_id')
        if (path === '/v2/invoke') {
            identifier(data.call_id)
            requireRequest(!fixture.calls.has(data.call_id), 'Duplicate call_id')
            requireRequest(typeof data.route === 'string' && object(data.args), 'Invalid invocation')
            fixture.calls.add(data.call_id)
            if (!lossless)
                return {
                    fixture_id: id,
                    call_id: data.call_id,
                    completion: failure(
                        'blocked_fixture',
                        'number-representation',
                        'JSON number cannot be represented losslessly by the SDK binding'
                    ),
                }
            const { completion } = await fixture.exchange({ route: data.route, args: data.args }, milliseconds)
            return { fixture_id: id, call_id: data.call_id, completion }
        }
        if (path === '/v2/fixtures/close') {
            try {
                const closed = await fixture.exchange({ close: true }, milliseconds)
                requireRequest(closed.closed === true, 'SDK shutdown incomplete')
            } finally {
                await fixture.stop()
            }
            return { fixture_id: id }
        }
        throw new Error('Unknown endpoint')
    }
    const server = createServer(async (request, response) => {
        try {
            requireRequest(request.method === 'POST', 'POST required')
            let body = ''
            request.setEncoding('utf8')
            for await (const chunk of request) {
                body += chunk
                requireRequest(Buffer.byteLength(body) <= 1048576, 'Request too large')
            }
            const { data, lossless } = parseRequest(body)
            const result = await dispatch(request.url, data, lossless)
            response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result))
        } catch (error) {
            response
                .writeHead(400, { 'content-type': 'application/json' })
                .end(JSON.stringify({ error: error.message }))
        }
    })
    server.requestTimeout = maxTimeout
    // Use one socket and one actual port. Prefer IPv4 for DNS names: on IPv6
    // loopback-only Linux, clients may omit ::1 via AI_ADDRCONFIG.
    const addresses = await lookup(host, { all: true })
    const address = addresses.find(({ family }) => family === 4) ?? addresses[0]
    server.listen({ host: address.address, port, ipv6Only: false })
    await once(server, 'listening')
    return {
        server,
        address: server.address(),
        async close() {
            closing = true
            await Promise.all([...fixtures.values()].map((fixture) => fixture.stop()))
            server.closeAllConnections()
            await new Promise((done) => server.close(done))
        },
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const adapter = await startServer({
        consumer: process.env.POSTHOG_NODE_CONSUMER,
        format: process.env.POSTHOG_NODE_MODULE ?? 'cjs',
        host: process.env.HOST ?? '127.0.0.1',
        port: Number(process.env.PORT ?? 8080),
    })
    process.stdout.write(JSON.stringify({ protocol, ...adapter.address }) + '\n')
    for (const signal of ['SIGINT', 'SIGTERM'])
        process.once(signal, async () => {
            await adapter.close()
            process.exitCode = 0
        })
}
