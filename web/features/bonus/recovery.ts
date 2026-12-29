export function roomRecovery<T extends { id: number; saleId: string }>(
  saleId: string,
  display: (message: T) => void,
) {
  let lastId = 0
  let loading = true
  const pending = new Map<number, T>()

  function receive(message: T) {
    if (message.saleId !== saleId || message.id <= lastId) return
    if (loading) {
      pending.set(message.id, message)
      return
    }
    display(message)
    lastId = message.id
  }

  function resume() {
    loading = true
    pending.clear()
    return { saleId, after: lastId }
  }

  function ready() {
    loading = false
    const messages = [...pending.values()].sort((a, b) => a.id - b.id)
    pending.clear()
    messages.forEach(receive)
  }

  return { receive, resume, ready }
}
