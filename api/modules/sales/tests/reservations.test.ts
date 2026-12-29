import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkSale, createSales, type Sale, type SalesStore, type Session } from '../reservations.ts'

const lea: Session = { id: 'U1', name: 'Léa', role: 'USER' }
const sam: Session = { id: 'U2', name: 'Sam', role: 'USER' }

function setup(canAct: (socketId: string, saleId: string) => boolean = () => true) {
  const sales = new Map<string, Sale>([
    ['S1', { id: 'S1', open: true, stock: 1 }],
    ['S2', { id: 'S2', open: true, stock: 3 }],
    ['closed', { id: 'closed', open: false, stock: 2 }],
  ])
  const reservations = new Set<string>()
  const store: SalesStore = {
    async getSale(id) {
      return sales.get(id) ?? null
    },
    async reserve(saleId, userId) {
      const sale = sales.get(saleId)
      const key = saleId + '/' + userId
      const refusal = checkSale(sale ?? null, reservations.has(key))
      if (refusal) return refusal
      assert.ok(sale)
      reservations.add(key)
      sale.stock -= 1
      return { ok: true, stock: sale.stock, reservationId: key }
    },
  }
  return { ...createSales(store, canAct), reservations }
}

test('Un seul client peut réserver le dernier casque', async () => {
  const app = setup()
  const first = await app.reserve(lea, 'a', 'S1')
  assert.equal(first.ok, true)
  assert.deepEqual(await app.reserve(sam, 'b', 'S1'), { ok: false, code: 'STOCK_EMPTY' })
  assert.equal((await app.getSale('S1'))?.stock, 0)
  assert.equal((await app.getSale('S2'))?.stock, 3)
  assert.equal(app.reservations.size, 1)
})

test('Deux onglets du même compte ne peuvent pas réserver deux fois', async () => {
  const app = setup()
  await app.reserve(lea, 'a', 'S2')
  assert.deepEqual(await app.reserve(lea, 'b', 'S2'), { ok: false, code: 'ALREADY_RESERVED' })
  assert.equal((await app.getSale('S2'))?.stock, 2)
  assert.equal((await app.reserve(lea, 'a', 'S1')).ok, true)
})

test('Un doublon reste un doublon quand le stock est épuisé', async () => {
  const app = setup()
  await app.reserve(lea, 'a', 'S1')
  assert.deepEqual(await app.reserve(lea, 'a', 'S1'), { ok: false, code: 'ALREADY_RESERVED' })
})

test('Une vente fermée ou inconnue ne produit aucune réservation', async () => {
  const app = setup()
  assert.deepEqual(await app.reserve(lea, 'a', 'closed'), { ok: false, code: 'SALE_CLOSED' })
  assert.deepEqual(await app.reserve(lea, 'a', 'missing'), { ok: false, code: 'SALE_NOT_FOUND' })
  assert.equal((await app.getSale('closed'))?.stock, 2)
  assert.equal(app.reservations.size, 0)
})

test('Les visiteurs et les administrateurs ne peuvent pas réserver', async () => {
  const app = setup()
  for (const session of [null, { id: 'A1', name: 'Admin', role: 'ADMIN' } as const]) {
    assert.deepEqual(await app.reserve(session, 'a', 'S1'), { ok: false, code: 'FORBIDDEN' })
  }
  assert.equal(app.reservations.size, 0)
})

test('La présence est vérifiée pour la connexion et le salon demandés', async () => {
  const app = setup((socket, sale) => socket === 'a' && sale === 'S2')
  assert.deepEqual(await app.reserve(lea, 'b', 'S2'), { ok: false, code: 'NOT_IN_ROOM' })
  assert.deepEqual(await app.reserve(lea, 'a', 'S1'), { ok: false, code: 'NOT_IN_ROOM' })
  assert.equal(app.reservations.size, 0)
  assert.equal((await app.reserve(lea, 'a', 'S2')).ok, true)
})
