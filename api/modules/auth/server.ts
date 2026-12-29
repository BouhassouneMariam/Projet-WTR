import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { createAuth, type Database } from './auth.ts'
import { authRoutes } from './http.ts'
import { catalogueRoutes } from '../sales/catalogue.ts'

const web = new URL('../../../web/features/', import.meta.url)

function asset(file: string, type: string) {
  const source = readFileSync(new URL(file, web), 'utf8')
  const body = file.endsWith('.ts') ? stripTypeScriptTypes(source) : source
  return { type, body }
}

export function authServer(db: Database, bonusDemo = false) {
  const auth = createAuth(db)
  const handleAuth = authRoutes(auth)
  const handleSales = catalogueRoutes(db, auth.getSession)
  const files = new Map([
    ['/login', asset('auth/index.html', 'text/html')],
    ['/auth.css', asset('auth/auth.css', 'text/css')],
    ['/login.js', asset('auth/login.ts', 'text/javascript')],
    ['/ventes', asset('sales/index.html', 'text/html')],
    ['/catalogue.css', asset('sales/catalogue.css', 'text/css')],
    ['/catalogue.js', asset('sales/catalogue.ts', 'text/javascript')],
    ['/reservation.ts', asset('sales/reservation.ts', 'text/javascript')],
    ['/casque.svg', asset('sales/casque.svg', 'image/svg+xml')],
    ['/clavier.svg', asset('sales/clavier.svg', 'image/svg+xml')],
  ])

  if (bonusDemo) {
    files.set('/demo.ts', asset('bonus/demo.ts', 'text/javascript'))
    files.set('/images.ts', asset('bonus/images.ts', 'text/javascript'))
    files.set('/recovery.ts', asset('bonus/recovery.ts', 'text/javascript'))
    files.set('/demo.css', asset('bonus/demo.css', 'text/css'))
    const page = files.get('/ventes')!
    page.body = page.body.replace('</head>', '<link rel="stylesheet" href="/demo.css"><script type="module" src="/demo.ts"></script></head>')
  }

  return createServer((req, res) => {
    const path = req.url?.split('?')[0] ?? '/'
    if (path === '/api/sales' || path.startsWith('/api/sales/')) return handleSales(req, res)

    const page = path === '/' ? '/login' : path.startsWith('/ventes/') ? '/ventes' : path
    const file = files.get(page)
    if (!file) return handleAuth(req, res)
    res.setHeader('Content-Type', file.type + '; charset=utf-8')
    res.end(file.body)
  })
}
