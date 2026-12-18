'use strict';
/* หน้าทดสอบเครื่อง Packo Check ทิ้งได้หลังทดสอบเสร็จ
   ผลทุกอย่างเก็บใน IndexedDB ของเครื่องนี้ ไม่ส่งออกไปที่ไหน จนกว่าผู้ทดสอบจะกดคัดลอกหรือบันทึกไฟล์เอง */

// กุญแจสาธารณะสำหรับทดสอบการลงทะเบียน Push เท่านั้น ไม่มีกุญแจลับคู่กัน จึงส่ง Push จริงไม่ได้
// เปลี่ยนทุกครั้งที่แก้หน้า ผู้ทดสอบดูจากหัวหน้าแอปได้ว่าได้รุ่นล่าสุดหรือยัง
const PAGE_VERSION = '19 ธ.ค. 05:20';
// กุญแจสาธารณะสำหรับ Push ทดสอบ กุญแจส่งเก็บนอก repo ดู tools/send-push.mjs
const PUSH_KEY = 'BALVDMdSfdxWL8wFtUDNIjRlsLpyEqXdOa-jC8i2f90QqyRkKIF2xVlWssupm4HLJxnVwJkoHNtD1e40cOvn4hI';
const GPS_SECONDS = 15;
const STANDALONE = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtTime = t => new Date(t).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtDay = t => new Date(t).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
const dayKey = t => new Date(t).toLocaleDateString('en-CA');
const round = (n, d = 0) => (n == null || Number.isNaN(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
const sec = ms => (ms == null ? '–' : `${round(ms / 1000, 1)} วิ`);
const sorted = a => [...a].sort((x, y) => x - y);
const median = a => { if (!a.length) return null; const s = sorted(a), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pctl = (a, p) => { if (!a.length) return null; const s = sorted(a); return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p / 100 * s.length) - 1))]; };
const share = (a, f) => (a.length ? `${Math.round(a.filter(f).length / a.length * 100)}%` : '–');
function duration(ms) {
  const s = Math.round(ms / 1000);
  if (s < 90) return `${s} วินาที`;
  if (s < 5400) return `${Math.round(s / 60)} นาที`;
  return `${round(s / 3600, 1)} ชั่วโมง`;
}
function distance(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}
const b64u = {
  dec: s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0)),
  enc: buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
};
const randomBytes = n => crypto.getRandomValues(new Uint8Array(n));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : b64u.enc(randomBytes(16)));

/* ---------------- IndexedDB ---------------- */
let dbPromise;
function db() {
  return dbPromise ||= new Promise((ok, no) => {
    const r = indexedDB.open('packo-phone-test', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('events', { keyPath: 'n', autoIncrement: true });
      d.createObjectStore('queue', { keyPath: 'id' });
      d.createObjectStore('server', { keyPath: 'id' });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
const settle = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function store(name, mode = 'readonly') {
  return (await db()).transaction(name, mode, { durability: 'strict' }).objectStore(name);
}
const idb = {
  add: async (s, v) => settle((await store(s, 'readwrite')).add(v)),
  put: async (s, v) => settle((await store(s, 'readwrite')).put(v)),
  get: async (s, k) => settle((await store(s)).get(k)),
  all: async s => settle((await store(s)).getAll()),
  del: async (s, k) => settle((await store(s, 'readwrite')).delete(k)),
  clear: async s => settle((await store(s, 'readwrite')).clear()),
  count: async s => settle((await store(s)).count()),
};

/* ---------------- บันทึกเหตุการณ์ ---------------- */
let EV = [];
let DEVICE = {};
let QUEUED = 0, RECEIVED = 0;
let SW = 'กำลังตรวจ';
const evs = type => EV.filter(e => e.type === type);
async function log(type, data = {}) {
  const e = { type, t: Date.now(), standalone: STANDALONE, data };
  e.n = await idb.add('events', e);
  EV.push(e);
  render();
  return e;
}

function toast(text, ms = 3200) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), ms);
}

function ask(boxId, question, options, onAnswer) {
  const box = $('#' + boxId);
  const wrap = options.length > 2 ? 'opts' : 'row';
  box.innerHTML = `<p>${esc(question)}</p><div class="${wrap}">${options.map((o, i) => `<button data-i="${i}">${esc(o)}</button>`).join('')}</div>`;
  box.hidden = false;
  box.onclick = async ev => {
    const b = ev.target.closest('button');
    if (!b) return;
    box.hidden = true;
    box.onclick = null;
    await onAnswer(options[+b.dataset.i]);
  };
}

async function permState(name) {
  try { return await Promise.race([navigator.permissions.query({ name }).then(r => r.state), sleep(1500).then(() => 'ไม่ตอบ')]); } catch { return 'ไม่รองรับ'; }
}

/* ---------------- ข้อมูลเครื่อง ---------------- */
async function readDevice() {
  const ua = navigator.userAgent;
  const ios = ua.match(/OS (\d+)_(\d+)(?:_\d+)? like Mac OS X/);
  const android = ua.match(/Android (\d+(?:\.\d+)?)/);
  const chrome = ua.match(/(?:Chrome|CriOS)\/(\d+)/);
  const safari = ua.match(/Version\/(\d+(?:\.\d+)?)/);
  const d = {
    os: ios ? `iOS ${ios[1]}.${ios[2]}` : android ? `Android ${android[1]}` : navigator.platform || 'ไม่ทราบ',
    browser: chrome ? `Chrome ${chrome[1]}` : safari ? `Safari ${safari[1]}` : 'ไม่ทราบ',
    iphone: !!ios, android: !!android, ua,
  };
  // ตั้งแต่ iOS 26 Safari ไม่บอกรุ่น iOS จริงในข้อมูลเบราว์เซอร์ (ค้างไว้ที่ 18.x) รุ่นของ Safari ตรงกับรุ่น iOS แทน
  if (ios && !chrome && safari && parseInt(safari[1], 10) >= 26) d.os = `iOS ${safari[1]}`;
  try {
    const h = await navigator.userAgentData?.getHighEntropyValues(['model', 'platformVersion']);
    if (h?.model) d.model = h.model;
    if (h?.platformVersion && d.android) d.os = `Android ${h.platformVersion.split('.')[0]}`;
  } catch { /* ไม่มีข้อมูลเพิ่ม */ }
  return d;
}

function sessionMarks() {
  const lsBefore = localStorage.getItem('pc-first') != null;
  const cookieBefore = /(?:^|; )pc-first=/.test(document.cookie);
  const first = localStorage.getItem('pc-first') || String(Date.now());
  localStorage.setItem('pc-first', first);
  if (!cookieBefore) document.cookie = `pc-first=${first}; max-age=${90 * 86400}; path=/; SameSite=Lax; Secure`;
  return { lsBefore, cookieBefore, first: +first, credBefore: localStorage.getItem('pc-cred') != null };
}

/* ---------------- สิทธิ์ตอนเปิดแอป ---------------- */
async function permCamera(via = 'ปุ่มขอสิทธิ์', boxId = 'ask-perm') {
  const before = await permState('camera');
  const t0 = performance.now();
  let ok = true, err = null;
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    s.getTracks().forEach(t => t.stop());
  } catch (e) { ok = false; err = e.name; }
  const ms = Math.round(performance.now() - t0);
  await log('perm', { kind: 'กล้อง', via, ok, err, ms, before });
  permResult('กล้อง', ok, err, before);
  ask(boxId, 'มีกล่องถามสิทธิ์กล้องขึ้นไหม', ['ขึ้น', 'ไม่ขึ้น'], a => log('prompt', { kind: 'กล้อง', via, shown: a === 'ขึ้น', ok, ms }));
}

