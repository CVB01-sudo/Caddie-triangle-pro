(() => {
  const legacyPrefix = 'caddie-triangle-practice-v1:'
  const maxAttachmentBytes = 40 * 1024 * 1024
  const localDay = (date = new Date()) =>
    [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-')

  function open(name, upgrade) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1)
      request.onupgradeneeded = () => upgrade(request.result)
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => db.close()
        resolve(db)
      }
      request.onerror = () => reject(request.error)
    })
  }

  function transaction(db, stores, mode, run, options) {
    return new Promise((resolve, reject) => {
      let tx
      try { tx = db.transaction(stores, mode, options) }
      catch (error) { reject(error); return }
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error || new Error('Could not commit the practice log.'))
      try { run(tx) }
      catch (error) { tx.abort(); reject(error) }
    })
  }

  async function migrate(db) {
    const entries = []
    let keys
    try { keys = Object.keys(localStorage) } catch { return }
    for (const key of keys.filter(key => key.startsWith(legacyPrefix))) {
      let batch
      try { batch = JSON.parse(localStorage.getItem(key)) } catch { continue }
      if (!Array.isArray(batch)) continue
      batch.forEach((record, index) => {
        if (!record || typeof record.summary !== 'string') return
        const stamp = new Date(record.loggedAt)
        const date = Number.isNaN(stamp.getTime()) ? key.slice(legacyPrefix.length) : localDay(stamp)
        const id = record.id || key + ':' + index
        entries.push({...record, id, date, modelVersion: record.modelVersion || 'quick-read-1', schemaVersion: 2})
      })
    }
    if (!entries.length) return
    let legacy
    try {
      if (entries.some(record => record.media?.length)) {
        legacy = await open('caddie-practice-media', db => db.createObjectStore('attachments'))
      }
      for (const record of entries) {
        let files = []
        if (legacy && record.media?.length) {
          await transaction(legacy, ['attachments'], 'readonly', tx => {
            const request = tx.objectStore('attachments').get(record.id)
            request.onsuccess = () => { files = request.result || [] }
          })
        }
        await transaction(db, ['putts'], 'readwrite', tx => {
          const store = tx.objectStore('putts')
          const existing = store.get(record.id)
          existing.onsuccess = () => {
            if (!existing.result) store.add({...record, files})
          }
        })
      }
      // The original local data remains available to earlier copies.
    } finally { legacy?.close() }
  }

  async function connect() {
    const db = await open('caddie-practice-log', db => {
      db.createObjectStore('putts', {keyPath: 'id'})
      db.createObjectStore('drafts', {keyPath: 'id'})
    })
    let migrationError = null
    try { await migrate(db) } catch (error) { migrationError = error }
    const write = (stores, run) => transaction(db, stores, 'readwrite', run, {durability: 'strict'})
    async function all(store) {
      let rows
      await transaction(db, [store], 'readonly', tx => {
        const request = tx.objectStore(store).getAll()
        request.onsuccess = () => { rows = request.result }
      })
      return rows
    }
    return {
      migrationError,
      drafts: () => all('drafts'),
      putts: () => all('putts'),
      createDraft: draft => write(['drafts'], tx => tx.objectStore('drafts').add(draft)),
      updateDraft: (draft, expected) => {
        let missing = false
        return write(['drafts'], tx => {
          const store = tx.objectStore('drafts')
          const current = store.get(draft.id)
          current.onsuccess = () => {
            missing = !current.result || current.result.updatedAt !== expected
            if (!missing) store.put(draft)
          }
        }).then(() => { if (missing) throw new Error('This draft changed in another window. Reopen the app to resume it.') })
      },
      discard: (id, expected) => write(['drafts'], tx => {
        const drafts = tx.objectStore('drafts')
        const existing = drafts.get(id)
        existing.onsuccess = () => {
          if (!existing.result || existing.result.updatedAt !== expected) { tx.abort(); return }
          drafts.delete(id)
        }
      }),
      finish: (record, expected) => write(['putts', 'drafts'], tx => {
        const drafts = tx.objectStore('drafts')
        const existing = drafts.get(record.id)
        existing.onsuccess = () => {
          if (!existing.result || existing.result.updatedAt !== expected) { tx.abort(); return }
          tx.objectStore('putts').add(record)
          drafts.delete(record.id)
        }
      })
    }
  }

  function validateFiles(files) {
    if (files.some(({file}) => !file.size) || files.reduce((total, {file}) => total + file.size, 0) > maxAttachmentBytes) {
      throw new Error('Choose a photo and shorter clip totaling 40 MB or less.')
    }
  }

  const crcTable = Uint32Array.from({length: 256}, (_, i) => {
    for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0)
    return i >>> 0
  })

  async function zip(entries) {
    const parts = [], directory = []
    let offset = 0, directorySize = 0
    for (const {name, blob} of entries) {
      const filename = new TextEncoder().encode(name)
      let crc = 0xffffffff
      for (let start = 0; start < blob.size; start += 1024 * 1024) {
        const bytes = new Uint8Array(await blob.slice(start, start + 1024 * 1024).arrayBuffer())
        for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]
      }
      crc = (crc ^ 0xffffffff) >>> 0
      const local = new DataView(new ArrayBuffer(30))
      local.setUint32(0, 0x04034b50, true)
      local.setUint16(4, 20, true)
      local.setUint16(6, 0x800, true)
      local.setUint16(12, 33, true)
      local.setUint32(14, crc, true)
      local.setUint32(18, blob.size, true)
      local.setUint32(22, blob.size, true)
      local.setUint16(26, filename.length, true)
      const central = new DataView(new ArrayBuffer(46))
      central.setUint32(0, 0x02014b50, true)
      central.setUint16(4, 20, true)
      new Uint8Array(central.buffer, 6, 26).set(new Uint8Array(local.buffer, 4, 26))
      central.setUint32(42, offset, true)
      parts.push(local.buffer, filename, blob)
      directory.push(central.buffer, filename)
      offset += 30 + filename.length + blob.size
      directorySize += 46 + filename.length
      if (offset + directorySize + 22 > 0xffffffff || entries.length > 65535) {
        throw new Error('This session is too large for one ZIP. Export its JSON instead.')
      }
    }
    const end = new DataView(new ArrayBuffer(22))
    end.setUint32(0, 0x06054b50, true)
    end.setUint16(8, entries.length, true)
    end.setUint16(10, entries.length, true)
    end.setUint32(12, directorySize, true)
    end.setUint32(16, offset, true)
    return new Blob([...parts, ...directory, end.buffer], {type: 'application/zip'})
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

  const api = {connect, localDay, validateFiles, zip, download}
  if (typeof module === 'object' && module.exports) module.exports = api
  else window.CaddieFieldCapture = api
})()
