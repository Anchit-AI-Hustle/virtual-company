// Shows HQ's alerts, also while HQ is closed. It keeps no copy of any page.
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* shown in general words */ }
  e.waitUntil(self.registration.showNotification(m.title || 'Something new to approve', { body: m.body || 'Tap to review.', icon: '/get/icon-192.png', tag: 'approvals', renotify: true, data: m.url === '/#decisions' ? m.url : '/business#approvals' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const url = new URL(e.notification.data, self.location.origin).href;
    for (const w of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
      try { await w.focus(); await w.navigate(url); return; } catch { /* not ours to move: open a new one */ }
    }
    await self.clients.openWindow(url);
  })());
});
