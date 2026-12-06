import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractMentionDids } from './extract.ts'

const SELF_DID = 'did:plc:selfbot'
const OTHER_DID = 'did:plc:someuser'

test('extractMentionDids returns deduped DIDs from mention facets', () => {
  const dids = extractMentionDids({
    facets: [
      { features: [{ $type: 'app.bsky.richtext.facet#mention', did: SELF_DID }] },
      { features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://example.com' }] },
      { features: [{ $type: 'app.bsky.richtext.facet#mention', did: SELF_DID }] },
      { features: [{ $type: 'app.bsky.richtext.facet#mention', did: OTHER_DID }] },
    ],
  })
  assert.deepEqual(dids, [SELF_DID, OTHER_DID])
})

test('extractMentionDids returns [] for a record with no facets', () => {
  assert.deepEqual(extractMentionDids({ text: 'hello' }), [])
  assert.deepEqual(extractMentionDids(undefined), [])
})
