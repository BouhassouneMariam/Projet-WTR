type Sale = { id: string; stock: number; open: boolean; reserved: boolean }
type Reply = { requestId: string; ok: boolean; stock?: number; code?: string; message?: string }
type Socket = {
  on(event: 'sale:stock', handler: (data: { saleId: string; stock: number }) => void): void
  on(event: 'room:kicked', handler: (data: { saleId: string }) => void): void
  on(event: 'disconnect', handler: () => void): void
  timeout(ms: number): {
    emit(event: 'sale:reserve', data: object, callback: (error: Error | null, result: Reply) => void): void
  }
}

function reserve(socket: Socket | WebSocket, saleId: string): Promise<Reply> {
  const requestId = crypto.randomUUID()
  const data = { saleId, requestId }

  return new Promise((resolve, reject) => {
    if (!(socket instanceof WebSocket)) {
      socket.timeout(6000).emit('sale:reserve', data, (error, result) => {
        if (error || result?.requestId !== requestId) reject(error)
        else resolve(result)
      })
      return
    }

    if (socket.readyState !== WebSocket.OPEN) return reject()
    const controller = new AbortController()
    const timer = setTimeout(fail, 6000)
    function fail() {
      controller.abort()
      clearTimeout(timer)
      reject()
    }
    socket.addEventListener('close', fail, { signal: controller.signal })
    socket.addEventListener('message', event => {
      const result = JSON.parse(event.data)
      if (result.type !== 'sale:result' || result.requestId !== requestId) return
      controller.abort()
      clearTimeout(timer)
      resolve(result)
    }, { signal: controller.signal })
    socket.send(JSON.stringify({ type: 'sale:reserve', ...data }))
  })
}

export function prepareReservation(sale: Sale, isClient: boolean, update: () => void) {
  const button = document.querySelector<HTMLButtonElement>('#reserve')!
  const feedback = document.querySelector<HTMLElement>('#feedback')!
  let socket: Socket | WebSocket | null = null
  let pending = false
  const connected = new WeakSet<Socket | WebSocket>()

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

  button.onclick = async () => {
    if (!socket || button.disabled || button.hidden) return
    const active = socket
    pending = true
    feedback.textContent = ''
    render()
    try {
      const result = await reserve(active, sale.id)
      if (socket !== active) return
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
    } catch {
      if (socket === active) disconnect('Confirmation non reçue. Recharge la page pour vérifier ta réservation.')
    } finally {
      pending = false
      render()
    }
  }

  document.addEventListener('room:ready', event => {
    const room = (event as CustomEvent<{
      saleId: string; socket: Socket | WebSocket; state?: Pick<Sale, 'stock' | 'open' | 'reserved'>
    }>).detail
    if (room.saleId !== sale.id) return
    socket = room.socket
    if (room.state) {
      sale.stock = room.state.stock
      sale.open = room.state.open
      sale.reserved = room.state.reserved
    }
    feedback.textContent = ''
    render()

    if (connected.has(socket)) return
    connected.add(socket)
    function stockChanged(data: { saleId: string; stock: number }) {
      if (socket !== room.socket || data.saleId !== sale.id) return
      if (!Number.isInteger(data.stock) || data.stock < 0) return
      sale.stock = Math.min(sale.stock, data.stock)
      render()
    }
    function onClose() {
      if (socket === room.socket) disconnect('Connexion au salon interrompue.')
    }
    if (socket instanceof WebSocket) {
      socket.addEventListener('message', event => {
        const data = JSON.parse(event.data)
        if (data.type === 'sale:stock') stockChanged(data)
      })
      socket.addEventListener('close', onClose)
    } else {
      socket.on('sale:stock', stockChanged)
      socket.on('room:kicked', data => {
        if (socket === room.socket && data.saleId === sale.id) disconnect('Tu as été exclu de cette vente.')
      })
      socket.on('disconnect', onClose)
    }
  })

  render()
  if (!button.hidden) feedback.textContent = 'La réservation nécessite une connexion au salon.'
}
