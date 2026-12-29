import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { test, type TestContext } from 'node:test'
import { createAuth } from '../auth.ts'
import { authRoutes } from '../http.ts'
import { testDatabase } from './database.ts'

async function setup(t: TestContext) {
  const database = testDatabase()
  const server = createServer(authRoutes(createAuth(database)))
  t.after(() => {
    server.close()
    database.db.close()
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port

  function login(email: string, password: string) {
    return fetch(url + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, role: 'ADMIN' }),
    })
  }

  function me(token: string) {
    return fetch(url + '/api/users/me', { headers: { Authorization: 'Bearer ' + token } })
  }

  return { db: database.db, url, login, me }
}

test('Les trois comptes gardent leur rôle en base', async t => {
  const { login, me } = await setup(t)
  const accounts = [
    [' LEA@example.test ', 'Lea-WTR-2026', 'U1', 'Léa', 'USER'],
    ['sam@example.test', 'Sam-WTR-2026', 'U2', 'Sam', 'USER'],
    ['admin@example.test', 'Admin-WTR-2026', 'A1', 'Admin', 'ADMIN'],
  ] as const
  for (const [email, password, id, name, role] of accounts) {
    const response = await login(email, password)
    assert.equal(response.status, 200)
    const { user, access_token } = await response.json()
    assert.deepEqual(user, { id, name, role })
    const session = await me(access_token)
    assert.deepEqual(await session.json(), user)
  }
})

test('Un échec de connexion ne crée aucune session', async t => {
  const { db, login } = await setup(t)
  db.exec("UPDATE users SET is_confirmed = false WHERE business_id = 'U2'")
  const responses = [
    await login('lea@example.test', 'incorrect'),
    await login('absent@example.test', 'incorrect'),
    await login('sam@example.test', 'Sam-WTR-2026'),
  ]
  for (const response of responses) {
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { error: 'Adresse e-mail ou mot de passe incorrect.' })
  }
  assert.equal(db.prepare('SELECT * FROM sessions').all().length, 0)
})

test('Une requête invalide est refusée', async t => {
  const { login, url } = await setup(t)
  assert.equal((await login('', 'test')).status, 400)
  const response = await fetch(url + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
  })
  assert.equal(response.status, 400)
})

test('La déconnexion révoque uniquement le jeton utilisé', async t => {
  const { login, me, url, db } = await setup(t)
  const first = await (await login('lea@example.test', 'Lea-WTR-2026')).json()
  const second = await (await login('lea@example.test', 'Lea-WTR-2026')).json()
  assert.notEqual(first.access_token, second.access_token)
  assert.equal(db.prepare('SELECT 1 FROM sessions WHERE token_hash = ?').get(first.access_token), undefined)
  const response = await fetch(url + '/api/auth/logout', {
    method: 'POST', headers: { Authorization: 'Bearer ' + first.access_token },
  })
  assert.equal(response.status, 204)
  assert.equal((await me(first.access_token)).status, 401)
  assert.equal((await me(second.access_token)).status, 200)
})

test('Les sessions absentes, inconnues ou expirées sont refusées', async t => {
  const { db, login, me, url } = await setup(t)
  const { access_token } = await (await login('lea@example.test', 'Lea-WTR-2026')).json()
  assert.equal((await fetch(url + '/api/users/me')).status, 401)
  assert.equal((await me('invalide')).status, 401)
  assert.equal((await me('a'.repeat(43))).status, 401)
  db.exec('UPDATE sessions SET expires_at = 0')
  assert.equal((await me(access_token)).status, 401)
})
