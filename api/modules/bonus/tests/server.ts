import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { createAuth, type Database } from '../../auth/auth.ts'
import { authServer } from '../../auth/server.ts'
import { createSales, type SalesStore } from '../../sales/reservations.ts'
import { createReservationHandler } from '../../sales/websocket.ts'
import { createHistory } from '../history.ts'
import { sendImage } from '../images.ts'

const WebSocket = createRequire(import.meta.url)('faye-websocket')

export function integrationServer(database: Database, store: SalesStore) {
  const auth = createAuth(database)
  const history = createHistory(database)
  const server = authServer(database, true)
  const clients = new Map<string, Set<(frame: string) => Promise<void>>>()

  async function broadcast(saleId: string, data: object) {
    const frame = JSON.stringify(data)
    await Promise.all(Array.from(clients.get(saleId) ?? [], fn => fn(frame)))
  }

  server.on('upgrade', (req, stream, head) => {
    if (req.url !== '/demo/room' || req.headers.origin !== 'http://' + req.headers.host) {
      stream.destroy()
      return
    }

    const socket = new WebSocket(req, stream, head, null, { maxLength: 800 * 1024, ping: 10 })
    const send = (data: object) => socket.send(JSON.stringify(data))
    const id = randomUUID()
    let saleId = ''
    let ready = false
    let joining = false

    function member() {
      return clients.get(saleId)?.has(deliver) === true
    }

    async function canRead() {
      return member() && !!await auth.getSession(req)
    }

    async function deliver(frame: string) {
      try {
        if (await canRead()) socket.send(frame)
        else socket.close(4003, 'Accès refusé')
      } catch {
        socket.close()
      }
    }

    const reserve = createReservationHandler(id, {
      sales: createSales(store, (socketId, sale) => ready && socketId === id && sale === saleId && member()),
      getSession: () => auth.getSession(req),
      sendStock(saleId, stock) {
        broadcast(saleId, { type: 'sale:stock', saleId, stock }).catch(() => socket.close())
      },
      publish(type, data) {
        server.emit(type, data)
      },
    })

    async function getAuthor() {
      const user = await auth.getSession(req)
      return ready && member() ? user : null
    }

    function publish(content: string | Buffer) {
      return history.publish(saleId, getAuthor, content, message => broadcast(saleId, { type: 'message', message }))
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
          if (!user || typeof join.saleId !== 'string' || !await store.getSale(join.saleId)) {
            return socket.close(4003, 'Accès refusé')
          }
          if (socket.readyState !== 1) return
          saleId = join.saleId
          if (!clients.has(saleId)) clients.set(saleId, new Set())
          clients.get(saleId)!.add(deliver)
          await history.replay(saleId, join.after, canRead, message => send({ type: 'message', message }))
          const result = await database.query<{ stock: number; open: boolean; reserved: boolean }>(
            `SELECT stock, open, EXISTS (
               SELECT 1 FROM reservations WHERE sale_id = s.business_id AND user_id = $1
             ) AS reserved FROM sales s WHERE s.business_id = $2`,
            [user.id, saleId],
          )
          const state = result.rows[0]
          if (!state || !await canRead()) return socket.close(4003, 'Accès refusé')
          ready = true
          send({ type: 'ready', stock: state.stock, open: !!state.open, reserved: !!state.reserved })
          return
        }

        if (typeof data !== 'string') {
          await sendImage(saleId, data, { canAct: canRead, publish: async (_, image) => publish(image) })
          return send({ type: 'sent' })
        }

        const frame = JSON.parse(data)
        if (frame.type === 'sale:reserve') {
          await reserve(frame, response => send({ type: 'sale:result', ...response }))
        } else if (frame.type === 'chat:send' && typeof frame.text === 'string') {
          await publish(frame.text)
        } else {
          send({ type: 'error', message: 'Demande invalide.' })
        }
      } catch {
        if (!ready) return socket.close(4003, 'Accès refusé')
        send({ type: 'error', message: 'Envoi refusé. Vérifie le fichier ou le message.' })
      }
    })
  })

  return server
}
