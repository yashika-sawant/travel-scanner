/* Travel Scanner — boarding pass & ticket organiser (offline PWA)
 * All data stays on this device: trip data in localStorage, photos/PDFs in IndexedDB.
 */
'use strict';

/* ======================================================================
 * 1. Basics
 * ==================================================================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad2 = n => String(n).padStart(2, '0');
const HOUR = 3600e3, DAY = 24 * HOUR;
const DEVICE_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };

const MODES = {
  air:   { label: 'Air',   icon: '✈️', color: '#2F6BFF', seat: 'Seat',
           fields: [['carrier', 'Airline code', 'AC'], ['number', 'Flight no.', '856'], ['cls', 'Class', 'Economy'], ['terminal', 'Terminal', '1'], ['gate', 'Gate', 'D32'], ['boardTime', 'Boarding time', '', 'time'], ['baggage', 'Baggage', '2 × 23 kg']] },
  train: { label: 'Train', icon: '🚆', color: '#F26B1D', seat: 'Berth / Seat',
           fields: [['carrier', 'Railway / Operator', 'Indian Railways'], ['number', 'Train no. / name', '12127 Intercity'], ['cls', 'Class', '3A / CC'], ['coach', 'Coach', 'B2'], ['terminal', 'Platform', '4'], ['baggage', 'Luggage', '']] },
  ship:  { label: 'Ship',  icon: '🚢', color: '#0AA5A0', seat: 'Seat / Bed',
           fields: [['carrier', 'Cruise line / Operator', 'BC Ferries'], ['number', 'Ship name', ''], ['cabin', 'Cabin', '8142'], ['gate', 'Deck', '8'], ['terminal', 'Port terminal', ''], ['boardTime', 'Embarkation time', '', 'time'], ['baggage', 'Luggage', '']] },
  bus:   { label: 'Bus',   icon: '🚌', color: '#8B5CF6', seat: 'Seat',
           fields: [['carrier', 'Bus operator', 'FlixBus'], ['number', 'Bus no.', ''], ['cls', 'Type', 'AC Sleeper'], ['terminal', 'Boarding point', ''], ['baggage', 'Luggage', '']] },
  car:   { label: 'Car / Taxi', icon: '🚗', color: '#16A34A', seat: '',
           fields: [['carrier', 'Company / Driver', 'Uber'], ['number', 'Vehicle / Booking no.', ''], ['terminal', 'Pickup point', '']] },
  other: { label: 'Other', icon: '📍', color: '#64748B', seat: 'Seat',
           fields: [['carrier', 'Provider', ''], ['number', 'Reference', ''], ['terminal', 'Meeting point', '']] },
};
const MODE_ORDER = ['air', 'train', 'ship', 'bus', 'car', 'other'];
const PERSON_COLORS = ['#F43F5E', '#F97316', '#EAB308', '#22C55E', '#06B6D4', '#3B82F6', '#8B5CF6', '#EC4899'];
const PERSON_EMOJI = ['🙂', '👨', '👩', '👦', '👧', '🧔', '👱‍♀️', '👴', '👵', '🧒', '👶', '😎'];
const CURRENCIES = ['CAD', 'INR', 'USD', 'EUR', 'GBP', 'AED', 'AUD', 'SGD', 'JPY'];
const COMMON_TZ = ['America/Toronto', 'America/Vancouver', 'America/Edmonton', 'America/Winnipeg', 'America/Halifax', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Europe/London', 'Europe/Paris', 'Australia/Sydney', 'UTC'];
const CHECK_TEMPLATES = {
  'International ✈️': ['Passport', 'Visa / eTA', 'Boarding passes', 'Travel insurance', 'Forex / travel card', 'Phone charger & power bank', 'Plug adapter', 'Medicines', 'Copies of documents', 'Address of where you stay'],
  'Domestic 🏠': ['Photo ID', 'Boarding passes / tickets', 'Charger', 'Medicines', 'Water bottle & snacks'],
  'Train / Bus 🚆': ['Ticket / PNR', 'Photo ID', 'Water & snacks', 'Power bank', 'Light shawl / blanket', 'Lock & chain for bags'],
  'Cruise / Ship 🚢': ['Passport / ID', 'Cruise documents', 'Seasickness tablets', 'Swimwear', 'Sunscreen', 'Formal outfit', 'Lanyard for cabin card'],
};

/* ======================================================================
 * 2. Storage
 * ==================================================================== */
const KEY = 'travelscanner.v1';
const blankState = () => ({ people: [], trips: [], segs: [], settings: { checkin: true, leaveH: 3, boardM: 45, currency: 'CAD', pin: null } });
let S = loadState();
function loadState() {
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && Array.isArray(s.segs)) { const b = blankState(); return { ...b, ...s, settings: { ...b.settings, ...(s.settings || {}) } }; } } catch (e) {}
  return blankState();
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { toast('⚠️ Storage full — export a backup and remove old documents'); }
}
const touch = o => (o.u = Date.now(), o);

const FileDB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('travelscanner-files', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('files');
      r.onsuccess = () => { this.db = r.result; res(this.db); };
      r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction('files', mode); const st = t.objectStore('files');
      const req = fn(st); t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error);
    });
  },
  put(id, blob) { return this.tx('readwrite', st => st.put(blob, id)).then(() => id); },
  get(id) { return this.tx('readonly', st => st.get(id)); },
  del(id) { return id ? this.tx('readwrite', st => st.delete(id)) : Promise.resolve(); },
  keys() { return this.tx('readonly', st => st.getAllKeys()); },
};
const urlCache = new Map();
async function fileURL(id) {
  if (urlCache.has(id)) return urlCache.get(id);
  const b = await FileDB.get(id); if (!b) return null;
  const u = URL.createObjectURL(b); urlCache.set(id, u); return u;
}

/* Airports: code -> [name, city, country, tz, lat, lon]; Airlines: code -> name */
let AP = {}, AL = {};
const dataReady = Promise.all([
  fetch('data/airports.json').then(r => r.json()).then(j => { AP = j; }),
  fetch('data/airlines.json').then(r => r.json()).then(j => { AL = j; }),
]).catch(() => {});

/* ======================================================================
 * 3. Time helpers (time zones)
 * ==================================================================== */
const dtfCache = {};
function tzOffsetMin(utcMs, tz) {
  let f = dtfCache[tz];
  if (!f) f = dtfCache[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = {}; for (const x of f.formatToParts(new Date(utcMs))) p[x.type] = x.value;
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - utcMs) / 60000);
}
function toUtc(date, time, tz) {
  if (!date) return null;
  const [y, m, d] = date.split('-').map(Number); const [h, mi] = (time || '00:00').split(':').map(Number);
  const naive = Date.UTC(y, m - 1, d, h || 0, mi || 0);
  try { const o1 = tzOffsetMin(naive, tz); let u = naive - o1 * 60000; const o2 = tzOffsetMin(u, tz); if (o2 !== o1) u = naive - o2 * 60000; return u; }
  catch (e) { return new Date(y, m - 1, d, h || 0, mi || 0).getTime(); }
}
function segTz(s, end) {
  if (s.mode === 'air') { const a = AP[s[end]?.code]; if (a) return a[3]; }
  return s.tz || DEVICE_TZ;
}
function segTimes(s) {
  const dep = toUtc(s.depDate, s.depTime, segTz(s, 'from'));
  const arr = s.arrTime ? toUtc(s.arrDate || s.depDate, s.arrTime, segTz(s, 'to')) : null;
  return { dep, arr, dur: dep != null && arr != null && arr > dep ? arr - dep : null };
}
const fmtDur = ms => { if (ms == null) return ''; const m = Math.round(ms / 60000); const h = Math.floor(m / 60); return h ? `${h}h ${pad2(m % 60)}m` : `${m % 60}m`; };
function fmtDate(ds, opt = { weekday: 'short', day: 'numeric', month: 'short' }) {
  if (!ds) return ''; const [y, m, d] = ds.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, opt);
}
function fmtTime(t) { if (!t) return '--:--'; const [h, m] = t.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); }
function fmtRange(a, b) {
  if (a == null) return 'No dates yet';
  const o = { day: 'numeric', month: 'short' }; const da = new Date(a), db = new Date(b ?? a);
  const ys = da.getFullYear() !== new Date().getFullYear() ? { ...o, year: 'numeric' } : o;
  if (da.toDateString() === db.toDateString()) return da.toLocaleDateString(undefined, { weekday: 'short', ...ys });
  return `${da.toLocaleDateString(undefined, o)} – ${db.toLocaleDateString(undefined, ys)}`;
}
function countdown(ms) {
  const d = ms - Date.now(); if (d <= 0) return null;
  if (d < HOUR) return `${Math.max(1, Math.round(d / 60000))} min`;
  if (d < 48 * HOUR) return `${Math.round(d / HOUR)} hours`;
  return `${Math.round(d / DAY)} days`;
}
function localClock(tz) { try { return new Date().toLocaleTimeString(undefined, { timeZone: tz, hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } }
function tzDiffText(tz) {
  const now = Date.now(); const d = tzOffsetMin(now, tz) - tzOffsetMin(now, DEVICE_TZ);
  if (!d) return 'same time as you';
  const h = Math.floor(Math.abs(d) / 60), m = Math.abs(d) % 60;
  return `${h ? h + 'h' : ''}${m ? ' ' + m + 'm' : ''} ${d > 0 ? 'ahead of' : 'behind'} you`.trim();
}
function dayDiff(a, b) { if (!a || !b) return 0; return Math.round((new Date(b + 'T00:00') - new Date(a + 'T00:00')) / DAY); }

/* ======================================================================
 * 4. Domain helpers
 * ==================================================================== */
const person = id => S.people.find(p => p.id === id);
const trip = id => S.trips.find(t => t.id === id);
const seg = id => S.segs.find(s => s.id === id);
function placeShort(s, end) {
  const p = s[end] || {};
  if (s.mode === 'air' && p.code) return p.code;
  return p.name || '?';
}
function placeCity(s, end) {
  const p = s[end] || {};
  if (s.mode === 'air' && p.code) { const a = AP[p.code]; return a ? (a[1] || a[0]) : (p.name || ''); }
  return p.name || '';
}
function carrierLabel(s) {
  if (s.mode === 'air') { const name = AL[s.carrier] || ''; const fn = [s.carrier, s.number].filter(Boolean).join(' '); return [name, fn].filter(Boolean).join(' · ') || 'Flight'; }
  return [s.carrier, s.number].filter(Boolean).join(' · ') || MODES[s.mode].label;
}
function shortTitle(s) {
  return `${MODES[s.mode].icon} ${s.mode === 'air' && s.carrier ? s.carrier + ' ' + (s.number || '') : (s.number || s.carrier || MODES[s.mode].label)} ${placeShort(s, 'from')}→${placeShort(s, 'to')}`.replace(/\s+/g, ' ');
}
function tripSegs(tid) {
  return S.segs.filter(s => s.tripId === tid).sort((a, b) => (segTimes(a).dep ?? 0) - (segTimes(b).dep ?? 0));
}
function tripRange(tid) {
  const ss = tripSegs(tid); if (!ss.length) return null;
  const st = segTimes(ss[0]).dep; let end = st;
  for (const s of ss) { const t = segTimes(s); end = Math.max(end ?? 0, t.arr ?? t.dep ?? 0); }
  return { start: st, end, segs: ss };
}
/* Split a trip into continuous parts (legs less than 24 h apart = one part with layovers) */
function tripGroups(ss) {
  const groups = []; let cur = null;
  for (const s of ss) {
    const t = segTimes(s);
    if (cur && cur.end != null && t.dep != null && t.dep - cur.end < DAY && t.dep >= cur.end - HOUR) {
      cur.segs.push(s); cur.end = t.arr ?? t.dep; if (t.arr == null) cur.complete = false; cur.transit += t.dur || 0; continue;
    }
    cur = { segs: [s], start: t.dep, end: t.arr ?? t.dep, complete: t.arr != null, transit: t.dur || 0 }; groups.push(cur);
  }
  for (const g of groups) { g.total = g.complete && g.end > g.start ? g.end - g.start : null; g.layover = g.total != null ? g.total - g.transit : null; }
  return groups;
}
function tripPeople(tid) { const ids = new Set(); for (const s of S.segs) if (s.tripId === tid) for (const p of s.pax || []) ids.add(p.pid); return [...ids].map(person).filter(Boolean); }
function tripColor(ss) { return MODES[(ss[0] || {}).mode || 'air'].color; }
function avatar(p, cls = '') {
  if (!p) return '';
  const inner = p.emoji || esc((p.name || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase());
  return `<span class="av ${cls}" style="--c:${p.color}" title="${esc(p.name)}">${inner}</span>`;
}
const avatars = list => list.length ? `<span class="avatars">${list.slice(0, 5).map(p => avatar(p)).join('')}</span>` : '';
const flag = cc => cc && cc.length === 2 ? String.fromCodePoint(...[...cc.toUpperCase()].map(c => 127397 + c.charCodeAt(0))) : '';
function haversine(a, b) {
  const R = 6371, r = x => x * Math.PI / 180;
  const dLat = r(b[4] - a[4]), dLon = r(b[5] - a[5]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a[4])) * Math.cos(r(b[4])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function cleanupTrip(tid) {
  const t = trip(tid); if (!t) return;
  if (!S.segs.some(s => s.tripId === tid) && !(t.docs || []).length && !(t.checklist || []).length && !(t.expenses || []).length) S.trips = S.trips.filter(x => x.id !== tid);
}

/* ======================================================================
 * 5. Boarding pass (IATA BCBP) parser
 * ==================================================================== */
const CABIN = { F: 'First', A: 'First', P: 'First', J: 'Business', C: 'Business', D: 'Business', I: 'Business', Z: 'Business', R: 'Business', W: 'Premium Economy', E: 'Premium Economy' };
function parseBCBP(raw) {
  if (!raw) return null;
  const s = raw.replace(/\r?\n/g, ''); if (s[0] !== 'M' || !/[1-4]/.test(s[1]) || s.length < 58) return null;
  const n = +s[1]; const legs = []; let pos = 23;
  for (let i = 0; i < n && pos + 37 <= s.length; i++) {
    const m = s.substr(pos, 35); const size = parseInt(s.substr(pos + 35, 2), 16) || 0;
    const leg = {
      pnr: m.substr(0, 7).trim(), from: m.substr(7, 3).trim(), to: m.substr(10, 3).trim(), carrier: m.substr(13, 3).trim(),
      number: m.substr(16, 5).trim().replace(/^0+(?=\d)/, ''), julian: +m.substr(21, 3), cabin: m.substr(24, 1),
      seat: m.substr(25, 4).trim().replace(/^0+(?=\d)/, ''), seq: m.substr(29, 5).trim().replace(/^0+(?=\d)/, ''),
    };
    if (!/^[A-Z]{3}$/.test(leg.from) || !/^[A-Z]{3}$/.test(leg.to)) return null;
    legs.push(leg); pos += 37 + size;
  }
  if (!legs.length) return null;
  const nm = s.substr(2, 20).trim(); const [sur = '', given = ''] = nm.split('/');
  const cap = w => w ? w[0] + w.slice(1).toLowerCase() : '';
  const g = given.split(/\s+/).filter(w => w && !/^(MR|MRS|MS|MSTR|MISS|DR|CHD|INF)$/.test(w)).map(cap).join(' ');
  const name = [g.replace(/(MR|MRS|MS|MSTR|MISS)$/i, '').trim(), sur.split(/\s+/).map(cap).join(' ')].filter(Boolean).join(' ');
  return { name, legs };
}
function julianToDate(j) {
  if (!j || j > 366) return todayStr();
  const now = new Date(); let best = null;
  for (const y of [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1]) {
    const d = new Date(y, 0, 1); d.setDate(j);
    if (!best || Math.abs(d - now) < Math.abs(best - now)) best = d;
  }
  return `${best.getFullYear()}-${pad2(best.getMonth() + 1)}-${pad2(best.getDate())}`;
}
function matchPerson(fullName) {
  const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean);
  const toks = norm(fullName); if (!toks.length) return null;
  const first = toks[0], last = toks[toks.length - 1];
  let best = null;
  for (const p of S.people) {
    const pt = norm(p.name);
    if (pt.includes(first) && pt.includes(last)) return p.id;
    if (!best && pt.length === 1 && pt[0] === first) best = p.id;
  }
  return best;
}

/* ======================================================================
 * 6. UI plumbing: navigation, sheet, toast
 * ==================================================================== */
const ui = { tab: 'trips', stack: [], homeTab: 'up', tripTab: 'plan', statsWho: 'all' };
let overlayPushed = false, ignorePop = false, popWaiter = null;
const current = () => ui.stack[ui.stack.length - 1] || { name: ui.tab };
function go(screen) { ui.stack.push(screen); history.pushState({ d: ui.stack.length }, ''); render(); window.scrollTo(0, 0); }
function overlayOpened() { if (!overlayPushed) { history.pushState({ o: 1 }, ''); overlayPushed = true; } }
function overlaysClosedByCode() {
  if (!overlayPushed) return Promise.resolve();
  overlayPushed = false; ignorePop = true;
  return new Promise(res => { popWaiter = res; history.back(); setTimeout(() => { if (popWaiter === res) { ignorePop = false; popWaiter = null; res(); } }, 600); });
}
window.addEventListener('popstate', () => {
  if (ignorePop) { ignorePop = false; const w = popWaiter; popWaiter = null; w && w(); return; }
  if (overlayPushed) { overlayPushed = false; hideScanner(); hideSheet(); return; }
  if (ui.stack.length) { ui.stack.pop(); render(); }
});

function openSheet(html) { $('#sheetBody').innerHTML = html; $('#sheet').hidden = false; $('.sheet-panel').scrollTop = 0; overlayOpened(); }
function setSheet(html, keepScroll) { const p = $('.sheet-panel'); const st = p.scrollTop; $('#sheetBody').innerHTML = html; p.scrollTop = keepScroll ? st : 0; }
function hideSheet() { $('#sheet').hidden = true; $('#sheetBody').innerHTML = ''; draft = null; }
function closeSheet() { hideSheet(); return $('#scanner').hidden ? overlaysClosedByCode() : Promise.resolve(); }


/* In-app dialogs (nicer than browser pop-ups, and work everywhere) */
function dialog({ title, msg = '', ok = 'OK', danger = false, input = null }) {
  return new Promise(res => {
    const d = document.createElement('div'); d.className = 'dlg';
    d.innerHTML = `<div class="dlg-box"><h3>${esc(title)}</h3>${msg ? `<p>${esc(msg)}</p>` : ''}${input !== null ? `<input class="inp" id="dlgIn" value="${esc(input)}">` : ''}<div class="row"><button class="btn grow" data-r="0">Cancel</button><button class="btn grow ${danger ? 'danger' : 'primary'}" data-r="1">${esc(ok)}</button></div></div>`;
    const done = v => { d.remove(); res(v); };
    d.addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b) { e.stopPropagation(); done(b.dataset.r === '1' ? (input !== null ? $('#dlgIn', d).value.trim() : true) : (input !== null ? null : false)); } else if (e.target === d) done(input !== null ? null : false); });
    d.addEventListener('keydown', e => { if (e.key === 'Enter' && input !== null) done($('#dlgIn', d).value.trim()); });
    document.body.appendChild(d); const i = $('#dlgIn', d); if (i) { i.focus(); i.select(); }
  });
}
const ask = (title, msg, ok = 'Delete', danger = true) => dialog({ title, msg, ok, danger });

