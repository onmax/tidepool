import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { readCappedBody } from './capped-body.ts'
import { uploadOgImage } from './og-image.ts'

/** A body of `chunks` chunks of `size` bytes that records how many chunks were pulled and whether it was cancelled. */
function endlessBody(chunks: number, size: number) {
  const state = { pulled: 0, cancelled: false }
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled === chunks) return controller.close()
      state.pulled++
      controller.enqueue(new Uint8Array(size))
    },
    cancel() {
      state.cancelled = true
    },
  })
  return { body, state }
}

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

test('a body under the cap is returned whole', async () => {
  const bytes = await readCappedBody(new Response(new Uint8Array([1, 2, 3])), 3)
  assert.deepEqual(bytes, new Uint8Array([1, 2, 3]))
})

test('a Content-Length over the cap is refused before any byte is read', async () => {
  const { body, state } = endlessBody(10, 1024)
  const res = new Response(body, { headers: { 'content-length': '10240' } })
  assert.equal(await readCappedBody(res, 4096), null)
  assert.equal(state.pulled, 0)
  assert.equal(state.cancelled, true)
})

test('a body without Content-Length stops streaming at the first chunk past the cap', async () => {
  const { body, state } = endlessBody(1000, 1024)
  assert.equal(await readCappedBody(new Response(body), 4096), null)
  assert.ok(state.pulled <= 6, `pulled ${state.pulled} chunks`)
  assert.equal(state.cancelled, true)
})

test('an og:image larger than its cap is not read to the end', async () => {
  const { body, state } = endlessBody(30 * 1024, 1024)
  globalThis.fetch = async () => new Response(body, { headers: { 'content-type': 'image/png' } })
  assert.equal(await uploadOgImage('big-image.example', 'https://big-image.example/og.png'), null)
  assert.ok(state.pulled < 21 * 1024, `pulled ${state.pulled} chunks`)
  assert.equal(state.cancelled, true)
})
