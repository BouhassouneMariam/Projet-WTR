import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

export function testDatabase() {
  const db = new DatabaseSync(':memory:')
  db.function('gen_random_uuid', () => randomUUID())
  db.function('now', () => new Date().toISOString())

  for (const file of ['010_sales', '011_sales_fixtures', '012_auth', '013_auth_fixtures', '014_room_history']) {
    const sql = readFileSync(new URL('../../../../db/' + file + '.sql', import.meta.url), 'utf8')
    db.exec(sql.replace('bigint GENERATED ALWAYS AS IDENTITY', 'INTEGER').replace(/DEFAULT (gen_random_uuid|now)\(\)/g, 'DEFAULT ($1())'))
  }

  return {
    db,
    async query<T extends object>(sql: string, values: (string | number)[]) {
      const statement = db.prepare(sql.replace(/\$\d+/g, '?'))
      return { rows: statement.all(...values) as T[] }
    },
  }
}
