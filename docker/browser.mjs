// Runs Chromium for the `capture` Browser Definition in its own container, with the sandbox on.
// Headless Chromium listens for DevTools on 127.0.0.1 only, so this script forwards TCP from
// 0.0.0.0:9222 to it. Chromium still checks the Host header, and ViteHub sends an IP address.
// Every Chromium connection goes through the egress proxy, loopback included, and WebRTC
// may not send UDP around it.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { connect, createServer } from 'node:net'
import { createEgressProxy } from './egress-proxy.mjs'

const CHROMIUM_PORT = 9223
const PUBLIC_PORT = 9222
const PROXY_PORT = 3128

const proxy = createEgressProxy().listen(PROXY_PORT, '127.0.0.1')
await once(proxy, 'listening')

const chromium = spawn(process.env.CHROMIUM_PATH || '/usr/bin/chromium', [
  '--headless=new',
  `--remote-debugging-port=${CHROMIUM_PORT}`,
  `--proxy-server=http://127.0.0.1:${PROXY_PORT}`,
  '--proxy-bypass-list=<-loopback>',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--user-data-dir=/tmp/chromium',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-dev-shm-usage',
  'about:blank',
], { stdio: 'inherit' })
chromium.on('exit', code => process.exit(code ?? 1))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => chromium.kill(signal))

createServer((socket) => {
  const upstream = connect(CHROMIUM_PORT, '127.0.0.1')
  socket.pipe(upstream).pipe(socket)
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
}).listen(PUBLIC_PORT, '0.0.0.0')