let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }

function downloadBlob(name, blob) {
  const u = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
}

/* ======================================================================
 * 7. Screens
 * ==================================================================== */
function render() {
  const cur = current();
  const screens = { trips: scrTrips, trip: scrTrip, seg: scrSeg, family: scrFamily, stats: scrStats, settings: scrSettings };
  const out = (screens[cur.name] || scrTrips)(cur);
  $('#title').textContent = out.title; $('#view').innerHTML = out.html;
  $('#topActions').innerHTML = out.actions || '';
  $('#backBtn').hidden = !ui.stack.length;
  $('#fab').hidden = !['trips', 'trip'].includes(cur.name);
  $$('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === ui.tab));
  if (out.after) out.after();
}

/* ---------- Trips home ---------- */
function scrTrips() {
  const now = Date.now();
  const info = S.trips.map(t => ({ t, r: tripRange(t.id) }));
  const up = info.filter(x => !x.r || x.r.end > now - 12 * HOUR).sort((a, b) => (a.r?.start ?? 9e15) - (b.r?.start ?? 9e15));
  const past = info.filter(x => !up.includes(x)).sort((a, b) => b.r.start - a.r.start);
  if (!S.trips.length) {
    return { title: 'Trips', html: `
      <div class="empty">
        <div class="big">🧳✈️</div>
        <h2>Welcome to Travel Scanner</h2>
        <p class="muted">Scan a boarding pass or add any ticket — flight, train, ship or bus. Everything stays on your phone.</p>
        <button class="btn primary block" data-act="add">📷 Add your first ticket</button>
        <div style="height:10px"></div>
        <button class="btn block" data-act="editPerson">👨‍👩‍👧 Add family members</button>
      </div>` };
  }
  const list = ui.homeTab === 'up' ? up : past;
  let html = homeAlerts();
  html += `<div class="seg-ctl"><button class="${ui.homeTab === 'up' ? 'on' : ''}" data-act="homeTab" data-v="up">Upcoming (${up.length})</button><button class="${ui.homeTab === 'past' ? 'on' : ''}" data-act="homeTab" data-v="past">Past (${past.length})</button></div>`;
  if (!list.length) html += `<div class="empty"><div class="big">${ui.homeTab === 'up' ? '🗺️' : '📚'}</div><p class="muted">${ui.homeTab === 'up' ? 'No upcoming trips. Tap + to add a ticket.' : 'Past trips will show here.'}</p></div>`;
  list.forEach((x, i) => { html += tripCard(x.t, x.r, ui.homeTab === 'up' && i === 0 && x.r && x.r.start > now); });
  return { title: 'Trips', html };
}
function tripCard(t, r, hero) {
  const ss = r?.segs || []; const c = tripColor(ss);
  const pts = []; ss.forEach((s, i) => { const a = placeShort(s, 'from'), b = placeShort(s, 'to'); if (!i || pts[pts.length - 1] !== a) pts.push(a); pts.push(b); });
  const route = pts.length > 6 ? [...pts.slice(0, 3), '…', ...pts.slice(-2)].join(' → ') : pts.join(' → ');
  const modes = [...new Set(ss.map(s => MODES[s.mode].icon))].join(' ');
  const g = tripGroups(ss)[0]; const tt = g?.total ?? (g?.transit || null);
  const cd = r ? countdown(r.start) : null;
  const ppl = avatars(tripPeople(t.id));
  if (hero) return `
    <div class="card trip hero" style="--c:${c}" data-act="openTrip" data-id="${t.id}">
      <div class="meta"><span>NEXT TRIP · ${esc(fmtRange(r.start, r.end))}</span><span>${modes}</span></div>
      <div class="count">${cd ? cd + ' to go' : 'Today'}</div>
      <h3 style="margin-top:6px">${esc(t.name)}</h3>
      <div class="route">${esc(route)}</div>
      <div class="meta"><span>${tt ? '⏱️ ' + fmtDur(tt) + ' travel' : ''}</span>${ppl}</div>
    </div>`;
  return `
    <div class="card trip" style="--c:${c}" data-act="openTrip" data-id="${t.id}">
      <div class="meta"><span>${esc(fmtRange(r?.start, r?.end))}${cd ? ' · in ' + cd : ''}</span><span>${modes}</span></div>
      <h3>${esc(t.name)}</h3>
      <div class="route">${esc(route) || '—'}</div>
      <div class="meta"><span>${ss.length} ticket${ss.length === 1 ? '' : 's'}${tt ? ' · ⏱️ ' + fmtDur(tt) : ''}</span>${ppl}</div>
    </div>`;
}
function homeAlerts() {
  const now = Date.now(); let h = '';
  for (const s of S.segs) {
    const t = segTimes(s); if (t.dep == null || !s.depTime) continue;
    const d = t.dep - now; if (d <= 0 || d > DAY) continue;
    if (s.mode === 'air' && S.settings.checkin) h += `<div class="alert" style="--c:#16A34A" data-act="openSeg" data-id="${s.id}"><span class="ic">✅</span><div class="grow"><b>Check-in is open · ${esc(shortTitle(s))}</b><span class="small muted">Departs in ${countdown(t.dep)} · ${fmtTime(s.depTime)}</span></div><span>›</span></div>`;
    else h += `<div class="alert" style="--c:#2F6BFF" data-act="openSeg" data-id="${s.id}"><span class="ic">⏰</span><div class="grow"><b>${esc(shortTitle(s))}</b><span class="small muted">Leaves in ${countdown(t.dep)} · ${fmtTime(s.depTime)}</span></div><span>›</span></div>`;
  }
  // passport validity: warn if expiring within 6 months after an upcoming trip
  for (const p of S.people) {
    if (!p.passportExp) continue; const exp = new Date(p.passportExp + 'T00:00').getTime();
    const trips = S.trips.map(t => ({ t, r: tripRange(t.id) })).filter(x => x.r && x.r.end > now && tripPeople(x.t.id).some(q => q.id === p.id));
    const bad = trips.find(x => exp < x.r.end + 182 * DAY);
    if (exp < now) h += `<div class="alert" style="--c:#E11D48" data-act="editPerson" data-id="${p.id}"><span class="ic">🛂</span><div class="grow"><b>${esc(p.name)}'s passport has expired</b><span class="small muted">Expired ${fmtDate(p.passportExp, { day: 'numeric', month: 'short', year: 'numeric' })}</span></div></div>`;
    else if (bad) h += `<div class="alert" data-act="editPerson" data-id="${p.id}"><span class="ic">🛂</span><div class="grow"><b>${esc(p.name)}'s passport expires soon</b><span class="small muted">${fmtDate(p.passportExp, { day: 'numeric', month: 'short', year: 'numeric' })} — less than 6 months after “${esc(bad.t.name)}”. Many countries need 6 months.</span></div></div>`;
  }
  return h;
}

/* ---------- Trip detail ---------- */
function scrTrip({ id }) {
  const t = trip(id); if (!t) { ui.stack.pop(); return scrTrips(); }
  const ss = tripSegs(id); const r = tripRange(id); const c = tripColor(ss);
  const groups = tripGroups(ss); const ppl = tripPeople(id);
  const lastTo = groups[0]?.segs.slice(-1)[0];
  const destTz = lastTo ? segTz(lastTo, 'to') : null; const destCity = lastTo ? placeCity(lastTo, 'to') : '';
  const totalTransit = groups.reduce((a, g) => a + g.transit, 0);
  let h = `
    <div class="trip-head" style="--c:${c}">
      <div class="small" style="opacity:.9">${esc(fmtRange(r?.start, r?.end))}${r && countdown(r.start) ? ' · in ' + countdown(r.start) : ''}</div>
      <h2>${esc(t.name)}</h2>
      <div class="row">${ppl.map(p => avatar(p)).join('')}<span class="small" style="opacity:.9">${ppl.map(p => esc(p.name.split(' ')[0])).join(', ')}</span></div>
      <div class="stats">
        <div><b>${ss.length}</b>tickets</div>
        ${totalTransit ? `<div><b>${fmtDur(totalTransit)}</b>on the move</div>` : ''}
        ${destTz && destTz !== DEVICE_TZ ? `<div><b>${localClock(destTz)}</b>now in ${esc(destCity)} · ${tzDiffText(destTz)}</div>` : ''}
      </div>
    </div>
    <div class="actions">
      <button data-act="tripIcs" data-id="${id}"><span>📅</span>Reminders</button>
      <button data-act="tripShare" data-id="${id}"><span>📤</span>Share</button>
      <button data-act="tripRename" data-id="${id}"><span>✏️</span>Rename</button>
      <button data-act="tripDelete" data-id="${id}"><span>🗑️</span>Delete</button>
    </div>
    <div class="tabs">
      ${[['plan', '🗺️ Plan'], ['docs', `📎 Documents${(t.docs || []).length ? ' (' + t.docs.length + ')' : ''}`], ['check', `✅ Checklist${(t.checklist || []).length ? ' ' + t.checklist.filter(x => x.done).length + '/' + t.checklist.length : ''}`], ['exp', '💰 Expenses']]
        .map(([k, l]) => `<button class="${ui.tripTab === k ? 'on' : ''}" data-act="tripTab" data-v="${k}">${l}</button>`).join('')}
    </div>`;
  if (ui.tripTab === 'plan') h += tripPlan(t, groups);
  if (ui.tripTab === 'docs') h += tripDocs(t, ss);
  if (ui.tripTab === 'check') h += tripCheck(t);
  if (ui.tripTab === 'exp') h += tripExp(t);
  return { title: 'Journey', html: h, after: ui.tripTab === 'docs' ? () => fillThumbs() : null };
}
function tripPlan(t, groups) {
  let h = '';
  if (!groups.length) h += `<div class="empty"><p class="muted">No tickets in this journey yet.</p></div>`;
  groups.forEach((g, gi) => {
    const dest = placeCity(g.segs[g.segs.length - 1], 'to');
    if (groups.length > 1 || g.segs.length > 1) h += `<div class="group-head"><b>${gi === groups.length - 1 && gi > 0 && placeShort(g.segs.slice(-1)[0], 'to') === placeShort(groups[0].segs[0], 'from') ? '🏠 Return' : '➡️ To'} ${esc(dest)}</b><span class="small muted">${g.total ? '⏱️ ' + fmtDur(g.total) + ' total' : ''}${g.layover > 0 ? ' · ' + fmtDur(g.layover) + ' waiting' : ''}</span></div>`;
    g.segs.forEach((s, i) => {
      h += segCard(s);
      const nx = g.segs[i + 1];
      if (nx) { const a = segTimes(s).arr, b = segTimes(nx).dep; if (a && b && b > a) h += `<div class="layover"><span>⏳ ${fmtDur(b - a)} layover in ${esc(placeCity(s, 'to'))}</span></div>`; }
    });
    const ng = groups[gi + 1];
    if (ng && g.end && ng.start) h += `<div class="layover"><span>🏨 ${Math.max(1, Math.round((ng.start - g.end) / DAY))} days in ${esc(dest)}</span></div>`;
  });
  h += `<button class="btn block" data-act="add" data-trip="${t.id}">＋ Add a ticket to this journey</button>`;
  if (t.notes) h += `<div class="card" style="margin-top:14px"><b>Notes</b><div class="muted" style="white-space:pre-wrap">${esc(t.notes)}</div></div>`;
  return h;
}
function segCard(s) {
  const m = MODES[s.mode]; const t = segTimes(s); const dd = dayDiff(s.depDate, s.arrDate);
  const from = placeShort(s, 'from'), to = placeShort(s, 'to'); const long = from.length > 4 || to.length > 4;
  const pax = (s.pax || []).map(p => ({ p: person(p.pid), seat: p.seat })).filter(x => x.p);
  const foot = [
    pax.length ? `<span class="row" style="gap:6px">${avatars(pax.map(x => x.p))}${pax.map(x => x.seat ? `<b>${esc(x.seat)}</b>` : '').filter(Boolean).join(' ')}</span>` : '',
    s.pnr ? `<span>PNR <b>${esc(s.pnr)}</b></span>` : '',
    s.gate && s.mode === 'air' ? `<span>Gate <b>${esc(s.gate)}</b></span>` : '',
    s.coach ? `<span>Coach <b>${esc(s.coach)}</b></span>` : '',
    s.terminal && s.mode !== 'air' ? `<span>${esc((m.fields.find(f => f[0] === 'terminal') || [])[1] || '')} <b>${esc(s.terminal)}</b></span>` : '',
  ].filter(Boolean).join('');
  return `
    <div class="tix" style="--c:${m.color}" data-act="openSeg" data-id="${s.id}">
      <div class="tix-top"><span class="mode-pill">${m.icon}</span><span class="carrier">${esc(carrierLabel(s))}</span><span>${esc(fmtDate(s.depDate))}</span></div>
      <div class="tix-route">
        <div class="pt"><div class="code ${long ? 'long' : ''}">${esc(from)}</div><div class="time">${fmtTime(s.depTime)}</div><div class="city">${esc(s.mode === 'air' ? placeCity(s, 'from') : '')}</div></div>
        <div class="mid"><div class="line"><span>${m.icon}</span></div><div class="dur">${fmtDur(t.dur)}</div></div>
        <div class="pt r"><div class="code ${long ? 'long' : ''}">${esc(to)}</div><div class="time">${s.arrTime ? fmtTime(s.arrTime) : '--:--'}${dd > 0 ? `<span class="plus">+${dd}</span>` : ''}</div><div class="city">${esc(s.mode === 'air' ? placeCity(s, 'to') : '')}</div></div>
      </div>
      ${foot ? `<div class="tix-foot">${foot}</div>` : ''}
    </div>`;
}
function tripDocs(t, ss) {
  const passes = []; for (const s of ss) for (const p of s.pax || []) if (p.fileId) passes.push({ s, p });
  let h = `<button class="btn primary block" data-act="docAdd" data-id="${t.id}">📎 Add tickets, hotel, visa, insurance…</button><p class="f-hint" style="margin:8px 4px 14px">Photos and PDFs are saved on this device and work offline.</p>`;
  if (passes.length) {
    h += `<div class="section-title">Scanned boarding passes</div><div class="docs">` + passes.map(({ s, p }) => { const pp = person(p.pid); return `<div class="doc" data-act="viewFile" data-file="${p.fileId}"><div class="thumb" data-thumb="${p.fileId}">🎫</div><div class="nm">${esc((pp?.name || 'Pass').split(' ')[0])} · ${esc(placeShort(s, 'from'))}→${esc(placeShort(s, 'to'))}</div></div>`; }).join('') + `</div>`;
  }
  const docs = t.docs || [];
  if (docs.length) h += `<div class="section-title">Documents</div><div class="docs">` + docs.map(d => `<div class="doc" data-act="viewFile" data-file="${d.fileId}" data-type="${esc(d.type)}"><div class="thumb" ${d.type.startsWith('image/') ? `data-thumb="${d.fileId}"` : ''}>${d.type === 'application/pdf' ? '📄' : '🖼️'}</div><div class="nm">${esc(d.name)}</div><button class="x" data-act="docDel" data-id="${t.id}" data-doc="${d.id}" aria-label="Delete">✕</button></div>`).join('') + `</div>`;
  else if (!passes.length) h += `<div class="empty"><div class="big">📂</div><p class="muted">Keep e-tickets, hotel bookings, visas and insurance for this journey here.</p></div>`;
  return h;
}
async function fillThumbs() { for (const el of $$('[data-thumb]')) { const u = await fileURL(el.dataset.thumb); if (u) { el.style.backgroundImage = `url("${u}")`; el.textContent = ''; } } }
function tripCheck(t) {
  const cl = t.checklist || []; const done = cl.filter(x => x.done).length;
  let h = '';
  if (!cl.length) {
    h += `<div class="card"><b>Start from a list</b><p class="small muted" style="margin:4px 0 12px">Pick one, then add or remove items.</p><div class="chips">${Object.keys(CHECK_TEMPLATES).map(k => `<button class="chip" data-act="checkTpl" data-id="${t.id}" data-v="${esc(k)}">${esc(k)}</button>`).join('')}</div></div>`;
  } else {
    h += `<div class="card"><div class="row"><b class="grow">Packing & to-do</b><span class="small muted">${done}/${cl.length} done</span></div><div class="progress"><div style="width:${cl.length ? done / cl.length * 100 : 0}%"></div></div>`;
    h += cl.map(x => `<label class="check ${x.done ? 'done' : ''}"><input type="checkbox" data-act="checkToggle" data-id="${t.id}" data-item="${x.id}" ${x.done ? 'checked' : ''}><span class="grow">${esc(x.text)}</span><button class="x" data-act="checkDel" data-id="${t.id}" data-item="${x.id}" aria-label="Remove">✕</button></label>`).join('') + `</div>`;
  }
  h += `<div class="row"><input class="inp grow" id="checkNew" placeholder="Add an item…" enterkeyhint="done"><button class="btn primary" data-act="checkAdd" data-id="${t.id}">Add</button></div>`;
  return h;
}
function tripExp(t) {
  const ex = t.expenses || []; const tot = {};
  for (const e of ex) tot[e.cur] = (tot[e.cur] || 0) + (+e.amount || 0);
  const money = (v, c) => { try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: c }).format(v); } catch (e) { return c + ' ' + v.toFixed(2); } };
  let h = '';
  if (Object.keys(tot).length) h += `<div class="kpis">${Object.entries(tot).map(([c, v]) => `<div class="kpi"><div class="v">${money(v, c)}</div><div class="l">Total in ${c}</div></div>`).join('')}</div>`;
  h += `<div class="card"><b>Add expense</b><div style="height:10px"></div>
    <label class="f"><span>What for?</span><input id="expDesc" placeholder="Taxi to airport, hotel, food…"></label>
    <div class="f2"><label class="f"><span>Amount</span><input id="expAmt" type="number" inputmode="decimal" step="0.01" placeholder="0.00"></label>
    <label class="f"><span>Currency</span><select id="expCur">${CURRENCIES.map(c => `<option ${c === (S.settings.lastCur || S.settings.currency) ? 'selected' : ''}>${c}</option>`).join('')}</select></label></div>
    <button class="btn primary block" data-act="expAdd" data-id="${t.id}">Add</button></div>`;
  if (ex.length) h += `<div class="card">${ex.slice().reverse().map(e => `<div class="exp"><span class="grow">${esc(e.desc || 'Expense')}<br><span class="small muted">${esc(fmtDate(e.date))}</span></span><span class="amt">${money(+e.amount || 0, e.cur)}</span><button class="link-btn" data-act="expDel" data-id="${t.id}" data-item="${e.id}">✕</button></div>`).join('')}</div>`;
  return h;
}

