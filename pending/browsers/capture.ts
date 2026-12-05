// TODO(V8): `vite-hub/browser` has no `defineBrowser({ handler, viewport, userAgent })`
// and no page `screenshot()` yet. This file follows plan section 4.5 and stays out of
// `server/`. When V8 lands, move it to `server/browsers/capture.ts`, and make the
// Screenshotter in `server/lib/scan/remote.ts` call `runBrowser('capture', { url })`
// and store the JPEG in Blob as `screenshots/<domain>.jpg`.
import { defineBrowser } from 'vite-hub/browser'

export default defineBrowser({
  viewport: { width: 1280, height: 800 },
  userAgent: 'Mozilla/5.0 (compatible; Tidepool/0.1)',
  handler: async (input: { url: string }, { browser }) => {
    const { page } = await browser.open()
    await page.goto(input.url, { timeoutMs: 30_000 })
    return await page.screenshot({ type: 'jpeg', quality: 80 })
  },
})
