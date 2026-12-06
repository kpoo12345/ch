// 서비스 워커: 화면이 꺼져 있어도 관제탑 알람을 잠금화면 알림으로 표시
const VIBES = { danger: [400, 100, 400, 100, 600], warn: [300, 100, 300], mission: [200, 80, 200, 80, 500], good: [150, 80, 150], info: [200] };

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { title: '런닝맨', body: event.data && event.data.text() }; }
  event.waitUntil(
    self.registration.showNotification(d.title || '🏃 런닝맨', {
      body: d.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      tag: d.tag,
      renotify: true,
      requireInteraction: d.level === 'danger' || d.level === 'mission',
      vibrate: VIBES[d.level] || VIBES.info,
      data: { url: d.url || '/' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.url, self.location.origin).href;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const same = all.find((c) => c.url.startsWith(url.split('&')[0]));
    if (same) return same.focus();
    return self.clients.openWindow(url);
  })());
});
