import { refusals, type createSales, type Session } from './reservations.ts'

type Reply = (response: {
  requestId: string
  ok: boolean
  stock?: number
  code?: string
  message?: string
}) => void

type Socket = {
  id: string
  on(event: 'sale:reserve', handler: (data: unknown, reply: Reply) => void): void
}

type Options = {
  sales: ReturnType<typeof createSales>
  getSession(): Promise<Session | null>
  sendStock(saleId: string, stock: number): void
  publish(type: 'reservation.created', data: {
    eventId: string; saleId: string; userId: string; stock: number
  }): void
}

export function registerReservations(socket: Socket, options: Options) {
  socket.on('sale:reserve', createReservationHandler(socket.id, options))
}

export function createReservationHandler(socketId: string, options: Options) {
  return async (data: unknown, reply: Reply) => {
    if (typeof reply !== 'function') return
    const input = data && typeof data === 'object' ? data : {}
    const requestId = 'requestId' in input && typeof input.requestId === 'string' ? input.requestId : ''
    const saleId = 'saleId' in input && typeof input.saleId === 'string' ? input.saleId : ''

    if (!/^[\w-]{1,64}$/.test(saleId) || !/^[\w-]{1,80}$/.test(requestId)) {
      return reply({ ok: false, requestId, code: 'INVALID_REQUEST', message: 'Demande invalide.' })
    }

    let session, result
    try {
      session = await options.getSession()
      if (!session) {
        return reply({ ok: false, requestId, code: 'FORBIDDEN', message: 'Reconnecte-toi pour réserver.' })
      }
      result = await options.sales.reserve(session, socketId, saleId)
    } catch {
      return reply({ ok: false, requestId, code: 'SERVER_ERROR', message: 'Réservation impossible pour le moment.' })
    }

    if (!result.ok) {
      return reply({ ...result, requestId, message: refusals[result.code] })
    }

    reply({ ok: true, requestId, stock: result.stock })
    options.sendStock(saleId, result.stock)
    options.publish('reservation.created', {
      eventId: result.reservationId, saleId, userId: session.id, stock: result.stock,
    })
  }
}
