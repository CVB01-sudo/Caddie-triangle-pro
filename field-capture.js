(() => {
  const degrees = Math.PI / 180
  // Z-X'-Y'' orientation. The top and right edges' vertical components
  // give the signed grades along those edges, independent of heading.
  function fromOrientation(beta, gamma) {
    const toGrade = rise => 100 * rise / Math.sqrt(1 - rise * rise)
    return {
      forwardPct: toGrade(Math.sin(beta * degrees)),
      rightPct: toGrade(-Math.cos(beta * degrees) * Math.sin(gamma * degrees))
    }
  }

  const byId = id => document.getElementById('ctp-' + id)
  const fields = ['photo', 'video']
  const maxAttachmentBytes = 40 * 1024 * 1024
  let reading = null
  let flat = null
  let samples = []
  let receiving = false
  let timer
  let generation = 0
  const levelStatus = message => { byId('level-status').textContent = message }

  function onOrientation(event) {
    const {beta, gamma} = event
    if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return
    const landscape = matchMedia('(orientation: landscape)').matches
    if (landscape || Math.abs(beta) > 25 || Math.abs(gamma) > 25) {
      samples = []
      byId('level-zero').disabled = byId('level-save').disabled = true
      levelStatus('Lay the phone screen-up and keep it in portrait.')
      return
    }
    const point = fromOrientation(beta, gamma)
    const now = performance.now()
    samples.push({...point, time: now})
    samples = samples.filter(sample => now - sample.time <= 900)
    const stable = samples.length >= 4 && now - samples[0].time >= 450
      && ['forwardPct', 'rightPct'].every(axis => {
        const values = samples.map(sample => sample[axis])
        return Math.max(...values) - Math.min(...values) <= .45
      })
    byId('level-zero').disabled = byId('level-save').disabled = !stable
    levelStatus(stable ? 'Steady. Freeze the reading or zero it on a level surface.' : 'Hold still for a steady reading.')
  }

  function stopLevel() {
    generation++
    clearTimeout(timer)
    if (receiving) window.removeEventListener('deviceorientation', onOrientation)
    receiving = false
    samples = []
    byId('level-start').disabled = false
    byId('level-zero').disabled = byId('level-save').disabled = true
  }

  function resetLevel() {
    stopLevel()
    reading = null
    levelStatus('Optional. Keep your visual read as a separate entry.')
  }

  function currentGrade() {
    const average = key => samples.reduce((total, point) => total + point[key], 0) / samples.length
    return {forwardPct: average('forwardPct'), rightPct: average('rightPct')}
  }

  byId('level-start').addEventListener('click', async () => {
    stopLevel()
    const attempt = generation
    byId('level-start').disabled = true
    try {
      if (!window.isSecureContext || typeof DeviceOrientationEvent === 'undefined') throw new Error()
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        const permission = await DeviceOrientationEvent.requestPermission()
        if (permission !== 'granted') throw new Error()
      }
      if (attempt !== generation) return
      receiving = true
      window.addEventListener('deviceorientation', onOrientation)
      levelStatus('Set the phone screen-up with its top edge toward the cup.')
      timer = setTimeout(() => {
        if (!samples.length) {
          stopLevel()
          levelStatus('No motion readings received. You can still enter the read manually.')
        }
      }, 5000)
    } catch {
      if (attempt !== generation) return
      stopLevel()
      levelStatus('Motion access is unavailable. Enter the read manually.')
    }
  })
  byId('level-zero').addEventListener('click', () => {
    flat = currentGrade()
    stopLevel()
    levelStatus('Zero saved for this session. Move to the green and tap Enable level.')
  })
  byId('level-save').addEventListener('click', () => {
    const measured = currentGrade()
    const round = value => Math.round(value * 10) / 10
    reading = {
      forwardPct: round(measured.forwardPct - (flat?.forwardPct ?? 0)),
      rightPct: round(measured.rightPct - (flat?.rightPct ?? 0)),
      zeroed: Boolean(flat),
      capturedAt: new Date().toISOString()
    }
    stopLevel()
    const direction = (value, positive, negative) => value === 0 ? '0.0% level' : Math.abs(value).toFixed(1) + '% ' + (value > 0 ? positive : negative)
    levelStatus(direction(reading.forwardPct, 'uphill', 'downhill') + ' · ' + direction(reading.rightPct, 'right edge higher', 'left edge higher') + (flat ? ' · Zeroed' : ' · Uncalibrated'))
  })
  byId('level-panel').addEventListener('toggle', event => {
    if (!event.currentTarget.open && byId('level-start').disabled) {
      stopLevel()
      levelStatus('Level paused. Tap Enable level to take a reading.')
    }
  })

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
  window.CaddieFieldCapture = {resetLevel, getReading: () => reading, storeMedia, downloadMedia, download}
})()
