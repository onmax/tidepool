/// <reference lib="dom" />
import { defineBrowser } from 'vite-hub/browser'
import { composePageText, type PageTextFields } from '../lib/vision/page-text.ts'

const CONSENT_COOKIE = { name: 'gtm_cookie_consent', value: 'functional:1|analytics:1|customization:1|advertising:1' }

const CONSENT_HIDE_CSS = `
  [id*="cookie" i], [class*="cookie-banner" i], [class*="cookie-consent" i], [class*="cookieConsent" i],
  [id^="onetrust-" i], [class^="onetrust-" i], #CybotCookiebotDialog, #CookiebotWidget, .didomi-notice,
  #didomi-host, [aria-label*="consent" i], [aria-label*="cookie" i], [data-testid*="cookie" i],
  [data-cy*="cookie" i], div.fc-consent-root, div.qc-cmp2-container, .truste_overlay, .truste_box_overlay {
    display: none !important; visibility: hidden !important; opacity: 0 !important; pointer-events: none !important;
  }
  html, body { overflow: auto !important; }
`

/** A 1280x800 JPEG of the page, with cookie banners and large overlays hidden, and the page text for the vision model. */
export default defineBrowser({
  // Request checks only, where ViteHub did not start Chromium: Browser Run (Cloudflare) and
  // a browser service (Vercel) have no route to our network, and on Docker every Chromium
  // connection goes through `docker/egress-proxy.mjs`, which refuses private addresses.
  // A local Chromium still gets the per-connection checks.
  network: { access: 'public', enforce: 'requests' },
  viewport: { width: 1280, height: 800 },
  userAgent: 'Mozilla/5.0 (compatible; Tidepool/0.1)',
  run: async (input: { url: string }, { browser }) => {
    const [openError, session] = await browser.open()
    if (openError) throw openError
    const { page } = session
    const host = new URL(input.url).hostname
    await page.setCookies([
      { ...CONSENT_COOKIE, domain: host, path: '/' },
      { ...CONSENT_COOKIE, domain: `.${host.replace(/^www\./, '')}`, path: '/' },
    ])
    await page.addInitScript(() => {
      const consent = { 'cookieconsent_status': 'allow', 'cookie-consent': 'accepted', 'OptanonAlertBoxClosed': new Date().toISOString() }
      for (const [key, value] of Object.entries(consent)) localStorage.setItem(key, value)
    })
    await page.goto(input.url, { timeout: '30s', waitUntil: 'networkidle' })
    const pageText = await page.evaluate((): PageTextFields => {
      const meta = (selector: string): string => document.querySelector<HTMLMetaElement>(selector)?.content ?? ''
      return {
        title: document.title,
        description: meta('meta[name="description"]'),
        ogTitle: meta('meta[property="og:title"]'),
        ogDescription: meta('meta[property="og:description"]'),
        body: document.body?.innerText ?? '',
      }
    }).then(composePageText, () => '')
    await page.addStyle(CONSENT_HIDE_CSS)
    // Hide fixed overlays with a high z-index that cover a quarter of the viewport or more.
    await page.evaluate(() => {
      const { innerWidth: width, innerHeight: height } = window
      const area = width * height
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
        const style = getComputedStyle(el)
        if (style.position !== 'fixed' && style.position !== 'absolute') continue
        if (style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.opacity) < 0.1) continue
        if ((Number.parseInt(style.zIndex, 10) || 0) < 100) continue
        const r = el.getBoundingClientRect()
        if (r.width < 200 || r.height < 200) continue
        const overlap = Math.max(0, Math.min(r.right, width) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, height) - Math.max(r.top, 0))
        if (overlap / area < 0.25 || (el.textContent ?? '').trim().length > 2000) continue
        el.style.setProperty('display', 'none', 'important')
      }
    })
    return { image: await page.screenshot({ type: 'jpeg', quality: 80 }), pageText }
  },
})
