import type { Database } from '../auth/auth.ts'

type Author = { id: string; name: string }

type Message = {
  id: number
  saleId: string
  userId: string
  author: string
  kind: 'text' | 'image'
  body: string
}

export function createHistory(db: Database) {
  const queues = new Map<string, Promise<void>>()

  async function save(saleId: string, user: Author, content: string | Buffer) {
    const kind = typeof content === 'string' ? 'text' : 'image'
    const body = typeof content === 'string' ? content.trim() : content.toString('base64')
    if (!body || (kind === 'text' && body.length > 500)) throw new Error('Message invalide.')

    const result = await db.query<{ id: number }>(
      'INSERT INTO room_history (sale_id, user_id, body, kind) VALUES ($1, $2, $3, $4) RETURNING id',
      [saleId, user.id, body, kind],
    )
    const message: Message = {
      id: Number(result.rows[0].id), saleId, userId: user.id, author: user.name, kind, body,
    }
    return message
  }

  async function publish(
    saleId: string,
    getAuthor: () => Promise<Author | null>,
    content: string | Buffer,
    broadcast: (message: Message) => Promise<void>,
  ) {
    async function send() {
      const user = await getAuthor()
      if (!user) throw new Error('Salon inaccessible.')
      const message = await save(saleId, user, content)
      await broadcast(message)
    }

    const previous = queues.get(saleId) ?? Promise.resolve()
    const current = previous.then(send, send)
    queues.set(saleId, current)
    try {
      await current
    } finally {
      if (queues.get(saleId) === current) queues.delete(saleId)
    }
  }

  async function replay(saleId: string, after: number, canRead: () => Promise<boolean>, send: (msg: Message) => void) {
    if (!Number.isSafeInteger(after) || after < 0) throw new Error('Dernier message invalide.')
    while (true) {
      if (!await canRead()) throw new Error('Salon inaccessible.')
      const result = await db.query<Message>(
        `SELECT h.id, h.sale_id AS "saleId", h.user_id AS "userId", u.name AS author, h.kind, h.body
         FROM room_history h JOIN users u ON u.business_id = h.user_id
         WHERE h.sale_id = $1 AND h.id > $2 ORDER BY h.id LIMIT 10`,
        [saleId, after],
      )
      if (!await canRead()) throw new Error('Salon inaccessible.')
      for (const row of result.rows) {
        after = Number(row.id)
        send({ ...row, id: after })
      }
      if (result.rows.length < 10) return
    }
  }

  return { save, publish, replay }
}
