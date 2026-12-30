import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testDatabase } from '../../auth/tests/database.ts'
import { createHistory } from '../history.ts'
import { roomRecovery } from '../../../../web/features/bonus/recovery.ts'

const lea = { id: 'U1', name: 'Léa' }
const allow = async () => true

function setup(t: TestContext) {
  const database = testDatabase()
  t.after(() => database.db.close())
  return createHistory(database)
}

test('Reprise de deux salons avec des positions différentes, sans doublons', async t => {
  const history = setup(t)
  const seen: number[] = []
  const a = roomRecovery('S1', msg => seen.push(msg.id))
  const b = roomRecovery('S2', msg => seen.push(msg.id))
  a.ready()
  b.ready()
  a.receive(await history.save('S1', lea, 'avant la coupure'))
  b.receive(await history.save('S2', lea, 'autre salon'))
  await history.save('S1', lea, 'manqué')
  const live = await history.save('S1', lea, 'pendant la reprise')
  await history.save('S2', lea, 'suite')
  const first = a.resume()
  const second = b.resume()
  assert.equal(first.after, 1)
  assert.equal(second.after, 2)
  a.receive(live)
  b.receive(live)
  await history.replay(first.saleId, first.after, allow, a.receive)
  await history.replay(second.saleId, second.after, allow, b.receive)
  a.ready()
  a.receive(live)
  b.ready()
  assert.deepEqual(seen, [1, 2, 3, 4, 5])
})

test('Un salon lent ou un envoi refusé ne bloque pas les autres messages', async t => {
  const history = setup(t)
  const seen: string[] = []
  const author = async () => lea
  const send = async (message: { body: string }) => { seen.push(message.body) }
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  const first = history.publish('S1', author, 'premier', async message => {
    await wait
    await send(message)
  })
  const denied = history.publish('S1', async () => null, 'refusé', send)
  const last = history.publish('S1', author, 'dernier', send)
  await history.publish('S2', author, 'autre salon', send)
  assert.deepEqual(seen, ['autre salon'])
  release()
  await Promise.all([first, assert.rejects(denied, /inaccessible/), last])
  assert.deepEqual(seen, ['autre salon', 'premier', 'dernier'])
})

test('Un historique de plusieurs pages conserve les images et les textes', async t => {
  const history = setup(t)
  for (let i = 0; i < 21; i++) await history.save('S1', lea, 'message ' + i)
  const bytes = Buffer.from([8, 21, 33])
  await history.save('S1', lea, bytes)
  const seen: number[] = []
  await history.replay('S1', 1, allow, message => {
    seen.push(message.id)
    if (message.id === 22) {
      assert.equal(message.kind, 'image')
      assert.deepEqual(Buffer.from(message.body, 'base64'), bytes)
    }
  })
  assert.equal(seen.length, 21)
  assert.equal(seen.at(-1), 22)
})

test('Un compte exclu ou une position invalide ne reçoit rien', async t => {
  const history = setup(t)
  await history.save('S1', lea, 'privé au salon')
  const fail = () => assert.fail('Message inattendu')
  await assert.rejects(history.replay('S1', 0, async () => false, fail), /inaccessible/)
  await assert.rejects(history.replay('S1', -1, allow, fail), /invalide/)
  let calls = 0
  await assert.rejects(history.replay('S1', 0, async () => ++calls === 1, fail), /inaccessible/)
})

test('Une seconde coupure reprend au dernier message réellement affiché', () => {
  const seen: number[] = []
  const room = roomRecovery('S1', msg => seen.push(msg.id))
  room.receive({ id: 2, saleId: 'S1' })
  assert.equal(room.resume().after, 0)
  room.receive({ id: 1, saleId: 'S1' })
  room.receive({ id: 2, saleId: 'S1' })
  room.ready()
  assert.deepEqual(seen, [1, 2])
})
