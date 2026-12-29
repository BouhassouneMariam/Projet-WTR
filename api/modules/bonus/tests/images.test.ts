import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { sendImage } from '../images.ts'

const sharp: typeof import('sharp') = createRequire(import.meta.url)('sharp')

function setup() {
  const sent: { saleId: string; image: Buffer }[] = []
  const options = {
    canAct: (saleId: string) => saleId === 'S1',
    async publish(saleId: string, image: Buffer) {
      sent.push({ saleId, image })
    },
  }
  return { sent, options }
}

for (const format of ['jpeg', 'png', 'webp'] as const) {
  test('Image ' + format + ' transmise au bon salon', async () => {
    const { sent, options } = setup()
    const bytes = await sharp({ create: { width: 1500, height: 750, channels: 3, background: 'purple' } })
      .toFormat(format).toBuffer()
    await sendImage('S1', bytes, options)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].saleId, 'S1')
    const result = await sharp(sent[0].image).metadata()
    assert.equal(result.format, 'webp')
    assert.equal(result.width, 1280)
    assert.equal(result.height, 640)
  })
}

test('Fichier invalide, tronqué ou trop grand', async () => {
  const { sent, options } = setup()
  for (const data of [null, 'image', Buffer.alloc(0), Buffer.alloc(768 * 1024 + 1),
    Buffer.from('<svg></svg>'), Buffer.from([255, 216, 255])]) {
    await assert.rejects(sendImage('S1', data, options))
  }
  assert.equal(sent.length, 0)
})

test('Un membre absent ou exclu pendant le traitement ne peut pas envoyer', async () => {
  const { sent, options } = setup()
  const file = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } }).png().toBuffer()
  await assert.rejects(sendImage('S2', file, options), /inaccessible/)
  let calls = 0
  options.canAct = () => ++calls === 1
  await assert.rejects(sendImage('S1', file, options), /inaccessible/)
  assert.equal(sent.length, 0)
})