async function permGeo() {
  toast('กำลังขอตำแหน่ง รอได้ถึง 25 วินาที', 30000);
  const before = await permState('geolocation');
  const t0 = performance.now();
  let ok = true, err = null;
  // ถ้าเครื่องไม่ขึ้นกล่องถามและไม่ตอบเลย getCurrentPosition จะรอไม่จบ เพราะ timeout ไม่นับเวลารอสิทธิ์
  await new Promise(res => {
    let done = false;
    const finish = (good, e) => { if (done) return; done = true; clearTimeout(dog); ok = good; err = e; res(); };
    const dog = setTimeout(() => finish(false, 'ค้าง'), 25000);
    navigator.geolocation.getCurrentPosition(() => finish(true, null), e => finish(false, e.code),
      { enableHighAccuracy: false, maximumAge: 0, timeout: 20000 });
  });
  const ms = Math.round(performance.now() - t0);
  await log('perm', { kind: 'ตำแหน่ง', via: 'ปุ่มขอสิทธิ์', ok, err, ms, before });
  permResult('ตำแหน่ง', ok, err, before);
  ask('ask-perm', 'มีกล่องถามสิทธิ์ตำแหน่งขึ้นไหม', ['ขึ้น', 'ไม่ขึ้น'], a => log('prompt', { kind: 'ตำแหน่ง', via: 'ปุ่มขอสิทธิ์', shown: a === 'ขึ้น', ok, ms }));
}

// บอกผลหลังกดขอสิทธิ์ เพราะถ้าเครื่องอนุญาตไว้แล้วจะไม่มีกล่องถามขึ้น
function permResult(kind, ok, err, before) {
  const help = $('#perm-help');
  if (ok) {
    help.hidden = true;
    toast(`ได้${kind}แล้ว${before === 'granted' ? ' เครื่องอนุญาตไว้ก่อนแล้วจึงไม่มีกล่องถาม' : ''}`, 4000);
    return;
  }
  const denied = err === 1 || err === 'NotAllowedError' || err === 'ค้าง';
  if (denied) {
    help.hidden = false;
    const iphone = kind === 'กล้อง'
      ? 'ไม่ได้รับสิทธิ์กล้อง ให้เปิดที่ การตั้งค่า > แอป > Safari > กล้อง แล้วเลือก "ถาม" หรือ "อนุญาต"'
      : 'ไม่ได้รับสิทธิ์ตำแหน่ง ให้ตรวจสองที่: การตั้งค่า > ความเป็นส่วนตัวและความปลอดภัย > บริการหาตำแหน่ง ต้องเปิดอยู่ และในหัวข้อเว็บไซต์ Safari ต้องให้ใช้ได้ขณะใช้แอป แล้วที่ การตั้งค่า > แอป > Safari > ตำแหน่ง ต้องไม่ใช่ "ปฏิเสธ"';
    const android = `ไม่ได้รับสิทธิ์${kind} ให้ตรวจสองที่: การตั้งค่า > แอป > Chrome > สิทธิ์ของแอป > ${kind} ต้องให้ใช้ได้ขณะใช้แอป แล้วใน Chrome > การตั้งค่า > การตั้งค่าเว็บไซต์ > ${kind} ต้องไม่บล็อกเว็บนี้`;
    help.textContent = `${DEVICE.iphone ? iphone : android} จากนั้นปัดปิดแอปแล้วเปิดใหม่`;
    toast(err === 'ค้าง' ? `เครื่องไม่ตอบเรื่อง${kind}ภายใน 25 วินาที ดูวิธีตรวจใต้ปุ่ม` : `ไม่ได้รับสิทธิ์${kind} ดูวิธีเปิดใต้ปุ่ม`, 5000);
  } else if (err === 2) toast('หาตำแหน่งไม่ได้ ลองไปที่โล่งแล้วกดใหม่', 4000);
  else if (err === 3) toast('รอตำแหน่งนานเกิน 20 วินาที ลองกดใหม่', 4000);
  else toast(`ขอ${kind}ไม่ได้ (${err})`, 4000);
}

/* ---------------- กล้องในหน้าแอป ---------------- */
let stream = null;
let lastPhoto = null;
function stopCamera() {
  if (!stream) return;
  stream.getTracks().forEach(t => t.stop());
  stream = null;
  $('#video').srcObject = null;
  $('#shotBtn').disabled = true;
  const note = $('#camNote');
  note.hidden = false;
  note.textContent = 'กล้องปิดเมื่อออกจากแอป แตะ "เปิดกล้อง" อีกครั้ง';
}

function luma(source, w, h) {
  const c = document.createElement('canvas');
  c.width = 24; c.height = 24;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(source, 0, 0, w, h, 0, 0, 24, 24);
  const d = x.getImageData(0, 0, 24, 24).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  return Math.round(sum / (d.length / 4));
}

function cameraMessage(name) {
  return {
    NotAllowedError: 'ไม่ได้รับสิทธิ์กล้อง ถ้าไม่มีกล่องถามขึ้นเลย ให้ปัดปิดแอปแล้วเปิดใหม่',
    NotFoundError: 'ไม่พบกล้องในเครื่องนี้',
    NotReadableError: 'กล้องถูกแอปอื่นใช้อยู่ ปิดแอปนั้นแล้วลองใหม่',
    SecurityError: 'หน้านี้ต้องเปิดผ่าน https จึงจะใช้กล้องได้',
  }[name] || `เปิดกล้องไม่ได้ (${name})`;
}

async function openCamera() {
  stopCamera();
  const note = $('#camNote');
  note.hidden = false;
  note.textContent = 'กำลังเปิดกล้อง';
  const before = await permState('camera');
  const t0 = performance.now();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
    const v = $('#video');
    v.srcObject = stream;
    await v.play().catch(() => {});
    if (v.readyState < 2) await new Promise(r => v.addEventListener('loadeddata', r, { once: true }));
    const ms = Math.round(performance.now() - t0);
    note.hidden = true;
    $('#shotBtn').disabled = false;
    await sleep(800);
    const l = v.videoWidth ? luma(v, v.videoWidth, v.videoHeight) : null;
    await log('camera', { ok: true, ms, before, w: v.videoWidth, h: v.videoHeight, luma: l, dark: l != null && l < 12 });
    if (l != null && l < 12) toast('ภาพมืดเกือบดำ ระบบบันทึกไว้แล้ว ถ้าไม่ได้ปิดเลนส์ไว้ แปลว่าเจอปัญหาภาพดำ');
  } catch (e) {
    const ms = Math.round(performance.now() - t0);
    note.textContent = cameraMessage(e.name);
    await log('camera', { ok: false, ms, before, err: e.name });
  }
}

function grab(source, sw, sh, max, quality) {
  const k = Math.min(1, max / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.round(sw * k); c.height = Math.round(sh * k);
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(blob => r({ blob, w: c.width, h: c.height }), 'image/jpeg', quality));
}

async function takeShot() {
  const v = $('#video');
  if (!v.videoWidth) return;
  const l = luma(v, v.videoWidth, v.videoHeight);
  const { blob, w, h } = await grab(v, v.videoWidth, v.videoHeight, 1280, 0.8);
  lastPhoto = blob;
  const box = $('#lastShot');
  const img = $('img', box);
  if (img.src) URL.revokeObjectURL(img.src);
  img.src = URL.createObjectURL(blob);
  $('p', box).textContent = `${w}×${h} จุด ${Math.round(blob.size / 1024)} KB หลังย่อ`;
  box.hidden = false;
  await log('photo', { w, h, kb: Math.round(blob.size / 1024), luma: l, dark: l < 12 });
}

