import * as v from 'valibot'

/** A Jetstream commit event. Other kinds of message do not match the schema. */
export interface JetstreamEvent {
  did: string
  time_us: number
  kind: 'commit'
  commit: {
    operation: string
    collection: string
    rkey: string
    cid?: string
    record?: PostRecord
  }
}

export interface PostRecord {
  $type?: string
  text?: string
  facets?: Facet[]
  embed?: Embed
  langs?: string[]
  reply?: {
    root?: StrongRef
    parent?: StrongRef
  }
}

export interface StrongRef {
  uri?: string
  cid?: string
}

interface Facet {
  features?: FacetFeature[]
  index?: { byteStart: number, byteEnd: number }
}

interface FacetFeature {
  $type?: string
  uri?: string
  did?: string
  tag?: string
}

interface Embed {
  $type?: string
  external?: { uri?: string, title?: string, description?: string }
}

const StrongRefSchema = v.object({ uri: v.optional(v.string()), cid: v.optional(v.string()) })

const PostRecordSchema: v.GenericSchema<PostRecord> = v.object({
  $type: v.optional(v.string()),
  text: v.optional(v.string()),
  facets: v.optional(v.array(v.object({
    features: v.optional(v.array(v.object({
      $type: v.optional(v.string()),
      uri: v.optional(v.string()),
      did: v.optional(v.string()),
      tag: v.optional(v.string()),
    }))),
    index: v.optional(v.object({ byteStart: v.number(), byteEnd: v.number() })),
  }))),
  embed: v.optional(v.object({
    $type: v.optional(v.string()),
    external: v.optional(v.object({ uri: v.optional(v.string()), title: v.optional(v.string()), description: v.optional(v.string()) })),
  })),
  langs: v.optional(v.array(v.string())),
  reply: v.optional(v.object({ root: v.optional(StrongRefSchema), parent: v.optional(StrongRefSchema) })),
})

export const JetstreamEventSchema: v.GenericSchema<JetstreamEvent> = v.object({
  did: v.string(),
  time_us: v.number(),
  kind: v.literal('commit'),
  commit: v.object({
    operation: v.string(),
    collection: v.string(),
    rkey: v.string(),
    cid: v.optional(v.string()),
    record: v.optional(PostRecordSchema),
  }),
})

const URL_RE = /\bhttps?:\/\/[^\s<>"'`)]+/gi

export function extractUrls(record: PostRecord | undefined): string[] {
  if (!record) return []
  const urls = new Set<string>()

  if (record.facets) {
    for (const facet of record.facets) {
      if (!facet.features) continue
      for (const feature of facet.features) {
        if (feature.$type === 'app.bsky.richtext.facet#link' && feature.uri) {
          urls.add(feature.uri)
        }
      }
    }
  }

  const externalUri = record.embed?.external?.uri
  if (externalUri) urls.add(externalUri)

  if (record.text && urls.size === 0) {
    const matches = record.text.match(URL_RE)
    if (matches) for (const m of matches) urls.add(m)
  }

  return [...urls]
}

/**
 * DIDs referenced by `app.bsky.richtext.facet#mention` features in the post. Used to
 * decide whether a post is addressed to our bot account. Returns a deduped list; order
 * is preserved for callers that want the first mention.
 */
export function extractMentionDids(record: PostRecord | undefined): string[] {
  if (!record?.facets) return []
  const out = new Set<string>()
  for (const facet of record.facets) {
    if (!facet.features) continue
    for (const feature of facet.features) {
      if (feature.$type === 'app.bsky.richtext.facet#mention' && feature.did) {
        out.add(feature.did)
      }
    }
  }
  return [...out]
}
