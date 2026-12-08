import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { detectDomain } from './index.ts'
import { isEgressBlocked } from './egress.ts'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

/** Stands in for the network: serves `routes` by URL and records every request that leaves. */
function stubNetwork(routes: Record<string, () => Response>): string[] {
  const requested: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    requested.push(url)
    return routes[url]?.() ?? new Response('not found', { status: 404 })
  }) as typeof fetch
  return requested
}

test('a public site that redirects to the metadata address is blocked', async () => {
  const requested = stubNetwork({
    'https://redirector.example/': () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } }),
  })
  const outcome = await detectDomain('redirector.example')
  assert.equal(outcome.outcome, 'blocked')
  assert.equal(outcome.blockSignal, 'egress-blocked')
  assert.match(outcome.error ?? '', /169\.254\.169\.254/)
  assert.deepEqual(requested, ['https://redirector.example/'])
})

test('a host that is a private IP literal is blocked before any request', async () => {
  const requested = stubNetwork({})
  for (const host of ['169.254.169.254', '127.0.0.1', '10.0.0.5', '192.168.1.1', '[::1]']) {
    const outcome = await detectDomain(host)
    assert.equal(outcome.outcome, 'blocked', host)
    assert.equal(outcome.blockSignal, 'egress-blocked', host)
  }
  assert.deepEqual(requested, [])
})

test('a plain network failure stays an error, not a block', async () => {
  globalThis.fetch = (async () => { throw new TypeError('fetch failed') }) as typeof fetch
  const outcome = await detectDomain('down.example')
  assert.equal(outcome.outcome, 'error')
  assert.equal(outcome.blockSignal, null)
})

test('isEgressBlocked reads the guard codes, also inside a cause', () => {
  const blocked = (code: string) => Object.assign(new Error(code), { code })
  assert.equal(isEgressBlocked(blocked('RUNTIME_FETCH_BLOCKED')), true)
  assert.equal(isEgressBlocked(blocked('RUNTIME_FETCH_TOO_MANY_REDIRECTS')), true)
  assert.equal(isEgressBlocked(new Error('BROWSER_RUN_FAILED', { cause: blocked('BROWSER_NETWORK_BLOCKED') })), true)
  assert.equal(isEgressBlocked(blocked('ETIMEDOUT')), false)
  assert.equal(isEgressBlocked('RUNTIME_FETCH_BLOCKED'), false)
})
