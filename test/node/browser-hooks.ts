// Gives `@vite-hub/browser` what the Nuxt build generates for it: a local Chromium driver and
// a registry with the app's `capture` Definition. `capture-any` is the same Definition with
// `network: 'any'`, so it can load the page that the test serves on 127.0.0.1.
const CAPTURE = new URL('../../server/browsers/capture.ts', import.meta.url).href

const modules: Record<string, (parentURL: string) => string> = {
  '#vitehub/browser/availability': () => 'export default { available: true }',
  '#vitehub/browser/runtime': parentURL => `
    export default { driver: 'local', host: 'node' }
    export const loadCloudflarePlaywright = undefined
    export const loadHostDriver = async () => (await import(${JSON.stringify(new URL('./internal/host-driver.js', parentURL).href)})).hostBrowserDriver
  `,
  '#vitehub/browser/registry': () => `
    export default {
      capture: () => import(${JSON.stringify(CAPTURE)}),
      'capture-any': async () => ({ default: { ...(await import(${JSON.stringify(CAPTURE)})).default, network: 'any' } }),
    }
  `,
}

interface ResolveContext { parentURL?: string }
type NextResolve = (specifier: string, context: ResolveContext) => Promise<{ url: string }>

export async function resolve(specifier: string, context: ResolveContext, next: NextResolve) {
  const source = modules[specifier]
  if (!source || !context.parentURL) return next(specifier, context)
  return { url: `data:text/javascript,${encodeURIComponent(source(context.parentURL))}`, shortCircuit: true }
}
