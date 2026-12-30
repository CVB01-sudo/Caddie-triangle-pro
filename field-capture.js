(() => {
  const byId = id => document.getElementById('ctp-' + id)
  const fields = ['photo', 'video']
  const maxAttachmentBytes = 40 * 1024 * 1024

  function openMedia() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('caddie-practice-media', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('attachments')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }
  async function storeMedia(id) {
    const files = fields.flatMap(kind => Array.from(byId(kind).files, file => ({kind, file})))
    if (!files.length) return []
    if (files.some(({file}) => !file.size) || files.reduce((total, {file}) => total + file.size, 0) > maxAttachmentBytes) {
      throw new Error('Choose a photo and shorter clip totaling 40 MB or less.')
    }
    const db = await openMedia()
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction('attachments', 'readwrite')
        tx.objectStore('attachments').put(files, id)
        tx.oncomplete = resolve
        tx.onabort = () => reject(tx.error)
        tx.onerror = () => reject(tx.error)
      })
    } finally {
      db.close()
    }
    return files.map(({kind, file}) => ({kind, name: file.name, type: file.type, bytes: file.size}))
  }

  function download(file, name) {
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = name
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }

  async function downloadMedia(id, index) {
    const db = await openMedia()
    try {
      const files = await new Promise((resolve, reject) => {
        const tx = db.transaction('attachments')
        const request = tx.objectStore('attachments').get(id)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const file = files?.[index]?.file
      if (!file) throw new Error('This attachment is unavailable on this device.')
      download(file, file.name)
    } finally {
      db.close()
    }
  }
  window.CaddieFieldCapture = {storeMedia, downloadMedia, download}
})()
