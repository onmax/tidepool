/**
 * Reads a response body that must fit in `maxBytes`. A larger Content-Length is refused
 * before any byte is read. Without one, the bytes are counted while they stream, and the
 * body is cancelled at the first chunk past the cap. Returns null when the body is too large.
 */
export async function readCappedBody(res: Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = Number(res.headers.get('content-length'))
  if (declared > maxBytes) {
    await res.body?.cancel()
    return null
  }
  if (!res.body) return new Uint8Array()
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/**
 * Reads the start of a text body, about `maxBytes`, and cancels the rest. A scan needs only
 * the head of a page or a script, so a longer body is cut, not refused.
 */
export async function readTextPrefix(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return ''
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let received = 0
  while (received < maxBytes) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.byteLength
    text += decoder.decode(value, { stream: true })
  }
  // The stream can be closed or errored already; the text read so far is still the result.
  await reader.cancel().catch(() => {})
  return text
}
