import assert from 'node:assert/strict'
import dns from 'node:dns'
import { syncBuiltinESMExports } from 'node:module'
import { mock, test } from 'node:test'

// The Node build of `publicFetch` checks every DNS answer. `intranet.example` answers with a
// private address here, so the request must stop before it connects.
mock.method(dns, 'lookup', (hostname: string, options: unknown, callback: (error: Error | null, addresses: dns.LookupAddress[]) => void) => {
  callback(null, hostname === 'intranet.example' ? [{ address: '10.0.0.5', family: 4 }] : [])
})
syncBuiltinESMExports()

const { detectDomain } = await import('../../server/lib/scan/index.ts')

test('a host whose DNS answer is private is stored as blocked', async () => {
  const outcome = await detectDomain('intranet.example')
  assert.equal(outcome.outcome, 'blocked')
  assert.equal(outcome.blockSignal, 'egress-blocked')
  assert.match(outcome.error ?? '', /10\.0\.0\.5/)
})
