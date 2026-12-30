// The native package uses bundled assets. Browser hosting can use a service worker.
if ('serviceWorker' in navigator && ['http:', 'https:'].includes(window.location.protocol)) {
  navigator.serviceWorker.register('./service-worker.js').catch(error => {
    console.warn('Offline setup failed:', error)
  })
}
