(() => {
  const {connect, localDay, validateFiles, zip, download} = window.CaddieFieldCapture
  const {fmt, target} = window.CaddieMath
  let el, notify, store, channel, draft, packageFile
  let busy = true
  let queue = Promise.resolve()
  let refreshID = 0
  let selectedDate = ''
  let visible = []
  let revision = 0
  let committedRevision
  const fields = ['start', 'pace', 'side', 'leave', 'miss', 'repeated']
  const kinds = ['photo', 'video']
  const status = message => { el('log-status').textContent = message }
  const setBusy = value => {
    busy = value
    el('log-add').disabled = value
    el('log-discard').disabled = value
    el('log-discard-yes').disabled = value
    notify()
  }
  const fail = error => status(error?.message || 'Could not save to this device.')
  const showDraft = () => {
    el('log-form').closest('.field-log').open = true
    el('log-read').scrollIntoView({block:'nearest'})
  }

  function renderAttachments() {
    const attachments = (draft?.files || []).map(({kind, file}) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = 'Remove ' + kind + ' · ' + file.name
      button.addEventListener('click', () => {
        if (busy || !draft) return
        el(kind).value = ''
        persist({...draft, files: draft.files.filter(entry => entry.kind !== kind)})
      })
      return button
    })
    el('log-attachments').replaceChildren(...attachments)
  }

  function loadDraft(next) {
    draft = next || null
    committedRevision = draft?.updatedAt
    const form = el('log-form')
    form.reset()
    form.hidden = !draft
    el('log-discard-check').hidden = true
    if (draft) fields.forEach(key => {
      const control = el('log-' + key)
      if (key === 'repeated') control.checked = Boolean(draft.outcome[key])
      else control.value = draft.outcome[key] ?? ''
    })
    el('log-read').textContent = draft
      ? 'Draft · ' + fmt(draft.read.distanceFt) + ' ft · ' + target(draft.read.signedAimInches)
      : 'Confirm your spot to start a putt log.'
    renderAttachments()
    notify()
  }

  function outcome() {
    const data = {}
    for (const key of fields) {
      const input = el('log-' + key)
      if (key === 'repeated') data[key] = input.checked
      else if (input.type === 'number') data[key] = input.value && input.validity.valid ? input.valueAsNumber : null
      else data[key] = input.value
    }
    return data
  }

  function persist(next) {
    const seq = ++revision
    const version = {...next, updatedAt: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + Math.random()}
    draft = version
    renderAttachments()
    queue = queue.catch(() => {}).then(async () => {
      await store.updateDraft(version, committedRevision)
      committedRevision = version.updatedAt
    })
    queue.then(() => {
      if (seq === revision && !busy) status('Draft saved on this device.')
    }, error => { if (seq === revision) fail(error) })
  }

  function clearPackage() {
    packageFile = null
    el('log-share').hidden = true
  }

  async function refresh() {
    const request = ++refreshID
    const rows = await store.putts()
    if (request !== refreshID) return
    const today = localDay()
    const dates = [...new Set([today, ...rows.map(row => row.date)])].sort().reverse()
    el('log-count').textContent = rows.filter(row => row.date === today).length + ' today'
    el('log-sessions').hidden = rows.length === 0
    selectedDate = dates.includes(selectedDate) ? selectedDate : today
    const options = dates.map(date => {
      const option = document.createElement('option')
      option.value = date
      option.textContent = date === today ? 'Today · ' + date : date
      return option
    })
    el('log-date').replaceChildren(...options)
    el('log-date').value = selectedDate
    visible = rows.filter(row => row.date === selectedDate).sort((a,b) => a.loggedAt?.localeCompare(b.loggedAt) || 0)
    el('log-history').replaceChildren(...visible.map(record => {
      const item = document.createElement('li')
      item.textContent = record.summary + (record.files?.length ? ' · ' + record.files.map(({kind}) => kind).join(', ') : '')
      return item
    }))
    el('log-export').disabled = el('log-pack').disabled = visible.length === 0
    clearPackage()
  }

  const bundleStem = date => 'caddie-practice-' + date
  function session(date, rows) {
    const entries = []
    const putts = rows.map(record => {
      const {files = [], ...data} = record
      const media = data.media?.map((entry, i) => {
        const match = files[i]
        if (!match) return {...entry, available: false}
        const id = String(record.id).replace(/[^a-zA-Z0-9_-]/g, '_')
        const filename = match.file.name.replace(/[^a-zA-Z0-9_.-]/g, '_').replace(/^\.+/, '') || entry.kind
        const path = 'media/' + id + '-' + i + '-' + filename
        entries.push({name: path, blob: match.file})
        return {...entry, available: true, path}
      }) || []
      return {...data, media}
    })
    const name = bundleStem(date) + '.json'
    const blob = new Blob([JSON.stringify({date, version: 3, putts}, null, 2)], {type:'application/json'})
    return {name, blob, entries}
  }

  async function confirm(read) {
    if (draft || busy || !store) { showDraft(); return false }
    setBusy(true)
    const id = crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2)
    const next = {id, updatedAt: id, read, outcome: {}, files: [], confirmedAt: new Date().toISOString()}
    try {
      await store.createDraft(next)
      loadDraft(next)
      status('Draft saved. Add your result after the putt.')
      return true
    } catch (error) { fail(error); showDraft(); return false }
    finally { setBusy(false) }
  }

  async function nextDraft() {
    const drafts = await store.drafts()
    loadDraft(drafts.sort((a,b) => a.confirmedAt.localeCompare(b.confirmedAt))[0])
  }

  async function complete(action) {
    if (busy || !draft) return
    setBusy(true)
    const snapshot = draft
    try {
      if (action === 'save') {
        // Finish uses current fields and files even if a prior autosave failed.
        await queue.catch(() => {})
        const result = outcome()
        const logged = new Date()
        const media = snapshot.files.map(({kind,file}) => ({kind, name:file.name, type:file.type, bytes:file.size}))
        const summary = [fmt(snapshot.read.distanceFt) + ' ft', target(snapshot.read.signedAimInches),
          result.start || 'Start unsure', result.pace, result.pace !== 'Made' && result.side].filter(Boolean).join(' · ')
        await store.finish({...snapshot.read, id: snapshot.id, confirmedAt: snapshot.confirmedAt, date: localDay(logged),
          loggedAt: logged.toISOString(), schemaVersion: 3, outcome: result, files: snapshot.files, media, summary}, committedRevision)
      } else {
        await queue.catch(() => {})
        await store.discard(snapshot.id, committedRevision)
      }
    } catch (error) {
      status(error.name === 'AbortError' ? 'Draft changed in another window. Reopen the app to see the current log.' : error?.message || 'Could not save the putt. Your draft is still open.')
      setBusy(false)
      return
    }
    loadDraft(null)
    status(action === 'save' ? 'Putt and media saved on this device.' : 'Draft discarded.')
    channel?.postMessage('changed')
    try { await nextDraft(); await refresh() }
    catch { status('Change saved. Reopen the log to refresh your history.') }
    finally { setBusy(false) }
  }

  async function init(root, renderRead) {
    el = name => root.querySelector('#ctp-' + name)
    notify = renderRead
    const form = el('log-form')
    form.addEventListener('submit', event => {
      event.preventDefault()
      if (form.reportValidity()) complete('save')
    })
    fields.forEach(key => el('log-' + key).addEventListener('input', () => {
      if (draft && !busy) persist({...draft, outcome: outcome()})
    }))
    for (const kind of kinds) {
      el(kind).addEventListener('change', () => {
        if (!draft || busy) return
        const file = el(kind).files[0]
        if (!file) return
        const files = [...draft.files.filter(entry => entry.kind !== kind), {kind, file}]
        try {
          validateFiles(files)
          persist({...draft, files, outcome: outcome()})
        } catch (error) { fail(error) }
        el(kind).value = ''
      })
    }
    el('log-discard').addEventListener('click', () => { el('log-discard-check').hidden = false })
    el('log-discard-no').addEventListener('click', () => { el('log-discard-check').hidden = true })
    el('log-discard-yes').addEventListener('click', () => complete('discard'))
    el('log-date').addEventListener('change', () => { selectedDate = el('log-date').value; refresh().catch(fail) })
    el('log-export').addEventListener('click', () => {
      const {blob, name} = session(selectedDate, visible)
      download(blob, name)
    })
    el('log-pack').addEventListener('click', async () => {
      const date = selectedDate, rows = visible
      const {blob, name, entries} = session(date, rows)
      el('log-pack').disabled = true
      clearPackage()
      status('Preparing ZIP…')
      try {
        const archive = await zip([{name, blob}, ...entries])
        if (date !== selectedDate || rows !== visible) { status('Practice day changed. Prepare its ZIP to share.'); return }
        packageFile = new File([archive], bundleStem(date) + '.zip', {type: archive.type})
        el('log-share').hidden = false
        status('ZIP ready to save or share.')
      } catch (error) { fail(error) }
      finally { el('log-pack').disabled = visible.length === 0 }
    })
    el('log-share').addEventListener('click', async () => {
      const file = packageFile
      if (!file) return
      if (navigator.canShare?.({files:[file]})) {
        try { await navigator.share({files:[file], title:'Caddie Triangle Pro practice session'}) }
        catch (error) { if (error.name !== 'AbortError') fail(error) }
      } else download(file, file.name)
    })
    try {
      store = await connect()
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('caddie-practice-log')
        channel.onmessage = () => {
          refresh().catch(fail)
          if (!busy) store.drafts().then(drafts => {
            if (draft && !drafts.some(item => item.id === draft.id)) loadDraft(null)
          }).catch(fail)
        }
      }
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refresh().catch(fail)
      })
      await nextDraft()
      if (draft) showDraft()
      await refresh()
      status(store.migrationError ? 'Some older logs could not be imported. Reopen the app to retry.' : 'Saved locally on this device.')
    } catch (error) {
      store = null
      fail(error)
      el('log-form').closest('.field-log').open = true
    } finally { setBusy(!store) }
  }

  window.CaddieFieldLog = {init, confirm, showDraft, hasDraft: () => Boolean(draft), isBusy: () => busy}
})()
