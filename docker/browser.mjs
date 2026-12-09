// Runs Chromium for the `capture` Browser Definition in its own container, with the sandbox on.
// Headless Chromium listens for DevTools on 127.0.0.1 only and refuses a Host header that is
// not an IP address or localhost, so this script serves DevTools on 0.0.0.0:9222 and sends
// each request and WebSocket upgrade on to 127.0.0.1:9223 with that Host.
import { spawn } from 'node:child_process'
import { createServer, request } from 'node:http'
import { connect, isIP } from 'node:net'

const CHROMIUM_PORT = 9223
const PUBLIC_PORT = 9222
const target = `127.0.0.1:${CHROMIUM_PORT}`

const chromium = spawn(process.env.CHROMIUM_PATH || '/usr/bin/chromium', [
  '--headless=new',
  `--remote-debugging-port=${CHROMIUM_PORT}`,
  '--user-data-dir=/tmp/chromium',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-dev-shm-usage',
  'about:blank',
], { stdio: 'inherit' })
chromium.on('exit', code => process.exit(code ?? 1))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => chromium.kill(signal))

// Chromium checks the Host header so that a page cannot reach DevTools through a DNS name
// rebound to 127.0.0.1. This proxy rewrites that header, so it makes the same check first:
// the compose service name, localhost, or an IP address.
function allowedHost(header = '') {
  const name = header.replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1')
  return name === 'browser' || name === 'localhost' || isIP(name) !== 0
}

const server = createServer((req, res) => {
  if (!allowedHost(req.headers.host)) return res.writeHead(403).end()
  const upstream = request({ host: '127.0.0.1', port: CHROMIUM_PORT, method: req.method, path: req.url, headers: { ...req.headers, host: target } }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers)
    answer.pipe(res)
  })
  upstream.on('error', () => res.writeHead(502).end())
  req.pipe(upstream)
})

server.on('upgrade', (req, socket, head) => {
  if (!allowedHost(req.headers.host)) return socket.destroy()
  const upstream = connect(CHROMIUM_PORT, '127.0.0.1', () => {
    const headers = Object.entries({ ...req.headers, host: target }).map(([name, value]) => `${name}: ${value}`)
    upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`)
    upstream.write(head)
    upstream.pipe(socket).pipe(upstream)
  })
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
})

server.listen(PUBLIC_PORT, '0.0.0.0')
