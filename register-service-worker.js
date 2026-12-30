(() => {
  const status = document.getElementById('ctp-offline-status')
  const update = document.getElementById('ctp-offline-update')
  let initialCheck
  const message = text => {
    clearTimeout(initialCheck)
    if (status) status.textContent = text
  }
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) {
    message('Offline setup unavailable here.')
    return
  }
  initialCheck = setTimeout(() => message('Offline setup incomplete. Reopen online to retry.'), 15000)
  let reload = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reload) location.reload()
    else health()
  })
  function health() {
    const controller = navigator.serviceWorker.controller
    if (!controller) return
    const channel = new MessageChannel()
    const timer = setTimeout(() => {
      channel.port1.close()
      if (!update || update.hidden) message('Offline setup incomplete. Reopen online to retry.')
    }, 3000)
    channel.port1.onmessage = event => {
      clearTimeout(timer)
      channel.port1.close()
      if (!update || update.hidden) message(event.data.ready ? 'Ready for offline use' : 'Offline setup incomplete.')
    }
    controller.postMessage('caddie-offline-ready', [channel.port2])
  }
  navigator.serviceWorker.register('./service-worker.js', {updateViaCache:'none'}).then(registration => {
    const showUpdate = () => {
      if (!update || !registration.waiting || !navigator.serviceWorker.controller) return
      message('An offline app update is ready.')
      update.hidden = false
      update.onclick = () => {
        reload = true
        update.disabled = true
        registration.waiting?.postMessage('caddie-activate')
      }
    }
    const watch = worker => worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') setTimeout(showUpdate, 0)
      if (worker.state === 'redundant' && !navigator.serviceWorker.controller) message('Offline setup incomplete. Reopen online to retry.')
    })
    watch(registration.installing)
    registration.addEventListener('updatefound', () => watch(registration.installing))
    showUpdate()
    health()
    navigator.serviceWorker.ready.then(health)
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) registration.update().catch(() => {})
    })
  }).catch(() => message('Offline setup incomplete. Reopen online to retry.'))
})()
