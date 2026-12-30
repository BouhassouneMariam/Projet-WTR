import { imagePicker, messageImage } from './images.ts'
import { roomRecovery } from './recovery.ts'

type Message = {
  id: number
  saleId: string
  author: string
  kind: 'text' | 'image'
  body: string
}

document.addEventListener('sale:ready', event => {
  const { saleId } = (event as CustomEvent<{ saleId: string }>).detail
  const room = document.querySelector<HTMLElement>('#salon')!
  room.hidden = false
  room.innerHTML = `
    <div class="line"><h2>Discussion</h2><span role="status"></span></div>
    <ol aria-live="polite"></ol>
    <form>
      <input aria-label="Message" maxlength="500" required placeholder="Ton message">
      <button>Envoyer</button>
    </form>
    <p role="alert"></p>`

  const state = room.querySelector('span')!
  const list = room.querySelector('ol')!
  const form = room.querySelector('form')!
  const input = room.querySelector('input')!
  const error = room.querySelector('p')!
  let socket: WebSocket
  let delay = 500
  let stopped = false
  let sent: ((error?: Error) => void) | undefined

  const history = roomRecovery<Message>(saleId, message => {
    const item = document.createElement('li')
    const author = document.createElement('b')
    author.textContent = message.author
    item.append(author)
    if (message.kind === 'image') {
      const bytes = Uint8Array.from(atob(message.body), c => c.charCodeAt(0))
      const image = messageImage(bytes.buffer, message.author)
      image.addEventListener('load', () => list.scrollTop = list.scrollHeight)
      item.append(image)
    } else {
      item.append(document.createTextNode(message.body))
    }
    list.append(item)
    list.scrollTop = list.scrollHeight
  })

  const picker = imagePicker(bytes => new Promise<void>((resolve, reject) => {
    if (socket.readyState !== WebSocket.OPEN) return reject(new Error('Connexion interrompue.'))
    const timer = setTimeout(() => sent?.(new Error('Envoi non confirmé.')), 10000)
    sent = reason => {
      clearTimeout(timer)
      sent = undefined
      if (reason) reject(reason)
      else resolve()
    }
    socket.send(bytes)
  }), error)
  form.append(picker)

  function setStatus(label: string, active: boolean) {
    state.textContent = label
    input.disabled = !active
    form.querySelectorAll('button').forEach(button => button.disabled = !active)
  }

  form.onsubmit = event => {
    event.preventDefault()
    if (input.disabled || !input.value.trim()) return
    error.textContent = ''
    socket.send(JSON.stringify({ type: 'chat:send', text: input.value.trim() }))
    input.value = ''
  }

  function connect() {
    if (stopped) return
    setStatus('Connexion…', false)
    const url = new URL('/demo/room', location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    let stock = Infinity
    socket = new WebSocket(url)
    socket.onopen = () => {
      socket.send(JSON.stringify({ ...history.resume(), token: sessionStorage.getItem('access_token') }))
    }
    socket.onmessage = event => {
      const frame = JSON.parse(event.data)
      if (frame.type === 'message') history.receive(frame.message)
      if (frame.type === 'sale:stock' && frame.saleId === saleId) stock = Math.min(stock, frame.stock)
      if (frame.type === 'ready') {
        frame.stock = Math.min(stock, frame.stock)
        history.ready()
        document.dispatchEvent(new CustomEvent('room:ready', { detail: { socket, saleId, state: frame } }))
        delay = 500
        setStatus('Connecté', true)
      }
      if (frame.type === 'sent') sent?.()
      if (frame.type === 'error') {
        sent?.(new Error(frame.message))
        error.textContent = frame.message
      }
    }
    socket.onclose = event => {
      sent?.(new Error('Envoi non confirmé.'))
      if (stopped) return
      if (event.code === 4003) {
        setStatus('Accès refusé', false)
        return
      }
      setStatus('Reconnexion…', false)
      setTimeout(connect, delay)
      delay = Math.min(delay * 2, 8000)
    }
  }

  window.addEventListener('pagehide', () => {
    stopped = true
    socket.close()
  })
  connect()
})
