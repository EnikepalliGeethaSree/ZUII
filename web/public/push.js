/* Loaded by the service worker: shows reminders and opens the trip when one is tapped. */
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* an empty push still has to show something */ }
  e.waitUntil(self.registration.showNotification(m.title || 'ZUII', { body: m.body || 'Open ZUII for your trip.', icon: '/icon-192.png', badge: '/icon-192.png', tag: m.tag, data: { url: m.url || '/trips' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.url, self.location.origin);
  if (url.origin !== self.location.origin) return;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => { const c = all[0]; return c ? c.focus().then((w) => w.navigate(url.href)).catch(() => self.clients.openWindow(url.href)) : self.clients.openWindow(url.href); }));
});
