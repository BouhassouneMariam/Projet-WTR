import { Pool } from 'pg'
import { authServer } from './server.ts'

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL manquante')

const pool = new Pool({ connectionString })
authServer(pool).listen(3103, '127.0.0.1', () => {
  console.log('http://127.0.0.1:3103/login')
})