/* ---------------- ปุ่มถ่ายรูปสำรอง ---------------- */
function captureStart() { sessionStorage.setItem('cap-pending', String(Date.now())); }
async function captureChange(ev) {
  const input = ev.target;
  sessionStorage.removeItem('cap-pending');
  const f = input.files[0];
  input.value = '';
  if (!f) return;
  const ageSec = Math.round((Date.now() - f.lastModified) / 1000);
  let w = null, h = null;
  try { const bmp = await createImageBitmap(f); w = bmp.width; h = bmp.height; bmp.close(); } catch { /* อ่านขนาดไม่ได้ */ }
  await log('capture', { kb: Math.round(f.size / 1024), type: f.type, ageSec, w, h });
  ask('ask-capture', 'ตอนแตะปุ่ม มีเมนูให้เลือกรูปเก่าจากคลังภาพไหม', ['มี', 'ไม่มี เปิดกล้องตรง'], a => log('capture-picker', { offered: a === 'มี' }));
}
async function captureCancel() {
  sessionStorage.removeItem('cap-pending');
  await log('capture', { cancel: true });
}
async function checkCaptureReload() {
  const p = sessionStorage.getItem('cap-pending');
  if (!p) return;
  sessionStorage.removeItem('cap-pending');
  if (Date.now() - +p < 10 * 60000) {
    await log('capture', { reloaded: true });
    toast('หน้าแอปโหลดใหม่หลังถ่ายรูป ระบบบันทึกไว้แล้ว');
  }
}

/* ---------------- พิกัดที่ร้าน ---------------- */
let place = 'หน้าร้าน';
let askedGeoThisLaunch = false;
function setAcc(text, idle = false) {
  const el = $('#acc');
  el.classList.toggle('idle', idle);
  $('span', el).textContent = text;
}
async function readGps() {
  const store = $('#store').value.trim() || 'ไม่ระบุ';
  const btn = $('#gpsBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังอ่านพิกัด';
  const before = await permState('geolocation');
  const t0 = performance.now();
  const samples = [];
  let best = null, err = null;
  setAcc('…');
  const bar = $('#gpsBar');
  bar.style.width = '0';
  const meta = $('#gpsMeta');
  meta.innerHTML = '<span>รอสัญญาณ</span>';
  const id = navigator.geolocation.watchPosition(p => {
    const c = p.coords;
    const s = { lat: c.latitude, lng: c.longitude, acc: round(c.accuracy, 1), alt: c.altitude, altAcc: c.altitudeAccuracy, t: Math.round(performance.now() - t0) };
    samples.push(s);
    if (!best || s.acc < best.acc) best = s;
    setAcc(`±${Math.round(best.acc)}`);
    meta.innerHTML = `<span>ค่าล่าสุด <b>±${Math.round(s.acc)} ม.</b></span><span>อ่านได้ <b>${samples.length}</b> ครั้ง</span><span>ค่าแรกใน <b>${sec(samples[0].t)}</b></span>`;
  }, e => {
    err = { code: e.code, msg: e.message };
    if (!samples.length) meta.innerHTML = `<span>${esc(['', 'ไม่ได้รับสิทธิ์ตำแหน่ง', 'หาพิกัดไม่ได้', 'หมดเวลารอพิกัด'][e.code] || e.message)}</span>`;
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: GPS_SECONDS * 1000 });
  for (let i = 1; i <= GPS_SECONDS; i++) {
    await sleep(1000);
    bar.style.width = `${i / GPS_SECONDS * 100}%`;
  }
  navigator.geolocation.clearWatch(id);
  if (!best) setAcc('±–', true);
  else if (best.acc >= 2000) toast('ค่าคลาดเคลื่อนเกิน 2,000 ม. แปลว่าเครื่องปิด Precise Location อยู่');
  else if (place === 'ปิด Precise' && best.acc < 500) toast('ค่ายังละเอียดอยู่ แปลว่ายังไม่ได้ปิด Precise Location ปิดในการตั้งค่าของเครื่องแล้วอ่านใหม่', 6000);
  await log('gps', { store, place, before, n: samples.length, best, tFirst: samples[0]?.t ?? null, tBest: best?.t ?? null, err, samples });
  btn.disabled = false;
  btn.textContent = 'อ่านพิกัด 15 วินาที';
  if (before === 'prompt' || ((before === 'ไม่รองรับ' || before === 'ไม่ตอบ') && !askedGeoThisLaunch)) {
    askedGeoThisLaunch = true;
    ask('ask-gps', 'ตอนเริ่มอ่าน มีกล่องถามสิทธิ์ตำแหน่งขึ้นไหม', ['ขึ้น', 'ไม่ขึ้น'], a => log('prompt', { kind: 'ตำแหน่ง', via: 'อ่านพิกัดที่ร้าน', shown: a === 'ขึ้น', ok: !!best }));
  }
}

/* ---------------- งานค้างตอนไม่มีสัญญาณ ---------------- */
function noiseJpeg(w, h, quality) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  const img = x.createImageData(w, h);
  const buf = new Uint32Array(img.data.buffer);
  for (let i = 0; i < buf.length; i += 16384) crypto.getRandomValues(buf.subarray(i, Math.min(i + 16384, buf.length)));
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  x.putImageData(img, 0, 0);
  return new Promise(r => c.toBlob(r, 'image/jpeg', quality));
}
function lastFix() {
  const g = evs('gps').filter(e => e.data.best).at(-1);
  return g ? { lat: g.data.best.lat, lng: g.data.best.lng, acc: g.data.best.acc } : null;
}
async function refreshQueue() {
  QUEUED = await idb.count('queue');
  RECEIVED = await idb.count('server');
  render();
}
async function addWorkPoint() {
  const photo = lastPhoto || await noiseJpeg(640, 480, 0.6);
  try {
    await idb.put('queue', { id: newId(), t: Date.now(), photo, kb: Math.round(photo.size / 1024), fix: lastFix() });
    await log('q-add', { count: 1, online: navigator.onLine, kb: Math.round(photo.size / 1024) });
  } catch (e) {
    await log('q-add', { count: 0, err: e.name });
    toast(`บันทึกไม่ได้: ${e.name === 'QuotaExceededError' ? 'พื้นที่เต็ม' : e.name}`);
  }
  await refreshQueue();
  registerSync();
  trySend('หลังบันทึก');
}
async function addBulk() {
  toast('กำลังเพิ่มงานค้าง 10 รายการ');
  let added = 0, kb = 0, err = null;
  for (let i = 0; i < 10; i++) {
    const photo = await noiseJpeg(800, 600, 0.85);
    try {
      await idb.put('queue', { id: newId(), t: Date.now(), photo, kb: Math.round(photo.size / 1024), fix: null });
      added++; kb += photo.size / 1024;
    } catch (e) { err = e.name; break; }
  }
  await log('q-add', { count: added, kb: Math.round(kb), online: navigator.onLine, err });
  toast(err ? `เพิ่มได้ ${added} รายการ แล้วบันทึกไม่ได้ (${err})` : `เพิ่มแล้ว ${added} รายการ รวม ${Math.round(kb)} KB`);
  await refreshQueue();
  registerSync();
}
async function reachable() {
  if (!navigator.onLine) return false;
  try { return (await fetch(`ping.txt?${Date.now()}`, { cache: 'no-store' })).ok; } catch { return false; }
}
let sending = false;
async function trySend(why) {
  if (sending) return;
  sending = true;
  try {
    const items = await idb.all('queue');
    if (!items.length) return;
    if (!(await reachable())) {
      if (why === 'ปุ่มส่ง') { await log('send', { why, online: false, left: items.length }); toast('ยังไม่มีสัญญาณ งานยังค้างอยู่ในเครื่อง'); }
      return;
    }
    let sent = 0, dup = 0;
    for (const it of items) {
      if (await idb.get('server', it.id)) dup++;
      else { await idb.put('server', { id: it.id, t: it.t, kb: it.kb, receivedAt: Date.now() }); sent++; }
      await idb.del('queue', it.id);
    }
    await log('send', { why, online: true, sent, dup, left: await idb.count('queue') });
  } finally {
    sending = false;
    await refreshQueue();
  }
}
async function registerSync() {
  try { const reg = await navigator.serviceWorker?.ready; await reg?.sync?.register('send-queue'); } catch { /* Background Sync ไม่รองรับ */ }
}

