// Price-drop alerts, loaded into the generated service worker (vite.config.ts → workbox.importScripts).
// Shows the notifications sent by scripts/price-alerts.mjs, and opens the app at the card on tap.

self.addEventListener('push', (event) => {
  let msg = {}
  try {
    msg = event.data ? event.data.json() : {}
  } catch {
    msg = { body: event.data ? event.data.text() : '' }
  }
  // Every push must show a notification, or Safari stops delivering them.
  event.waitUntil(
    self.registration.showNotification(msg.title || 'Price drop', {
      body: msg.body || '',
      tag: msg.tag || 'price-drops',
      icon: 'pwa-192.png',
      data: { url: msg.url || '' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || '', self.registration.scope).href
  event.waitUntil(
    (async () => {
      // An open app handles the link itself (no reload); otherwise launch it at the link.
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const app = open.find((c) => 'focus' in c)
      if (app) {
        await app.focus()
        app.postMessage({ type: 'open-link', url })
      } else {
        await self.clients.openWindow(url)
      }
    })(),
  )
})
