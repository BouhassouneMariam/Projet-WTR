import { prepareReservation } from './reservation.ts'

type Sale = {
  id: string
  name: string
  productId: string
  priceCents: number
  open: boolean
  stock: number
  reserved: boolean
}

const saleId = location.pathname.replace(/^\/ventes\/?/, '').replace(/\/$/, '')
const list = document.querySelector<HTMLElement>('#sales')!
const template = document.querySelector<HTMLTemplateElement>('#product')!
const message = document.querySelector<HTMLElement>('#message')!
const retry = document.querySelector<HTMLButtonElement>('#retry')!
const title = document.querySelector('h1')!
const count = document.querySelector<HTMLElement>('#count')!

if (saleId) {
  document.querySelector<HTMLElement>('#back')!.hidden = false
  title.textContent = 'Détail de la vente'
  list.classList.add('detail')
}

function showSale(sale: Sale, isClient: boolean) {
  const card = template.content.cloneNode(true) as DocumentFragment
  const image = card.querySelector('img')!
  const visual = card.querySelector<HTMLElement>('.visual')!
  const info = card.querySelector<HTMLElement>('.info')!
  const action = card.querySelector('a')!
  const stock = card.querySelector<HTMLElement>('.stock')!
  const status = card.querySelector<HTMLElement>('.status')!

  if (sale.productId === 'P1') image.src = '/casque.svg'
  else if (sale.productId === 'P2') image.src = '/clavier.svg'
  else image.remove()
  visual.dataset.product = sale.productId

  card.querySelector('h2')!.textContent = sale.name
  card.querySelector('strong')!.textContent = (sale.priceCents / 100).toLocaleString('fr-FR', {
    style: 'currency', currency: 'EUR', minimumFractionDigits: 0,
  })

  const rule = document.createElement('p')
  function updateStock() {
    rule.hidden = sale.reserved || !sale.stock || !sale.open
    status.textContent = !sale.open ? 'Terminée' : !sale.stock ? 'Épuisé' : 'En vente'
    status.classList.toggle('available', sale.open && sale.stock > 0)
    if (!sale.open) stock.textContent = 'Cette vente est terminée.'
    else if (!sale.stock) stock.textContent = 'Aucun exemplaire disponible.'
    else if (sale.stock === 1) stock.textContent = 'Dernier exemplaire'
    else stock.textContent = sale.stock + ' exemplaires disponibles'
    if (sale.reserved) stock.textContent += ' · Article réservé'
  }

  if (saleId) {
    document.title = sale.name + ' · Live Shopping'
    title.textContent = sale.name
    card.querySelector('h2')!.remove()
    action.remove()
    document.querySelector<HTMLElement>('#salon')!.dataset.saleId = sale.id
    if (isClient && sale.open && sale.stock && !sale.reserved) {
      rule.textContent = 'Une seule réservation par compte pour cette vente.'
      info.append(rule)
    }
  } else {
    updateStock()
    action.href = '/ventes/' + encodeURIComponent(sale.id)
    action.setAttribute('aria-label', 'Voir la vente du produit ' + sale.name)
  }

  list.append(card)
  if (saleId) {
    const reservation = document.querySelector<HTMLElement>('#reservation')!
    reservation.hidden = false
    info.append(reservation)
    prepareReservation(sale, isClient, updateStock)
    document.dispatchEvent(new CustomEvent('sale:ready', { detail: { saleId: sale.id } }))
  }
}

async function loadSales() {
  const token = sessionStorage.getItem('access_token')
  if (!token) return location.replace('/login')
  const headers = { Authorization: 'Bearer ' + token }
  const path = saleId ? '/api/sales/' + encodeURIComponent(saleId) : '/api/sales'
  retry.hidden = true
  message.textContent = 'Chargement des ventes…'
  list.replaceChildren()
  count.textContent = ''

  try {
    const [profile, response] = await Promise.all([
      fetch('/api/users/me', { headers }),
      fetch(path, { headers }),
    ])
    if (profile.status === 401 || response.status === 401) {
      sessionStorage.removeItem('access_token')
      return location.replace('/login')
    }
    if (!profile.ok) throw new Error()
    const user = await profile.json()
    document.querySelector('#name')!.textContent = user.name
    document.querySelector('#avatar')!.textContent = user.name[0]
    if (response.status === 404) {
      message.textContent = 'Cette vente est introuvable.'
      return
    }
    if (!response.ok) throw new Error()

    const data = await response.json()
    const sales: Sale[] = saleId ? [data] : data
    message.textContent = sales.length ? '' : 'Aucune vente pour le moment.'
    if (!saleId && sales.length) {
      const available = sales.filter(sale => sale.open && sale.stock > 0).length
      count.textContent = available === 1 ? '1 vente ouverte' : available + ' ventes ouvertes'
    }
    sales.forEach(sale => showSale(sale, user.role === 'USER'))
  } catch {
    message.textContent = 'Impossible de charger les ventes.'
    retry.hidden = false
  }
}

retry.onclick = loadSales
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload()
  else loadSales()
})
