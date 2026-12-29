type Sale = { id: string; stock: number; open: boolean; reserved: boolean }
type Reply = { requestId: string; ok: boolean; stock?: number; code?: string; message?: string }
type Socket = {
  on(event: 'sale:stock', handler: (data: { saleId: string; stock: number }) => void): void
  on(event: 'room:kicked', handler: (data: { saleId: string }) => void): void
  on(event: 'disconnect', handler: () => void): void
  timeout(ms: number): {
    emit(event: string, data: object, callback: (error: Error | null, result: Reply) => void): void
  }
}

export function prepareReservation(sale: Sale, isClient: boolean, update: () => void) {
  const button = document.querySelector<HTMLButtonElement>('#reserve')!
  const feedback = document.querySelector<HTMLElement>('#feedback')!
  let socket: Socket | null = null
  let pending = false
  const connected = new WeakSet<Socket>()

  function render() {
    update()
    button.hidden = !isClient || sale.reserved || !sale.open || !sale.stock
    button.disabled = !socket || pending
    button.textContent = pending ? 'Réservation en cours…' : 'Réserver'
  }

  function disconnect(text: string) {
    socket = null
    if (!sale.reserved && isClient) feedback.textContent = text
    render()
  }

  button.onclick = () => {
    if (!socket || button.disabled || button.hidden) return
    const requestId = crypto.randomUUID()
    pending = true
    feedback.textContent = ''
    render()
    socket.timeout(6000).emit('sale:reserve', { saleId: sale.id, requestId }, (error, result) => {
      pending = false
      if (error || result?.requestId !== requestId) {
        disconnect('Confirmation non reçue. Recharge la page pour vérifier ta réservation.')
        return
      }
      if (result.ok) {
        sale.reserved = true
        if (result.stock !== undefined) sale.stock = Math.min(sale.stock, result.stock)
        feedback.textContent = 'Réservation confirmée.'
      } else {
        feedback.textContent = result.message || 'Réservation refusée.'
        if (result.code === 'STOCK_EMPTY') sale.stock = 0
        if (result.code === 'ALREADY_RESERVED') sale.reserved = true
        if (result.code === 'SALE_CLOSED') sale.open = false
        if (result.code === 'NOT_IN_ROOM' || result.code === 'FORBIDDEN') socket = null
      }
      render()
    })
  }

  document.addEventListener('room:ready', event => {
    const room = (event as CustomEvent<{ saleId: string; socket: Socket }>).detail
    if (room.saleId !== sale.id) return
    socket = room.socket
    feedback.textContent = ''
    render()

    if (connected.has(socket)) return
    connected.add(socket)
    socket.on('sale:stock', data => {
      if (socket !== room.socket || data.saleId !== sale.id) return
      if (!Number.isInteger(data.stock) || data.stock < 0) return
      sale.stock = Math.min(sale.stock, data.stock)
      render()
    })
    socket.on('room:kicked', data => {
      if (socket === room.socket && data.saleId === sale.id) disconnect('Tu as été exclu de cette vente.')
    })
    socket.on('disconnect', () => {
      if (socket === room.socket) disconnect('Connexion au salon interrompue.')
    })
  })

  render()
  if (!button.hidden) feedback.textContent = 'La réservation nécessite une connexion au salon.'
}
