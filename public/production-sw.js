// No fetch handler or cache. POS and tracking pages always use the network.
self.addEventListener('push', event => {
  const message = event.data?.json() || {}
  event.waitUntil(self.registration.showNotification(message.title || 'Skupy Produksi', {
    body:message.body || 'Buka antrean produksi.',
    tag:message.tag,
    icon:'/skupy-logo.png',
    lang:'id',
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil((async()=>{
    const tabs = await self.clients.matchAll({type:'window',includeUncontrolled:true})
    const app = tabs.find(tab=>tab.url === self.location.origin + '/')
    if (app) {
      await app.focus()
      app.postMessage('production-refresh')
    } else await self.clients.openWindow('/')
  })())
})
