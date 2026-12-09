import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { createEgressProxy, resolvePublic } from '../../docker/egress-proxy.mjs'

const servers: Server[] = []
after(() => { for (const server of servers) server.close() })

async function listen(server: Server): Promise<number> {
  servers.push(server.listen(0, '127.0.0.1'))
  await once(server, 'listening')
  return (server.address() as AddressInfo).port
}

function connectThrough(proxyPort: number, target: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: target })
    req.on('connect', (res, socket) => {
      socket.destroy()
      resolve(res.statusCode ?? 0)
    })
    req.on('error', reject)
    req.end()
  })
}

test('private, loopback and mapped addresses are refused', async () => {
  for (const host of ['127.0.0.1', '10.0.0.5', '169.254.169.254', '[::1]', '[fe80::1]', '[::ffff:127.0.0.1]', 'localhost']) {
    await assert.rejects(resolvePublic(host), /private address/, host)
  }
  assert.equal(await resolvePublic('93.184.215.14'), '93.184.215.14')
})

test('a tunnel or plain request to a private address gets 403, a WebSocket tunnel included', async () => {
  const proxyPort = await listen(createEgressProxy())
  assert.equal(await connectThrough(proxyPort, '127.0.0.1:80'), 403)
  assert.equal(await connectThrough(proxyPort, 'localhost:9223'), 403)
  const res = await new Promise<number>((resolve) => {
    request({ host: '127.0.0.1', port: proxyPort, path: 'http://10.0.0.5/' }, res => resolve(res.statusCode ?? 0)).end()
  })
  assert.equal(res, 403)
})

test('a public host is reached at the address the proxy checked', async () => {
  const sitePort = await listen(createServer((req, res) => res.end(`host=${req.headers.host}`)))
  const proxyPort = await listen(createEgressProxy(async host => {
    assert.equal(host, 'public.example')
    return '127.0.0.1'
  }))
  assert.equal(await connectThrough(proxyPort, `public.example:${sitePort}`), 200)
  const body = await new Promise<string>((resolve) => {
    request({ host: '127.0.0.1', port: proxyPort, path: `http://public.example:${sitePort}/` }, async (res) => {
      let text = ''
      for await (const chunk of res) text += chunk
      resolve(text)
    }).end()
  })
  assert.equal(body, `host=public.example:${sitePort}`)
})
