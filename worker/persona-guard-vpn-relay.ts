import { connect } from 'cloudflare:sockets'

type RelaySocket = {
  readable: ReadableStream<Uint8Array>
  writable: WritableStream<Uint8Array>
  close: () => Promise<void>
}

const PRIVATE_HOST =
  /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.|0\.|169\.254\.|::1|\[::1\])/i

function blockedHost(host: string, port: number) {
  if (!host || port < 1 || port > 65535) return true
  if (port === 25) return true
  return PRIVATE_HOST.test(host)
}

export function upgradeGuardVpnRelay(request: Request): Response {
  const pair = new WebSocketPair()
  const client = pair[0]
  const server = pair[1]
  server.accept()
  const sockets = new Map<string, RelaySocket>()

  const closeFlow = async (id: string) => {
    const socket = sockets.get(id)
    sockets.delete(id)
    try {
      await socket?.close()
    } catch {
      /* The remote side already closed. */
    }
  }

  server.addEventListener('message', (event) => {
    void (async () => {
      try {
        if (typeof event.data === 'string') {
          const msg = JSON.parse(event.data) as { t?: string; id?: string; host?: string; port?: number }
          const id = String(msg.id || '')
          if (!id) return
          if (msg.t === 'close') {
            await closeFlow(id)
            return
          }
          if (msg.t !== 'open') return
          const host = String(msg.host || '').trim()
          const port = Number(msg.port || 0)
          if (blockedHost(host, port)) {
            server.send(JSON.stringify({ t: 'err', id, error: 'Destination is not allowed.' }))
            return
          }
          await closeFlow(id)
          const socket = connect({ hostname: host, port }) as unknown as RelaySocket
          sockets.set(id, socket)
          server.send(JSON.stringify({ t: 'ok', id }))
          const reader = socket.readable.getReader()
          while (true) {
            const { value, done } = await reader.read()
            if (done) break
            if (!value?.byteLength) continue
            const frame = new Uint8Array(4 + value.byteLength)
            frame[0] = (Number(id) >>> 24) & 0xff
            frame[1] = (Number(id) >>> 16) & 0xff
            frame[2] = (Number(id) >>> 8) & 0xff
            frame[3] = Number(id) & 0xff
            frame.set(value, 4)
            server.send(frame)
          }
          server.send(JSON.stringify({ t: 'close', id }))
          await closeFlow(id)
          return
        }
        const buf = event.data instanceof ArrayBuffer ? new Uint8Array(event.data) : new Uint8Array(await (event.data as Blob).arrayBuffer())
        if (buf.byteLength < 5) return
        const id = String((buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3])
        const socket = sockets.get(id)
        if (!socket) return
        const writer = socket.writable.getWriter()
        await writer.write(buf.subarray(4))
        writer.releaseLock()
      } catch (err) {
        try {
          server.send(JSON.stringify({ t: 'err', error: err instanceof Error ? err.message : 'Relay failed' }))
        } catch {
          /* Client already gone. */
        }
      }
    })()
  })

  server.addEventListener('close', () => {
    for (const id of [...sockets.keys()]) void closeFlow(id)
  })

  return new Response(null, { status: 101, webSocket: client })
}