/* ---------------- พื้นที่เก็บ ---------------- */
async function storageFacts() {
  const s = navigator.storage;
  const persisted = s?.persisted ? await s.persisted() : null;
  const est = s?.estimate ? await s.estimate() : null;
  const mb = b => `${round(b / 1048576, 1).toLocaleString('th-TH')} MB`;
  $('#storage-facts').innerHTML =
    `<dt>เปิดตอนไม่มีสัญญาณ</dt><dd>${esc(SW)}</dd>` +
    `<dt>เก็บถาวร</dt><dd>${persisted == null ? 'เครื่องนี้ไม่รองรับ' : persisted ? 'ใช่' : 'ยังไม่ใช่'}</dd>` +
    (est ? `<dt>ใช้ไป</dt><dd>${mb(est.usage)} จาก ${mb(est.quota)}</dd>` : '');
  return { persisted, usage: est?.usage, quota: est?.quota };
}
async function persist() {
  const ok = navigator.storage?.persist ? await navigator.storage.persist() : null;
  const facts = await storageFacts();
  await log('persist', { ok, ...facts });
  toast(ok ? 'เครื่องยอมเก็บข้อมูลถาวรแล้ว' : 'เครื่องยังไม่ยอมเก็บถาวร ระบบบันทึกไว้แล้ว');
}

/* ---------------- เวลาเมื่อล็อกจอ ---------------- */
let hiddenAt = null;
async function onVisibility() {
  if (document.hidden) {
    hiddenAt = { p: performance.now(), w: Date.now() };
    stopCamera();
    return;
  }
  if (hiddenAt) {
    const dW = Date.now() - hiddenAt.w, dP = performance.now() - hiddenAt.p;
    hiddenAt = null;
    if (dW > 5000) await log('sleep', { dW: Math.round(dW), dP: Math.round(dP) });
  }
  storageFacts();
  linkReturn();
  trySend('กลับมาที่แอป');
}

/* ---------------- ลิงก์ ---------------- */
function linkOpen(ev) {
  const a = ev.target.closest('a[data-link]');
  if (!a) return;
  sessionStorage.setItem('link-pending', a.dataset.link);
  log('link-open', { kind: a.dataset.link });
}
function linkReturn() {
  const kind = sessionStorage.getItem('link-pending');
  if (!kind) return;
  sessionStorage.removeItem('link-pending');
  ask('ask-link', `ลิงก์ "${kind}" เปิดที่ไหน`, ['เปิดแอปนั้นโดยตรง', 'เปิดในเบราว์เซอร์', 'เปิดในหน้าแอปนี้', 'ไม่ได้เปิดอะไร'], async opened => {
    await log('link', { kind, opened });
    ask('ask-link', 'ต่อไปลองเปิดกล้องอีกครั้ง เพื่อดูว่ากล้องยังใช้ได้หลังกลับจากลิงก์', ['เปิดกล้องตอนนี้', 'ข้าม'], a => {
      if (a === 'เปิดกล้องตอนนี้') return permCamera(`หลังลิงก์ ${kind}`, 'ask-link');
    });
  });
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const t = document.createElement('textarea');
    t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.append(t); t.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* คัดลอกไม่ได้ */ }
    t.remove();
    return ok;
  }
}
async function copyTelegramLink() {
  const url = `${location.origin}${location.pathname}?from=telegram`;
  toast(await copyText(url) ? 'คัดลอกลิงก์แล้ว ส่งให้ตัวเองใน Telegram แล้วแตะจากในแชต' : `คัดลอกไม่ได้ ลิงก์คือ ${url}`, 5000);
}

/* ---------------- แจ้งเตือน ---------------- */
async function notifyFacts() {
  const hasN = 'Notification' in window;
  let pushHost = '–';
  const last = evs('notify').filter(e => e.data.step === 'push').at(-1);
  if (last) pushHost = last.data.ok ? `ได้ (${last.data.host})` : `ไม่ได้ (${last.data.err})`;
  $('#notify-facts').innerHTML =
    `<dt>สิทธิ์แจ้งเตือน</dt><dd>${hasN ? { granted: 'อนุญาตแล้ว', denied: 'ไม่อนุญาต', default: 'ยังไม่ได้ถาม' }[Notification.permission] : 'ใช้ไม่ได้ในโหมดนี้'}</dd>` +
    `<dt>ลงทะเบียน Push</dt><dd>${esc(pushHost)}</dd>` +
    `<dt>Push จริงที่ได้รับ</dt><dd>${pushIns().length} ครั้ง</dd>`;
  const list = pushIns().slice(-5).reverse();
  $('#push-list').innerHTML = list.map(e => `<li><b>${e.data.id ? `ครั้งที่ ${e.data.id} ` : ''}${esc(e.data.kind)}</b><span class="v">ช้า ${pushDelay(e)}${e.data.appOpen ? ' แอปเปิดอยู่' : ''}</span></li>`).join('');
}
const pushIns = () => evs('push-in');
const pushDelay = e => (e.data.delayMs < 0 ? 'ไม่ถึง 1 วิ' : sec(e.data.delayMs));
async function notifyPermission() {
  if (!('Notification' in window)) {
    await log('notify', { step: 'perm', res: 'ไม่มีในโหมดนี้' });
    toast(DEVICE.iphone ? 'บน iPhone ต้องเพิ่มแอปลงหน้าจอโฮม แล้วเปิดจากไอคอนก่อน' : 'เบราว์เซอร์นี้ไม่มีแจ้งเตือน');
    return;
  }
  const t0 = performance.now();
  const res = await Notification.requestPermission();
  await log('notify', { step: 'perm', res, ms: Math.round(performance.now() - t0) });
  notifyFacts();
}
async function notifyLocal() {
  if (!('Notification' in window) || Notification.permission !== 'granted') { toast('แตะ "ขอสิทธิ์แจ้งเตือน" ก่อน'); return; }
  toast('ล็อกจอได้เลย แจ้งเตือนจะขึ้นในอีก 10 วินาที', 4000);
  const due = Date.now() + 10000;
  await sleep(10000);
  const late = Date.now() - due;
  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification('Packo Check ทดสอบ', { body: 'ถ้าเห็นข้อความนี้ แจ้งเตือนจากแอปขึ้นจอได้', icon: 'icon-192.png' });
    await log('notify', { step: 'local', ok: true, hidden: document.hidden, lateMs: late });
  } catch (e) {
    await log('notify', { step: 'local', ok: false, err: e.name, lateMs: late });
  }
  ask('ask-notify', 'เห็นแจ้งเตือนขึ้นไหม', ['เห็น', 'ไม่เห็น'], a => log('notify', { step: 'seen', seen: a === 'เห็น', lateMs: late }));
}
async function notifyPush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!reg.pushManager) throw new DOMException('ไม่มี Push ในโหมดนี้', 'NotSupportedError');
    const sub = await pushSubscription(reg);
    const host = new URL(sub.endpoint).host;
    await log('notify', { step: 'push', ok: true, host });
    toast(`ลงทะเบียนได้ ผ่าน ${host} แตะ "คัดลอกรหัสรับ Push" แล้วส่งให้ผู้ดูแล`, 5000);
  } catch (e) {
    await log('notify', { step: 'push', ok: false, err: e.name });
    toast(`ลงทะเบียนไม่ได้ (${e.name})`);
  }
  notifyFacts();
}

// ใช้รหัสรับ Push เดิมถ้าลงทะเบียนด้วยกุญแจเดียวกัน ถ้าเป็นกุญแจเก่าให้ยกเลิกแล้วลงทะเบียนใหม่
async function pushSubscription(reg) {
  const old = await reg.pushManager.getSubscription();
  if (old) {
    const k = old.options?.applicationServerKey;
    if (k && b64u.enc(k) === PUSH_KEY) return old;
    await old.unsubscribe();
  }
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u.dec(PUSH_KEY) });
}
async function copyPushCode() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = reg.pushManager && await reg.pushManager.getSubscription();
    if (!sub) { toast('แตะ "ลงทะเบียน Push" ก่อน'); return; }
    const j = sub.toJSON();
    const code = 'PCPUSH.' + b64u.enc(new TextEncoder().encode(JSON.stringify({ endpoint: j.endpoint, keys: j.keys })));
    toast(await copyText(code) ? 'คัดลอกรหัสแล้ว ส่งให้ผู้ดูแลทาง LINE ห้ามโพสต์ใน GitHub' : 'คัดลอกไม่ได้ ลองแตะอีกครั้ง', 5000);
    await log('notify', { step: 'copy-code', host: new URL(j.endpoint).host });
  } catch (e) {
    toast(`คัดลอกไม่ได้ (${e.name})`);
  }
}