/* ---------- Ticket detail ---------- */
function scrSeg({ id }) {
  const s = seg(id); if (!s) { ui.stack.pop(); return current().name === 'trip' ? scrTrip(current()) : scrTrips(); }
  const m = MODES[s.mode]; const t = segTimes(s); const dd = dayDiff(s.depDate, s.arrDate);
  const from = placeShort(s, 'from'), to = placeShort(s, 'to'); const long = from.length > 4 || to.length > 4;
  const flds = m.fields.filter(f => s[f[0]] && f[0] !== 'carrier' && !(f[0] === 'number' && s.mode === 'air'));
  const grid = [
    ['Date', fmtDate(s.depDate)], ['Departs', fmtTime(s.depTime)], ['Arrives', s.arrTime ? fmtTime(s.arrTime) + (dd > 0 ? ` (+${dd})` : '') : '—'],
    ...(s.pnr ? [['PNR / Booking', s.pnr]] : []),
    ...(t.dur ? [['Duration', fmtDur(t.dur)]] : []),
    ...flds.map(f => [f[1], f[3] === 'time' ? fmtTime(s[f[0]]) : s[f[0]]]),
  ];
  const cd = t.dep ? countdown(t.dep) : null;
  let h = `
    <div class="big-tix" style="--c:${m.color}">
      <div class="head">
        <div class="row"><span class="grow"><b>${m.icon} ${esc(carrierLabel(s))}</b></span>${cd ? `<span class="badge" style="--c:#fff;background:rgba(255,255,255,.2)">in ${cd}</span>` : ''}</div>
        <div class="route">
          <div class="grow"><div class="code ${long ? 'long' : ''}">${esc(from)}</div><div class="small">${esc(placeCity(s, 'from'))}</div></div>
          <div class="mid">${m.icon}<small>${fmtDur(t.dur)}</small></div>
          <div class="grow" style="text-align:right"><div class="code ${long ? 'long' : ''}">${esc(to)}</div><div class="small">${esc(placeCity(s, 'to'))}</div></div>
        </div>
      </div>
      <div class="grid">${grid.map(([l, v]) => `<div>${esc(l)}<b>${esc(v)}</b></div>`).join('')}</div>
      ${(s.pax || []).map(p => { const pp = person(p.pid); if (!pp) return ''; return `<div class="pax-row">${avatar(pp)}<span class="grow"><b>${esc(pp.name)}</b>${p.seat ? `<br><span class="small muted">${esc(m.seat || 'Seat')} ${esc(p.seat)}</span>` : ''}</span>${p.fileId ? `<button class="btn sm" data-act="viewFile" data-file="${p.fileId}">🎫 Pass</button>` : ''}</div>`; }).join('')}
    </div>
    ${s.notes ? `<div class="card"><b>Notes</b><div class="muted" style="white-space:pre-wrap">${esc(s.notes)}</div></div>` : ''}
    <div class="actions">
      <button data-act="segEdit" data-id="${id}"><span>✏️</span>Edit</button>
      <button data-act="segIcs" data-id="${id}"><span>📅</span>Reminders</button>
      ${s.mode === 'air' ? `<button data-act="checkin" data-id="${id}"><span>🛫</span>Check-in</button>` : `<button data-act="segShare" data-id="${id}"><span>📤</span>Share</button>`}
      <button data-act="segDelete" data-id="${id}"><span>🗑️</span>Delete</button>
    </div>`;
  return { title: m.label + ' ticket', html: h };
}

