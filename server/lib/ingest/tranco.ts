export interface TrancoRow {
  domain: string
  rank: number
}

/**
 * Rows from a Tranco `rank,domain` CSV. Tranco aggregates Cisco Umbrella + Majestic +
 * Quantcast etc. into a single popularity ranking; the domain is lowercased and lines
 * without a usable rank or domain are dropped.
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
    const domain = line.slice(comma + 1).toLowerCase().trim()
    if (!Number.isFinite(rank) || !domain) continue
    yield { domain, rank }
  }
}
