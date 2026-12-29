import type { IncomingMessage, ServerResponse } from 'node:http'
import type { createAuth } from './auth.ts'

async function readCredentials(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return null

  let body = ''
  req.setEncoding('utf8')
  for await (const chunk of req) {
    body += chunk
    if (body.length > 4096) return null
  }

  try {
    const { email, password } = JSON.parse(body)
    if (typeof email !== 'string' || typeof password !== 'string') return null
    if (!email.trim() || !password || email.length > 320 || password.length > 256) return null
    return { email, password }
  } catch {
    return null
  }
}

export function authRoutes(auth: ReturnType<typeof createAuth>) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')

    function send(status: number, data?: unknown) {
      res.statusCode = status
      res.end(JSON.stringify(data))
    }

    try {
      const path = req.url?.split('?')[0]
      if (req.method === 'POST' && path === '/api/auth/login') {
        const credentials = await readCredentials(req)
        if (!credentials) return send(400, { error: 'Adresse e-mail et mot de passe requis.' })

        const result = await auth.login(credentials.email, credentials.password)
        if (!result) return send(401, { error: 'Adresse e-mail ou mot de passe incorrect.' })
        return send(200, result)
      }

      if (req.method === 'GET' && path === '/api/users/me') {
        const session = await auth.getSession(req)
        if (!session) return send(401, { error: 'Session invalide ou expirée.' })
        return send(200, session)
      }

      if (req.method === 'POST' && path === '/api/auth/logout') {
        await auth.logout(req)
        return send(204)
      }

      send(404, { error: 'Route inconnue.' })
    } catch {
      send(500, { error: 'Service indisponible.' })
    }
  }
}
