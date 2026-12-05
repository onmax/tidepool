/** Accepts a bare domain or a URL and returns the lower-case host part. */
export function toDomain(input: string): string {
  return input.replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase()
}
