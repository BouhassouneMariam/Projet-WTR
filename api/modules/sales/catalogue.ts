import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Database, Session } from '../auth/auth.ts'

type Sale = {
  id: string
  productId: string
  name: string
  priceCents: number
  stock: number
  open: boolean
  reserved: boolean
}

const selectSales = `
  SELECT s.business_id AS id, p.business_id AS "productId", p.name,
         p.price_cents AS "priceCents", s.stock, s.open,
         EXISTS (
           SELECT 1 FROM reservations r
           WHERE r.sale_id = s.business_id AND r.user_id = $1
         ) AS reserved
  FROM sales s JOIN products p ON s.product_id = p.id`

export function catalogueRoutes(db: Database, getSession: (req: IncomingMessage) => Promise<Session | null>) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')

    function send(status: number, data: unknown) {
      res.statusCode = status
      res.end(JSON.stringify(data))
    }

    try {
      if (req.method !== 'GET') return send(405, { error: 'Méthode non autorisée.' })
      const user = await getSession(req)
      if (!user) return send(401, { error: 'Session invalide ou expirée.' })

      const path = req.url?.split('?')[0] ?? ''
      const match = path.match(/^\/api\/sales(?:\/([\w-]+))?\/?$/)
      if (!match) return send(404, { error: 'Vente introuvable.' })

      const id = match[1]
      const sql = id ? ' WHERE s.business_id = $2' : ' ORDER BY s.business_id'
      const result = await db.query<Sale>(selectSales + sql, id ? [user.id, id] : [user.id])
      const sales = result.rows.map(sale => ({
        ...sale, open: Boolean(sale.open), reserved: Boolean(sale.reserved),
      }))
      if (id && !sales.length) return send(404, { error: 'Vente introuvable.' })
      send(200, id ? sales[0] : sales)
    } catch {
      send(500, { error: 'Impossible de charger les ventes.' })
    }
  }
}
