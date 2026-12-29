import { createRequire } from 'node:module'

const sharp: typeof import('sharp') = createRequire(import.meta.url)('sharp')
const maxBytes = 768 * 1024

type Options = {
  canAct: (saleId: string) => boolean | Promise<boolean>
  publish: (saleId: string, image: Buffer) => Promise<void>
}

export async function sendImage(saleId: string, data: unknown, options: Options) {
  if (!await options.canAct(saleId)) throw new Error('Salon inaccessible.')
  if (!(data instanceof Uint8Array) || !data.length || data.length > maxBytes) {
    throw new Error('Choisis une image de 768 Ko maximum.')
  }

  const bytes = Buffer.from(data)
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
  const png = bytes[0] === 137 && bytes.toString('latin1', 1, 4) === 'PNG'
  const webp = bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP'
  if (!jpeg && !png && !webp) throw new Error('Choisis une image JPEG, PNG ou WebP.')

  let image: Buffer
  try {
    image = await sharp(bytes, { limitInputPixels: 16000000 })
      .rotate()
      .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer()
  } catch {
    throw new Error('Image illisible ou dimensions trop grandes.')
  }
  if (image.length > maxBytes) throw new Error('Image trop volumineuse.')
  if (!await options.canAct(saleId)) throw new Error('Salon inaccessible.')
  await options.publish(saleId, image)
}
