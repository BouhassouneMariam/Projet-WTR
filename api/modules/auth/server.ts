import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { createAuth, type Database } from './auth.ts'
import { authRoutes } from './http.ts'

export function authServer(db: Database) {
  const handle = authRoutes(createAuth(db))
  const web = new URL('../../../web/features/auth/', import.meta.url)
  const html = readFileSync(new URL('index.html', web))
  const css = readFileSync(new URL('auth.css', web))
  const js = stripTypeScriptTypes(readFileSync(new URL('login.ts', web), 'utf8'))

  return createServer((req, res) => {
    const path = req.url?.split('?')[0]
    if (path === '/' || path === '/login') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      return res.end(html)
    }
    if (path === '/auth.css') {
      res.setHeader('Content-Type', 'text/css')
      return res.end(css)
    }
    if (path === '/login.js') {
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
      return res.end(js)
    }
    return handle(req, res)
  })
}
