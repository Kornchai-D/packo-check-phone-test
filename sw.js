'use strict';
/* service worker ของหน้าทดสอบเครื่อง: เก็บหน้าแอปไว้ใช้ตอนไม่มีสัญญาณ และส่งงานค้างเบื้องหลังบนเครื่องที่รองรับ */
const CACHE = 'phone-test-v1';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// ดึงจาก network ก่อนเพื่อให้ได้รุ่นใหม่ ถ้าไม่มีสัญญาณค่อยใช้ของที่เก็บไว้ ส่วน ping.txt ต้องไป network เสมอ
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.endsWith('/ping.txt')) return;
  e.respondWith(fetch(e.request)
    .then(r => {
      if (r.ok && !url.search) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return r;
    })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});

/* ---------- ส่งงานค้างเบื้องหลัง (Background Sync บน Android) ---------- */
function openDb() {
  return new Promise((ok, no) => {
    const r = indexedDB.open('packo-phone-test', 1);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
const settle = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

async function sendQueue() {
  const ping = await fetch(`ping.txt?${Date.now()}`, { cache: 'no-store' });
  if (!ping.ok) throw new Error('ยังไม่มีสัญญาณ');
  const db = await openDb();
  const os = (name, mode = 'readonly') => db.transaction(name, mode, { durability: 'strict' }).objectStore(name);
  const items = await settle(os('queue').getAll());
  if (!items.length) return;
  let sent = 0, dup = 0;
  for (const it of items) {
    if (await settle(os('server').get(it.id))) dup++;
    else { await settle(os('server', 'readwrite').put({ id: it.id, t: it.t, kb: it.kb, receivedAt: Date.now() })); sent++; }
    await settle(os('queue', 'readwrite').delete(it.id));
  }
  const left = await settle(os('queue').count());
  await settle(os('events', 'readwrite').add({ type: 'send', t: Date.now(), standalone: null, data: { why: 'ส่งเบื้องหลัง', online: true, sent, dup, left } }));
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  clients.forEach(c => c.postMessage('events-changed'));
}

self.addEventListener('sync', e => {
  if (e.tag === 'send-queue') e.waitUntil(sendQueue());
});

/* ---------- แจ้งเตือน ---------- */
self.addEventListener('push', e => {
  const d = e.data ? e.data.json() : { title: 'Packo Check ทดสอบ', body: 'ได้รับ Push แล้ว' };
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, icon: 'icon-192.png' }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const c = list.find(x => 'focus' in x);
    return c ? c.focus() : self.clients.openWindow('./');
  }));
});
