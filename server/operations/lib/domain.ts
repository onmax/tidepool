import * as v from 'valibot'
import { SubmitSchema } from '../../lib/submit.ts'

/**
 * Accepts a bare domain or a URL and returns its canonical domain, with the same checks as
 * a submission. Throws for an IP address, localhost, or a domain on the skip list.
 */
export function toDomain(input: string): string {
  return v.parse(SubmitSchema, { url: input }).url
}
