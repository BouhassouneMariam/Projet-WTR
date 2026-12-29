import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSales, type Session } from '../reservations.ts'
import { registerReservations } from '../websocket.ts'

const lea: Session = { id: 'U1', name: 'Léa', role: 'USER' }
const request = { saleId: 'S1', requestId: 'req-1' }

function setup() {
  let session: Session | null = lea
  let allowed = true
  let stock = 1
  const broadcasts: unknown[] = []
  const events: unknown[] = []
  const sales = createSales({
    async getSale(id) {
      return { id, stock, open: true }
    },
    async reserve(saleId) {
      if (saleId === 'error') throw new Error('Erreur SQL')
      if (!stock) return { ok: false, code: 'STOCK_EMPTY' }
      stock -= 1
      return { ok: true, stock, reservationId: 'R1' }
    },
  }, socketId => allowed && socketId === 'socket-1')

  let send: (data: unknown) => Promise<unknown>
  registerReservations({
    id: 'socket-1',
    on(event, handler) {
      assert.equal(event, 'sale:reserve')
      send = data => new Promise(resolve => handler(data, resolve))
    },
  }, {
    sales,
    async getSession() { return session },
    sendStock(saleId, stock) { broadcasts.push({ saleId, stock }) },
    publish(type, data) { events.push({ type, ...data }) },
  })
  return {
    send: (data: unknown) => send(data),
    broadcasts, events,
    exclude() { allowed = false },
    logout() { session = null },
  }
}

test('Le salon reçoit le stock, seul le bus interne reçoit le compte', async () => {
  const app = setup()
  const response = await app.send({ ...request, userId: 'U2', stock: 50 })
  assert.deepEqual(response, { requestId: 'req-1', ok: true, stock: 0 })
  assert.deepEqual(app.broadcasts, [{ saleId: 'S1', stock: 0 }])
  assert.deepEqual(app.events, [
    { type: 'reservation.created', eventId: 'R1', saleId: 'S1', userId: 'U1', stock: 0 },
  ])
})

test('Un refus de stock ne produit pas de deuxième événement', async () => {
  const app = setup()
  await app.send(request)
  assert.deepEqual(await app.send({ ...request, requestId: 'req-2' }), {
    requestId: 'req-2', ok: false, code: 'STOCK_EMPTY', message: 'Cet article est épuisé.',
  })
  assert.equal(app.events.length, 1)
  assert.equal(app.broadcasts.length, 1)
})

test('Les droits sont revérifiés après exclusion et déconnexion', async () => {
  const app = setup()
  app.exclude()
  assert.partialDeepStrictEqual(await app.send(request), { ok: false, code: 'NOT_IN_ROOM' })
  app.logout()
  assert.partialDeepStrictEqual(await app.send(request), { ok: false, code: 'FORBIDDEN' })
  assert.deepEqual(app.events, [])
  assert.deepEqual(app.broadcasts, [])
})

test('Une demande invalide ou une erreur SQL ne modifie pas le salon', async () => {
  const app = setup()
  for (const data of [null, {}, { saleId: 'S1' }, { ...request, saleId: 2 }]) {
    assert.partialDeepStrictEqual(await app.send(data), { ok: false, code: 'INVALID_REQUEST' })
  }
  assert.deepEqual(await app.send({ ...request, saleId: 'error' }), {
    requestId: 'req-1', ok: false, code: 'SERVER_ERROR', message: 'Réservation impossible pour le moment.',
  })
  assert.deepEqual(app.events, [])
  assert.deepEqual(app.broadcasts, [])
})
