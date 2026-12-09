import assert from 'node:assert/strict'
import { test } from 'node:test'

// A route rule header replaces the one a handler sets, and `/api/hits/*` also matches `/api/hits`.
test('no route rule sets the cache-control of the hits API', async () => {
  Object.assign(globalThis, { defineNuxtConfig: <T>(config: T) => config })
  const { default: config } = await import('../../nuxt.config.ts')
  const covering = Object.entries(config.routeRules ?? {})
    .filter(([rule, value]) => '/api/hits'.startsWith(rule.replace(/\/\*\*?$/, '')) && value.headers?.['cache-control'])
    .map(([rule]) => rule)
  assert.deepEqual(covering, [])
})
