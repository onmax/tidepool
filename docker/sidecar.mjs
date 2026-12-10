// Runs Chromium for the `capture` Browser Definition in its own container, with its sandbox on.
// Every Chromium connection goes through the ViteHub egress proxy, which refuses private addresses.
import { startBrowserSidecar } from 'vite-hub/browser/sidecar'

const sidecar = await startBrowserSidecar({ executablePath: '/usr/bin/chromium', token: process.env.BROWSER_CDP_TOKEN })
// Node runs as PID 1 here, so it gets no default handler for these signals.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => void sidecar.close().finally(() => process.exit(0)))
