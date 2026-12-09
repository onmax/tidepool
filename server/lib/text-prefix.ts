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