/* ---------------- สแกนนิ้วหรือใบหน้า ---------------- */
async function authFacts() {
  let avail = 'ไม่รองรับ';
  try { if (window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable) avail = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable() ? 'มี' : 'ไม่มี'; } catch { /* ไม่ทราบ */ }
  const first = +localStorage.getItem('pc-first');
  const reboot = evs('reboot').at(-1);
  $('#auth-facts').innerHTML =
    `<dt>สแกนได้ในเครื่องนี้</dt><dd>${avail}</dd>` +
    `<dt>ตั้งค่าการสแกนแล้ว</dt><dd>${localStorage.getItem('pc-cred') ? 'แล้ว' : 'ยัง'}</dd>` +
    `<dt>จำการเข้าใช้ตั้งแต่</dt><dd>${first ? fmtTime(first) : '–'}</dd>` +
    (reboot ? `<dt>หลังเปิดเครื่องใหม่</dt><dd>${reboot.data.remembered ? 'ยังจำได้' : 'จำไม่ได้แล้ว'}</dd>` : '');
  return avail;
}
async function authCreate() {
  if (!window.PublicKeyCredential) { await log('auth', { step: 'create', ok: false, err: 'ไม่รองรับ' }); return; }
  const t0 = performance.now();
  try {
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: randomBytes(32),
      rp: { name: 'Packo Check ทดสอบ' },
      user: { id: randomBytes(16), name: 'ผู้ทดสอบ Packo Check', displayName: 'ผู้ทดสอบ' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      timeout: 60000, attestation: 'none',
    } });
    localStorage.setItem('pc-cred', b64u.enc(cred.rawId));
    await log('auth', { step: 'create', ok: true, ms: Math.round(performance.now() - t0) });
    toast('ตั้งค่าการสแกนแล้ว ลองแตะ "ลองสแกน"');
  } catch (e) {
    await log('auth', { step: 'create', ok: false, err: e.name, ms: Math.round(performance.now() - t0) });
    toast(`ตั้งค่าไม่ได้ (${e.name})`);
  }
  authFacts();
}
async function authGet() {
  const id = localStorage.getItem('pc-cred');
  if (!id) { toast('แตะ "ตั้งค่าการสแกน" ก่อน'); return; }
  const t0 = performance.now();
  try {
    await navigator.credentials.get({ publicKey: { challenge: randomBytes(32), allowCredentials: [{ type: 'public-key', id: b64u.dec(id) }], userVerification: 'required', timeout: 60000 } });
    await log('auth', { step: 'get', ok: true, ms: Math.round(performance.now() - t0) });
    toast('สแกนผ่าน');
  } catch (e) {
    await log('auth', { step: 'get', ok: false, err: e.name, ms: Math.round(performance.now() - t0) });
    toast(`สแกนไม่ผ่าน (${e.name})`);
  }
}
async function markReboot() {
  const launch = evs('launch').at(-1);
  const remembered = !!(launch?.data.lsBefore && launch?.data.cookieBefore);
  const setBefore = evs('auth').some(e => e.data.step === 'create' && e.data.ok && launch && e.t < launch.t);
  const credState = launch?.data.credBefore ? 'ยังอยู่' : setBefore ? 'หายไป' : 'ยังไม่ได้ตั้งค่าก่อนปิดเครื่อง';
  await log('reboot', { remembered, lsBefore: launch?.data.lsBefore, cookieBefore: launch?.data.cookieBefore, credBefore: launch?.data.credBefore, credState });
  toast((remembered ? 'บันทึกแล้ว แอปยังจำการเข้าใช้ได้' : 'บันทึกแล้ว แอปจำการเข้าใช้ไม่ได้') +
    (credState === 'ยังอยู่' ? ' แตะ "ลองสแกน" อีกครั้งเพื่อดูว่าการสแกนยังใช้ได้' : credState === 'หายไป' ? '' : ' ครั้งหน้าให้ตั้งค่าการสแกนก่อนปิดเครื่อง'), 5000);
  authFacts();
}

/* ---------------- แสดงผล ---------------- */
function setTest(id, state, res) {
  const d = $('#' + id);
  $('.mk', d).className = `mk${state ? ' ' + state : ''}`;
  $('.res', d).textContent = res || '';
}

function gpsByStore() {
  const map = new Map();
  for (const e of evs('gps')) {
    if (!e.data.best) continue;
    const s = map.get(e.data.store) || {};
    s[e.data.place] = e.data.best;
    map.set(e.data.store, s);
  }
  return map;
}

