'use strict';
/* service worker ของหน้าทดสอบเครื่อง: เก็บหน้าแอปไว้ใช้ตอนไม่มีสัญญาณ และส่งงานค้างเบื้องหลังบนเครื่องที่รองรับ */
const CACHE = 'phone-test-v3';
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
  // no-cache: ถามเว็บทุกครั้งว่าไฟล์เปลี่ยนหรือยัง ไม่ใช้ไฟล์เก่าในเครื่องที่ยังไม่หมดอายุ
  e.respondWith(fetch(e.request, { cache: 'no-cache' })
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
async function addEvent(type, data) {
  const db = await openDb();
  await settle(db.transaction('events', 'readwrite', { durability: 'strict' }).objectStore('events').add({ type, t: Date.now(), standalone: null, data }));
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  clients.forEach(c => c.postMessage('events-changed'));
}

// Push จริงที่ส่งจาก tools/send-push.mjs: บันทึกว่าได้รับเมื่อไรและช้ากว่าตอนส่งเท่าไร แล้วแสดงแจ้งเตือนทุกครั้ง
// (iPhone ยกเลิกการรับ Push ถ้าได้รับแล้วไม่แสดงแจ้งเตือน)
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    const now = Date.now();
    let d = null;
    try { d = e.data ? e.data.json() : null; } catch { d = null; }
    const id = d?.id ?? 0, kind = d?.kind || 'ทดสอบ';
    const delayMs = d?.sentAt ? now - d.sentAt : null;
    let appOpen = false;
    try {
      appOpen = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).some(c => c.visibilityState === 'visible');
      await addEvent('push-in', { id, kind, sentAt: d?.sentAt ?? null, delayMs, appOpen });
    } catch { /* บันทึกไม่ได้ ยังต้องแสดงแจ้งเตือน */ }
    const late = delayMs == null ? '' : delayMs < 1000 ? ' มาถึงภายใน 1 วินาที' : ` มาถึงช้ากว่าตอนส่ง ${Math.round(delayMs / 100) / 10} วิ`;
    await self.registration.showNotification(id ? `Push ทดสอบ ครั้งที่ ${id}` : 'Push ทดสอบ', {
      body: `${kind}${late}`, icon: 'icon-192.png', tag: `push-${id}-${now}`, data: { id },
    });
  })());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const id = e.notification.data?.id;
  e.waitUntil((async () => {
    if (id) { try { await addEvent('push-tap', { id }); } catch { /* ไม่เป็นไร */ } }
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = list.find(x => 'focus' in x);
    return c ? c.focus() : self.clients.openWindow('./');
  })());
});
