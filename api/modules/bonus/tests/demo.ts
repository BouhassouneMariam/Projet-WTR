import { createRequire } from 'node:module'
import { createAuth } from '../../auth/auth.ts'
import { authServer } from '../../auth/server.ts'
import { testDatabase } from '../../auth/tests/database.ts'
import { createHistory } from '../history.ts'
import { sendImage } from '../images.ts'

const WebSocket = createRequire(import.meta.url)('faye-websocket')
const database = testDatabase()
const auth = createAuth(database)
const history = createHistory(database)
const server = authServer(database, true)
const clients = new Map<string, Set<(frame: string) => Promise<void>>>()

server.on('upgrade', (req, stream, head) => {
  if (req.url !== '/demo/room' || req.headers.origin !== 'http://' + req.headers.host) {
    stream.destroy()
    return
  }

  const socket = new WebSocket(req, stream, head, null, { maxLength: 800 * 1024, ping: 10 })
  const send = (frame: string) => socket.send(frame)
  async function deliver(frame: string) {
    if (await canRead()) send(frame)
    else socket.close(4003, 'Accès refusé')
  }
  let saleId = ''
  let ready = false
  let joining = false

  async function canRead() {
    return !!clients.get(saleId)?.has(deliver) && !!await auth.getSession(req)
  }

  async function publish(content: string | Buffer) {
    const user = await auth.getSession(req)
    if (!ready || !user || !clients.get(saleId)?.has(deliver)) throw new Error('Salon inaccessible.')
    const message = await history.save(saleId, user, content)
    const frame = JSON.stringify({ type: 'message', message })
    await Promise.all(Array.from(clients.get(saleId) ?? [], fn => fn(frame)))
  }

  socket.on('close', () => {
    ready = false
    clients.get(saleId)?.delete(deliver)
  })

  socket.on('message', async ({ data }: { data: string | Buffer }) => {
    try {
      if (!ready) {
        if (joining || typeof data !== 'string') return
        joining = true
        const join = JSON.parse(data)
        req.headers.authorization = 'Bearer ' + join.token
        const user = await auth.getSession(req)
        const sale = database.db.prepare('SELECT 1 FROM sales WHERE business_id = ?').get(join.saleId)
        if (!user || !sale || socket.readyState !== 1) return socket.close(4003, 'Accès refusé')

        saleId = join.saleId
        if (!clients.has(saleId)) clients.set(saleId, new Set())
        clients.get(saleId)!.add(deliver)
        await history.replay(saleId, join.after, canRead, message => {
          send(JSON.stringify({ type: 'message', message }))
        })
        ready = true
        send(JSON.stringify({ type: 'ready' }))
        return
      }

      if (typeof data === 'string') {
        await publish(data)
      } else {
        await sendImage(saleId, data, { canAct: canRead, publish: async (_, image) => publish(image) })
        send(JSON.stringify({ type: 'sent' }))
      }
    } catch {
      if (!ready) return socket.close(4003, 'Accès refusé')
      send(JSON.stringify({ type: 'error', message: 'Envoi refusé. Vérifie le fichier ou le message.' }))
    }
  })
})

server.listen(3104, '127.0.0.1', () => {
  console.log('http://127.0.0.1:3104/login')
})