function render() {
  // หัว
  const launches = evs('launch');
  const today = dayKey(Date.now());
  const days = new Set(launches.map(e => dayKey(e.t)));
  $('#counts').innerHTML =
    `<span>เปิดแอปวันนี้ <b>${launches.filter(e => dayKey(e.t) === today).length}</b> ครั้ง</span>` +
    `<span>ทั้งหมด <b>${launches.length}</b> ครั้งใน <b>${days.size}</b> วัน</span>` +
    `<span>งานค้างส่ง <b>${QUEUED}</b> รายการ</span>`;

  // สิทธิ์
  const prompts = evs('prompt');
  const pc = kind => { const p = prompts.filter(e => e.data.kind === kind); return `${p.filter(e => e.data.shown).length}/${p.length}`; };
  const permFail = evs('perm').some(e => !e.data.ok);
  setTest('t-perm', prompts.length ? (permFail ? 'warn' : 'done') : '', prompts.length ? `ถามกล้อง ${pc('กล้อง')} ตำแหน่ง ${pc('ตำแหน่ง')}` : '');
  $('#perm-facts').innerHTML = prompts.length
    ? `<dt>ถามกล้อง</dt><dd>${pc('กล้อง')} ครั้งที่ขอ</dd><dt>ถามตำแหน่ง</dt><dd>${pc('ตำแหน่ง')} ครั้งที่ขอ</dd>`
    : '';

  // กล้อง
  const cam = evs('camera');
  const camBad = cam.some(e => !e.data.ok || e.data.dark) || evs('photo').some(e => e.data.dark);
  setTest('t-camera', cam.length ? (camBad ? 'warn' : 'done') : '', cam.length ? `เปิดได้ ${cam.filter(e => e.data.ok).length}/${cam.length}` : '');

  // ปุ่มสำรอง
  const cap = evs('capture').filter(e => !e.data.cancel);
  const picker = evs('capture-picker');
  const capBad = cap.some(e => e.data.reloaded) || picker.some(e => e.data.offered);
  setTest('t-capture', cap.length ? (capBad ? 'warn' : 'done') : '', cap.length ? `${cap.length} ครั้ง` : '');
  $('#cap-list').innerHTML = cap.slice(-6).reverse().map(e => e.data.reloaded
    ? `<li><b>หน้าแอปโหลดใหม่หลังถ่าย</b><span class="v">${fmtTime(e.t)}</span></li>`
    : `<li><b>${e.data.w ? `${e.data.w}×${e.data.h}` : 'รูป'} ${e.data.kb} KB</b><span class="v">${fmtTime(e.t)}</span><small>ไฟล์สร้างเมื่อ ${duration(Math.max(0, e.data.ageSec) * 1000)} ก่อนได้รับ ${e.data.ageSec > 120 ? 'อาจเป็นรูปเก่า' : ''}</small></li>`).join('');

  // พิกัด
  const gps = evs('gps');
  const stores = gpsByStore();
  setTest('t-gps', gps.length ? (gps.some(e => !e.data.best) ? 'warn' : 'done') : '', gps.length ? `${stores.size}/20 ร้าน` : '');
  $('#gps-list').innerHTML = gps.slice(-12).reverse().map(e => {
    const d = e.data;
    const pair = stores.get(d.store);
    const gap = d.place === 'ในอาคาร' && pair?.['หน้าร้าน'] && pair?.['ในอาคาร'] ? ` ห่างจากจุดหน้าร้าน ${Math.round(distance(pair['หน้าร้าน'], pair['ในอาคาร']))} ม.` : '';
    return d.best
      ? `<li><b>${esc(d.store)} ${esc(d.place)}</b><span class="v">±${Math.round(d.best.acc)} ม.</span><small>${d.n} ค่า ค่าแรกใน ${sec(d.tFirst)} ดีที่สุดใน ${sec(d.tBest)}${gap} ${fmtTime(e.t)}</small></li>`
      : `<li><b>${esc(d.store)} ${esc(d.place)}</b><span class="v">ไม่ได้พิกัด</span><small>${esc(d.err?.msg || '')} ${fmtTime(e.t)}</small></li>`;
  }).join('');

  // งานค้าง
  const sends = evs('send').filter(e => e.data.online);
  const sent = sends.reduce((a, e) => a + e.data.sent, 0);
  const dup = sends.reduce((a, e) => a + e.data.dup, 0);
  setTest('t-queue', sent ? 'done' : '', `ค้าง ${QUEUED}`);
  $('#queue-facts').innerHTML =
    `<dt>ค้างส่ง</dt><dd>${QUEUED} รายการ</dd><dt>ส่งแล้ว</dt><dd>${RECEIVED} รายการ</dd><dt>กันส่งซ้ำได้</dt><dd>${dup} ครั้ง</dd>` +
    (sends.length ? `<dt>ส่งล่าสุด</dt><dd>${fmtTime(sends.at(-1).t)} ตอน${esc(sends.at(-1).data.why)}</dd>` : '');

  // พื้นที่เก็บ
  const per = evs('persist').at(-1);
  setTest('t-storage', per ? (per.data.persisted ? 'done' : 'warn') : '', per ? (per.data.persisted ? 'ถาวร' : 'ไม่ถาวร') : '');

  // เวลาเมื่อล็อกจอ
  const sl = evs('sleep');
  const lastS = sl.at(-1);
  setTest('t-clock', sl.length ? 'done' : '', lastS ? `เดิน ${Math.round(lastS.data.dP / lastS.data.dW * 100)}%` : '');
  $('#clock-list').innerHTML = sl.slice(-6).reverse().map(e => {
    const r = e.data.dP / e.data.dW;
    return `<li><b>ออกจากแอป ${duration(e.data.dW)}</b><span class="v">${r > 0.95 ? 'เดินต่อ' : r < 0.05 ? 'หยุดเดิน' : `เดิน ${Math.round(r * 100)}%`}</span><small>ตัวจับเวลาของหน้าเว็บเดินไป ${duration(e.data.dP)} ${fmtTime(e.t)}</small></li>`;
  }).join('');

  // ลิงก์
  const links = evs('link');
  const fromTg = launches.filter(e => e.data.from === 'telegram');
  const afterLink = evs('perm').filter(e => e.data.via.startsWith('หลังลิงก์'));
  const linkBad = afterLink.some(e => !e.data.ok);
  setTest('t-links', links.length || fromTg.length ? (linkBad ? 'warn' : 'done') : '', links.length ? `${links.length} ลิงก์` : '');
  $('#link-list').innerHTML = [
    ...links.slice(-8).reverse().map(e => `<li><b>${esc(e.data.kind)}</b><span class="v">${esc(e.data.opened)}</span><small>${fmtTime(e.t)}</small></li>`),
    ...afterLink.slice(-4).reverse().map(e => `<li><b>กล้อง${esc(e.data.via)}</b><span class="v">${e.data.ok ? 'ใช้ได้' : 'ถูกปฏิเสธ'}</span><small>ใช้เวลา ${sec(e.data.ms)} ${fmtTime(e.t)}</small></li>`),
    ...fromTg.slice(-3).reverse().map(e => `<li><b>แตะลิงก์จาก Telegram</b><span class="v">${e.standalone ? 'เปิดในแอปนี้' : 'เปิดในเบราว์เซอร์'}</span><small>${fmtTime(e.t)}</small></li>`),
  ].join('');

  // แจ้งเตือน
  const nv = evs('notify');
  const seen = nv.filter(e => e.data.step === 'seen').at(-1);
  const pushOk = nv.some(e => e.data.step === 'push' && e.data.ok);
  const nBad = nv.some(e => (e.data.step === 'perm' && e.data.res === 'denied') || (e.data.step === 'seen' && !e.data.seen) || (e.data.step === 'push' && !e.data.ok));
  const nIn = pushIns().length;
  setTest('t-notify', nv.length || nIn ? (nBad ? 'warn' : seen || pushOk || nIn ? 'done' : '') : '', nIn ? `Push ${nIn} ครั้ง` : seen ? (seen.data.seen ? 'เห็น' : 'ไม่เห็น') : pushOk ? 'ลงทะเบียนได้' : '');

  // สแกน
  const au = evs('auth');
  const getOk = au.some(e => e.data.step === 'get' && e.data.ok);
  const reb = evs('reboot').at(-1);
  setTest('t-auth', au.length || reb ? (au.some(e => !e.data.ok) || (reb && !reb.data.remembered) ? 'warn' : getOk ? 'done' : '') : '', getOk ? 'สแกนผ่าน' : '');
}

function renderHeader() {
  $('#device').textContent = `${DEVICE.os} ${DEVICE.browser}${DEVICE.model ? ` รุ่น ${DEVICE.model}` : ''}`;
  $('#page-version').textContent = `หน้ารุ่น ${PAGE_VERSION}`;
  const mode = $('#mode');
  mode.className = `mode ${STANDALONE ? 'on' : 'off'}`;
  mode.textContent = STANDALONE ? 'เปิดจากหน้าจอโฮม' : 'เปิดในเบราว์เซอร์';
  const inst = $('#install');
  if (!STANDALONE) {
    inst.hidden = false;
    inst.innerHTML = DEVICE.iphone
      ? '<b>ต้องติดตั้งก่อนทดสอบ</b> แตะปุ่มแชร์ของ Safari แล้วเลือก "เพิ่มไปยังหน้าจอโฮม" จากนั้นปิดหน้านี้ แล้วเปิดจากไอคอน "ทดสอบเครื่อง"'
      : '<b>ต้องติดตั้งก่อนทดสอบ</b> แตะเมนู ⋮ ของ Chrome แล้วเลือก "ติดตั้งแอป" หรือ "เพิ่มลงในหน้าจอหลัก" จากนั้นเปิดจากไอคอน "ทดสอบเครื่อง"';
  }
}

