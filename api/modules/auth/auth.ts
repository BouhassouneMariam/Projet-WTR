import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { promisify } from 'node:util'

const deriveKey = promisify(scrypt)
const sessionDuration = 24 * 60 * 60 * 1000

export type Session = { id: string; name: string; role: 'USER' | 'ADMIN' }

export interface Database {
  query<T extends object>(sql: string, values: (string | number)[]): Promise<{ rows: T[] }>
}

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

function readToken(req: IncomingMessage) {
  return req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1]
}

export function createAuth(db: Database) {
  async function login(email: string, password: string) {
    const result = await db.query<Session & { password_hash: string }>(
      `SELECT u.business_id AS id, u.name, u.role, c.password_hash
       FROM users u JOIN credentials c ON u.business_id = c.user_id
       WHERE u.email = $1 AND u.is_confirmed`,
      [email.trim().toLowerCase()],
    )

    const user = result.rows[0]
    const [salt, hash] = user?.password_hash.split(':') ?? []
    const key = await deriveKey(password, salt ?? '', 64) as Buffer
    if (!user || !hash || !/^[a-f0-9]{128}$/.test(hash) || !timingSafeEqual(key, Buffer.from(hash, 'hex'))) {
      return null
    }

    const token = randomBytes(32).toString('base64url')
    const now = Date.now()
    await db.query('DELETE FROM sessions WHERE expires_at <= $1', [now])
    await db.query(
      'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
      [hashToken(token), user.id, now + sessionDuration],
    )

    return { access_token: token, user: { id: user.id, name: user.name, role: user.role } }
  }

  async function getSession(req: IncomingMessage): Promise<Session | null> {
    const token = readToken(req)
    if (!token) return null

    const result = await db.query<Session>(
      `SELECT u.business_id AS id, u.name, u.role
       FROM sessions s JOIN users u ON s.user_id = u.business_id
       WHERE s.token_hash = $1 AND s.expires_at > $2 AND u.is_confirmed`,
      [hashToken(token), Date.now()],
    )
    return result.rows[0] ?? null
  }

  async function logout(req: IncomingMessage) {
    const token = readToken(req)
    if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)])
  }

  return { login, getSession, logout }
}
