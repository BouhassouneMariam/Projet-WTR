export function imagePicker(send: (bytes: ArrayBuffer) => Promise<void>, error: HTMLElement) {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = 'Envoyer une image'

  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/jpeg,image/png,image/webp'
  button.onclick = () => input.click()

  input.onchange = async () => {
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    error.textContent = ''
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      error.textContent = 'Choisis une image JPEG, PNG ou WebP.'
      return
    }
    if (!file.size || file.size > 768 * 1024) {
      error.textContent = 'Choisis une image de 768 Ko maximum.'
      return
    }

    button.disabled = true
    try {
      await send(await file.arrayBuffer())
    } catch (reason) {
      error.textContent = reason instanceof Error ? reason.message : 'Échec de l’envoi.'
    } finally {
      button.disabled = false
    }
  }
  return button
}

export function messageImage(data: ArrayBuffer, author: string) {
  const image = new Image()
  image.alt = 'Image envoyée par ' + author
  const url = URL.createObjectURL(new Blob([data], { type: 'image/webp' }))
  image.onload = image.onerror = () => URL.revokeObjectURL(url)
  image.src = url
  return image
}