/* ---------- Family ---------- */
function scrFamily() {
  let h = `<p class="muted" style="margin:0 4px 14px">Add everyone who travels with you. Scanned boarding passes are matched to the right person automatically.</p>`;
  if (!S.people.length) h += `<div class="empty"><div class="big">👨‍👩‍👧‍👦</div><p class="muted">No family members yet.</p></div>`;
  for (const p of S.people) {
    const n = S.trips.filter(t => tripPeople(t.id).some(q => q.id === p.id)).length;
    const exp = p.passportExp ? new Date(p.passportExp + 'T00:00') : null;
    const expTxt = exp ? (exp < new Date() ? `<span class="badge" style="--c:#E11D48">Passport expired</span>` : (exp - Date.now() < 182 * DAY ? `<span class="badge" style="--c:#F59E0B">Passport expires ${fmtDate(p.passportExp, { month: 'short', year: 'numeric' })}</span>` : `<span class="badge" style="--c:#16A34A">Passport OK till ${fmtDate(p.passportExp, { month: 'short', year: 'numeric' })}</span>`)) : '';
    h += `<div class="card person" data-act="editPerson" data-id="${p.id}">${avatar(p, 'lg')}<div class="grow"><h3>${esc(p.name)}${p.me ? ' <span class="badge">Me</span>' : ''}</h3><div class="small muted">${n} journey${n === 1 ? '' : 's'}${p.ffn ? ' · ✈️ ' + esc(p.ffn) : ''}</div>${expTxt}</div><span class="muted">›</span></div>`;
  }
  h += `<button class="btn primary block" data-act="editPerson">＋ Add family member</button>`;
  return { title: 'Family', html: h };
}
function personSheet(p) {
  const isNew = !p; p = p || { name: '', color: PERSON_COLORS[S.people.length % PERSON_COLORS.length], emoji: PERSON_EMOJI[S.people.length % PERSON_EMOJI.length], ffn: '', passportExp: '', me: !S.people.length };
  openSheet(`
    <h2>${isNew ? 'Add family member' : 'Edit ' + esc(p.name)}</h2>
    <div class="center" style="margin-bottom:12px"><span id="pvAv">${avatar({ ...p, name: p.name || '?' }, 'lg')}</span></div>
    <label class="f"><span>Name (as on passport)</span><input id="pName" value="${esc(p.name)}" placeholder="e.g. Priya Sharma" autocomplete="off"></label>
    <label class="f"><span>Picture</span></label><div class="emoji-pick" style="margin:-6px 0 14px">${PERSON_EMOJI.map(e => `<button type="button" class="${e === p.emoji ? 'on' : ''}" data-act="pEmoji" data-v="${e}">${e}</button>`).join('')}</div>
    <label class="f"><span>Colour</span></label><div class="swatches" style="margin:-6px 0 14px">${PERSON_COLORS.map(c => `<button type="button" class="swatch ${c === p.color ? 'on' : ''}" style="--c:${c}" data-act="pColor" data-v="${c}"></button>`).join('')}</div>
    <label class="f"><span>Frequent flyer / loyalty numbers</span><input id="pFfn" value="${esc(p.ffn)}" placeholder="Aeroplan 123456789, AI FF…"></label>
    <label class="f"><span>Passport expiry date</span><input id="pExp" type="date" value="${esc(p.passportExp)}"></label>
    <div class="f-hint">We'll warn you if it expires within 6 months of a trip.</div>
    <label class="set-row" style="border:0"><span class="grow"><b>This is me</b></span><span class="switch"><input type="checkbox" id="pMe" ${p.me ? 'checked' : ''}><span></span></span></label>
    <div class="sticky-save">${isNew ? '' : `<button class="btn danger" data-act="personDel" data-id="${p.id}">Delete</button>`}<button class="btn primary grow" data-act="personSave" data-id="${p.id || ''}">Save</button></div>`);
  personDraft = { color: p.color, emoji: p.emoji };
}
let personDraft = null;

/* ---------- Stats ---------- */
function scrStats() {
  const who = ui.statsWho;
  const segs = S.segs.filter(s => who === 'all' || (s.pax || []).some(p => p.pid === who));
  const now = Date.now();
  const done = segs.filter(s => { const t = segTimes(s); return t.dep != null && t.dep < now; });
  let hours = 0, km = 0; const countries = new Set(), airports = new Set(), byMode = {}, airlines = {};
  let longest = null;
  for (const s of segs) {
    const t = segTimes(s); hours += t.dur || 0; byMode[s.mode] = (byMode[s.mode] || 0) + 1;
    if (s.mode === 'air') {
      const a = AP[s.from?.code], b = AP[s.to?.code];
      if (a) { airports.add(s.from.code); countries.add(a[2]); } if (b) { airports.add(s.to.code); countries.add(b[2]); }
      if (a && b) { const d = haversine(a, b); km += d; if (!longest || d > longest.d) longest = { d, s }; }
      if (s.carrier) airlines[s.carrier] = (airlines[s.carrier] || 0) + 1;
    }
  }
  const tripIds = new Set(segs.map(s => s.tripId));
  const max = Math.max(1, ...Object.values(byMode));
  const topAir = Object.entries(airlines).sort((a, b) => b[1] - a[1])[0];
  let h = `<div class="chips" style="margin-bottom:14px"><button class="chip ${who === 'all' ? 'on' : ''}" data-act="statsWho" data-v="all">Everyone</button>${S.people.map(p => `<button class="chip ${who === p.id ? 'on' : ''}" style="--c:${p.color}" data-act="statsWho" data-v="${p.id}">${p.emoji || ''} ${esc(p.name.split(' ')[0])}</button>`).join('')}</div>`;
  if (!segs.length) return { title: 'Stats', html: h + `<div class="empty"><div class="big">📊</div><p class="muted">Your travel stats appear after you add tickets.</p></div>` };
  h += `<div class="kpis">
    <div class="kpi"><div class="v">${tripIds.size}</div><div class="l">Journeys</div></div>
    <div class="kpi"><div class="v">${segs.length}</div><div class="l">Tickets (${done.length} travelled)</div></div>
    <div class="kpi"><div class="v">${Math.round(hours / HOUR)}h</div><div class="l">Time on the move</div></div>
    <div class="kpi"><div class="v">${Math.round(km).toLocaleString()}</div><div class="l">km flown</div></div>
    <div class="kpi"><div class="v">${countries.size}</div><div class="l">Countries (by air)</div></div>
    <div class="kpi"><div class="v">${airports.size}</div><div class="l">Airports</div></div></div>`;
  h += `<div class="card"><b>By mode</b>${MODE_ORDER.filter(k => byMode[k]).map(k => `<div class="bar" style="--c:${MODES[k].color}"><span class="lbl">${MODES[k].icon} ${MODES[k].label}</span><span class="track"><div style="width:${byMode[k] / max * 100}%"></div></span><span class="n">${byMode[k]}</span></div>`).join('')}</div>`;
  if (countries.size) h += `<div class="card"><b>Countries</b><div style="font-size:30px;margin-top:6px">${[...countries].map(flag).join(' ')}</div></div>`;
  if (longest || topAir) h += `<div class="card">${longest ? `<div class="row"><span class="grow">🏆 Longest flight</span><b>${esc(longest.s.from.code)}→${esc(longest.s.to.code)} · ${Math.round(longest.d).toLocaleString()} km</b></div>` : ''}${topAir ? `<div class="row" style="margin-top:8px"><span class="grow">💙 Favourite airline</span><b>${esc(AL[topAir[0]] || topAir[0])} (${topAir[1]})</b></div>` : ''}</div>`;
  h += `<p class="small muted center">Counts include upcoming tickets.</p>`;
  return { title: 'Stats', html: h };
}

