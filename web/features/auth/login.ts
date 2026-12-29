type Session = { id: string; name: string; role: 'USER' | 'ADMIN' }

const form = document.querySelector<HTMLFormElement>('#login')!
const account = document.querySelector<HTMLElement>('#account')!
const email = document.querySelector<HTMLInputElement>('#email')!
const password = document.querySelector<HTMLInputElement>('#password')!
const toggle = document.querySelector<HTMLButtonElement>('#toggle')!
const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!
const logout = document.querySelector<HTMLButtonElement>('#logout')!
const error = document.querySelector<HTMLElement>('#error')!

function showAccount(user: Session) {
  document.querySelector('#welcome')!.textContent = 'Bonjour ' + user.name
  document.querySelector('#role')!.textContent = user.role === 'ADMIN' ? 'Compte administrateur' : 'Compte client'
  form.hidden = true
  account.hidden = false
}

toggle.onclick = () => {
  const hidden = password.type === 'password'
  password.type = hidden ? 'text' : 'password'
  toggle.textContent = hidden ? 'Masquer' : 'Afficher'
}

form.onsubmit = async event => {
  event.preventDefault()
  submit.disabled = true
  error.textContent = ''
  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.value, password: password.value }),
    })
    const data = await response.json()
    if (!response.ok) {
      error.textContent = data.error
      return
    }
    sessionStorage.setItem('access_token', data.access_token)
    form.reset()
    password.type = 'password'
    toggle.textContent = 'Afficher'
    location.replace('/ventes')
  } catch {
    error.textContent = 'Connexion impossible. Réessaie dans un instant.'
  } finally {
    submit.disabled = false
  }
}

logout.onclick = async () => {
  logout.disabled = true
  error.textContent = ''
  try {
    const response = await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + sessionStorage.getItem('access_token') },
    })
    if (!response.ok) throw new Error()
    sessionStorage.removeItem('access_token')
    account.hidden = true
    form.hidden = false
    email.focus()
  } catch {
    error.textContent = 'La déconnexion a échoué. Réessaie.'
  } finally {
    logout.disabled = false
  }
}

async function restoreSession() {
  const token = sessionStorage.getItem('access_token')
  if (!token) return
  submit.disabled = true
  try {
    const response = await fetch('/api/users/me', { headers: { Authorization: 'Bearer ' + token } })
    if (response.status === 401) {
      sessionStorage.removeItem('access_token')
      error.textContent = 'Ta session a expiré. Reconnecte-toi.'
      return
    }
    if (!response.ok) throw new Error()
    showAccount(await response.json())
  } catch {
    error.textContent = 'Impossible de vérifier ta session.'
  } finally {
    submit.disabled = false
  }
}

restoreSession()
