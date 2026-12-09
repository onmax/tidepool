// The HTTP proxy that every Chromium connection goes through: pages, workers, service workers
// and WebSockets, which the CDP request check does not see. It resolves each host itself and
// connects to the address it checked, so a host cannot resolve to a private address later.
import { lookup } from 'node:dns/promises'
import { createServer, request } from 'node:http'
import { BlockList, connect, isIP } from 'node:net'

const PRIVATE = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) PRIVATE.addSubnet(network, prefix, 'ipv4')
// BlockList checks an IPv4-mapped address against the IPv4 rules. NAT64, Teredo and 6to4
// addresses carry an IPv4 address it does not check, so they are refused.
for (const [network, prefix] of [
  ['::', 127], ['64:ff9b::', 96], ['100::', 64], ['2001::', 32],
  ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
]) PRIVATE.addSubnet(network, prefix, 'ipv6')

/** The address to connect to for `host`. Throws when any address of the host is not public. */
export async function resolvePublic(host) {
  const bare = host.replace(/^\[(.*)\]$/, '$1')
  const answers = isIP(bare) ? [{ address: bare, family: isIP(bare) }] : await lookup(bare, { all: true })
  const blocked = answers.find(({ address, family }) => PRIVATE.check(address, family === 6 ? 'ipv6' : 'ipv4'))
  if (blocked) throw new Error(`${host} resolves to the private address ${blocked.address}`)
  if (!answers[0]) throw new Error(`${host} has no address`)
  return answers[0].address
}

/** An HTTP proxy that serves `CONNECT` tunnels and plain HTTP requests to public addresses only. */
export function createEgressProxy(resolve = resolvePublic) {
  const server = createServer(async (req, res) => {
    const url = URL.parse(req.url ?? '')
    if (url?.protocol !== 'http:') return res.writeHead(400).end()
    const address = await resolve(url.hostname).catch(() => null)
    if (!address) return res.writeHead(403).end()
    const headers = { ...Object.fromEntries(Object.entries(req.headers).filter(([name]) => !name.startsWith('proxy-'))), host: url.host }
    const upstream = request({ host: address, port: url.port || 80, method: req.method, path: url.pathname + url.search, headers, setHost: false }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    })
    upstream.on('error', () => res.destroy())
    req.pipe(upstream)
  })
  server.on('connect', async (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    const target = URL.parse(`http://${req.url}`)
    const address = target && await resolve(target.hostname).catch(() => null)
    if (!address) return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    const upstream = connect(Number(target.port) || 443, address, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      upstream.write(head)
      upstream.pipe(socket).pipe(upstream)
    })
    upstream.on('error', () => socket.destroy())
    socket.on('close', () => upstream.destroy())
  })
  return server
}
