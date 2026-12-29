export type Sale = { id: string; open: boolean; stock: number }
export type Session = { id: string; name: string; role: 'USER' | 'ADMIN' }

export const refusals = {
  FORBIDDEN: 'Connecte-toi avec un compte client pour réserver.',
  NOT_IN_ROOM: 'Rejoins le salon pour réserver.',
  SALE_NOT_FOUND: 'Vente introuvable.',
  SALE_CLOSED: 'La vente est terminée.',
  ALREADY_RESERVED: 'Tu as déjà réservé cet article.',
  STOCK_EMPTY: 'Cet article est épuisé.',
}

type Refusal = { ok: false; code: keyof typeof refusals }
type Result = Refusal | { ok: true; stock: number; reservationId: string }

export interface SalesStore {
  getSale(saleId: string): Promise<Sale | null>
  reserve(saleId: string, userId: string): Promise<Result>
}

export function checkSale(sale: Sale | null, alreadyReserved: boolean): Refusal | null {
  if (!sale) return { ok: false, code: 'SALE_NOT_FOUND' }
  if (!sale.open) return { ok: false, code: 'SALE_CLOSED' }
  if (alreadyReserved) return { ok: false, code: 'ALREADY_RESERVED' }
  if (sale.stock <= 0) return { ok: false, code: 'STOCK_EMPTY' }
  return null
}

type CanAct = (socketId: string, saleId: string) => boolean | Promise<boolean>

export function createSales(store: SalesStore, canAct: CanAct) {
  async function reserve(session: Session | null, socketId: string, saleId: string): Promise<Result> {
    if (session?.role !== 'USER') return { ok: false, code: 'FORBIDDEN' }

    const inRoom = await canAct(socketId, saleId)
    if (!inRoom) return { ok: false, code: 'NOT_IN_ROOM' }

    return store.reserve(saleId, session.id)
  }

  return { getSale: (saleId: string) => store.getSale(saleId), reserve }
}
