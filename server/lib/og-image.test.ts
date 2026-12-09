import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { storeOgImage } from './og-image.ts'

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

test('an og:image larger than its cap is not read to the end', async () => {
  const { body, state } = endlessBody(30 * 1024, 1024)
  globalThis.fetch = async () => new Response(body, { headers: { 'content-type': 'image/png' } })
  assert.equal(await storeOgImage('big-image.example', 'https://big-image.example/og.png', false), null)
  assert.ok(state.pulled < 21 * 1024, `pulled ${state.pulled} chunks`)
  assert.equal(state.cancelled, true)
})
