import type { Pool } from 'pg'
import { checkSale, type Sale, type SalesStore } from './reservations.ts'

const findSale = 'SELECT business_id AS id, open, stock FROM sales WHERE business_id = $1'

export function postgresSales(pool: Pool): SalesStore {
  return {
    async getSale(saleId) {
      const result = await pool.query<Sale>(findSale, [saleId])
      return result.rows[0] ?? null
    },

    async reserve(saleId, userId) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')

        const sale = await client.query<Sale>(findSale + ' FOR UPDATE', [saleId])
        const existing = await client.query(
          'SELECT 1 FROM reservations WHERE sale_id = $1 AND user_id = $2',
          [saleId, userId],
        )

        const refusal = checkSale(sale.rows[0] ?? null, existing.rows.length > 0)
        if (refusal) {
          await client.query('ROLLBACK')
          return refusal
        }

        const updated = await client.query<{ stock: number }>(
          'UPDATE sales SET stock = stock - 1 WHERE business_id = $1 AND stock > 0 RETURNING stock',
          [saleId],
        )
        const stock = updated.rows[0]?.stock
        if (stock === undefined) throw new Error('Stock non mis à jour')

        const reservation = await client.query<{ id: string }>(
          'INSERT INTO reservations (sale_id, user_id) VALUES ($1, $2) RETURNING id',
          [saleId, userId],
        )
        const reservationId = reservation.rows[0]?.id
        if (!reservationId) throw new Error('Réservation non enregistrée')

        await client.query('COMMIT')
        return { ok: true, stock, reservationId }
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    },
  }
}
