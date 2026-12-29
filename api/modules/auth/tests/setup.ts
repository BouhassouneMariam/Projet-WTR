import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { TestContext } from 'node:test'
import { authServer } from '../server.ts'
import { testDatabase } from './database.ts'

export async function setup(t: TestContext) {
  const database = testDatabase()
  const server = authServer(database)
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

  async function salesFor(email: string, password: string) {
    const response = await login(email, password)
    assert.equal(response.status, 200)
    const { access_token } = await response.json()
    const headers = { Authorization: 'Bearer ' + access_token }
    return (path = '') => fetch(url + '/api/sales' + path, { headers })
  }

  return { db: database.db, url, login, me, salesFor }
}
