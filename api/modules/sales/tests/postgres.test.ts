import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { postgresSales } from '../postgres.ts'

const connectionString = process.env.WTR_TEST_DATABASE_URL

test('PostgreSQL — réservations en concurrence et annulation', {
  skip: !connectionString && 'Définir WTR_TEST_DATABASE_URL ou utiliser compose.test.yml du module ventes',
}, async (t) => {
  const { Pool } = await import('pg')
  const schema = 'sales_test_' + randomUUID().replaceAll('-', '')
  const admin = new Pool({ connectionString })
  const pool = new Pool({ connectionString, options: '-c search_path=' + schema, max: 3 })
  const sales = postgresSales(pool)
  const sql = (name: string) => readFile(new URL('../../../../db/' + name, import.meta.url), 'utf8')
  const fixtures = await sql('011_sales_fixtures.sql')
  t.after(async () => {
    await pool.end()
    try {
      await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE')
    } finally {
      await admin.end()
    }
  })
  await admin.query('CREATE SCHEMA ' + schema)
  await pool.query(await sql('010_sales.sql'))
  await pool.query(fixtures)

  await t.test('Deux clients, un casque, un seul débit', async () => {
    const results = await Promise.all([sales.reserve('S1', 'U1'), sales.reserve('S1', 'U2')])
    assert.equal(results.filter(r => r.ok && r.stock === 0).length, 1)
    assert.deepEqual(results.find(r => !r.ok), { ok: false, code: 'STOCK_EMPTY' })
    const { rows } = await pool.query("SELECT user_id FROM reservations WHERE sale_id = 'S1'")
    assert.deepEqual(rows, [{ user_id: results[0]?.ok ? 'U1' : 'U2' }])
    await pool.query(fixtures)
    assert.equal((await sales.getSale('S1'))?.stock, 0)
  })

  await t.test('La base interdit un stock négatif et une seconde réservation', async () => {
    await assert.rejects(pool.query("UPDATE sales SET stock = -1 WHERE business_id = 'S1'"), { code: '23514' })
    await assert.rejects(pool.query(
      "INSERT INTO reservations (sale_id, user_id) SELECT sale_id, user_id FROM reservations WHERE sale_id = 'S1'",
    ), { code: '23505' })
    assert.equal((await sales.getSale('S1'))?.stock, 0)
  })

  await t.test('Un échec de clé étrangère annule la diminution du stock', async () => {
    await assert.rejects(sales.reserve('S2', 'inconnu'), { code: '23503' })
    assert.equal((await sales.getSale('S2'))?.stock, 3)
  })

  await t.test('Deux requêtes du même compte, une seule réservation', async () => {
    const results = await Promise.all([sales.reserve('S2', 'U1'), sales.reserve('S2', 'U1')])
    assert.equal(results.filter(r => r.ok).length, 1)
    assert.deepEqual(results.find(r => !r.ok), { ok: false, code: 'ALREADY_RESERVED' })
    assert.equal((await sales.getSale('S2'))?.stock, 2)
  })

  await t.test('La fermeture interdit une réservation même si du stock reste', async () => {
    await pool.query("UPDATE sales SET open = false WHERE business_id = 'S2'")
    assert.deepEqual(await sales.reserve('S2', 'U2'), { ok: false, code: 'SALE_CLOSED' })
    assert.equal((await sales.getSale('S2'))?.stock, 2)
  })
})
