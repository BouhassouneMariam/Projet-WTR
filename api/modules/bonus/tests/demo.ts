import { testDatabase } from '../../auth/tests/database.ts'
import { postgresSales } from '../../sales/postgres.ts'
import { sqliteSales } from './sqlite-sales.ts'
import { integrationServer } from './server.ts'

async function start() {
  if (process.env.DATABASE_URL) {
    const { Pool } = await import('pg')
    const pool = new Pool({ connectionString: process.env.DATABASE_URL })
    await pool.query('SELECT 1 FROM sales LIMIT 1')
    return integrationServer(pool, postgresSales(pool))
  }

  const database = testDatabase()
  return integrationServer(database, sqliteSales(database.db))
}

const server = await start()
server.listen(3104, process.env.WTR_HOST || '127.0.0.1', () => {
  console.log('http://127.0.0.1:3104/login')
})
