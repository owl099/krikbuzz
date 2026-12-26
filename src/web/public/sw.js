// Only for alerts. There is no "fetch" handler on purpose: this never caches or changes a page.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  event.waitUntil(show(event.data));
});

async function show(data) {
  let alert = {};
  try {
    alert = data.json();
  } catch {
    // Browsers insist on something being shown for every push.
  }
  const { title = 'Krikbuzz Live', body = 'Something happened in the match.', tag = 'krikbuzz', seq = 0 } = alert;
  // Two sent close together can arrive the wrong way round: keep the newer one.
  const [showing] = await self.registration.getNotifications({ tag });
  if (showing && showing.data && showing.data.seq >= seq) return;
  await self.registration.showNotification(title, {
    body,
    tag, // replaces the last alert
    renotify: true, // and still makes a sound
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    data: { seq },
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openLive());
});

async function openLive() {
  const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const live = pages.find((page) => new URL(page.url).pathname === '/');
  if (live) return live.focus();
  return self.clients.openWindow('/');
}
