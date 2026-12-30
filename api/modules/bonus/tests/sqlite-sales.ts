import type { DatabaseSync } from 'node:sqlite'
import { checkSale, type SalesStore } from '../../sales/reservations.ts'

export function sqliteSales(db: DatabaseSync): SalesStore {
  function find(id: string) {
    const row = db.prepare('SELECT open, stock FROM sales WHERE business_id = ?').get(id)
    return row ? { id, open: Boolean(row.open), stock: Number(row.stock) } : null
  }

  return {
    async getSale(id) {
      return find(id)
    },

    async reserve(saleId, userId) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const sale = find(saleId)
        const existing = db.prepare('SELECT 1 FROM reservations WHERE sale_id = ? AND user_id = ?')
          .get(saleId, userId)
        const refusal = checkSale(sale, Boolean(existing))
        if (refusal) {
          db.exec('ROLLBACK')
          return refusal
        }

        const stock = db.prepare('UPDATE sales SET stock = stock - 1 WHERE business_id = ? RETURNING stock')
          .get(saleId)
        const reservation = db.prepare('INSERT INTO reservations (sale_id, user_id) VALUES (?, ?) RETURNING id')
          .get(saleId, userId)
        if (!stock || !reservation) throw new Error('Réservation impossible.')
        db.exec('COMMIT')
        return { ok: true, stock: Number(stock.stock), reservationId: String(reservation.id) }
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }
}