/* ---------------- สรุปและส่งออก ---------------- */
function summary() {
  const L = [];
  const launches = evs('launch');
  const first = EV[0]?.t, last = EV.at(-1)?.t;
  const days = new Set(launches.map(e => dayKey(e.t))).size;
  L.push('## ผลทดสอบเครื่อง Packo Check', '');
  L.push(`- **เครื่อง:** ${DEVICE.os} ${DEVICE.browser}${DEVICE.model ? ` รุ่น ${DEVICE.model}` : ''} ใช้หน้ารุ่น ${PAGE_VERSION}`);
  L.push(`- **ช่วงทดสอบ:** ${first ? `${fmtDay(first)} ถึง ${fmtDay(last)}` : '–'} เปิดแอป ${launches.length} ครั้งใน ${days} วัน โดยเปิดจากหน้าจอโฮม ${launches.filter(e => e.standalone).length} ครั้ง`);
  L.push('- **ไม่มีพิกัด:** สรุปนี้ไม่มีพิกัดของร้านหรือของผู้ทดสอบ', '');

  const prompts = evs('prompt');
  const pr = kind => { const p = prompts.filter(e => e.data.kind === kind); return p.length ? `ถาม ${p.filter(e => e.data.shown).length} จาก ${p.length} ครั้งที่ขอ` : 'ยังไม่ได้ทดสอบ'; };
  L.push('### 1. สิทธิ์ตอนเปิดแอป', `- **กล้อง:** ${pr('กล้อง')}`, `- **ตำแหน่ง:** ${pr('ตำแหน่ง')}`, '');

  const cam = evs('camera'), photos = evs('photo');
  const camErr = cam.filter(e => !e.data.ok).map(e => e.data.err);
  L.push('### 2 และ 3. กล้องในหน้าแอป');
  L.push(cam.length
    ? `- **เปิดกล้อง:** ${cam.length} ครั้ง ได้ ${cam.length - camErr.length} ครั้ง${camErr.length ? ` ไม่ได้ ${camErr.length} ครั้ง (${[...new Set(camErr)].join(', ')})` : ''} ใช้เวลาค่ากลาง ${sec(median(cam.filter(e => e.data.ok).map(e => e.data.ms)))}`
    : '- ยังไม่ได้ทดสอบ');
  if (cam.length || photos.length) L.push(`- **ภาพดำ:** ${cam.filter(e => e.data.dark).length + photos.filter(e => e.data.dark).length} ครั้ง`);
  if (photos.length) L.push(`- **รูปหลังย่อ:** ${photos.at(-1).data.w}×${photos.at(-1).data.h} จุด ขนาดค่ากลาง ${median(photos.map(e => e.data.kb))} KB`);
  L.push('');

  const cap = evs('capture').filter(e => !e.data.cancel), picker = evs('capture-picker');
  L.push('### 4. ปุ่มถ่ายรูปสำรอง');
  L.push(cap.length
    ? `- **ถ่าย:** ${cap.filter(e => !e.data.reloaded).length} ครั้ง หน้าแอปโหลดใหม่หลังถ่าย ${cap.filter(e => e.data.reloaded).length} ครั้ง`
    : '- ยังไม่ได้ทดสอบ');
  if (picker.length) L.push(`- **มีเมนูให้เลือกรูปเก่า:** ${picker.filter(e => e.data.offered).length} จาก ${picker.length} ครั้ง`);
  L.push('');

  const gps = evs('gps');
  L.push('### 5 ถึง 7. พิกัด');
  if (!gps.length) L.push('- ยังไม่ได้ทดสอบ');
  else {
    L.push(`- **ร้านที่วัด:** ${gpsByStore().size} ร้าน อ่าน ${gps.length} รอบ รอบละ ${GPS_SECONDS} วินาที อ่านไม่ได้เลย ${gps.filter(e => !e.data.best).length} รอบ`, '');
    L.push('| ยืนตรงไหน | รอบ | ค่ากลาง | 9 ใน 10 รอบไม่เกิน | ไม่เกิน 50 ม. | ไม่เกิน 100 ม. | เวลาถึงค่าที่ดีที่สุด (ค่ากลาง) |', '|---|---|---|---|---|---|---|');
    for (const p of ['หน้าร้าน', 'ในอาคาร', 'ปิด Precise', 'ตำแหน่งจำลอง']) {
      const rows = gps.filter(e => e.data.place === p && e.data.best);
      if (!rows.length) continue;
      const acc = rows.map(e => e.data.best.acc);
      L.push(`| ${p} | ${rows.length} | ±${Math.round(median(acc))} ม. | ±${Math.round(pctl(acc, 90))} ม. | ${share(acc, a => a <= 50)} | ${share(acc, a => a <= 100)} | ${sec(median(rows.map(e => e.data.tBest)))} |`);
    }
    const offRows = gps.filter(e => e.data.place === 'ปิด Precise' && e.data.best);
    const stillPrecise = offRows.filter(e => e.data.best.acc < 500).length;
    if (stillPrecise) L.push('', `- **ปิด Precise:** ${stillPrecise} จาก ${offRows.length} รอบค่ายังละเอียดกว่า 500 ม. แปลว่ายังไม่ได้ปิด Precise Location จริง`);
    const gaps = [...gpsByStore().values()].filter(s => s['หน้าร้าน'] && s['ในอาคาร']).map(s => distance(s['หน้าร้าน'], s['ในอาคาร']));
    if (gaps.length) L.push('', `- **จุดในอาคารห่างจากจุดหน้าร้าน:** ค่ากลาง ${Math.round(median(gaps))} ม. มากสุด ${Math.round(Math.max(...gaps))} ม. จาก ${gaps.length} ร้าน`);
  }
  L.push('');

  const sends = evs('send').filter(e => e.data.online), adds = evs('q-add');
  L.push('### 8 และ 9. งานค้างตอนไม่มีสัญญาณ');
  L.push(adds.length
    ? `- **บันทึก:** ${adds.reduce((a, e) => a + e.data.count, 0)} รายการ บันทึกไม่ได้ ${adds.filter(e => e.data.err).length} ครั้ง${adds.some(e => e.data.err) ? ` (${[...new Set(adds.filter(e => e.data.err).map(e => e.data.err))].join(', ')})` : ''}`
    : '- ยังไม่ได้ทดสอบ');
  if (adds.length) L.push(`- **ส่ง:** ส่งแล้ว ${RECEIVED} รายการ ค้าง ${QUEUED} รายการ กันส่งซ้ำได้ ${sends.reduce((a, e) => a + e.data.dup, 0)} ครั้ง ส่งเองตอน ${[...new Set(sends.map(e => e.data.why))].join(', ') || '–'}`);
  L.push('');

  const per = evs('persist').at(-1);
  const swFail = evs('sw').length;
  L.push('### 10. พื้นที่เก็บ', `- **เปิดแอปตอนไม่มีสัญญาณ:** ${SW}${swFail ? ` ลงทะเบียนไม่ได้ ${swFail} ครั้งจากที่เปิดแอป ${evs('launch').length} ครั้ง` : ''}`);
  L.push(per ? `- **ขอเก็บถาวร:** ${per.data.ok ? 'ได้' : 'ไม่ได้'} ใช้ไป ${round(per.data.usage / 1048576, 1).toLocaleString('th-TH')} MB จาก ${round(per.data.quota / 1048576).toLocaleString('th-TH')} MB` : '- ยังไม่ได้ทดสอบ', '');

  const sl = evs('sleep');
  L.push('### 11. เวลาเมื่อล็อกจอ');
  L.push(sl.length
    ? `- **ออกจากแอป:** ${sl.length} ครั้ง นานสุด ${duration(Math.max(...sl.map(e => e.data.dW)))} ตัวจับเวลาของหน้าเว็บเดินต่อ ${sl.filter(e => e.data.dP / e.data.dW > 0.95).length} ครั้ง หยุดเดิน ${sl.filter(e => e.data.dP / e.data.dW < 0.05).length} ครั้ง เดินแค่บางส่วน ${sl.filter(e => { const r = e.data.dP / e.data.dW; return r >= 0.05 && r <= 0.95; }).length} ครั้ง`
    : '- ยังไม่ได้ทดสอบ');
  if (sl.length) {
    L.push('', '| ออกจากแอปนาน | ตัวจับเวลาเดิน |', '|---|---|');
    for (const e of sl.slice(-12)) L.push(`| ${duration(e.data.dW)} | ${Math.round(e.data.dP / e.data.dW * 100)}% |`);
  }
  L.push('');

  const links = evs('link'), afterLink = evs('perm').filter(e => e.data.via.startsWith('หลังลิงก์')), fromTg = launches.filter(e => e.data.from === 'telegram');
  L.push('### 2 และ 12. ลิงก์');
  if (!links.length && !fromTg.length) L.push('- ยังไม่ได้ทดสอบ');
  for (const e of links) L.push(`- **${e.data.kind}:** ${e.data.opened}`);
  for (const e of afterLink) L.push(`- **กล้อง${e.data.via}:** ${e.data.ok ? 'ใช้ได้' : `ถูกปฏิเสธ (${e.data.err})`} ใช้เวลา ${sec(e.data.ms)}`);
  for (const e of fromTg) L.push(`- **แตะลิงก์จาก Telegram:** ${e.standalone ? 'เปิดในแอปหน้าจอโฮม' : 'เปิดในเบราว์เซอร์'}`);
  L.push('');

  const nv = evs('notify');
  const step = s => nv.filter(e => e.data.step === s).at(-1)?.data;
  L.push('### แจ้งเตือน');
  if (!nv.length) L.push('- ยังไม่ได้ทดสอบ');
  if (step('perm')) L.push(`- **สิทธิ์:** ${step('perm').res}`);
  if (step('local')) L.push(`- **แจ้งเตือนจากหน้าแอป (ยังไม่ใช่ Push จริง):** ${step('local').ok ? 'ส่งได้' : `ส่งไม่ได้ (${step('local').err})`} ขึ้นช้ากว่ากำหนด ${sec(step('local').lateMs)} เพราะตัวจับเวลาของหน้าแอปช้าลงตอนล็อกจอ`);
  if (step('seen')) L.push(`- **เห็นบนจอ:** ${step('seen').seen ? 'เห็น' : 'ไม่เห็น'}`);
  if (step('push')) L.push(`- **ลงทะเบียน Push:** ${step('push').ok ? `ได้ ผ่าน ${step('push').host}` : `ไม่ได้ (${step('push').err})`}`);
  const pin = pushIns(), taps = new Set(evs('push-tap').map(e => e.data.id));
  if (pin.length) {
    L.push(`- **Push จริงที่ได้รับ:** ${pin.length} ครั้ง`, '', '| ครั้งที่ | เรื่อง | ได้รับเมื่อ | ช้ากว่าตอนส่ง | ตอนได้รับ | แตะเปิด |', '|---|---|---|---|---|---|');
    for (const e of pin.slice(-20)) L.push(`| ${e.data.id} | ${e.data.kind} | ${fmtTime(e.t)} | ${pushDelay(e)} | ${e.data.appOpen ? 'แอปเปิดอยู่' : 'แอปไม่ได้เปิด'} | ${taps.has(e.data.id) ? 'แตะ' : '–'} |`);
  }
  L.push('');

  const au = evs('auth'), reb = evs('reboot').at(-1);
  const as = s => au.filter(e => e.data.step === s).at(-1)?.data;
  L.push('### สแกนนิ้วหรือใบหน้า');
  if (!au.length && !reb) L.push('- ยังไม่ได้ทดสอบ');
  if (as('create')) L.push(`- **ตั้งค่า:** ${as('create').ok ? 'ได้' : `ไม่ได้ (${as('create').err})`}`);
  if (as('get')) L.push(`- **สแกน:** ${as('get').ok ? 'ผ่าน' : `ไม่ผ่าน (${as('get').err})`}`);
  if (reb) {
    const cs = reb.data.credState;
    L.push(`- **หลังปิดเครื่องแล้วเปิดใหม่:** ${reb.data.remembered ? 'ยังจำการเข้าใช้ได้' : 'จำการเข้าใช้ไม่ได้'}${cs ? (cs === 'ยังไม่ได้ตั้งค่าก่อนปิดเครื่อง' ? ' ยังไม่ได้ตั้งค่าการสแกนก่อนปิดเครื่อง' : ` การสแกนที่ตั้งไว้${cs}`) : ''}`);
    const after = au.filter(e => e.data.step === 'get' && e.t > reb.t).at(-1);
    if (cs === 'ยังอยู่') L.push(`- **ลองสแกนหลังเปิดเครื่อง:** ${after ? (after.data.ok ? 'ผ่าน' : `ไม่ผ่าน (${after.data.err})`) : 'ยังไม่ได้ลอง'}`);
  }
  return L.join('\n');
}