/* ---------- Settings ---------- */
function scrSettings() {
  const st = S.settings;
  const h = `
    <div class="section-title">Reminders</div>
    <div class="card">
      <p class="small muted" style="margin:0 0 6px">Tap <b>📅 Reminders</b> on any journey to add it to your phone's calendar with these alerts. They work even when the app is closed.</p>
      <label class="set-row"><span class="ic">✅</span><span class="grow">Check-in opens (24 h before flights)</span><span class="switch"><input type="checkbox" data-act="setCheckin" ${st.checkin ? 'checked' : ''}><span></span></span></label>
      <div class="set-row"><span class="ic">🚕</span><span class="grow">Time to leave</span><select data-act="setLeave">${[0, 1, 2, 3, 4, 5].map(v => `<option value="${v}" ${+st.leaveH === v ? 'selected' : ''}>${v ? v + ' h before' : 'Off'}</option>`).join('')}</select></div>
      <div class="set-row"><span class="ic">🎫</span><span class="grow">Boarding soon</span><select data-act="setBoard">${[0, 15, 30, 45, 60, 90].map(v => `<option value="${v}" ${+st.boardM === v ? 'selected' : ''}>${v ? v + ' min before' : 'Off'}</option>`).join('')}</select></div>
    </div>
    <div class="section-title">General</div>
    <div class="card">
      <div class="set-row"><span class="ic">💱</span><span class="grow">Home currency</span><select data-act="setCur">${CURRENCIES.map(c => `<option ${c === st.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="set-row"><span class="ic">🔒</span><span class="grow">PIN lock<br><span class="small muted">Stops others opening the app on this phone</span></span>${st.pin ? `<button class="btn sm" data-act="pinOff">Turn off</button>` : `<button class="btn sm primary" data-act="pinSet">Set PIN</button>`}</div>
    </div>
    <div class="section-title">Backup & move to another phone</div>
    <div class="card">
      <p class="small muted" style="margin:0 0 10px">Your data lives only on this device. Export a backup regularly, and import it on your other phone or laptop.</p>
      <div class="row"><button class="btn primary grow" data-act="backupExport">⬇️ Export backup</button><button class="btn grow" data-act="backupImport">⬆️ Import</button></div>
    </div>
    <div class="section-title">Install on your phone</div>
    <div class="card small">
      <p style="margin:0 0 8px"><b>🤖 Android (Chrome):</b> menu ⋮ → <b>Install app</b> or <b>Add to Home screen</b>.</p>
      <p style="margin:0"><b>🍎 iPhone (Safari):</b> Share button ⬆️ → <b>Add to Home Screen</b>.</p>
    </div>
    <div class="section-title">Danger zone</div>
    <div class="card"><button class="btn danger block" data-act="wipe">Delete all data on this device</button></div>
    <p class="center small muted">Travel Scanner · v1.0 · works offline</p>`;
  return { title: 'Settings', html: h };
}

/* ======================================================================
 * 8. Add / edit ticket
 * ==================================================================== */
let draft = null;
function newDraft(over = {}) {
  return { id: null, mode: 'air', from: {}, to: {}, depDate: todayStr(), depTime: '', arrDate: '', arrTime: '', tz: '', carrier: '', number: '', cls: '', terminal: '', gate: '', boardTime: '', coach: '', cabin: '', baggage: '', pnr: '', notes: '', pax: S.people.filter(p => p.me).map(p => ({ pid: p.id, seat: '' })), tripChoice: 'auto', newTripName: '', _newNames: {}, ...over };
}
function addChooser(tripId) {
  pendingTrip = tripId || null;
  openSheet(`
    <h2>Add a ticket</h2>
    <button class="big-opt" style="--c:#2F6BFF" data-act="startScan"><span class="ic">📷</span><span><b>Scan boarding pass</b><small>Point the camera at the barcode</small></span></button>
    <button class="big-opt" style="--c:#F26B1D" data-act="pickPhoto"><span class="ic">🖼️</span><span><b>Photo or screenshot</b><small>From your gallery — boarding pass, train, bus or ship ticket</small></span></button>
    <button class="big-opt" style="--c:#16A34A" data-act="manual"><span class="ic">✍️</span><span><b>Type it in</b><small>Air, train, ship, bus, car — any trip</small></span></button>
    <p class="small muted center">Tip: got a PDF boarding pass? Take a screenshot of the barcode.</p>`);
}
let pendingTrip = null;

function draftFromBCBP(b, fileId) {
  const L = b.legs[0];
  const pid = matchPerson(b.name) || ('new:' + uid());
  const d = newDraft({
    mode: 'air', from: { code: L.from }, to: { code: L.to }, carrier: L.carrier, number: L.number, depDate: julianToDate(L.julian),
    cls: CABIN[L.cabin] || (L.cabin ? 'Economy' : ''), pnr: L.pnr, pax: [{ pid, seat: L.seat, fileId: fileId || null }], _scanned: true,
  });
  if (pid.startsWith('new:')) d._newNames[pid] = b.name;
  d._extraLegs = b.legs.slice(1);
  return d;
}

function openForm(d) {
  draft = d;
  if (pendingTrip && d.tripChoice === 'auto') d.tripChoice = pendingTrip;
  if ($('#sheet').hidden) openSheet(formHTML(d)); else setSheet(formHTML(d));
}
function rerenderForm() { readForm(draft); setSheet(formHTML(draft), true); }

function suggestTrip(d) {
  if (pendingTrip && trip(pendingTrip)) return pendingTrip;
  if (d.id) { const s = seg(d.id); if (s) return s.tripId; }
  const dep = toUtc(d.depDate, d.depTime || '12:00', DEVICE_TZ); if (dep == null) return 'new';
  for (const t of S.trips) {
    const r = tripRange(t.id); if (!r) continue;
    if (dep >= r.start - 3 * DAY && dep <= r.end + 3 * DAY) return t.id;
  }
  // return journey: starts where an earlier trip ended, within 120 days
  const fromKey = d.mode === 'air' ? d.from.code : (d.from.name || '').toLowerCase();
  for (const t of S.trips) {
    const r = tripRange(t.id); if (!r) continue; const g = tripGroups(r.segs)[0]; const last = g.segs[g.segs.length - 1];
    const lastKey = last.mode === 'air' ? last.to.code : (last.to.name || '').toLowerCase();
    if (fromKey && lastKey === fromKey && dep > r.start && dep - r.end < 120 * DAY) return t.id;
  }
  return 'new';
}
function defaultTripName(d) {
  const city = d.mode === 'air' ? (AP[d.to.code]?.[1] || d.to.code) : d.to.name;
  return city ? `Trip to ${city} · ${fmtDate(d.depDate, { month: 'short', year: 'numeric' })}` : 'New journey';
}

function formHTML(d) {
  const m = MODES[d.mode];
  const sug = d.tripChoice === 'auto' ? suggestTrip(d) : d.tripChoice;
  const upTrips = S.trips.map(t => ({ t, r: tripRange(t.id) })).sort((a, b) => (b.r?.start ?? 0) - (a.r?.start ?? 0));
  const placeInput = end => d.mode === 'air'
    ? `<div class="ap-wrap"><label class="f" style="margin:0"><span>${end === 'from' ? 'From' : 'To'}</span><input class="ap-input" name="${end}" data-end="${end}" value="${esc(d[end].code || '')}" placeholder="${end === 'from' ? 'YYZ or Toronto' : 'DEL or Delhi'}" autocomplete="off" autocapitalize="characters"></label><div class="ap-name" id="apn-${end}">${esc(apLabel(d[end].code))}</div><div class="ap-list" id="apl-${end}" hidden></div></div>`
    : `<label class="f" style="margin:0"><span>${end === 'from' ? 'From' : 'To'}</span><input name="${end}" value="${esc(d[end].name || '')}" placeholder="${end === 'from' ? 'City / station / port' : 'City / station / port'}"></label>`;
  const paxIds = new Set(d.pax.map(p => p.pid));
  const allPeople = [...S.people, ...Object.entries(d._newNames).map(([id, name]) => ({ id, name, color: '#94A3B8', emoji: '🆕', _new: true }))];
  return `
    <h2>${d.id ? 'Edit ticket' : 'Ticket details'}</h2>
    ${d._scanned ? `<div class="banner">✅ <b>Boarding pass read.</b> Check the details and add the times — times and gate aren't stored in the barcode.</div>` : ''}
    ${d._msg ? `<div class="banner ${d._msgType || 'info'}">${d._msg}</div>` : ''}
    ${d._photoId && !d._ocrDone ? `<button class="btn block" style="margin-bottom:14px" data-act="ocr">✨ Read text from the photo <span class="small muted">(needs internet)</span></button>` : ''}
    <label class="f"><span>How are you travelling?</span></label>
    <div class="chips" style="margin:-6px 0 16px">${MODE_ORDER.map(k => `<button type="button" class="chip ${d.mode === k ? 'on' : ''}" style="--c:${MODES[k].color}" data-act="setMode" data-v="${k}">${MODES[k].icon} ${MODES[k].label}</button>`).join('')}</div>
    <div class="route-inputs">${placeInput('from')}<button type="button" class="swap" data-act="swap" aria-label="Swap">⇄</button>${placeInput('to')}</div>
    <div style="height:14px"></div>
    <div class="f2">
      <label class="f"><span>Departure date</span><input type="date" name="depDate" value="${esc(d.depDate)}"></label>
      <label class="f"><span>Departure time</span><input type="time" name="depTime" value="${esc(d.depTime)}"></label>
      <label class="f"><span>Arrival date</span><input type="date" name="arrDate" value="${esc(d.arrDate || d.depDate)}"></label>
      <label class="f"><span>Arrival time</span><input type="time" name="arrTime" value="${esc(d.arrTime)}"></label>
    </div>
    ${d.mode === 'air' ? `<div class="f-hint">Use local times printed on the ticket — time zones are handled automatically.</div>` :
      `<label class="f"><span>Local time zone of this trip</span><select name="tz">${[...new Set([d.tz || DEVICE_TZ, DEVICE_TZ, ...COMMON_TZ])].map(z => `<option value="${z}" ${z === (d.tz || DEVICE_TZ) ? 'selected' : ''}>${z.replace(/_/g, ' ')}</option>`).join('')}</select></label>`}
    <label class="f"><span>Who is travelling?</span></label>
    <div class="chips" style="margin:-6px 0 10px">${allPeople.map(p => `<button type="button" class="chip ${paxIds.has(p.id) ? 'on' : ''}" style="--c:${p.color}" data-act="togglePax" data-v="${p.id}">${p.emoji || ''} ${esc(p.name)}${p._new ? ' (new)' : ''}</button>`).join('')}</div>
    <div class="row" style="margin-bottom:12px"><input class="inp grow" id="newPax" placeholder="Add someone new…" autocomplete="off"><button type="button" class="btn sm" data-act="addPax">Add</button></div>
    ${m.seat ? d.pax.map(p => { const pp = allPeople.find(x => x.id === p.pid); return pp ? `<div class="pax-seat"><span class="grow">${pp.emoji || ''} ${esc(pp.name)}</span><input class="inp" name="seat:${p.pid}" value="${esc(p.seat || '')}" placeholder="${esc(m.seat)}"></div>` : ''; }).join('') : ''}
    <div style="height:6px"></div>
    <label class="f"><span>PNR / Booking reference</span><input name="pnr" value="${esc(d.pnr)}" placeholder="ABC123" autocapitalize="characters"></label>
    <div class="f2">${m.fields.map(([k, l, ph, type]) => `<label class="f"><span>${esc(l)}</span><input name="${k}" type="${type || 'text'}" value="${esc(d[k] || '')}" placeholder="${esc(ph || '')}" ${k === 'carrier' && d.mode === 'air' ? 'autocapitalize="characters" maxlength="3"' : ''}></label>`).join('')}</div>
    ${d.mode === 'air' ? `<div class="f-hint" id="alHint" style="margin-top:-10px">${d.carrier && AL[d.carrier.toUpperCase()] ? '✈️ ' + esc(AL[d.carrier.toUpperCase()]) : ''}</div>` : ''}
    <label class="f"><span>Journey</span><select name="tripChoice" data-act="tripChoice">
      <option value="new" ${sug === 'new' ? 'selected' : ''}>➕ New journey</option>
      ${upTrips.map(({ t, r }) => `<option value="${t.id}" ${sug === t.id ? 'selected' : ''}>${esc(t.name)} (${esc(fmtRange(r?.start, r?.end))})</option>`).join('')}
    </select></label>
    ${sug === 'new' ? `<label class="f"><span>Journey name</span><input name="newTripName" value="${esc(d.newTripName || '')}" placeholder="${esc(defaultTripName(d))}"></label>` : ''}
    <label class="f"><span>Notes</span><textarea name="notes" placeholder="Anything else — meal, wheelchair, pickup person…">${esc(d.notes)}</textarea></label>
    <div class="sticky-save">${d.id ? `<button class="btn danger" data-act="segDelete" data-id="${d.id}">Delete</button>` : `<button class="btn" data-act="closeSheet">Cancel</button>`}<button class="btn primary grow" data-act="saveDraft">💾 Save ticket</button></div>`;
}
function apLabel(code) { const a = code && AP[code.toUpperCase()]; return a ? `${flag(a[2])} ${a[0]}${a[1] && !a[0].includes(a[1]) ? ', ' + a[1] : ''}` : ''; }
function readForm(d) {
  const body = $('#sheetBody'); if (!body) return;
  const val = n => { const el = body.querySelector(`[name="${n}"]`); return el ? el.value.trim() : undefined; };
  for (const k of ['depDate', 'depTime', 'arrDate', 'arrTime', 'pnr', 'notes', 'carrier', 'number', 'cls', 'terminal', 'gate', 'boardTime', 'coach', 'cabin', 'baggage', 'tz', 'newTripName']) { const v = val(k); if (v !== undefined) d[k] = v; }
  const tc = val('tripChoice'); if (tc !== undefined) d.tripChoice = tc;
  for (const end of ['from', 'to']) {
    const v = val(end); if (v === undefined) continue;
    if (d.mode === 'air') { const code = v.toUpperCase(); d[end] = { code: /^[A-Z]{3}$/.test(code) ? code : resolveAirport(v) || code }; }
    else d[end] = { name: v };
  }
  if (d.mode === 'air' && d.carrier) d.carrier = d.carrier.toUpperCase();
  if (d.pnr) d.pnr = d.pnr.toUpperCase();
  for (const p of d.pax) { const v = val('seat:' + p.pid); if (v !== undefined) p.seat = v.toUpperCase(); }
}
function resolveAirport(q) { const r = searchAirports(q); return r.length ? r[0][0] : ''; }
function searchAirports(q) {
  q = q.trim(); if (q.length < 2) return [];
  const Q = q.toUpperCase(), ql = q.toLowerCase(); const out = [];
  if (AP[Q]) out.push([Q, AP[Q]]);
  for (const [c, a] of Object.entries(AP)) {
    if (c === Q) continue;
    if ((a[1] || '').toLowerCase().startsWith(ql) || a[0].toLowerCase().startsWith(ql)) out.push([c, a]);
    if (out.length >= 30) break;
  }
  if (out.length < 6) for (const [c, a] of Object.entries(AP)) { if (out.length >= 30) break; if (!out.some(o => o[0] === c) && (a[0].toLowerCase().includes(ql) || (a[1] || '').toLowerCase().includes(ql))) out.push([c, a]); }
  // prefer "International" / bigger-sounding airports
  return out.sort((x, y) => (x[0] === Q ? -1 : y[0] === Q ? 1 : 0) || (/international/i.test(y[1][0]) - /international/i.test(x[1][0]))).slice(0, 6);
}

async function saveDraft() {
  const d = draft; readForm(d);
  const fromOk = d.mode === 'air' ? /^[A-Z]{3}$/.test(d.from.code || '') : d.from.name;
  const toOk = d.mode === 'air' ? /^[A-Z]{3}$/.test(d.to.code || '') : d.to.name;
  if (!fromOk || !toOk) return toast(d.mode === 'air' ? 'Please choose the From and To airports' : 'Please fill in From and To');
  if (!d.depDate) return toast('Please add the departure date');
  if (d.arrTime && !d.arrDate) d.arrDate = d.depDate;
  // auto-fix arrival on the next day
  if (d.depTime && d.arrTime && (d.arrDate || d.depDate) === d.depDate) {
    const tmp = { ...d, arrDate: d.depDate }; const t = segTimes(tmp);
    if (t.arr != null && t.dep != null && t.arr < t.dep) { const n = new Date(d.depDate + 'T00:00'); n.setDate(n.getDate() + 1); d.arrDate = `${n.getFullYear()}-${pad2(n.getMonth() + 1)}-${pad2(n.getDate())}`; }
  }
  // create new people
  const idMap = {};
  for (const [tmp, name] of Object.entries(d._newNames)) {
    if (!d.pax.some(p => p.pid === tmp)) continue;
    const p = touch({ id: uid(), name, color: PERSON_COLORS[S.people.length % PERSON_COLORS.length], emoji: '', ffn: '', passportExp: '', me: !S.people.length });
    S.people.push(p); idMap[tmp] = p.id;
  }
  d.pax = d.pax.map(p => ({ ...p, pid: idMap[p.pid] || p.pid }));

  // trip
  let tripId = d.tripChoice === 'auto' ? suggestTrip(d) : d.tripChoice;
  if (tripId === 'new' || !trip(tripId)) {
    const t = touch({ id: uid(), name: d.newTripName || defaultTripName(d), docs: [], checklist: [], expenses: [], notes: '' });
    S.trips.push(t); tripId = t.id;
  }
  const FIELDS = ['mode', 'depDate', 'depTime', 'arrDate', 'arrTime', 'tz', 'carrier', 'number', 'cls', 'terminal', 'gate', 'boardTime', 'coach', 'cabin', 'baggage', 'pnr', 'notes'];
  let target = null, merged = false;
  if (!d.id && d.mode === 'air' && d.carrier && d.number) target = S.segs.find(s => s.mode === 'air' && s.carrier === d.carrier && s.number === d.number && s.depDate === d.depDate);
  if (target) {
    for (const p of d.pax) { const ex = target.pax.find(x => x.pid === p.pid); if (ex) Object.assign(ex, { seat: p.seat || ex.seat, fileId: p.fileId || ex.fileId }); else target.pax.push(p); }
    for (const k of FIELDS) if (!target[k] && d[k]) target[k] = d[k];
    touch(target); merged = true; tripId = target.tripId;
  } else {
    const old = d.id ? seg(d.id) : null; const oldTrip = old?.tripId;
    const s = { ...(old || {}), id: d.id || uid(), tripId, from: { ...d.from }, to: { ...d.to }, pax: d.pax.map(p => ({ ...p })) };
    for (const k of FIELDS) s[k] = d[k] || '';
    if (s.mode !== 'air') s.tz = d.tz || DEVICE_TZ; else delete s.tz;
    touch(s);
    if (old) Object.assign(old, s); else S.segs.push(s);
    if (oldTrip && oldTrip !== tripId) cleanupTrip(oldTrip);
  }
  // extra legs from a multi-leg boarding pass
  for (const L of d._extraLegs || []) {
    S.segs.push(touch({ id: uid(), tripId, mode: 'air', from: { code: L.from }, to: { code: L.to }, carrier: L.carrier, number: L.number, depDate: julianToDate(L.julian), depTime: '', arrDate: '', arrTime: '', pnr: L.pnr, cls: CABIN[L.cabin] || '', pax: d.pax.map(p => ({ pid: p.pid, seat: L.seat })), notes: '' }));
  }
  const wasEdit = !!d.id; save(); await closeSheet(); pendingTrip = null;
  toast(merged ? '👨‍👩‍👧 Added to the same flight' : wasEdit ? '✅ Ticket updated' : '✅ Ticket saved');
  const cur = current();
  if (!(cur.name === 'trip' && cur.id === tripId) && !(cur.name === 'seg' && wasEdit)) { ui.tab = 'trips'; ui.tripTab = 'plan'; go({ name: 'trip', id: tripId }); }
  else render();
}

/* ---------- Barcode scanning ---------- */
let zxingReady = null;
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('load ' + src)); document.head.appendChild(s); }); }
function loadZXing() {
  if (!zxingReady) zxingReady = loadScript('vendor/zxing-reader.js').then(() => {
    const wasm = new URL('vendor/zxing_reader.wasm', location.href).href;
    return ZXingWASM.prepareZXingModule({ overrides: { locateFile: (p, prefix) => p.endsWith('.wasm') ? wasm : prefix + p }, fireImmediately: true });
  }).catch(e => { zxingReady = null; throw e; });
  return zxingReady;
}
let nativeDetector;
async function getNative() {
  if (nativeDetector !== undefined) return nativeDetector;
  nativeDetector = null;
  try {
    if ('BarcodeDetector' in window) {
      const f = await BarcodeDetector.getSupportedFormats();
      if (f.includes('pdf417') && f.includes('aztec')) nativeDetector = new BarcodeDetector({ formats: ['pdf417', 'aztec', 'qr_code', 'data_matrix'] });
    }
  } catch (e) {}
  return nativeDetector;
}
async function decodeImage(input) { // Blob or ImageData
  const nd = await getNative();
  if (nd) { try { const src = input instanceof Blob ? await createImageBitmap(input) : input; const r = await nd.detect(src); if (r.length) return r[0].rawValue; } catch (e) {} }
  await loadZXing();
  const res = await ZXingWASM.readBarcodes(input, { formats: ['PDF417', 'Aztec', 'QRCode', 'DataMatrix'], tryHarder: true, maxNumberOfSymbols: 1 });
  const ok = res.find(r => r.isValid && r.text); return ok ? ok.text : null;
}
const scan = { stream: null, timer: null, busy: false };
async function startScan() {
  hideSheet();
  if (!navigator.mediaDevices?.getUserMedia) { toast('Camera not available — use a photo instead'); return pickPhoto(); }
  $('#scanner').hidden = false; overlayOpened();
  try {
    scan.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } }, audio: false });
    try { const tr = scan.stream.getVideoTracks()[0]; const cap = tr.getCapabilities?.() || {}; if ((cap.focusMode || []).includes('continuous')) await tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (e) {}
  } catch (e) { hideScanner(); overlaysClosedByCode(); toast('📷 Camera blocked — allow camera access, or use a photo'); return; }
  const v = $('#scanVideo'); v.srcObject = scan.stream; await v.play().catch(() => {});
  const useNative = !!(await getNative()); if (!useNative) loadZXing().catch(() => toast('Scanner failed to load'));
  const c = document.createElement('canvas'); const ctx = c.getContext('2d', { willReadFrequently: true });
  scan.t0 = Date.now(); scan.tipShown = false; scan.n = 0;
  scan.timer = setInterval(async () => {
    if (scan.busy || !v.videoWidth) return; scan.busy = true;
    try {
      let text = null;
      if (useNative) { const r = await nativeDetector.detect(v); if (r.length) text = r[0].rawValue; }
      else if (window.ZXingWASM && zxingReady) {
        await zxingReady;
        // Most frames: only the box on screen, at the camera's full sharpness (the barcode is big there).
        // Every third frame: the whole picture, in case the barcode is outside the box.
        scan.n = (scan.n || 0) + 1;
        const r = scan.n % 3 ? boxInVideo(v) : { x: 0, y: 0, w: v.videoWidth, h: v.videoHeight };
        const sc = r.w < v.videoWidth ? Math.min(2, Math.max(1, 1200 / r.w)) : Math.min(1, 1600 / r.w);   // enlarge a small box, shrink a huge frame
        c.width = Math.round(r.w * sc); c.height = Math.round(r.h * sc);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(v, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
        const res = await ZXingWASM.readBarcodes(ctx.getImageData(0, 0, c.width, c.height), { formats: ['PDF417', 'Aztec', 'QRCode', 'DataMatrix'], tryHarder: true, tryInvert: false, maxNumberOfSymbols: 1 });
        const ok = res.find(x => x.isValid && x.text); if (ok) text = ok.text;
      }
      if (!text && !scan.tipShown && Date.now() - scan.t0 > 8000) { scan.tipShown = true; toast('Not reading? Tap 📸 Take photo - a photo is sharper'); }
      if (text) {
        // save the frame as the pass photo
        c.width = v.videoWidth; c.height = v.videoHeight; ctx.drawImage(v, 0, 0);
        const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
        navigator.vibrate?.(80); stopCamera(); $('#scanner').hidden = true;
        await handleDecoded(text, blob);
      }
    } catch (e) { console.warn(e); }
    scan.busy = false;
  }, 300);
}
/* The scan box on screen, in video pixels (the video is shown with object-fit: cover), with a margin. */
function boxInVideo(v) {
  const box = $('.scan-frame').getBoundingClientRect(); const vw = innerWidth, vh = innerHeight;
  const s = Math.max(vw / v.videoWidth, vh / v.videoHeight);
  const ox = (vw - v.videoWidth * s) / 2, oy = (vh - v.videoHeight * s) / 2;
  const mx = box.width * 0.08, my = box.height * 0.25;
  let x = (box.left - mx - ox) / s, y = (box.top - my - oy) / s, w = (box.width + 2 * mx) / s, h = (box.height + 2 * my) / s;
  x = Math.max(0, x); y = Math.max(0, y); w = Math.min(v.videoWidth - x, w); h = Math.min(v.videoHeight - y, h);
  return (w > 50 && h > 50) ? { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) } : { x: 0, y: 0, w: v.videoWidth, h: v.videoHeight };
}
function stopCamera() { clearInterval(scan.timer); scan.timer = null; scan.busy = false; if (scan.stream) scan.stream.getTracks().forEach(t => t.stop()); scan.stream = null; $('#scanVideo').srcObject = null; }
function hideScanner() { stopCamera(); $('#scanner').hidden = true; }

async function handleDecoded(text, imageBlob) {
  const b = parseBCBP(text);
  let fileId = null;
  if (imageBlob) { fileId = 'f_' + uid(); await FileDB.put(fileId, imageBlob); }
  if (b) {
    const d = draftFromBCBP(b, fileId);
    if (!$('#sheet').hidden) setSheet(''); openForm(d);
  } else {
    const d = newDraft({ mode: guessMode(text), _photoId: fileId, notes: text.length < 300 ? text : '', _msg: 'A code was found but it is not an airline boarding pass. Fill in the details below — the photo is kept.', _msgType: 'warn' });
    if (fileId) d.pax = d.pax.map(p => ({ ...p, fileId }));
    Object.assign(d, extractFromText(text)); openForm(d);
  }
}
function pickPhoto() { const i = $('#photoPick'); i.value = ''; i.click(); }
async function onPhotoPicked(file) {
  if (!file) return;
  openSheet(`<div class="center" style="padding:30px 0"><div class="spinner"></div><b>Reading your ticket…</b><p class="small muted" id="readStep">Looking for a barcode</p></div>`);
  const small = await compressImage(file, 1800);
  const fileId = 'f_' + uid(); await FileDB.put(fileId, small);
  let text = null;
  try { text = await decodeImage(file); } catch (e) { console.warn(e); }
  if (!text && small !== file) { try { text = await decodeImage(small); } catch (e) {} }
  if (text) {
    const b = parseBCBP(text);
    if (b) return openForm(draftFromBCBP(b, fileId));
  }
  // No boarding-pass barcode: try reading the printed text
  const d = newDraft({ mode: text ? guessMode(text) : 'train', _photoId: fileId });
  d.pax = d.pax.map(p => ({ ...p, fileId }));
  if (text) Object.assign(d, extractFromText(text));
  if (navigator.onLine) { $('#readStep') && ($('#readStep').textContent = 'Reading the printed text (this can take ~10 s)'); await runOcr(d, small, true); }
  else { d._msg = "📴 You're offline, so the text couldn't be read. Fill in the details — the photo is saved with the ticket."; d._msgType = 'warn'; openForm(d); }
}
async function compressImage(file, max) {
  try {
    const bmp = await createImageBitmap(file); const sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (sc === 1 && file.size < 1.5e6) return file;
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85)) || file;
  } catch (e) { return file; }
}

/* ---------- OCR (printed text) for train / bus / ship tickets ---------- */
async function runOcr(d, blob, fromPicker) {
  if (!blob && d._photoId) blob = await FileDB.get(d._photoId);
  if (!blob) return;
  if (!fromPicker) { readForm(d); setSheet(`<div class="center" style="padding:30px 0"><div class="spinner"></div><b>Reading the printed text…</b><p class="small muted">This can take about 10 seconds</p></div>`); }
  try {
    if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
    const { data } = await Tesseract.recognize(blob, 'eng');
    const found = extractFromText(data.text || '');
    const keys = Object.keys(found).filter(k => found[k] && !k.startsWith('_'));
    for (const k of keys) {
      if (k === 'from' || k === 'to') { if (!d[k].name && !d[k].code) d[k] = found[k]; }
      else if (k === 'mode') { if (!d._modeSet) d.mode = found.mode; }
      else if (!d[k] || d[k] === todayStr()) d[k] = found[k];
    }
    if (found._seat && d.pax[0] && !d.pax[0].seat) d.pax[0].seat = found._seat;
    d._msg = keys.length ? `✨ Filled in <b>${keys.length}</b> field${keys.length === 1 ? '' : 's'} from the photo. Please check them and add anything missing.` : `Couldn't pick out details from the photo. Please type them in — the photo is saved with the ticket.`;
    d._msgType = keys.length ? 'info' : 'warn';
  } catch (e) {
    d._msg = 'Text reading needs internet. Fill in the details — the photo is saved with the ticket.'; d._msgType = 'warn';
  }
  d._ocrDone = true; openForm(d);
}
function guessMode(t) {
  const T = (t || '').toUpperCase();
  if (/IRCTC|RAILWAY|TRAIN|COACH|BERTH|VIA RAIL|AMTRAK|PLATFORM/.test(T)) return 'train';
  if (/CRUISE|FERRY|VESSEL|SHIP|EMBARK|DECK|CABIN/.test(T)) return 'ship';
  if (/\bBUS\b|COACH LINE|GREYHOUND|FLIXBUS|REDBUS|MEGABUS/.test(T)) return 'bus';
  if (/BOARDING PASS|FLIGHT|AIRLINE|\bGATE\b/.test(T)) return 'air';
  return 'train';
}
function cutKw(x) { return x.split(/\b(?:DEPART\w*|DEP|ARRIV\w*|ARR|DATE|CLASS|COACH|TRAIN|QUOTA|DISTANCE|BOARDING|SEAT|BERTH|PNR|FROM|TO)\b/)[0].trim(); }
function extractFromText(text) {
  const T = (text || '').toUpperCase().replace(/[|]/g, 'I'); const out = {}; let m;
  const tm = (h, mi) => `${pad2(+h)}:${mi}`;
  out.mode = guessMode(T);
  if ((m = T.match(/PNR\s*(?:NO\.?|NUMBER)?\s*[:#.\-]?\s*([A-Z0-9]{6,10})\b/))) out.pnr = m[1];
  else if ((m = T.match(/(?:BOOKING|CONFIRMATION|RESERVATION)\s*(?:REF(?:ERENCE)?|CODE|NO\.?|NUMBER|ID)?\s*[:#]?\s*([A-Z0-9]{5,12})\b/))) out.pnr = m[1];
  if ((m = T.match(/TRAIN\s*(?:NO\.?|NUMBER|#)?\s*(?:[/\-]\s*NAME)?\s*[:/\-]?\s*(\d{4,5})(?:\s*[/\-]?\s*([A-Z][A-Z ]{3,40}))?/))) out.number = (m[1] + (m[2] ? ' ' + cutKw(m[2]) : '')).trim();
  if ((m = T.match(/COACH\s*[:\-]?\s*([A-Z]{0,2}\d{1,2})\b/))) out.coach = m[1];
  if ((m = T.match(/(?:BERTH|SEAT)\s*(?:NO\.?)?\s*[:\-/]?\s*(\d{1,3}[A-K]?)\b/))) out._seat = m[1];
  if ((m = T.match(/PLATFORM\s*[:\-]?\s*(\d{1,2}[A-Z]?)\b/))) out.terminal = m[1];
  if ((m = T.match(/\bGATE\s*[:\-]?\s*([A-Z]?\d{1,3}[A-Z]?)\b/))) out.gate = m[1];
  if ((m = T.match(/\bCABIN\s*(?:NO\.?)?\s*[:\-]?\s*([A-Z]?\d{3,5})\b/))) out.cabin = m[1];
  if ((m = T.match(/\bDECK\s*[:\-]?\s*(\d{1,2})\b/))) out.gate = out.gate || m[1];
  if ((m = T.match(/BOARDING(?:\s*TIME)?\s*[:\-]?\s*(\d{1,2})[:.](\d{2})/))) out.boardTime = tm(m[1], m[2]);
  if ((m = T.match(/\b(?:CLASS)\s*[:\-]?\s*([A-Z0-9]{1,3}|SLEEPER|ECONOMY|BUSINESS|FIRST|AC CHAIR CAR)\b/))) out.cls = m[1];
  if ((m = T.match(/(?:DEPART(?:URE|S)?|DEP\.?|START)[^0-9]{0,25}?(\d{1,2})[:.](\d{2})/))) out.depTime = tm(m[1], m[2]);
  if ((m = T.match(/(?:ARRIV(?:AL|ES)?|ARR\.?)[^0-9]{0,25}?(\d{1,2})[:.](\d{2})/))) out.arrTime = tm(m[1], m[2]);
  const times = [...T.matchAll(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/g)].map(x => tm(x[1], x[2])).filter(x => x !== out.boardTime);
  if (!out.depTime && times[0]) out.depTime = times[0];
  if (!out.arrTime && times[1] && times[1] !== out.depTime) out.arrTime = times[1];
  const MON = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
  const dates = [];
  for (const x of T.matchAll(/\b(\d{1,2})[\s\-/.]*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[\s\-/.,]*(\d{4}|\d{2})?\b/g)) dates.push([x[3] ? (x[3].length === 2 ? 2000 + +x[3] : +x[3]) : new Date().getFullYear(), MON[x[2]], +x[1]]);
  for (const x of T.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) dates.push([+x[1], +x[2], +x[3]]);
  for (const x of T.matchAll(/\b(\d{1,2})[\-/.](\d{1,2})[\-/.](\d{4})\b/g)) dates.push([+x[3], +x[2], +x[1]]);
  const ok = dates.filter(([y, mo, d]) => mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y > 2000);
  if (ok[0]) out.depDate = `${ok[0][0]}-${pad2(ok[0][1])}-${pad2(ok[0][2])}`;
  if (ok[1] && out.arrTime) { const a = `${ok[1][0]}-${pad2(ok[1][1])}-${pad2(ok[1][2])}`; if (a >= out.depDate) out.arrDate = a; }
  // "FROM X TO Y" style stations
  if ((m = T.match(/FROM\s*[:\-]?\s*([A-Z][A-Z .()]{2,30}?)\s+(?:TO)\s*[:\-]?\s*([A-Z][A-Z .()]{2,30})/))) {
    const cap = s => s.trim().toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
    out.from = { name: cap(cutKw(m[1])) }; out.to = { name: cap(cutKw(m[2].split(/\s{2,}|\n/)[0])) };
  }
  if (out.mode === 'air') { delete out.from; delete out.to; }
  return out;
}

/* ======================================================================
 * 9. Calendar reminders (.ics) & sharing
 * ==================================================================== */
const icsDate = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsEsc = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function icsFold(line) { const out = []; while (line.length > 74) { out.push(line.slice(0, 74)); line = ' ' + line.slice(74); } out.push(line); return out.join('\r\n'); }
function segVevent(s) {
  const t = segTimes(s); if (t.dep == null) return '';
  const m = MODES[s.mode]; const st = S.settings;
  const who = (s.pax || []).map(p => { const pp = person(p.pid); return pp ? pp.name + (p.seat ? ' (' + p.seat + ')' : '') : ''; }).filter(Boolean).join(', ');
  const desc = [carrierLabel(s), s.pnr && 'PNR: ' + s.pnr, who && 'Travellers: ' + who, s.terminal && 'Terminal/Platform: ' + s.terminal, s.gate && 'Gate/Deck: ' + s.gate, s.boardTime && 'Boarding: ' + fmtTime(s.boardTime), s.notes].filter(Boolean).join('\n');
  const loc = s.mode === 'air' ? (AP[s.from.code]?.[0] || s.from.code) : s.from.name;
  const L = ['BEGIN:VEVENT', `UID:${s.id}@travelscanner`, `DTSTAMP:${icsDate(Date.now())}`];
  if (s.depTime) {
    L.push(`DTSTART:${icsDate(t.dep)}`, `DTEND:${icsDate(t.arr || t.dep + HOUR)}`);
    const al = (min, txt) => L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(txt)}`, `TRIGGER:-PT${min}M`, 'END:VALARM');
    if (s.mode === 'air' && st.checkin) al(24 * 60, `Check-in is open: ${shortTitle(s)}`);
    if (+st.leaveH) al(+st.leaveH * 60, `Time to leave for ${s.mode === 'air' ? 'the airport' : 'your ' + m.label.toLowerCase()}: ${shortTitle(s)}`);
    if (+st.boardM) al(+st.boardM, `Boarding soon: ${shortTitle(s)}${s.gate ? ' · Gate ' + s.gate : ''}`);
  } else {
    const d = s.depDate.replace(/-/g, ''); L.push(`DTSTART;VALUE=DATE:${d}`);
    L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc('Travel day: ' + shortTitle(s))}`, 'TRIGGER:-PT12H', 'END:VALARM');
  }
  L.push(`SUMMARY:${icsEsc(shortTitle(s))}`, `LOCATION:${icsEsc(loc)}`, `DESCRIPTION:${icsEsc(desc)}`, 'END:VEVENT');
  return L.map(icsFold).join('\r\n');
}
function exportIcs(segs, name) {
  const ev = segs.map(segVevent).filter(Boolean);
  if (!ev.length) return toast('Add a departure date first');
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Travel Scanner//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...ev, 'END:VCALENDAR'].join('\r\n');
  const file = new File([ics], name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') + '.ics', { type: 'text/calendar' });
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) { location.href = URL.createObjectURL(file); }
  else if (/Android/i.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) navigator.share({ files: [file], title: name }).catch(() => downloadBlob(file.name, file));
  else downloadBlob(file.name, file);
  toast('📅 Open the file to add reminders to your calendar');
}
function tripText(tid) {
  const t = trip(tid); const ss = tripSegs(tid);
  return `🧳 ${t.name}\n\n` + ss.map(s => {
    const who = (s.pax || []).map(p => person(p.pid)?.name.split(' ')[0]).filter(Boolean).join(', ');
    return `${MODES[s.mode].icon} ${fmtDate(s.depDate)} · ${carrierLabel(s)}\n   ${placeShort(s, 'from')} ${fmtTime(s.depTime)} → ${placeShort(s, 'to')} ${s.arrTime ? fmtTime(s.arrTime) : ''}${who ? '\n   👤 ' + who : ''}`;
  }).join('\n\n') + '\n\nShared from Travel Scanner';
}
async function shareText(title, text) {
  if (navigator.share) { try { await navigator.share({ title, text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(text); toast('📋 Copied — paste it in WhatsApp or a message'); } catch (e) { toast('Sharing is not available here'); }
}

/* ======================================================================
 * 10. PIN lock
 * ==================================================================== */
async function sha(s) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
const lock = { mode: 'unlock', entry: '', first: '' };
function showLock(mode) {
  lock.mode = mode; lock.entry = ''; lock.first = '';
  $('#lockMsg').textContent = mode === 'unlock' ? 'Enter your PIN' : 'Choose a 4-digit PIN';
  $('#lockCancel').hidden = mode === 'unlock';
  $('#keypad').innerHTML = [1, 2, 3, 4, 5, 6, 7, 8, 9, '', 0, '⌫'].map(k => `<button class="${k === '' ? 'blank' : ''}" data-act="key" data-v="${k}">${k}</button>`).join('');
  drawDots(); $('#lock').hidden = false;
}
function drawDots() { $('#pinDots').innerHTML = [0, 1, 2, 3].map(i => `<i class="${i < lock.entry.length ? 'f' : ''}"></i>`).join(''); }
async function pinKey(k) {
  if (k === '⌫') lock.entry = lock.entry.slice(0, -1); else if (lock.entry.length < 4) lock.entry += k;
  drawDots(); if (lock.entry.length < 4) return;
  const e = lock.entry; lock.entry = '';
  if (lock.mode === 'unlock') {
    if (await sha(S.settings.pin.salt + e) === S.settings.pin.hash) { $('#lock').hidden = true; hiddenAt = 0; }
    else { shake(); $('#lockMsg').textContent = 'Wrong PIN, try again'; }
  } else if (!lock.first) { lock.first = e; $('#lockMsg').textContent = 'Enter it again to confirm'; drawDots(); }
  else if (lock.first === e) { const salt = uid(); S.settings.pin = { salt, hash: await sha(salt + e) }; save(); $('#lock').hidden = true; toast('🔒 PIN lock is on'); render(); }
  else { lock.first = ''; shake(); $('#lockMsg').textContent = "Didn't match — choose a PIN again"; }
  setTimeout(drawDots, 350);
}
function shake() { const d = $('#pinDots'); d.classList.remove('shake'); void d.offsetWidth; d.classList.add('shake'); }
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (S.settings.pin && hiddenAt && Date.now() - hiddenAt > 60e3 && $('#lock').hidden) { if (!$('#scanner').hidden) { hideScanner(); overlaysClosedByCode(); } showLock('unlock'); }
});

/* ======================================================================
 * 11. Backup / restore
 * ==================================================================== */
const b64 = { enc(buf) { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); }, dec(str) { const s = atob(str); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; } };
async function aesKey(pw, salt) { const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']); return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); }
function backupSheet() {
  openSheet(`<h2>Export backup</h2>
    <p class="muted small">Creates one file with all journeys, family members, documents and boarding pass photos. Save it to Google Drive, iCloud or email it to yourself.</p>
    <label class="f"><span>Password (recommended)</span><input id="bkPw" type="password" placeholder="Protects passport and booking details" autocomplete="new-password"></label>
    <div class="f-hint">You will need this password to import. It can't be recovered.</div>
    <button class="btn primary block" data-act="backupGo">⬇️ Create backup file</button>`);
}
async function backupGo() {
  const pw = $('#bkPw').value; setSheet(`<div class="center" style="padding:30px"><div class="spinner"></div><b>Packing your backup…</b></div>`);
  try {
    const files = [];
    for (const id of await FileDB.keys()) { const b = await FileDB.get(id); if (b) files.push({ id, type: b.type, data: b64.enc(await b.arrayBuffer()) }); }
    const payload = JSON.stringify({ state: S, files });
    let out;
    if (pw) {
      const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(pw, salt), new TextEncoder().encode(payload));
      out = { app: 'travel-scanner', v: 1, enc: true, salt: b64.enc(salt), iv: b64.enc(iv), data: b64.enc(ct) };
    } else out = { app: 'travel-scanner', v: 1, enc: false, data: JSON.parse(payload) };
    const name = `travel-scanner-backup-${todayStr()}.tsbak`;
    const file = new File([JSON.stringify(out)], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) { try { await navigator.share({ files: [file], title: 'Travel Scanner backup' }); } catch (e) { if (e.name !== 'AbortError') downloadBlob(name, file); } }
    else downloadBlob(name, file);
    S.settings.lastBackup = Date.now(); save(); closeSheet(); toast('✅ Backup created');
  } catch (e) { console.error(e); setSheet(`<h2>Backup failed</h2><p class="muted">${esc(e.message)}</p>`); }
}
let importRaw = null;
async function onBackupPicked(file) {
  if (!file) return;
  try { importRaw = JSON.parse(await file.text()); if (importRaw.app !== 'travel-scanner') throw new Error(); }
  catch (e) { return toast('That is not a Travel Scanner backup file'); }
  if (importRaw.enc) openSheet(`<h2>Import backup</h2><label class="f"><span>Backup password</span><input id="imPw" type="password" autocomplete="current-password"></label><button class="btn primary block" data-act="importGo">⬆️ Import</button>`);
  else { openSheet(`<div class="center" style="padding:30px"><div class="spinner"></div></div>`); importGo(); }
}
async function importGo() {
  let data;
  try {
    if (importRaw.enc) {
      const pw = $('#imPw').value;
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.dec(importRaw.iv) }, await aesKey(pw, b64.dec(importRaw.salt)), b64.dec(importRaw.data));
      data = JSON.parse(new TextDecoder().decode(pt));
    } else data = importRaw.data;
  } catch (e) { return toast('❌ Wrong password'); }
  setSheet(`<div class="center" style="padding:30px"><div class="spinner"></div><b>Importing…</b></div>`);
  const inc = data.state || {}; let added = 0;
  const merge = (key) => {
    for (const it of inc[key] || []) {
      const i = S[key].findIndex(x => x.id === it.id);
      if (i < 0) { S[key].push(it); added++; } else if ((it.u || 0) > (S[key][i].u || 0)) S[key][i] = it;
    }
  };
  merge('people'); merge('trips'); merge('segs');
  const have = new Set(await FileDB.keys());
  for (const f of data.files || []) if (!have.has(f.id)) await FileDB.put(f.id, new Blob([b64.dec(f.data)], { type: f.type }));
  save(); importRaw = null; closeSheet(); render(); toast(`✅ Imported — ${added} new item${added === 1 ? '' : 's'}`);
}

/* ======================================================================
 * 12. Actions (one click handler for the whole app)
 * ==================================================================== */
const A = {
  back: () => history.back(),
  tab: el => { ui.tab = el.dataset.tab; ui.stack = []; render(); window.scrollTo(0, 0); },
  homeTab: el => { ui.homeTab = el.dataset.v; render(); },
  tripTab: el => { ui.tripTab = el.dataset.v; render(); },
  statsWho: el => { ui.statsWho = el.dataset.v; render(); },
  openTrip: el => { ui.tripTab = 'plan'; go({ name: 'trip', id: el.dataset.id }); },
  openSeg: el => go({ name: 'seg', id: el.dataset.id }),
  add: el => { const cur = current(); addChooser(el.dataset.trip || (cur.name === 'trip' ? cur.id : null)); },
  closeSheet: () => closeSheet(),
  startScan: () => startScan(),
  scanCancel: () => { hideScanner(); overlaysClosedByCode(); },
  scanToPhoto: () => { hideScanner(); pickPhoto(); },
  scanTakePhoto: () => { const i = $('#photoCapture'); i.value = ''; i.click(); },
  pickPhoto: () => pickPhoto(),
  manual: () => openForm(newDraft()),
  ocr: () => runOcr(draft),
  setMode: el => {
    readForm(draft); const was = draft.mode; draft.mode = el.dataset.v; draft._modeSet = true;
    if ((was === 'air') !== (draft.mode === 'air')) {
      for (const end of ['from', 'to']) draft[end] = was === 'air' ? { name: draft[end].code ? (AP[draft[end].code]?.[1] || draft[end].code) : '' } : { code: resolveAirport(draft[end].name || '') };
    }
    setSheet(formHTML(draft), true);
  },
  swap: () => { readForm(draft); [draft.from, draft.to] = [draft.to, draft.from]; setSheet(formHTML(draft), true); },
  togglePax: el => {
    readForm(draft); const id = el.dataset.v; const i = draft.pax.findIndex(p => p.pid === id);
    if (i >= 0) draft.pax.splice(i, 1); else draft.pax.push({ pid: id, seat: '', fileId: null });
    setSheet(formHTML(draft), true);
  },
  addPax: () => {
    const name = $('#newPax').value.trim(); if (!name) return;
    readForm(draft); const id = matchPerson(name) || ('new:' + uid());
    if (id.startsWith('new:')) draft._newNames[id] = name;
    if (!draft.pax.some(p => p.pid === id)) draft.pax.push({ pid: id, seat: '' });
    setSheet(formHTML(draft), true);
  },
  saveDraft: () => saveDraft(),
  segEdit: el => { const s = seg(el.dataset.id); pendingTrip = null; openForm({ ...newDraft(), ...JSON.parse(JSON.stringify(s)), tripChoice: s.tripId, _newNames: {} }); },
  segDelete: async el => {
    const s = seg(el.dataset.id); if (!s || !(await ask('Delete this ticket?', 'Its boarding pass photos are deleted too.'))) return;
    for (const p of s.pax || []) if (p.fileId) FileDB.del(p.fileId);
    S.segs = S.segs.filter(x => x.id !== s.id); cleanupTrip(s.tripId); save();
    if (!$('#sheet').hidden) await closeSheet();
    toast('🗑️ Ticket deleted');
    if (current().name === 'seg') history.back(); else render();
  },
  segIcs: el => { const s = seg(el.dataset.id); exportIcs([s], shortTitle(s).replace(/^\S+\s/, '')); },
  segShare: el => { const s = seg(el.dataset.id); shareText('Ticket', `${MODES[s.mode].icon} ${fmtDate(s.depDate)} · ${carrierLabel(s)}\n${placeShort(s, 'from')} ${fmtTime(s.depTime)} → ${placeShort(s, 'to')} ${s.arrTime ? fmtTime(s.arrTime) : ''}${s.pnr ? '\nPNR ' + s.pnr : ''}`); },
  checkin: el => { const s = seg(el.dataset.id); window.open('https://www.google.com/search?q=' + encodeURIComponent((AL[s.carrier] || s.carrier) + ' online check-in'), '_blank'); },
  tripIcs: el => exportIcs(tripSegs(el.dataset.id), trip(el.dataset.id).name),
  tripShare: el => shareText(trip(el.dataset.id).name, tripText(el.dataset.id)),
  tripRename: async el => { const t = trip(el.dataset.id); const n = await dialog({ title: 'Journey name', input: t.name, ok: 'Save' }); if (n && n.trim()) { t.name = n.trim(); touch(t); save(); render(); } },
  tripDelete: async el => {
    const t = trip(el.dataset.id); if (!(await ask(`Delete “${t.name}”?`, 'All its tickets, documents, checklist and expenses will be deleted.'))) return;
    for (const s of S.segs.filter(s => s.tripId === t.id)) for (const p of s.pax || []) FileDB.del(p.fileId);
    for (const d of t.docs || []) FileDB.del(d.fileId);
    S.segs = S.segs.filter(s => s.tripId !== t.id); S.trips = S.trips.filter(x => x.id !== t.id); save(); toast('🗑️ Journey deleted'); history.back();
  },
  docAdd: el => { docTarget = el.dataset.id; const i = $('#docPick'); i.value = ''; i.click(); },
  docDel: async (el, ev) => { ev.stopPropagation(); const t = trip(el.dataset.id); const d = t.docs.find(x => x.id === el.dataset.doc); if (!(await ask(`Delete “${d.name}”?`))) return; FileDB.del(d.fileId); t.docs = t.docs.filter(x => x !== d); touch(t); save(); render(); },
  viewFile: async el => {
    const id = el.dataset.file; const b = await FileDB.get(id); if (!b) return toast('File not found');
    const u = await fileURL(id);
    if (b.type === 'application/pdf') { const w = window.open(u, '_blank'); if (!w) downloadBlob('document.pdf', b); return; }
    openSheet(`<img class="viewer" src="${u}" alt="Ticket"><p class="small muted center">Tip: turn up screen brightness when showing a barcode at the gate.</p><div class="row"><button class="btn grow" data-act="closeSheet">Close</button><button class="btn primary grow" data-act="dlFile" data-file="${id}">⬇️ Save</button></div>`);
  },
  dlFile: async el => { const b = await FileDB.get(el.dataset.file); downloadBlob('ticket.' + (b.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg'), b); },
  checkTpl: el => { const t = trip(el.dataset.id); t.checklist = CHECK_TEMPLATES[el.dataset.v].map(text => ({ id: uid(), text, done: false })); touch(t); save(); render(); },
  checkAdd: el => { const v = $('#checkNew').value.trim(); if (!v) return; const t = trip(el.dataset.id); (t.checklist = t.checklist || []).push({ id: uid(), text: v, done: false }); touch(t); save(); render(); $('#checkNew')?.focus(); },
  checkToggle: el => { const t = trip(el.dataset.id); const x = t.checklist.find(i => i.id === el.dataset.item); x.done = el.checked; touch(t); save(); render(); },
  checkDel: (el, ev) => { ev.preventDefault(); const t = trip(el.dataset.id); t.checklist = t.checklist.filter(i => i.id !== el.dataset.item); touch(t); save(); render(); },
  expAdd: el => {
    const amt = parseFloat($('#expAmt').value); if (!(amt > 0)) return toast('Enter an amount');
    const t = trip(el.dataset.id); const cur = $('#expCur').value; S.settings.lastCur = cur;
    (t.expenses = t.expenses || []).push({ id: uid(), desc: $('#expDesc').value.trim(), amount: amt, cur, date: todayStr() }); touch(t); save(); render(); toast('💰 Added');
  },
  expDel: el => { const t = trip(el.dataset.id); t.expenses = t.expenses.filter(i => i.id !== el.dataset.item); touch(t); save(); render(); },
  editPerson: el => personSheet(el.dataset.id ? person(el.dataset.id) : null),
  pEmoji: el => { personDraft.emoji = personDraft.emoji === el.dataset.v ? '' : el.dataset.v; $$('.emoji-pick button').forEach(b => b.classList.toggle('on', b.dataset.v === personDraft.emoji)); updAv(); },
  pColor: el => { personDraft.color = el.dataset.v; $$('.swatch').forEach(b => b.classList.toggle('on', b.dataset.v === personDraft.color)); updAv(); },
  personSave: el => {
    const name = $('#pName').value.trim(); if (!name) return toast('Please enter a name');
    let p = el.dataset.id ? person(el.dataset.id) : null;
    if (!p) { p = { id: uid() }; S.people.push(p); }
    Object.assign(p, { name, emoji: personDraft.emoji, color: personDraft.color, ffn: $('#pFfn').value.trim(), passportExp: $('#pExp').value, me: $('#pMe').checked });
    if (p.me) S.people.forEach(q => { if (q !== p) q.me = false; });
    touch(p); save(); closeSheet(); render(); toast('✅ Saved');
  },
  personDel: async el => {
    const p = person(el.dataset.id); if (!(await ask(`Remove ${p.name}?`, 'Their tickets stay, without their name.', 'Remove'))) return;
    S.people = S.people.filter(x => x !== p); for (const s of S.segs) s.pax = (s.pax || []).filter(x => x.pid !== p.id);
    save(); closeSheet(); render();
  },
  setCheckin: el => { S.settings.checkin = el.checked; save(); },
  setLeave: el => { S.settings.leaveH = +el.value; save(); },
  setBoard: el => { S.settings.boardM = +el.value; save(); },
  setCur: el => { S.settings.currency = el.value; save(); },
  pinSet: () => showLock('set'),
  pinOff: async () => { if (await ask('Turn off the PIN lock?', '', 'Turn off')) { S.settings.pin = null; save(); render(); } },
  key: el => pinKey(el.dataset.v),
  lockCancel: () => { $('#lock').hidden = true; },
  backupExport: () => backupSheet(),
  backupGo: () => backupGo(),
  backupImport: () => { const i = $('#backupPick'); i.value = ''; i.click(); },
  importGo: () => importGo(),
  wipe: async () => {
    if (!(await ask('Delete ALL data?', 'All trips, family members and documents on this device. This cannot be undone.'))) return;
    if (!(await ask('Are you sure?', 'Export a backup first if you might need it.', 'Yes, delete everything'))) return;
    for (const k of await FileDB.keys()) await FileDB.del(k);
    S = blankState(); save(); ui.stack = []; ui.tab = 'trips'; render(); toast('All data deleted');
  },
};
let docTarget = null;
function updAv() { const n = $('#pName')?.value || '?'; $('#pvAv').innerHTML = avatar({ name: n, ...personDraft }, 'lg'); }

const CHANGE_ACTS = new Set(['checkToggle', 'setCheckin', 'setLeave', 'setBoard', 'setCur', 'tripChoice']);
document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act; if (CHANGE_ACTS.has(act)) return;
  if (A[act]) { if (el.tagName === 'BUTTON') ev.preventDefault(); A[act](el, ev); }
});
document.addEventListener('change', ev => {
  const el = ev.target;
  if (el.dataset?.act === 'tripChoice') { rerenderForm(); return; }
  if (el.dataset?.act && CHANGE_ACTS.has(el.dataset.act) && A[el.dataset.act]) A[el.dataset.act](el, ev);
  if (el.name === 'depDate' && draft) { const a = $('[name="arrDate"]'); if (a && (!a.value || a.value < el.value)) a.value = el.value; }
});
document.addEventListener('input', ev => {
  const el = ev.target;
  if (el.classList.contains('ap-input')) apSuggest(el);
  if (el.id === 'pName') updAv();
  if (el.name === 'carrier' && draft?.mode === 'air') { const n = AL[el.value.toUpperCase()]; const h = $('#alHint'); if (h) h.textContent = n ? '✈️ ' + n : ''; }
});
document.addEventListener('keydown', ev => {
  if (ev.key === 'Enter' && ev.target.id === 'checkNew') $('[data-act="checkAdd"]')?.click();
  if (ev.key === 'Enter' && ev.target.id === 'newPax') { ev.preventDefault(); A.addPax(); }
  if (ev.key === 'Enter' && ev.target.id === 'imPw') importGo();
});
function apSuggest(el) {
  const end = el.dataset.end; const list = $('#apl-' + end); const res = searchAirports(el.value);
  $('#apn-' + end).textContent = apLabel(el.value);
  if (!res.length || (res.length === 1 && res[0][0] === el.value.toUpperCase())) { list.hidden = true; return; }
  list.innerHTML = res.map(([c, a]) => `<button type="button" data-ap="${c}" data-end="${end}"><b>${c}</b>${flag(a[2])} ${esc(a[1] || '')} · <span class="muted">${esc(a[0])}</span></button>`).join('');
  list.hidden = false;
}
document.addEventListener('pointerdown', ev => {
  const b = ev.target.closest('[data-ap]');
  if (b) { ev.preventDefault(); const end = b.dataset.end; const inp = $(`.ap-input[data-end="${end}"]`); inp.value = b.dataset.ap; $('#apl-' + end).hidden = true; $('#apn-' + end).textContent = apLabel(b.dataset.ap); if (draft) { draft[end] = { code: b.dataset.ap }; } const nx = end === 'from' ? $('.ap-input[data-end="to"]') : $('[name="depDate"]'); if (nx && !nx.value) nx.focus(); return; }
  if (!ev.target.closest('.ap-wrap')) $$('.ap-list').forEach(l => l.hidden = true);
});

$('#photoPick').addEventListener('change', e => onPhotoPicked(e.target.files[0]));
$('#photoCapture').addEventListener('change', e => { const f = e.target.files[0]; if (!f) return; hideScanner(); onPhotoPicked(f); });
$('#backupPick').addEventListener('change', e => onBackupPicked(e.target.files[0]));
$('#docPick').addEventListener('change', async e => {
  const t = trip(docTarget); if (!t) return; const files = [...e.target.files]; if (!files.length) return;
  toast('Saving…');
  for (const f of files) {
    const blob = f.type.startsWith('image/') ? await compressImage(f, 2200) : f;
    const fileId = 'f_' + uid(); await FileDB.put(fileId, blob);
    (t.docs = t.docs || []).push({ id: uid(), name: f.name.replace(/\.[^.]+$/, '') || 'Document', type: blob.type || f.type, fileId });
  }
  touch(t); save(); render(); toast(`📎 ${files.length} file${files.length === 1 ? '' : 's'} added`);
});

/* ======================================================================
 * 13. Start
 * ==================================================================== */
(async function init() {
  render();
  if (S.settings.pin) showLock('unlock');
  await dataReady; render();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.storage?.persist?.().catch(() => {});
  setInterval(() => { if ($('#sheet').hidden && $('#scanner').hidden && ['trips', 'trip'].includes(current().name)) render(); }, 60e3);
})();
// test hook
window.__ts = { parseBCBP, extractFromText, segTimes, tripGroups, S: () => S, julianToDate };
