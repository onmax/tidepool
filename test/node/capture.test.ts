import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, test } from 'node:test'
import { findChromiumExecutable, localBrowser } from '@vite-hub/browser/drivers/local'
import { createBrowser } from 'vite-hub/browser'
import capture from '../../server/browsers/capture.ts'
import { isEgressBlocked } from '../../server/lib/scan/egress.ts'

const PAGE = `<!doctype html><html><head><title>Fixture</title></head><body>
<main><h1>Tidepool fixture</h1><p>A page with a late cookie banner.</p></main>
<script>setTimeout(() => {
  const banner = document.createElement('div')
  banner.id = 'cookie-banner'
  banner.textContent = 'We use cookies'
  document.body.append(banner)
}, 100)</script>
</body></html>`

const server = createServer((_req, res) => res.end(PAGE))
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
after(() => server.close())
const address = server.address()
const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/`
const skip = findChromiumExecutable() ? false : 'no Chromium on this machine (set BROWSER_EXECUTABLE_PATH)'
// This host blocks the user namespaces that the Chromium sandbox needs, and the page is our own.
const browser = createBrowser({ driver: localBrowser({ sandbox: false }) })

test('the capture Definition returns a JPEG and the page text', { skip, timeout: 60_000 }, async () => {
  // `network: 'any'` lets the capture load the page that this test serves on 127.0.0.1.
  const [error, shot] = await browser.run({ ...capture, network: 'any' }, { url })
  assert.equal(error, undefined)
  assert.deepEqual([...shot.image.subarray(0, 3)], [0xFF, 0xD8, 0xFF])
  assert.match(shot.pageText, /Tidepool fixture/)
  // The banner appears 100 ms after load, so this text shows that the capture waited for the DOM to settle.
  assert.match(shot.pageText, /We use cookies/)
})

test('the public capture refuses a private page with the error the scan stores as blocked', { skip, timeout: 60_000 }, async () => {
  const [error] = await browser.run(capture, { url })
  assert.ok(error)
  assert.equal(isEgressBlocked(error), true)
})
