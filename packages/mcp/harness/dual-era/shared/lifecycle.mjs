// Process and HTTP plumbing every verifier shares: read a server's readiness
// line, wait for its captures, bound every request, and reap the server.
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'

// Hang guards, not speed limits: a healthy run never comes near them.
export const REQUEST_TIMEOUT_MS = 30_000
export const CAPTURE_TIMEOUT_MS = 10_000

const LISTENING = /MCP_HARNESS_LISTENING port=(\d+)(?: inspect=(\d+))?/

/**
 * Resolve with `{ port, inspectPort }` once the child prints
 * `MCP_HARNESS_LISTENING port=<n>[ inspect=<m>]`, or reject when it exits, errors
 * or stays silent for `timeoutMs`.
 *
 * It matches whole lines: a pipe may deliver `port=48` and `503 inspect=…` as two
 * chunks, and a match on the first would read port 48. The child's stdout stays
 * drained after the match, so a chatty server never blocks on a full pipe.
 */
export function waitForListening(child, { timeoutMs, requireInspect = false, echo = false }) {
  return new Promise((resolve, reject) => {
    let settled = false
    const settle = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.off('exit', onExit)
      child.off('error', onError)
      fn(value)
    }
    const onExit = (code, signal) =>
      settle(reject, new Error(`server exited (${signal ?? `code ${code}`}) before announcing a port`))
    const onError = (error) => settle(reject, error)
    const timer = setTimeout(
      () => settle(reject, new Error(`server announced no port within ${timeoutMs} ms`)),
      timeoutMs
    )
    child.once('exit', onExit)
    child.once('error', onError)

    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
      if (echo) process.stdout.write(`${line}\n`)
      const m = settled ? null : LISTENING.exec(line)
      if (!m) return
      if (requireInspect && !m[2]) {
        settle(reject, new Error(`server announced no inspect port: ${line}`))
        return
      }
      settle(resolve, { port: Number(m[1]), inspectPort: m[2] ? Number(m[2]) : null })
    })
  })
}

/**
 * SIGKILL the child and wait until it is gone. With `group`, kill its whole
 * process group too, even when the child itself already exited: a grandchild
 * may still hold the port.
 */
export async function stopChild(child, { group = false } = {}) {
  if (child.pid === undefined) return // never spawned
  const running = child.exitCode === null && child.signalCode === null
  const exited = running ? once(child, 'exit') : null
  try {
    if (group) process.kill(-child.pid, 'SIGKILL')
    else if (running) child.kill('SIGKILL')
  } catch {
    if (running) child.kill('SIGKILL')
  }
  await exited
}

/** `fetch` with a deadline, so a wedged server fails the row instead of hanging the lane. */
export function fetchWithin(url, init = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  return fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
}

/** GET a route and discard the body, so the connection is released. */
export async function touch(url) {
  const res = await fetchWithin(url)
  await res.body?.cancel()
  return res
}

/** Poll `<base>/__events` until the server answers at all, for up to `timeoutMs`. */
export async function waitUntilServing(base, { timeoutMs }) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      await touch(`${base}/__events`)
      return true
    } catch {
      await sleep(100)
    }
  }
  return false
}

/**
 * Poll the recorder at `<base>/__events` until `ready(state)` holds, and return
 * that state. On the deadline, return the last state read and let the assertions
 * name what is missing: a capture that never arrives is a red cell, not a hang.
 */
export async function waitForEvents(base, ready, { timeoutMs = CAPTURE_TIMEOUT_MS } = {}) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const state = await (await fetchWithin(`${base}/__events`)).json()
    if (ready(state) || Date.now() >= deadline) return state
    await sleep(25)
  }
}
