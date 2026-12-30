import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { test, type TestContext } from 'node:test'
import type { Database } from '../../auth/auth.ts'
import { testDatabase } from '../../auth/tests/database.ts'
import { postgresSales } from '../../sales/postgres.ts'
import { integrationServer } from './server.ts'
import { sqliteSales } from './sqlite-sales.ts'

const { Client } = createRequire(import.meta.url)('faye-websocket')

async function testStore(t: TestContext) {
  const connectionString = process.env.WTR_TEST_DATABASE_URL
  if (!connectionString) {
    const database = testDatabase()
    t.after(() => database.db.close())
    return { database, store: sqliteSales(database.db) }
  }

  const { Pool } = await import('pg')
  const schema = 'room_test_' + randomUUID().replaceAll('-', '')
  const pool = new Pool({ connectionString, options: '-c search_path=' + schema })
  t.after(async () => {
    try {
      await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE')
    } finally {
      await pool.end()
    }
  })
  await pool.query('CREATE SCHEMA ' + schema)
  for (const file of ['010_sales', '011_sales_fixtures', '012_auth', '013_auth_fixtures', '014_room_history']) {
    await pool.query(await readFile(new URL('../../../../db/' + file + '.sql', import.meta.url), 'utf8'))
  }
  return { database: pool as Database, store: postgresSales(pool) }
}

async function setup(t: TestContext) {
  const { database, store } = await testStore(t)
  const server = integrationServer(database, store)
  const events: { userId: string; stock: number }[] = []
  server.on('reservation.created', event => events.push(event))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const host = '127.0.0.1:' + address.port
  const origin = 'http://' + host
  const sockets = new Set<{ close(): void }>()

  t.after(() => {
    sockets.forEach(socket => socket.close())
    server.close()
  })

  async function connect(account: string, saleId = 'S1', after = 0) {
    const response = await fetch(origin + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: account.toLowerCase() + '@example.test', password: account + '-WTR-2026' }),
    })
    assert.equal(response.status, 200)
    const { access_token: token } = await response.json()
    const socket = new Client('ws://' + host + '/demo/room', null, { headers: { Origin: origin } })
    sockets.add(socket)
    const frames: { type: string; [name: string]: unknown }[] = []
    socket.on('message', ({ data }: { data: string }) => frames.push(JSON.parse(data)))

    async function read(type: string) {
      while (!frames.some(frame => frame.type === type)) {
        await once(socket, 'message', { signal: AbortSignal.timeout(3000) })
      }
      return frames.splice(frames.findIndex(frame => frame.type === type), 1)[0]
    }

    await once(socket, 'open', { signal: AbortSignal.timeout(3000) })
    socket.send(JSON.stringify({ token, saleId, after }))
    const ready = await read('ready')
    function reserve(requestId: string, id = saleId) {
      socket.send(JSON.stringify({ type: 'sale:reserve', requestId, saleId: id }))
      return read('sale:result')
    }
    return { socket, ready, reserve, frames, read, token }
  }

  return { connect, events, db: database, origin }
}

test('Dernier casque : une réservation, deux stocks actualisés et une notification', async t => {
  const { connect, events, db } = await setup(t)
  const [lea, sam, other] = await Promise.all([connect('Lea'), connect('Sam'), connect('Sam', 'S2')])
  const [a, b] = await Promise.all([lea.reserve('a'), sam.reserve('b')])
  assert.equal(a.requestId, 'a')
  assert.equal(b.requestId, 'b')
  assert.notEqual(a.ok, b.ok)
  assert.equal((a.ok ? b : a).code, 'STOCK_EMPTY')
  for (const client of [lea, sam]) {
    assert.deepEqual(await client.read('sale:stock'), { type: 'sale:stock', saleId: 'S1', stock: 0 })
  }
  assert.equal(events.length, 1)
  assert.equal(events[0].userId, a.ok ? 'U1' : 'U2')
  const sql = await readFile(new URL('../../sales/tests/stock.sql', import.meta.url), 'utf8')
  const { rows } = await db.query(sql, [])
  assert.deepEqual(rows.map(row => ({ ...row })), [
    { vente: 'S1', stock: 0, reservations: 1, clients: a.ok ? 'U1' : 'U2' },
    { vente: 'S2', stock: 3, reservations: 0, clients: null },
  ])
  t.diagnostic(JSON.stringify(rows))
  assert.equal(other.frames.length, 0)
  const winner = await connect(a.ok ? 'Lea' : 'Sam')
  assert.equal(winner.ready.reserved, true)
  assert.equal(winner.ready.stock, 0)
})

test('Un salon différent, le rôle admin et une session révoquée sont refusés', async t => {
  const { connect, events, origin } = await setup(t)
  const lea = await connect('Lea')
  const admin = await connect('Admin')
  assert.equal((await lea.reserve('other', 'S2')).code, 'NOT_IN_ROOM')
  assert.equal((await admin.reserve('admin')).code, 'FORBIDDEN')
  await fetch(origin + '/api/auth/logout', {
    method: 'POST', headers: { Authorization: 'Bearer ' + lea.token },
  })
  assert.equal((await lea.reserve('logout')).code, 'FORBIDDEN')
  assert.equal(events.length, 0)
})

test('Deux envois simultanés restent dans le même ordre pour tous les membres', async t => {
  const { connect, db } = await setup(t)
  const [lea, sam, admin] = await Promise.all([connect('Lea'), connect('Sam'), connect('Admin')])
  const clients = [lea, sam, admin]
  for (let i = 0; i < 12; i++) {
    lea.socket.send(JSON.stringify({ type: 'chat:send', text: 'Léa ' + i }))
    sam.socket.send(JSON.stringify({ type: 'chat:send', text: 'Sam ' + i }))
  }

  const received = await Promise.all(clients.map(async client => {
    const ids: number[] = []
    for (let i = 0; i < 24; i++) {
      const frame = await client.read('message')
      ids.push((frame.message as { id: number }).id)
    }
    return ids
  }))
  const { rows } = await db.query<{ id: number | string }>(
    'SELECT id FROM room_history WHERE sale_id = $1 ORDER BY id', ['S1'],
  )
  const expected = rows.map(row => Number(row.id))
  assert.equal(expected.length, 24)
  for (const ids of received) assert.deepEqual(ids, expected)
  const back = await connect('Sam', 'S1', expected[11])
  assert.deepEqual(back.frames.map(frame => (frame.message as { id: number }).id), expected.slice(12))
})

test('Une coupure conserve la discussion et le nouveau stock', async t => {
  const { connect } = await setup(t)
  const lea = await connect('Lea', 'S2')
  const sam = await connect('Sam', 'S2')
  lea.socket.send(JSON.stringify({ type: 'chat:send', text: 'Bonjour' }))
  await sam.read('message')
  await lea.read('message')
  sam.socket.close()
  lea.socket.send(JSON.stringify({ type: 'chat:send', text: 'Après la coupure' }))
  await lea.read('message')
  assert.equal((await lea.reserve('ok')).stock, 2)
  assert.equal((await lea.reserve('again')).code, 'ALREADY_RESERVED')
  const back = await connect('Sam', 'S2', 1)
  assert.equal(back.ready.stock, 2)
  assert.equal(back.ready.reserved, false)
  assert.equal(back.frames.length, 1)
  assert.partialDeepStrictEqual((await back.read('message')).message, { body: 'Après la coupure' })
})
