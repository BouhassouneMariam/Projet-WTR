import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setup } from './setup.ts'

test('Le catalogue et les fiches nécessitent une session', async t => {
  const { url } = await setup(t)
  for (const path of ['/api/sales', '/api/sales/S1']) {
    const response = await fetch(url + path)
    assert.equal(response.status, 401)
    assert.equal(response.headers.get('cache-control'), 'no-store')
  }
})

test('Les prix et stocks du catalogue correspondent aux fiches', async t => {
  const { salesFor } = await setup(t)
  const get = await salesFor('lea@example.test', 'Lea-WTR-2026')
  const sales = await (await get()).json()
  assert.deepEqual(sales, [
    { id: 'S1', productId: 'P1', name: 'Casque', priceCents: 8900, open: true, stock: 1, reserved: false },
    { id: 'S2', productId: 'P2', name: 'Clavier', priceCents: 5900, open: true, stock: 3, reserved: false },
  ])
  assert.deepEqual(await (await get('/S1')).json(), sales[0])
  assert.equal((await get('/S3')).status, 404)
})

test('Le stock est partagé et la réservation reste personnelle', async t => {
  const { salesFor, db } = await setup(t)
  const lea = await salesFor('lea@example.test', 'Lea-WTR-2026')
  const sam = await salesFor('sam@example.test', 'Sam-WTR-2026')
  db.exec("INSERT INTO reservations (sale_id, user_id) VALUES ('S1', 'U1')")
  db.exec("UPDATE sales SET stock = 0 WHERE business_id = 'S1'")
  const own = await (await lea('/S1')).json()
  const other = await (await sam('/S1?userId=U1')).json()
  assert.equal(own.reserved, true)
  assert.equal(own.stock, 0)
  assert.deepEqual(other, { ...own, reserved: false })
})

test('Une vente fermée peut encore avoir du stock', async t => {
  const { salesFor, db } = await setup(t)
  const get = await salesFor('admin@example.test', 'Admin-WTR-2026')
  db.exec("UPDATE sales SET open = false WHERE business_id = 'S2'")
  const sale = await (await get('/S2')).json()
  assert.equal(sale.open, false)
  assert.equal(sale.stock, 3)
})

test('Un catalogue vide renvoie une liste vide', async t => {
  const { salesFor, db } = await setup(t)
  const get = await salesFor('lea@example.test', 'Lea-WTR-2026')
  db.exec('DELETE FROM sales')
  assert.deepEqual(await (await get()).json(), [])
})