async function copySummary() {
  toast(await copyText(summary()) ? 'คัดลอกสรุปแล้ว วางในคอมเมนต์ของงานทดสอบบน GitHub ได้เลย' : 'คัดลอกไม่ได้ ลองบันทึกไฟล์แทน', 4500);
}

async function saveAll() {
  const data = { exportedAt: new Date().toISOString(), device: DEVICE, standalone: STANDALONE, queued: QUEUED, received: RECEIVED, summary: summary(), events: EV };
  const name = `packo-phone-test-${DEVICE.os.replace(/\s+/g, '-')}-${dayKey(Date.now())}.json`;
  const file = new File([JSON.stringify(data, null, 1)], name, { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'ผลทดสอบเครื่อง' }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('บันทึกไฟล์แล้ว ไฟล์นี้มีพิกัด ส่งให้ทีมทางช่องทางส่วนตัวเท่านั้น', 5000);
}

async function resetAll() {
  if (!confirm('ล้างผลทดสอบทั้งหมดในเครื่องนี้ รวมงานค้าง และเริ่มนับใหม่ ลบแล้วกู้คืนไม่ได้')) return;
  await Promise.all(['events', 'queue', 'server'].map(s => idb.clear(s)));
  ['pc-first', 'pc-cred'].forEach(k => localStorage.removeItem(k));
  document.cookie = 'pc-first=; max-age=0; path=/';
  location.reload();
}

/* ---------------- เริ่มทำงาน ---------------- */
const actions = {
  'perm-camera': () => permCamera(), 'perm-geo': permGeo,
  'cam-open': openCamera, 'cam-shot': takeShot,
  'gps-read': readGps,
  'q-add': addWorkPoint, 'q-bulk': addBulk, 'q-send': () => trySend('ปุ่มส่ง'),
  persist,
  'copy-tg': copyTelegramLink,
  'n-perm': notifyPermission, 'n-local': notifyLocal, 'n-push': notifyPush, 'n-code': copyPushCode,
  'a-create': authCreate, 'a-get': authGet, reboot: markReboot,
  'copy-summary': copySummary, 'save-all': saveAll, reset: resetAll,
};

let installEvent = null;
async function boot() {
  DEVICE = await readDevice();
  renderHeader();
  EV = await idb.all('events');
  const marks = sessionMarks();
  const from = new URLSearchParams(location.search).get('from');
  await log('launch', { ...marks, from, os: DEVICE.os, browser: DEVICE.browser, model: DEVICE.model, nav: performance.getEntriesByType('navigation')[0]?.type, online: navigator.onLine });
  if (from) history.replaceState(null, '', location.pathname);

  document.addEventListener('click', ev => {
    const b = ev.target.closest('[data-act]');
    if (b && actions[b.dataset.act]) { ev.preventDefault(); actions[b.dataset.act](); }
  });
  $('#place').addEventListener('click', ev => {
    const b = ev.target.closest('[data-place]');
    if (!b) return;
    place = b.dataset.place;
    $$('#place button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  });
  $('label[for=capInput]').addEventListener('click', captureStart);
  $('#capInput').addEventListener('change', captureChange);
  $('#capInput').addEventListener('cancel', captureCancel);
  $('#links').addEventListener('click', linkOpen);
  document.addEventListener('visibilitychange', onVisibility);
  addEventListener('online', () => trySend('สัญญาณกลับมา'));
  addEventListener('pageshow', e => { if (e.persisted) linkReturn(); });
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('#installBtn').hidden = false; });
  $('#installBtn').addEventListener('click', async () => {
    if (!installEvent) return;
    installEvent.prompt();
    const { outcome } = await installEvent.userChoice;
    await log('install', { outcome });
    installEvent = null;
    $('#installBtn').hidden = true;
  });
  navigator.serviceWorker?.addEventListener('message', async e => {
    if (e.data === 'events-changed') { EV = await idb.all('events'); await refreshQueue(); notifyFacts(); }
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then(() => { SW = 'พร้อม'; storageFacts(); })
      .catch(e => { SW = `ไม่พร้อม (${e.name})`; storageFacts(); log('sw', { ok: false, err: e.message }); });
  } else SW = 'เครื่องนี้ไม่รองรับ';
  await checkCaptureReload();
  await refreshQueue();
  storageFacts();
  notifyFacts();
  authFacts();
  linkReturn();
  trySend('เปิดแอป');
}

boot();
