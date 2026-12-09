import { Unzip, UnzipInflate } from 'fflate'
import { canonicalDomain } from '../domains.ts'

export interface TrancoRow {
  domain: string
  rank: number
}

/**
 * Rows from a Tranco `rank,domain` CSV. Tranco aggregates Cisco Umbrella + Majestic +
 * Quantcast etc. into a single popularity ranking. The domain takes the canonical form that
 * scans use, so `www.example.com` ranks `example.com`. Lines without a usable rank or domain
 * are dropped.
 */
export function* parseTrancoCsv(csv: string): Generator<TrancoRow> {
  let pos = 0
  while (pos < csv.length) {
    const newline = csv.indexOf('\n', pos)
    const line = (newline === -1 ? csv.slice(pos) : csv.slice(pos, newline)).trim()
    pos = newline === -1 ? csv.length : newline + 1
    if (!line) continue
    const comma = line.indexOf(',')
    if (comma === -1) continue
    const rank = Number(line.slice(0, comma))
    const domain = canonicalDomain(line.slice(comma + 1))
    if (!Number.isFinite(rank) || !domain) continue
    yield { domain, rank }
  }
}

/**
 * Rows from the zipped Tranco CSV in `body`. The archive is unzipped and parsed as it
 * arrives, so the app holds one network chunk and one partial line, not the whole list.
 */
export async function* trancoRowsFromZip(body: ReadableStream<Uint8Array>): AsyncGenerator<TrancoRow> {
  const decoder = new TextDecoder()
  let text = ''
  let found = false
  const unzip = new Unzip((file) => {
    if (found) return
    found = true
    file.ondata = (error, data, final) => {
      if (error) throw error
      text += decoder.decode(data, { stream: !final })
    }
    file.start()
  })
  unzip.register(UnzipInflate)

  for await (const value of body) {
    unzip.push(value)
    const cut = text.lastIndexOf('\n') + 1
    if (cut === 0) continue
    yield* parseTrancoCsv(text.slice(0, cut))
    text = text.slice(cut)
  }
  unzip.push(new Uint8Array(0), true)
  if (!found) throw new Error('tranco archive contained no file')
  yield* parseTrancoCsv(text)
}
