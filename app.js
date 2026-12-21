'use strict';
{
/* =========================================================
   Sightline: a camera that finds the photo hiding in a scene
   ========================================================= */

const $ = s => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const nextFrame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
const clone = o => JSON.parse(JSON.stringify(o));
const store = {
  get(k, d) { try { const v = localStorage.getItem('sl.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('sl.' + k, JSON.stringify(v)); } catch {} }
};
function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
function ctx2d(c, read) { return c.getContext('2d', read ? { willReadFrequently: true } : undefined); }
function freeCanvas(c) { if (c) { c.width = 1; c.height = 1; } }
function iou(a, b) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const i = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return i / (a.w * a.h + b.w * b.h - i);
}
function fmtZoom(z) { return (z < 1 ? z.toFixed(1).replace(/^0/, '') : (Math.round(z * 10) / 10).toString()) + '×'; }

const video = $('#video'), vf = $('#vf'), box = $('#box'), handle = $('#handle');
const cross = $('#cross'), hintEl = $('#hint'), scanBtn = $('#scanBtn'), shutter = $('#shutter');

const RATIOS = [{ l: '3:4', r: 3 / 4 }, { l: '1:1', r: 1 }, { l: '9:16', r: 9 / 16 }];
const TIMERS = [0, 3, 10];

const S = {
  screen: 'start',
  stream: null, lens: 'wide', wideId: null, ultraId: null, lensChecked: false,
  vw: 0, vh: 0, vfW: 0, vfH: 0,
  ratioIdx: clamp(store.get('ratio', 0), 0, 2), grid: store.get('grid', true), timerIdx: clamp(store.get('timer', 0), 0, 2),
  zoom: 1, view: null, anim: null, follow: false,
  sug: null, target: null, aligned: false, trk: null, frameNo: 0,
  busy: false, lastHint: '',
  tgt: null,
  tips: store.get('tips', false), looking: null, find: null, figTip: '', figTipTo: 0,
  live: { on: store.get('tips', false), kinds: { shot: true, detail: true, solo: true, couple: true }, cands: [], last: 0, nextId: 1 }
};
const ratio = () => RATIOS[S.ratioIdx].r;

function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === id));
  S.screen = id;
  if (id === 'cam') requestAnimationFrame(layout);
}
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => t.hidden = true, ms);
}
function busy(msg) { $('#busy').hidden = !msg; if (msg) $('#busyMsg').textContent = msg; }
function setHint(text, cls = '') {
  const key = cls + '|' + text;
  if (key === S.lastHint) return;
  S.lastHint = key; hintEl.innerHTML = text; hintEl.className = cls;
}
const DEFAULT_HINT = 'Tap <span class="spark">✦</span> to find a shot in this scene';

/* ---------------- sheet (in-page dialogs) ---------------- */
function sheet(html, bind) {
  const s = $('#sheet'), c = $('#sheetCard');
  c.innerHTML = html; s.hidden = false;
  const close = () => { s.hidden = true; c.innerHTML = ''; };
  s.onclick = e => { if (e.target === s) close(); };
  bind && bind(c, close);
  return close;
}
function confirmSheet(title, body, okLabel) {
  return new Promise(res => {
    sheet(`<h3>${title}</h3><p>${body}</p><button class="btn danger" data-ok>${okLabel}</button><button class="btn ghost" data-no>Cancel</button>`, (c, close) => {
      c.querySelector('[data-ok]').onclick = () => { close(); res(true); };
      c.querySelector('[data-no]').onclick = () => { close(); res(false); };
      $('#sheet').onclick = e => { if (e.target.id === 'sheet') { close(); res(false); } };
    });
  });
}

/* =========================================================
   Camera
   ========================================================= */
async function startCamera(lens = 'wide') { stall.starting++; try { await startCamera2(lens); } finally { stall.starting--; } }
async function startCamera2(lens) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('nocam');
  stopCamera();
  const base = { width: { ideal: 4032 }, height: { ideal: 3024 }, frameRate: { ideal: 30 } };
  let c = { ...base, facingMode: { ideal: 'environment' } };
  if (lens === 'ultra' && S.ultraId) c = { ...base, deviceId: { exact: S.ultraId } };
  else if (lens === 'wide' && S.wideId) c = { ...base, deviceId: { exact: S.wideId } };
  else if (lens === 'tele' && S.teleId) c = { ...base, deviceId: { exact: S.teleId } };
  else if (lens === 'front') c = { ...base, width: { ideal: 1920 }, height: { ideal: 1440 }, facingMode: { ideal: 'user' } };
  const stream = await navigator.mediaDevices.getUserMedia({ video: c, audio: false });
  S.stream = stream; S.lens = lens;
  video.srcObject = stream;
  applyExposure();
  try { await video.play(); } catch {}
  for (let i = 0; i < 80 && !video.videoWidth; i++) await sleep(50);
  if (!S.lensChecked) await findLenses();
  onDims();
}
function stopCamera() {
  if (S.stream) S.stream.getTracks().forEach(t => t.stop());
  S.stream = null;
}
async function findLenses() {
  S.lensChecked = true;
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
    const tele = devs.find(d => /tele/i.test(d.label) && !/front/i.test(d.label));
    if (tele) S.teleId = tele.deviceId;
    const ultra = devs.find(d => /ultra/i.test(d.label) && !/front/i.test(d.label));
    if (!ultra) return;
    const curId = S.stream?.getVideoTracks()[0]?.getSettings?.().deviceId;
    const wide = devs.find(d => /^back camera$/i.test(d.label)) ||
      devs.find(d => /back|rear|environment/i.test(d.label) && !/ultra|tele|dual|triple/i.test(d.label));
    S.ultraId = ultra.deviceId;
    S.wideId = wide ? wide.deviceId : curId;
  } catch {}
}
function onDims() {
  if (!video.videoWidth) return;
  S.vw = video.videoWidth; S.vh = video.videoHeight;
  video.style.width = S.vw + 'px'; video.style.height = S.vh + 'px';
  cancelSug(true); resetTracker();
  S.zoom = clamp(S.zoom, 1, 10);
  S.view = centered(S.zoom);
  layout();
  buildZoomBar();
}
video.addEventListener('resize', () => { if (video.videoWidth && (video.videoWidth !== S.vw || video.videoHeight !== S.vh)) onDims(); });
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !S.stream) return;
  const t = S.stream.getVideoTracks()[0];
  if (!t || t.readyState === 'ended') { try { await startCamera(S.lens); } catch {} }
  else video.play().catch(() => {});
});

/* ---------- an iPhone can pause the camera (a call, another app, too little memory). The picture then goes black without any error, so keep an eye on it:
   hide the tips, take no black photos, and start the camera again */
const stall = { on: false, since: 0, tries: 0, tried: 0, t: -1, tAt: 0, starting: 0 }, stallCv = mkCanvas(24, 32);
function noPicture(now = performance.now()) {
  const k = S.stream && S.stream.getVideoTracks()[0];
  if (!k || k.readyState === 'ended') return 'ended';
  if (k.muted) return 'muted';
  if (video.paused) return 'paused';
  if (video.currentTime !== stall.t) { stall.t = video.currentTime; stall.tAt = now; } else if (now - stall.tAt > 3000) return 'frozen';
  const x = ctx2d(stallCv, true); x.drawImage(video, 0, 0, 24, 32); const d = x.getImageData(0, 0, 24, 32).data; // even a dark room has some noise; a paused camera is exactly black
  for (let i = 0; i < d.length; i += 4) if (d[i] > 3 || d[i + 1] > 3 || d[i + 2] > 3) return '';
  return 'black';
}
async function restartCamera() { stall.tried = performance.now(); try { await startCamera(S.lens); } catch (e) { console.warn(e); } }
setInterval(() => {
  const el = $('#stall'), now = performance.now(); if (S.screen !== 'cam' || document.hidden || stall.starting || !S.vw || capturing) { stall.tAt = now; return; }
  const why = noPicture(now);
  if (!why) { if (stall.on) { stall.on = false; el.hidden = true; S.lastHint = ''; } if (now - stall.tried > 8000) stall.tries = 0; stall.since = 0; return; }
  stall.since = stall.since || now; if (why === 'paused') video.play().catch(() => {});
  if (now - stall.since < 700) return;
  if (!stall.on) { stall.on = true; S.looking = null; cancelSug(true); S.live.cands = []; el.hidden = false; }
  const again = stall.tries < 4; el.classList.toggle('stuck', !again); el.lastChild.textContent = again ? 'Starting it again…' : 'Tap to start it again';
  if (again && now - stall.since > 2200 && now - stall.tried > 4000) { stall.tries++; restartCamera(); } // often it comes back by itself first
}, 500);
$('#stall').onclick = () => { stall.tries = 0; stall.since = performance.now(); restartCamera(); };

/* ---------- geometry: view rect is the part of the sensor that's on screen */
function baseSize() {
  const r = ratio(); let w = S.vw, h = S.vw / r;
  if (h > S.vh) { h = S.vh; w = S.vh * r; }
  return { w, h };
}
function clampRect(R) {
  const b = baseSize();
  let w = Math.min(R.w, b.w), h = w / ratio();
  return { x: clamp(R.x + (R.w - w) / 2, 0, S.vw - w), y: clamp(R.y + (R.h - h) / 2, 0, S.vh - h), w, h };
}
function centered(zoom, cx = S.vw / 2, cy = S.vh / 2) {
  const b = baseSize(), w = b.w / zoom, h = b.h / zoom;
  return clampRect({ x: cx - w / 2, y: cy - h / 2, w, h });
}
function layout() {
  const wrap = $('#vfWrap'); if (!wrap.clientWidth) return;
  const W = wrap.clientWidth, H = wrap.clientHeight, r = ratio();
  let w = W, h = W / r;
  if (h > H) { h = H; w = H * r; }
  vf.style.width = w + 'px'; vf.style.height = h + 'px';
  S.vfW = w; S.vfH = h;
  applyView(); placePose();
}
addEventListener('resize', () => { if (S.screen === 'cam') layout(); else if (S.screen === 'editor') fitEdCanvas(); });

function applyView() {
  const V = S.view; if (!V || !S.vfW) return;
  const s = S.vfW / V.w;
  video.style.transform = `translate3d(${-V.x * s}px, ${-V.y * s}px, 0) scale(${s})`;
}
function lensFactor() { return S.lens === 'ultra' ? 0.5 : 1; }
function shownZoom() { return lensFactor() * (S.view ? baseSize().w / S.view.w : S.zoom); }

/* ---------- zoom bar */
function zoomStops() { return S.lens === 'front' ? [1, 2] : (S.ultraId ? [0.5] : []).concat([1, 2, 4, 8]); }
function buildZoomBar() {
  const z = shownZoom(), stops = zoomStops();
  let act = stops[0];
  for (const s of stops) if (z >= s * 0.95) act = s;
  const key = stops.join() + '|' + act + '|' + z.toFixed(1);
  if (buildZoomBar.key === key) return;
  buildZoomBar.key = key;
  $('#zoomBar').innerHTML = stops.map(s => {
    const on = s === act;
    const label = on && Math.abs(z - s) > 0.05 ? fmtZoom(z) : fmtZoom(s);
    return `<button data-z="${s}" class="${on ? 'on' : ''}">${label}</button>`;
  }).join('') + `<i class="sep"></i><button data-cam="1" class="camSwitch" aria-label="Switch camera"><svg viewBox="0 0 24 24"><path d="M4 8.5h3l1.6-2.2h6.8L17 8.5h3v10H4z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9.2 13.3a3 3 0 0 1 5.3-1.6M14.8 13.7a3 3 0 0 1-5.3 1.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M14.9 10.2v1.7h-1.7M9.1 16.8v-1.7h1.7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>`;
}
$('#zoomBar').addEventListener('pointerdown', e => e.stopPropagation());
$('#zoomBar').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.cam) { // front ↔ back
    cancelSug(); S.zoom = 1; buildZoomBar.key = '';
    try { await startCamera(S.lens === 'front' ? 'wide' : 'front'); } catch { toast('Couldn’t switch cameras'); }
    return;
  }
  const z = +b.dataset.z;
  S.follow = false; S.aligned = false; cross.classList.remove('on');
  if (z === 0.5 && S.lens !== 'ultra') {
    cancelSug(); S.zoom = 1;
    try { await startCamera('ultra'); } catch { toast('Couldn’t switch lenses'); }
    return;
  }
  if (z >= 1 && S.lens === 'ultra') {
    cancelSug(); S.zoom = z;
    try { await startCamera('wide'); } catch { toast('Couldn’t switch lenses'); }
    return;
  }
  S.zoom = z / lensFactor();
  animateView(centered(S.zoom));
});

/* ---------- pinch to zoom */
const pts = new Map(); let pinch = null, poseDrag = null, posePinch = null;
vf.addEventListener('pointerdown', e => {
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (S.pose) {
    if (pts.size === 1) poseDrag = { x0: e.clientX, y0: e.clientY, px: S.pose.x, py: S.pose.y };
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      poseDrag = null; posePinch = { d: Math.hypot(a.x - b.x, a.y - b.y), h: S.pose.h };
    }
    return;
  }
  if (pts.size === 2) {
    const [a, b] = [...pts.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: baseSize().w / S.view.w, cx: S.view.x + S.view.w / 2, cy: S.view.y + S.view.h / 2 };
    S.anim = null; S.follow = false; S.aligned = false;
  }
});
vf.addEventListener('pointermove', e => {
  if (!pts.has(e.pointerId)) return;
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (S.pose) {
    if (posePinch && pts.size === 2) {
      const [a, b] = [...pts.values()];
      S.pose.h = clamp(posePinch.h * Math.hypot(a.x - b.x, a.y - b.y) / posePinch.d, 0.2, 1.8);
    } else if (poseDrag) {
      S.pose.x = clamp(poseDrag.px + (e.clientX - poseDrag.x0) / S.vfW, 0, 1);
      S.pose.y = clamp(poseDrag.py + (e.clientY - poseDrag.y0) / S.vfH, 0, 1);
    }
    placePose(); return;
  }
  if (pinch && pts.size === 2) {
    const [a, b] = [...pts.values()];
    const z = clamp(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, 1, 10);
    S.zoom = z; S.view = centered(z, pinch.cx, pinch.cy);
  }
});
const endPt = e => {
  pts.delete(e.pointerId);
  if (pts.size < 2) { pinch = null; posePinch = null; }
  if (!pts.size) { poseDrag = null; if (S.pose) store.set('poseState', { x: S.pose.x, y: S.pose.y, h: S.pose.h }); }
};
vf.addEventListener('pointerup', endPt); vf.addEventListener('pointercancel', endPt);

function animateView(to, dur = 420, done) {
  S.anim = { from: { ...S.view }, to, t0: performance.now(), dur, done };
}
function stepAnim(now) {
  const A = S.anim; if (!A) return;
  let t = clamp((now - A.t0) / A.dur, 0, 1);
  const e = 1 - Math.pow(1 - t, 3);
  S.view = { x: lerp(A.from.x, A.to.x, e), y: lerp(A.from.y, A.to.y, e), w: lerp(A.from.w, A.to.w, e), h: lerp(A.from.h, A.to.h, e) };
  if (t >= 1) { S.anim = null; S.zoom = baseSize().w / S.view.w; A.done && A.done(); }
}

/* =========================================================
   Frame grabbing for analysis
   ========================================================= */
const grab = { c1: mkCanvas(512, 512), c2: mkCanvas(128, 128) };
// Grey + gradient pyramid of the whole sensor frame (for motion tracking)
function grabGray() {
  const w0 = 128, h0 = Math.round(w0 * S.vh / S.vw);
  const W1 = w0 * 4, H1 = h0 * 4;
  const { c1, c2 } = grab;
  if (c1.width !== W1 || c1.height !== H1) { c1.width = W1; c1.height = H1; }
  if (c2.width !== w0 || c2.height !== h0) { c2.width = w0; c2.height = h0; }
  const x1 = ctx2d(c1); x1.imageSmoothingQuality = 'high';
  x1.drawImage(video, 0, 0, W1, H1);
  const x2 = ctx2d(c2, true); x2.imageSmoothingQuality = 'high';
  x2.drawImage(c1, 0, 0, w0, h0);
  const px = x2.getImageData(0, 0, w0, h0).data;
  const g0 = new Float32Array(w0 * h0);
  for (let i = 0, j = 0; i < g0.length; i++, j += 4) g0[i] = px[j] * 0.299 + px[j + 1] * 0.587 + px[j + 2] * 0.114;
  const w1 = w0 >> 1, h1 = h0 >> 1, g1 = new Float32Array(w1 * h1);
  for (let y = 0; y < h1; y++) for (let x = 0; x < w1; x++) {
    const i = 2 * y * w0 + 2 * x;
    g1[y * w1 + x] = (g0[i] + g0[i + 1] + g0[i + w0] + g0[i + w0 + 1]) / 4;
  }
  return { l0: gradient(g0, w0, h0), l1: gradient(g1, w1, h1), w0, h0, w1, h1 };
}
function gradient(g, w, h) {
  const o = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    o[i] = Math.abs(g[i + 1] - g[i - 1]) + Math.abs(g[i + w] - g[i - w]);
  }
  return o;
}
// mean abs diff between ref(x,y) and cur(x+dx,y+dy) over overlap
function diffAt(A, B, w, h, dx, dy, step) {
  const x0 = Math.max(1, 1 - dx), x1 = Math.min(w - 1, w - 1 - dx);
  const y0 = Math.max(1, 1 - dy), y1 = Math.min(h - 1, h - 1 - dy);
  if ((x1 - x0) < w * 0.45 || (y1 - y0) < h * 0.45) return Infinity;
  let s = 0, n = 0;
  for (let y = y0; y < y1; y += step) {
    let ia = y * w + x0, ib = (y + dy) * w + x0 + dx;
    for (let x = x0; x < x1; x += step, ia += step, ib += step) { s += Math.abs(A[ia] - B[ib]); n++; }
  }
  return s / n;
}

/* ---------- motion tracking: measures how the scene slides across the sensor,
   so boxes and spots stay glued to the scene while the phone moves */
function startTracker() {
  if (!S.vw) return;
  S.trk = { ref: grabGray(), d: [0, 0], err0: null, base: [0, 0], total: [0, 0] };
}
function resetTracker() { S.trk = null; S.tgt = null; S.live.cands = []; }
const motion = () => S.trk ? S.trk.total : [0, 0];
const shifted = (R, t0, m = motion()) => ({ ...R, x: R.x + m[0] - t0[0], y: R.y + m[1] - t0[1] });
function pinTarget(R) { S.tgt = { rect: { ...R }, t0: motion().slice() }; S.target = { ...R }; }
function track() {
  const k = S.trk; if (!k) return;
  const F = grabGray();
  const reanchor = () => { k.ref = F; k.base = k.total.slice(); k.d = [0, 0]; k.err0 = null; };
  if (F.w0 !== k.ref.w0 || F.h0 !== k.ref.h0) { reanchor(); return; }
  // coarse search at half resolution around last estimate
  const pdx = Math.round(k.d[0] / 2), pdy = Math.round(k.d[1] / 2);
  let best = { e: Infinity, dx: 0, dy: 0 };
  for (let dy = pdy - 9; dy <= pdy + 9; dy++) for (let dx = pdx - 9; dx <= pdx + 9; dx++) {
    const e = diffAt(k.ref.l1, F.l1, F.w1, F.h1, dx, dy, 2);
    if (e < best.e) best = { e, dx, dy };
  }
  if (!isFinite(best.e)) { reanchor(); return; }
  // refine at full analysis resolution
  const cx = best.dx * 2, cy = best.dy * 2, E = [];
  let fb = { e: Infinity, dx: cx, dy: cy };
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const e = diffAt(k.ref.l0, F.l0, F.w0, F.h0, cx + dx, cy + dy, 1);
    E[(dy + 2) * 5 + dx + 2] = e;
    if (e < fb.e) fb = { e, dx: cx + dx, dy: cy + dy };
  }
  // sub-pixel refinement (parabola through neighbours)
  const ix = fb.dx - cx + 2, iy = fb.dy - cy + 2;
  let sx = 0, sy = 0;
  if (ix > 0 && ix < 4) { const a = E[iy * 5 + ix - 1], b = E[iy * 5 + ix], c = E[iy * 5 + ix + 1]; const den = a - 2 * b + c; if (den > 0 && isFinite(den)) sx = clamp(0.5 * (a - c) / den, -0.5, 0.5); }
  if (iy > 0 && iy < 4) { const a = E[(iy - 1) * 5 + ix], b = E[iy * 5 + ix], c = E[(iy + 1) * 5 + ix]; const den = a - 2 * b + c; if (den > 0 && isFinite(den)) sy = clamp(0.5 * (a - c) / den, -0.5, 0.5); }
  const nd = [fb.dx + sx, fb.dy + sy];
  k.d = [lerp(k.d[0], nd[0], 0.6), lerp(k.d[1], nd[1], 0.6)]; // light smoothing kills jitter
  if (k.err0 == null) k.err0 = fb.e;
  const scx = S.vw / F.w0, scy = S.vh / F.h0;
  const prev = k.total;
  k.total = [k.base[0] + k.d[0] * scx, k.base[1] + k.d[1] * scy];
  S.speed = lerp(S.speed || 0, Math.hypot(k.total[0] - prev[0], k.total[1] - prev[1]) / S.vw, 0.3);
  // re-anchor when the view has drifted far or the match is getting poor
  if (Math.abs(k.d[0]) > F.w0 * 0.22 || Math.abs(k.d[1]) > F.h0 * 0.22 || fb.e > k.err0 * 1.9 + 4) reanchor();
}

/* =========================================================
   The shot finder: scores candidate crops for composition
   ========================================================= */
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let s = 0; const row = y * w;
    for (let x = -r; x <= r; x++) s += src[row + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = s / (2 * r + 1);
      s += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / (2 * r + 1);
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}
function integral(a, w, h) {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += a[y * w + x];
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  return I;
}
function rsum(I, w, x, y, cw, ch) {
  const W = w + 1;
  return I[(y + ch) * W + x + cw] - I[y * W + x + cw] - I[(y + ch) * W + x] + I[y * W + x];
}
function pct(a, p) {
  const s = Float32Array.from(a).sort();
  return s[Math.floor((s.length - 1) * p)] || 1;
}
/** Builds saliency, detail and brightness maps (as integral images) for an RGBA frame. */
function analyze(px, w, h) {
  const N = w * h, L = new Float32Array(N), A = new Float32Array(N), B = new Float32Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const R = px[j], G = px[j + 1], Bl = px[j + 2];
    L[i] = 0.299 * R + 0.587 * G + 0.114 * Bl; A[i] = R - G; B[i] = 0.5 * (R + G) - Bl;
  }
  const Lb = boxBlur(L, w, h, 1), Ab = boxBlur(A, w, h, 2), Bb = boxBlur(B, w, h, 2);
  let mL = 0, mA = 0, mB = 0;
  for (let i = 0; i < N; i++) { mL += Lb[i]; mA += Ab[i]; mB += Bb[i]; }
  mL /= N; mA /= N; mB /= N;
  // colour/brightness distinctness (frequency-tuned saliency)
  const ft = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const dl = Lb[i] - mL, da = Ab[i] - mA, db = Bb[i] - mB;
    ft[i] = Math.sqrt(dl * dl * 0.7 + da * da + db * db);
  }
  // local detail
  const ed0 = new Float32Array(N);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    ed0[i] = Math.abs(Lb[i + 1] - Lb[i - 1]) + Math.abs(Lb[i + w] - Lb[i - w]);
  }
  const ed = boxBlur(ed0, w, h, 3);
  const nf = pct(ft, 0.97), ne = pct(ed, 0.97);
  const sal = new Float32Array(N), sx = new Float32Array(N), sy = new Float32Array(N), L2 = new Float32Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const v = 0.6 * Math.min(1, ft[i] / nf) + 0.4 * Math.min(1, ed[i] / ne);
    sal[i] = v * v; sx[i] = sal[i] * x; sy[i] = sal[i] * y; L2[i] = L[i] * L[i];
  }
  const I = integral(sal, w, h), IX = integral(sx, w, h), IY = integral(sy, w, h), IL = integral(L, w, h), IL2 = integral(L2, w, h);
  const total = rsum(I, w, 0, 0, w, h) + 1e-6, meanD = total / N;
  const eN = new Float32Array(N), fN = new Float32Array(N);
  for (let i = 0; i < N; i++) { eN[i] = Math.min(1, ed[i] / ne); fN[i] = Math.min(1, ft[i] / nf); }
  const IE = integral(eN, w, h), IF = integral(fN, w, h), IA = integral(Ab, w, h), IB = integral(Bb, w, h);
  const meanE = rsum(IE, w, 0, 0, w, h) / N + 1e-6, meanF = rsum(IF, w, 0, 0, w, h) / N + 1e-6;
  return { w, h, Lb, I, IX, IY, IL, IL2, total, meanD, IE, IF, IA, IB, meanE, meanF };
}
/**
 * Scores every candidate crop of aspect r (w/h) for composition.
 * Returns up to n crop rects {x,y,w,h,score} in pixel coords of the analysed image.
 */
function shotsFrom(M, r, n = 3, sizes = [0.3, 0.37, 0.45, 0.53, 0.62, 0.72], overlap = 0.3) {
  const { w, h, I, IX, IY, IL, IL2, total, meanD } = M;
  const bw = Math.min(w, h * r);
  const TH = [[1 / 3, 1 / 3], [2 / 3, 1 / 3], [1 / 3, 2 / 3], [2 / 3, 2 / 3]];
  const cands = [];
  for (const f of sizes) {
    const cw = Math.round(bw * f), ch = Math.round(cw / r);
    if (cw < 8 || ch < 8 || ch > h || cw > w) continue;
    const step = Math.max(2, Math.round(cw * 0.07));
    const bt = Math.max(1, Math.round(cw * 0.06));
    for (let y = 0; y + ch <= h; y += step) for (let x = 0; x + cw <= w; x += step) {
      const area = cw * ch, s = rsum(I, w, x, y, cw, ch);
      if (s <= 0) continue;
      const dens = s / area / meanD;
      const share = s / total;
      const mu = rsum(IL, w, x, y, cw, ch) / area;
      const sd = Math.sqrt(Math.max(0, rsum(IL2, w, x, y, cw, ch) / area - mu * mu));
      const contrast = Math.min(1, sd / 60);
      // subject placement: saliency centroid near a thirds point (or dead centre)
      const u = (rsum(IX, w, x, y, cw, ch) / s - x) / cw, v = (rsum(IY, w, x, y, cw, ch) / s - y) / ch;
      let d3 = 9; for (const [a, b] of TH) d3 = Math.min(d3, Math.hypot(u - a, v - b));
      const dc = Math.hypot(u - 0.5, v - 0.5);
      const place = Math.max(0, 1 - d3 / 0.22, 0.85 * (1 - dc / 0.16));
      // don't slice through the busiest parts: compare border band density with inside
      const inner = rsum(I, w, x + bt, y + bt, cw - 2 * bt, ch - 2 * bt);
      const bdens = (s - inner) / (area - (cw - 2 * bt) * (ch - 2 * bt)) / meanD;
      const cut = clamp((bdens / Math.max(dens, 1e-3)) - 0.85, 0, 1);
      const sizeP = Math.exp(-Math.pow((f - 0.48) / 0.24, 2));
      const score = Math.pow(dens, 0.9) * Math.pow(share, 0.35) * (0.55 + 0.45 * contrast) * (0.75 + 0.35 * place) * (0.6 + 0.4 * sizeP) * (1 - 0.35 * cut);
      cands.push({ x, y, w: cw, h: ch, score });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  const out = [];
  for (const c of cands) {
    if (out.every(o => iou(o, c) < overlap)) out.push(c);
    if (out.length >= n) break;
  }
  return out;
}
/**
 * The n best framed crops: a quick score proposes many, the AI picks the ones that look like finished photos.
 * src: picture or video, R: the part of it that M covers. Without the AI it's the quick score alone.
 */
const PROPOSE = [0.42, 0.5, 0.6, 0.7];
const crops = (M, r, n, sizes) => shotsFrom(M, r, n, sizes, 0.55);
// details: what stands out counts more, and nothing at all is better than a weak one
const details = (M, r, sizes = [0.18, 0.23, 0.29, 0.36], n = 10) => detailsFrom(M, r, n, sizes).filter(d => d.score >= 0.5).map(d => ({ ...d, detail: true }));
function rate(c, src, R, M) { const k = R.w / M.w; c.rank = window.SightlineScene.framing(src, R.x + c.x * k, R.y + c.y * k, c.w * k, c.h * k) + (c.detail ? 2.5 : 1.2) * Math.log(c.score + 1e-6); }
function topCrops(C, n) { const out = []; for (const c of C.sort((a, b) => b.rank - a.rank)) { if (out.every(o => iou(o, c) < 0.4)) out.push(c); if (out.length >= n) break; } return out; }
function bestShots(M, r, n, sizes, src, R, propose = PROPOSE) {
  if (!window.SightlineScene?.canFrame) return shotsFrom(M, r, n, sizes);
  try { const C = crops(M, r, 14, propose); C.forEach(c => rate(c, src, R, M)); return topCrops(C, n); } catch (e) { return shotsFrom(M, r, n, sizes); }
}
function bestDetails(M, r, n, sizes, src, R) {
  if (!window.SightlineScene?.canFrame) return detailsFrom(M, r, n, sizes);
  try { const C = details(M, r, sizes); C.forEach(c => rate(c, src, R, M)); return topCrops(C, n); } catch (e) { return detailsFrom(M, r, n, sizes); }
}
function findShots(px, w, h, r, n, sizes) { return shotsFrom(analyze(px, w, h), r, n, sizes); }

/**
 * "What I see → what I take": small, tight crops around one subject that stands out
 * against a calm background (a sign against the sea, a cherry on cardboard, a cactus
 * against the sky), or a bright opening framed by darker surroundings.
 */
function detailsFrom(M, r, n = 2, sizes = [0.14, 0.18, 0.23, 0.29, 0.36]) {
  const { w, h, I, IE, IL, IA, IB, meanD, meanE } = M;
  const bw = Math.min(w, h * r), cands = [];
  for (const f of sizes) {
    const cw = Math.round(bw * f), ch = Math.round(cw / r);
    if (cw < 10 || ch < 10 || ch > h) continue;
    const step = Math.max(2, Math.round(cw * 0.1));
    const ix = Math.round(cw * 0.24), iy = Math.round(ch * 0.24), kw = cw - 2 * ix, kh = ch - 2 * iy;
    const area = cw * ch, kArea = kw * kh, rArea = area - kArea;
    for (let y = 0; y + ch <= h; y += step) for (let x = 0; x + cw <= w; x += step) {
      const sAll = rsum(I, w, x, y, cw, ch), sCore = rsum(I, w, x + ix, y + iy, kw, kh);
      const dCore = sCore / kArea / meanD, dRing = (sAll - sCore) / rArea / meanD;
      if (dCore < 0.6) continue;
      const eAll = rsum(IE, w, x, y, cw, ch), eCore = rsum(IE, w, x + ix, y + iy, kw, kh);
      const eRing = (eAll - eCore) / rArea / meanE;
      // colour/brightness difference between subject (core) and its surroundings (ring)
      const mean = (IM, xx, yy, ww, hh) => rsum(IM, w, xx, yy, ww, hh);
      const cL = mean(IL, x + ix, y + iy, kw, kh) / kArea, rL = (mean(IL, x, y, cw, ch) - mean(IL, x + ix, y + iy, kw, kh)) / rArea;
      const cA = mean(IA, x + ix, y + iy, kw, kh) / kArea, rA = (mean(IA, x, y, cw, ch) - mean(IA, x + ix, y + iy, kw, kh)) / rArea;
      const cB = mean(IB, x + ix, y + iy, kw, kh) / kArea, rB = (mean(IB, x, y, cw, ch) - mean(IB, x + ix, y + iy, kw, kh)) / rArea;
      const pop = Math.min(1, Math.sqrt(0.5 * (cL - rL) ** 2 + (cA - rA) ** 2 + (cB - rB) ** 2) / 55);
      // a bright window framed by darker surroundings (alley gap, doorway, gap in trees)
      const ox = Math.max(0, x - Math.round(cw * 0.5)), oy = Math.max(0, y - Math.round(ch * 0.3));
      const ow = Math.min(w, x + cw + Math.round(cw * 0.5)) - ox, oh = Math.min(h, y + ch + Math.round(ch * 0.3)) - oy;
      const outL = (mean(IL, ox, oy, ow, oh) - mean(IL, x, y, cw, ch)) / Math.max(1, ow * oh - area);
      const inL = mean(IL, x, y, cw, ch) / area;
      const windowed = clamp((inL - outL) / 45, 0, 1);
      const isolation = Math.min(4, dCore / (dRing + 0.25));
      const calm = Math.exp(-0.9 * Math.max(0, eRing - 0.55));
      const presence = clamp(dCore / 1.6, 0, 1);
      const sizeP = Math.exp(-Math.pow((f - 0.22) / 0.12, 2));
      // the subject needs some shape or texture of its own, not just a patch of plain sky
      const structure = clamp((eCore / kArea / meanE) / 0.7, 0.25, 1);
      const score = presence * Math.pow(isolation, 0.75) * calm * (0.35 + 0.65 * pop) * (1 + 0.45 * windowed) * (0.7 + 0.3 * sizeP) * structure;
      cands.push({ x, y, w: cw, h: ch, score });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  const out = [];
  for (const c of cands) {
    if (out.every(o => iou(o, c) < 0.15 && !(c.x >= o.x && c.y >= o.y && c.x + c.w <= o.x + o.w && c.y + c.h <= o.y + o.h))) out.push(c);
    if (out.length >= n) break;
  }
  return out;
}

/**
 * Where to sit on a staircase (only asked when the place is one): the column with the most level edges, and in it the clearest edge around two thirds down.
 * Steps further up look closer together, so their distance is only used when it's steady. Returns { x, y, d } in pixels of the analysed picture (d: 0 if unsure), or null.
 */
function findSteps(M) {
  const { w, h, Lb } = M; let best = null;
  for (let c = 0.2; c <= 0.81; c += 0.1) {
    const half = 0.13, x0 = Math.max(2, Math.round((c - half) * w)), x1 = Math.min(w - 3, Math.round((c + half) * w)), row = new Float32Array(h);
    for (let y = 2; y < h - 2; y++) { let v = 0; for (let x = x0; x < x1; x++) { const i = y * w + x; let g = 0; for (const t of [-1, 0, 1]) g = Math.max(g, Math.abs(Lb[i + w + t] - Lb[i - w + t])); const gx = Math.abs(Lb[i + 2] - Lb[i - 2]); v += g > gx * 1.6 && g > 5 ? Math.min(g, 40) : 0; } row[y] = v / (x1 - x0); }
    // edges: local peaks that stand out from the rows around them
    const pk = []; for (let y = Math.round(h * 0.3); y < h - 4; y++) { let m = 0; for (let k = -6; k <= 6; k++) m += row[Math.min(h - 1, Math.max(0, y + k))] / 13; if (row[y] > 2.5 && row[y] > m * 1.45 && row[y] >= row[y - 1] && row[y] >= row[y + 1] && row[y] >= row[y - 2] && row[y] >= row[y + 2]) pk.push({ y, v: row[y] }); }
    if (pk.length < 3) continue;
    const gaps = pk.slice(1).map((p, k) => p.y - pk[k].y).sort((p, q) => p - q), mid = gaps[gaps.length >> 1], near = pk.slice(1).map((p, k) => [p.y - pk[k].y, p.y]).filter(q => q[1] > h * 0.55).map(q => q[0]).sort((p, q) => p - q), n2 = near[near.length >> 1] || mid;
    const even = gaps.filter(g => g > mid * 0.6 && g < mid * 1.6).length / gaps.length, sc = Math.min(8, pk.length) * (0.4 + even) * (1 - Math.abs(c - 0.5) * 0.5);
    if (!best || sc > best.sc) best = { sc, pk, x: c * w, d: even > 0.65 && pk.length >= 5 ? n2 : 0 };
  }
  if (!best) return null;
  let e = null; for (const p of best.pk) { if (p.y < h * 0.56 || p.y > h * 0.84) continue; const v = p.v * (1.2 - Math.abs(p.y / h - 0.7) * 3); if (!e || v > e.v) e = { y: p.y, v }; }
  return e && { x: best.x, y: e.y, d: best.d, q: best.sc };
}
/**
 * Finds where a person (solo) or two people (couple) would look best:
 * a calm background behind body and head, standing on a third of the frame,
 * near the bottom, without covering the most eye-catching part of the view.
 */
function findSpot(M, kind, must = false, centre = false, spot = null) { // must: the best there is, even if it's busy; centre: symmetric places (doorway, alley); spot: what the rule of composition asks for
  const { w, h, IE, IF, meanE, meanF } = M;
  const asp = kind === 'solo' ? 0.36 : 0.74;
  let best = null;
  const wantX = spot && spot.x != null ? spot.x : centre ? 0.5 : null;
  for (const hf of [0.48, 0.58, 0.68].map(q => q * (spot ? spot.size : 1))) {
    const sh = Math.round(h * hf), sw = Math.round(sh * asp);
    if (sw >= w * 0.8) continue;
    const step = Math.max(2, Math.round(sw * 0.12)), ys = Math.max(2, Math.round(h * 0.035));
    for (let yb = Math.round(h * 0.84); yb <= h; yb += ys) {
      const y = yb - sh; if (y < 0) continue;
      const upH = Math.round(sh * 0.72), hdH = Math.round(sh * 0.26);
      for (let x = 0; x + sw <= w; x += step) {
        const eUp = rsum(IE, w, x, y, sw, upH) / (sw * upH) / meanE;
        const eHead = rsum(IE, w, x, y, sw, hdH) / (sw * hdH) / meanE;
        const fIn = rsum(IF, w, x, y, sw, sh) / (sw * sh) / meanF;
        const clean = Math.exp(-0.9 * Math.max(0, eUp - 0.35)) * Math.exp(-0.7 * Math.max(0, eHead - 0.3));
        const cover = 1 - 0.45 * clamp(fIn - 1.1, 0, 1);
        const cx = (x + sw / 2) / w;
        const place = wantX != null ? Math.max(0.1, 1 - Math.abs(cx - wantX) / 0.2) : Math.max(1 - Math.min(Math.abs(cx - 1 / 3), Math.abs(cx - 2 / 3)) / 0.2, 0.75 * (1 - Math.abs(cx - 0.5) / 0.15), 0.2);
        const ground = 1 - 0.3 * Math.abs(yb / h - 0.95) / 0.12;
        const score = clean * cover * (wantX != null && spot ? 0.12 + 0.88 * place : 0.55 + 0.45 * place) * ground * (0.85 + 0.15 * hf);
        if (!best || score > best.score) best = { x, y, w: sw, h: sh, score };
      }
    }
  }
  return best && (must || best.score > 0.22) ? best : null;
}
/* ---------- things to lean on or sit on
   Long straight edges are where people lean and sit: a wall's edge or a pillar (vertical, reaching
   the ground), a ledge, bench or step (horizontal, low), a railing (horizontal, around waist height). */
function longestRun(n, on, maxGap = 3) {
  let best = null, s = -1, last = -1;
  for (let i = 0; i <= n; i++) {
    if (i < n && on(i)) { if (s < 0) s = i; last = i; continue; }
    if (s >= 0 && (i === n || i - last > maxGap)) { if (!best || last - s > best[1] - best[0]) best = [s, last]; s = -1; }
  }
  return best;
}
function findProps(M) {
  const { w, h, Lb, IE, meanE } = M;
  const N = w * h, mag = new Float32Array(N), nrm = new Float32Array(N); let sum = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, gx = Lb[i + 1] - Lb[i - 1], gy = Lb[i + w] - Lb[i - w];
    mag[i] = Math.abs(gx) + Math.abs(gy); sum += mag[i];
    let t = Math.atan2(gy, gx) * 180 / Math.PI; if (t < 0) t += 180; nrm[i] = t % 180; // edge normal, 0..180
  }
  const T = Math.max(9, 1.8 * sum / N);
  // Hough transform, each pixel voting only along its own orientation
  const TB = 90, R0 = Math.ceil(Math.hypot(w, h)), RB = 2 * R0 + 1, acc = new Float32Array(TB * RB);
  const cs = [], sn = []; for (let k = 0; k < TB; k++) { const t = (k * 2 + 1) * Math.PI / 180; cs.push(Math.cos(t)); sn.push(Math.sin(t)); }
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x; if (mag[i] < T) continue;
    const k0 = Math.floor(nrm[i] / 2);
    for (let d = -1; d <= 1; d++) { const k = (k0 + d + TB) % TB; acc[k * RB + Math.round(x * cs[k] + y * sn[k]) + R0] += 1; }
  }
  const peaks = [];
  for (let k = 0; k < TB; k++) {
    const deg = k * 2 + 1, vert = deg < 12 || deg > 168, horiz = deg > 45 && deg < 135;
    if (!vert && !horiz) continue;
    for (let r = 1; r < RB - 1; r++) {
      const v = acc[k * RB + r]; if (v < Math.min(w, h) * 0.22) continue;
      let top = true;
      for (let dk = -2; dk <= 2 && top; dk++) for (let dr = -3; dr <= 3; dr++) { const kk = (k + dk + TB) % TB; if ((dk || dr) && acc[kk * RB + r + dr] > v) { top = false; break; } }
      if (top) peaks.push({ k, r: r - R0, v, vert });
    }
  }
  peaks.sort((a, b) => b.v - a.v);
  const flat = peaks.filter(p => !p.vert && Math.abs(p.k * 2 + 1 - 90) < 10);
  const striped = flat.length >= 5 && flat[4].v > flat[0].v * 0.45; // water, stripes: lots of near-equal parallels
  const edgeAt = (x, y, deg) => {
    for (let d = -1; d <= 1; d++) for (let e = -1; e <= 1; e++) {
      const xx = x + e, yy = y + d; if (xx < 1 || yy < 1 || xx >= w - 1 || yy >= h - 1) continue;
      const i = yy * w + xx; if (mag[i] < T) continue;
      const dd = Math.abs(nrm[i] - deg); if (Math.min(dd, 180 - dd) < 12) return true;
    }
    return false;
  };
  const band = (x, y, bw, bh) => { x = clamp(Math.round(x), 0, w - 2); y = clamp(Math.round(y), 0, h - 2); bw = clamp(Math.round(bw), 1, w - x); bh = clamp(Math.round(bh), 1, h - y); return rsum(IE, w, x, y, bw, bh) / (bw * bh) / meanE; };
  const out = [];
  for (const pk of peaks.slice(0, 16)) {
    const deg = pk.k * 2 + 1, c = cs[pk.k], sN = sn[pk.k];
    if (pk.vert) {
      const xAt = y => (pk.r - y * sN) / c;
      const run = longestRun(h, y => { const x = Math.round(xAt(y)); return x > 0 && x < w - 1 && edgeAt(x, y, deg); }, 4);
      if (!run) continue;
      const len = (run[1] - run[0]) / h; if (len < 0.28 || run[1] < h * 0.42) continue;
      const x = xAt((run[0] + run[1]) / 2); if (x < w * 0.08 || x > w * 0.92) continue;
      const sw = w * 0.12, L = run[1] - run[0];
      const eL = x - sw > 0 ? band(x - sw - 3, run[0], sw, L) : 9, eR = x + sw < w ? band(x + 4, run[0], sw, L) : 9;
      if (Math.min(eL, eR) > 1.2) continue; // no smooth surface either side: foliage, water…
      { // the wall side must be a surface, not sky (a lamp post against the sky is nothing to lean on)
        const wx = eL < eR ? x + 4 : x - sw - 3, [r, g, b2, Lm] = meanRGB(M, clamp(Math.round(wx), 0, w - 2), run[0], Math.round(sw), Math.max(2, run[1] - run[0]));
        if (colourName(r, g, b2) === 'blue' && Lm > 105) continue;
      }
      if (out.some(o => o.type === 'wall' && Math.abs(o.x - x) < w * 0.08)) continue;
      out.push({ type: 'wall', x, y0: run[0], y1: run[1], side: eL < eR ? 'r' : 'l', score: len * (1.2 - 0.3 * Math.min(eL, eR)) });
    } else {
      const yAt = x => (pk.r - x * c) / sN;
      const run = longestRun(w, x => { const y = Math.round(yAt(x)); return y > 0 && y < h - 1 && edgeAt(x, y, deg); }, 4);
      if (!run) continue;
      const len = (run[1] - run[0]) / w; if (len < 0.3 || (striped && Math.abs(deg - 90) < 10)) continue;
      const xm = (run[0] + run[1]) / 2, ym = yAt(xm); if (ym < h * 0.38 || ym > h * 0.94) continue;
      let m1 = 0, m2 = 0, n = 0; // a built edge has steady contrast; a wave crest or a shadow flickers
      for (let x = run[0]; x <= run[1]; x++) { const y = Math.round(yAt(x)); if (y < 1 || y >= h - 1) continue; const v = Math.max(mag[(y - 1) * w + x], mag[y * w + x], mag[(y + 1) * w + x]); m1 += v; m2 += v * v; n++; }
      const cv = n ? Math.sqrt(Math.max(0, m2 / n - (m1 / n) ** 2)) / (m1 / n) : 9;
      if (cv > 0.62) continue;
      const bw = run[1] - run[0], bh = h * 0.07;
      const above = band(run[0], Math.min(yAt(run[0]), yAt(run[1])) - bh - 3, bw, bh), below = band(run[0], Math.max(yAt(run[0]), yAt(run[1])) + 4, bw, bh);
      if (Math.min(above, below) > 0.95) continue; // texture on both sides (waves, grass): not a ledge
      const [r, g, b2, Lm] = meanRGB(M, run[0], Math.max(0, ym - h * 0.12), bw, Math.round(h * 0.1));
      if (colourName(r, g, b2) === 'blue' && Lm > 110 && ym < h * 0.7 && Math.abs(deg - 90) < 6) continue; // the horizon
      if (out.some(o => o.type !== 'wall' && Math.abs(o.yAt(xm) - ym) < h * 0.05)) continue;
      out.push({ type: ym > h * 0.64 ? 'ledge' : 'rail', y: ym, yAt, x0: run[0], x1: run[1], score: len * (1.2 - 0.3 * Math.min(above, below)) });
    }
  }
  // perspective: slanted lines (ledges, wall bases, rails) meet at the horizon
  const slants = peaks.slice(0, 16).filter(p => !p.vert && Math.abs(p.k * 2 + 1 - 90) > 8);
  const ys = [];
  for (let i = 0; i < slants.length; i++) for (let j = i + 1; j < slants.length; j++) {
    const a = slants[i], b = slants[j], ca = cs[a.k], sa = sn[a.k], cb = cs[b.k], sb = sn[b.k], det = ca * sb - sa * cb;
    if (Math.abs(det) < 0.08 || Math.sign(ca * sa) === Math.sign(cb * sb)) continue; // need lines leaning opposite ways
    const vx = (a.r * sb - b.r * sa) / det, vy = (ca * b.r - cb * a.r) / det;
    if (vx > -w * 0.5 && vx < w * 1.5 && vy > h * 0.1 && vy < h * 0.75) ys.push(vy);
  }
  ys.sort((a, b) => a - b);
  const horizon = ys.length ? ys[ys.length >> 1] : null;
  const res = out.sort((a, b) => b.score - a.score).slice(0, 4);
  res.horizon = horizon;
  return res;
}
// a pose for a prop, and where its image goes (analysis pixels). null if it doesn't fit.
function placeOnProp(M, pr, id, horizon) {
  const pose = POSES.find(p => p.id === id), b = poseBounds(pose), W = M.w, H = M.h;
  const figU = b.y1 - b.y0; // figure height in pose units (of 133)
  let Hp, x, y, flip = false;
  const hz = horizon ?? H * 0.45; // eye level: a standing person's head sits about on it
  if (pr.type === 'wall') {
    const ground = Math.min(H, Math.max(pr.y1 + H * 0.02, H * 0.8));
    const persp = (ground - hz) * 1.08; // standing height in pixels at this depth
    Hp = Math.min(persp > H * 0.2 ? persp : (pr.y1 - pr.y0) * 1.05, ground - H * 0.05, H * 0.8) * 133 / figU;
    y = ground - b.y1 / 133 * Hp;
    flip = pr.side === 'r';
    const Wp = Hp * 100 / 133, wallU = flip ? 100 - pose.wall : pose.wall;
    x = pr.x - wallU / 100 * Wp;
  } else {
    const at = pr.type === 'ledge' ? pose.seat[2] : pose.rail[0];
    const mid = pr.type === 'ledge' ? (pose.seat[0] + pose.seat[1]) / 2 : (b.x0 + b.x1) / 2;
    let cx = (pr.x0 + pr.x1) / 2;
    for (let it = 0; it < 3; it++) { // size depends on where on a slanted ledge they sit, and back
      const py = pr.yAt ? pr.yAt(cx) : pr.y;
      const roomUp = (py - H * 0.04) * 133 / (at - b.y0), roomDown = (H * 0.995 - py) * 133 / Math.max(1, b.y1 - at);
      // how tall a person is at this depth: a seat is ~1.1 m below eye level, a railing ~0.6 m
      const persp = (py - hz) * (pr.type === 'ledge' ? 1.27 : 2.83) * 133 / figU;
      Hp = Math.min(roomUp, pr.type === 'rail' ? roomDown : 1e9, H * (pr.type === 'ledge' ? 0.66 : 0.82) * 133 / figU, py - hz > H * 0.03 ? persp : 1e9);
      const half = (b.x1 - b.x0) / 200 * Hp * 100 / 133, c0 = (pr.x0 + pr.x1) / 2;
      cx = [W / 3, W * 2 / 3].sort((p, q) => Math.abs(p - c0) - Math.abs(q - c0))[0];
      cx = pr.x1 - pr.x0 > 2 * half * 1.2 ? clamp(cx, pr.x0 + half * 1.2, pr.x1 - half * 1.2) : c0;
      y = py - at / 133 * Hp;
    }
    x = cx - mid / 100 * Hp * 100 / 133;
  }
  const Wp = Hp * 100 / 133;
  const fx0 = x + (flip ? 100 - b.x1 : b.x0) / 100 * Wp, fx1 = x + (flip ? 100 - b.x0 : b.x1) / 100 * Wp;
  { // feet on something: not on sky
    const fy = clamp(Math.round(y + b.y1 / 133 * Hp - Hp * 0.06), 0, H - 3), fxa = clamp(Math.round(fx0), 0, W - 3);
    const [r, g, bl, Lm] = meanRGB(M, fxa, fy, clamp(Math.round(fx1 - fx0), 2, W - fxa), Math.max(2, Math.round(Math.min(H - fy, Hp * 0.06))));
    if (colourName(r, g, bl) === 'blue' && Lm > 105) return null;
  }
  if (figU / 133 * Hp < H * 0.28 || fx0 < -W * 0.02 || fx1 > W * 1.02 || y + b.y0 / 133 * Hp < -H * 0.02) return null;
  return { x, y, w: Wp, h: Hp, flip };
}
const PROP_POSE = { wall: { f: 'w-shoulder', m: 'm-shoulder', c: 'c-wall' }, ledge: { f: 'w-sit', m: 'm-ledge', c: 'c-ledge' }, rail: { f: 'w-railback', m: 'm-railback', c: 'c-railback' } };
const PROP_LABEL = { wall: 'Lean on the wall', ledge: 'Sit on the ledge', rail: 'Lean on the rail' };
function propPoseId(type, kind) {
  const last = store.get('pose', null), p = last && POSES.find(p => p.id === last);
  const n = kind === 'solo' ? 1 : 2;
  if (p && p.fit === type && p.figs.length === n) return p.id; // keep the user's pick when it suits
  if (kind === 'couple') return PROP_POSE[type].c;
  const g = p && p.figs.length === 1 ? p.figs[0].g : 'f';
  return PROP_POSE[type][g === 'm' ? 'm' : 'f'];
}

/** Grabs the on-screen part of the camera frame at analysis size. */
const gv = { a: mkCanvas(2, 2), b: mkCanvas(2, 2) };
function grabView(V, aw, ah) {
  const { a, b } = gv;
  if (a.width !== aw * 2 || a.height !== ah * 2) { a.width = aw * 2; a.height = ah * 2; }
  if (b.width !== aw || b.height !== ah) { b.width = aw; b.height = ah; }
  const x = ctx2d(a); x.imageSmoothingQuality = 'high';
  x.drawImage(video, V.x, V.y, V.w, V.h, 0, 0, a.width, a.height);
  const x2 = ctx2d(b, true); x2.imageSmoothingQuality = 'high';
  x2.drawImage(a, 0, 0, aw, ah);
  return x2.getImageData(0, 0, aw, ah);
}

/* =========================================================
   Describing a find: a short name, a tip, and its leading line
   ========================================================= */
function colourName(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (d < 28) return l > 190 ? 'white' : l < 60 ? 'dark' : 'grey';
  let hue;
  if (mx === r) hue = ((g - b) / d + 6) % 6; else if (mx === g) hue = (b - r) / d + 2; else hue = (r - g) / d + 4;
  hue *= 60;
  if (l < 55) return 'dark';
  return hue < 15 || hue >= 340 ? 'red' : hue < 40 ? (l < 120 ? 'brown' : 'orange') : hue < 66 ? 'yellow' : hue < 165 ? 'green' : hue < 195 ? 'teal' : hue < 255 ? 'blue' : hue < 295 ? 'purple' : 'pink';
}
function meanRGB(M, x, y, w, h) { // undo the L / red-green / yellow-blue split
  const a = Math.max(1, w * h), W = M.w;
  const L = rsum(M.IL, W, x, y, w, h) / a, A = rsum(M.IA, W, x, y, w, h) / a, B = rsum(M.IB, W, x, y, w, h) / a;
  const r = L + 0.644 * A + 0.114 * B, g = r - A, bl = r - A / 2 - B;
  return [clamp(r, 0, 255), clamp(g, 0, 255), clamp(bl, 0, 255), L];
}
function describe(M, b, kind) {
  const W = M.w, H = M.h;
  const x = clamp(Math.round(b.x), 0, W - 2), y = clamp(Math.round(b.y), 0, H - 2);
  const cw = clamp(Math.round(b.w), 2, W - x), ch = clamp(Math.round(b.h), 2, H - y);
  const [r, g, bl, L] = meanRGB(M, x, y, cw, ch);
  const ix = Math.round(cw * 0.25), iy = Math.round(ch * 0.25);
  const core = meanRGB(M, x + ix, y + iy, cw - 2 * ix, ch - 2 * iy);
  const ox = Math.max(0, x - cw), oy = Math.max(0, y - ch), ow = Math.min(W, x + 2 * cw) - ox, oh = Math.min(H, y + 2 * ch) - oy;
  const outL = (rsum(M.IL, W, ox, oy, ow, oh) - L * cw * ch) / Math.max(1, ow * oh - cw * ch);
  const sd = Math.sqrt(Math.max(0, rsum(M.IL2, W, x, y, cw, ch) / (cw * ch) - L * L));
  // dominant line (structure tensor over the crop)
  const Lb = M.Lb; let jxx = 0, jyy = 0, jxy = 0, sx = 0, sy = 0, sw = 0;
  for (let yy = y + 1; yy < y + ch - 1; yy++) for (let xx = x + 1; xx < x + cw - 1; xx++) {
    const i = yy * W + xx, gx = Lb[i + 1] - Lb[i - 1], gy = Lb[i + W] - Lb[i - W], m2 = gx * gx + gy * gy;
    jxx += gx * gx; jyy += gy * gy; jxy += gx * gy; sx += m2 * xx; sy += m2 * yy; sw += m2;
  }
  const coh = Math.sqrt((jxx - jyy) ** 2 + 4 * jxy * jxy) / (jxx + jyy + 1e-6);
  let lineDeg = (0.5 * Math.atan2(2 * jxy, jxx - jyy) + Math.PI / 2) * 180 / Math.PI;
  while (lineDeg > 90) lineDeg -= 180; while (lineDeg <= -90) lineDeg += 180;
  const lineType = coh < 0.28 ? null : Math.abs(lineDeg) < 12 ? 'horizon' : Math.abs(lineDeg) > 75 ? 'vertical' : 'diagonal';
  let line = null;
  if (lineType === 'diagonal' && sw > 0) { // endpoints as fractions of the crop
    const cx = (sx / sw - x) / cw, cy = (sy / sw - y) / ch, t = lineDeg * Math.PI / 180;
    const dx = Math.cos(t), dy = Math.sin(t) * cw / ch, k = 0.42 / Math.max(Math.abs(dx), Math.abs(dy));
    line = [clamp(cx - dx * k, 0.04, 0.96), clamp(cy - dy * k, 0.04, 0.96), clamp(cx + dx * k, 0.04, 0.96), clamp(cy + dy * k, 0.04, 0.96)];
  }
  const warm = r - bl > 38 && L > 95, golden = warm && L > 120;
  const place = S.scene && S.scene.id, glints = (!place || ['sea', 'sunset', 'water'].includes(place)) && sd > 50 && r - bl > 28 && L > 70 && L < 175; // bright sparkles on darker ground: sun on water
  const lit = L - outL > 16, moody = L < 70, windowed = L - outL > 28 && kind !== 'shot';
  const sky = colourName(r, g, bl) === 'blue' && L > 110;
  const green = g > r + 8 && g > bl + 8;
  let name;
  if (kind === 'detail') {
    const ring = colourName(r, g, bl), cc = colourName(core[0], core[1], core[2]);
    name = windowed ? 'bright opening' : ring === 'blue' && cc !== 'blue' ? `${cc} against the sky` : cc !== ring && !['dark', 'grey', 'white'].includes(cc) ? `${cc} detail` : 'small detail';
  } else {
    const adj = glints ? '' : golden ? 'golden' : lit ? 'lit' : moody ? 'moody' : sd > 62 ? 'bold' : sd < 25 ? 'soft' : '';
    const noun = lineType === 'diagonal' ? 'diagonal edge' : lineType === 'horizon' ? 'horizon' : lineType === 'vertical' ? 'tall lines' : sky ? 'sky' : green ? 'greenery' : 'best frame';
    const own = place && window.SightlineCoach.SHOT[place];
    if (own) { const how = own[1]; return { name: (glints ? 'golden ' : adj === 'golden' || adj === 'moody' ? adj + ' ' : '') + own[0], tip: glints ? 'Zoom in close; a little darker keeps the glow' : how, line, ev: glints ? -0.7 : golden ? -0.3 : 0 }; }
    name = glints ? 'golden glints' : noun === 'best frame' ? noun : (adj ? adj + ' ' : '') + noun;
  }
  const light = golden ? 'beautiful light' : lit ? 'nice light on it' : moody ? 'low light' : null;
  const how = kind === 'detail' ? (windowed ? 'frame it with the opening' : 'fill the frame with it')
    : lineType === 'diagonal' ? 'let the edge lead in' : lineType === 'horizon' ? 'keep the horizon level'
    : lineType === 'vertical' ? 'keep the lines straight' : 'hold still';
  const tip = glints ? 'Zoom in close; a little darker keeps the glow' : light ? `${light[0].toUpperCase() + light.slice(1)}, ${how}` : how[0].toUpperCase() + how.slice(1);
  return { name, tip, line, ev: glints ? -0.7 : golden ? -0.3 : 0 };
}

/* =========================================================
   Scan flow
   ========================================================= */
async function scan() {
  if (!S.vw || S.busy) return;
  S.busy = true;
  S.follow = false; S.aligned = false; S.anim = null;
  cancelSug(true); if (S.pose) clearPose(true);
  vf.classList.add('scanning'); scanBtn.classList.add('busy');
  setHint('Looking for the shot…', 'y');
  const t0 = performance.now();
  const V = { ...S.view };
  const aw = 200, ah = Math.round(aw / ratio());
  if (!S.trk) startTracker();
  const m0 = motion().slice();
  const img = grabView(V, aw, ah);
  const MA = analyze(img.data, aw, ah);
  const ideas = bestShots(MA, ratio(), 4, undefined, video, V).map(b => ({ ...b, kind: 'shot' })).concat(bestDetails(MA, ratio(), 2, undefined, video, V).map(b => ({ ...b, kind: 'detail' }))).map(b => ({
    x: V.x + b.x * V.w / aw, y: V.y + b.y * V.h / ah, w: b.w * V.w / aw, h: b.h * V.w / aw, kind: b.kind, ...describe(MA, b, b.kind)
  }));
  if (AI && AI.placeState === 'ready') try { // while the scan animation runs: look at the crops themselves
    const snap = mkCanvas(480, 480 / ratio()); ctx2d(snap).drawImage(video, V.x, V.y, V.w, V.h, 0, 0, snap.width, snap.height);
    const k = snap.width / V.w, sh = ideas.filter(i => i.kind === 'shot').map(i => Object.assign(i, { cx: (i.x - V.x) * k, cy: (i.y - V.y) * k, cw: i.w * k, ch: i.h * k }));
    await judgeCrops(snap, sh); for (const i of sh) if (i.rule) { i.name = Comp.RULES[i.rule].name.toLowerCase(); i.tip = Comp.RULES[i.rule].tip; }
    ideas.splice(0, sh.length, ...sh);
  } catch (e) { console.warn(e); }
  await sleep(Math.max(0, 950 - (performance.now() - t0)));
  vf.classList.remove('scanning'); scanBtn.classList.remove('busy');
  S.busy = false;
  if (S.screen !== 'cam') return;
  if (!ideas.length) { setHint('Nothing stood out. Try another angle.', ''); return; }
  S.sug = { list: ideas, idx: 0, total0: m0 };
  setTarget(shifted(ideas[0], m0));
}
function setTarget(R) {
  S.info = { name: R.name || (R.kind === 'detail' ? 'detail' : 'shot'), tip: R.tip || 'Hold still for best results', line: R.line || null, kind: R.kind, ev: R.ev || 0 };
  $('#boxLabel').textContent = S.info.name;
  S.target = clampRect(R);
  S.aligned = false; S.follow = false;
  if (!S.trk) startTracker();
  pinTarget(S.target);
  box.hidden = false; box.classList.remove('locked', 'pop'); void box.offsetWidth; box.classList.add('pop');
  cross.classList.remove('on'); shutter.classList.remove('ready');
  scanBtn.classList.add('x'); scanBtn.setAttribute('aria-label', 'Clear suggestion');
  const n = S.sug.list.length;
  $('#nextIdea').hidden = n < 2;
  $('#nextIdea').textContent = `Next ${S.sug.idx + 1}/${n}`;
  if (S.info.kind === 'detail' || S.target.w < S.view.w * 0.4) { setHint(`${S.info.name[0].toUpperCase() + S.info.name.slice(1)}. Zoom in on it.`, 'y'); S.hintHold = performance.now() + 2200; return; }
  setHint('Size the frame. It locks when you let go.', 'y');
  S.hintHold = performance.now() + 2200;
}
function cancelSug(silent) {
  const had = !!S.sug;
  S.sug = null; S.find = null; S.target = null; S.tgt = null; S.aligned = false; S.follow = false;
  box.hidden = true; cross.classList.remove('on'); shutter.classList.remove('ready');
  scanBtn.classList.remove('x'); scanBtn.setAttribute('aria-label', 'Find a shot');
  $('#nextIdea').hidden = true;
  if (!silent) setHint(DEFAULT_HINT);
  if (had && S.view && !silent) animateView(centered(baseSize().w / S.view.w));
}
$('#nextIdea').onclick = () => {
  if (S.find) { const F = S.find; F.idx = (F.idx + 1) % F.list.length; showFind(F); return; }
  const sg = S.sug; if (!sg) return;
  sg.idx = (sg.idx + 1) % sg.list.length;
  S.anim = null;
  if (S.aligned) S.view = centered(baseSize().w / S.view.w);
  setTarget(shifted(sg.list[sg.idx], sg.total0));
};
scanBtn.onclick = () => { if (S.looking) { endLook(); setHint(DEFAULT_HINT); } else if (S.sug || S.pose) { const p = S.pose; cancelSug(); if (p) clearPose(true); setHint(DEFAULT_HINT); } else look(); };

/* ---------- one tap on the spark: look for a few seconds, then show one idea at a time. In between nothing runs and nothing covers the picture */
const placeName = () => S.scene ? S.scene.name.split(' · ')[0] + ' · ' : '';
const spotLabel = c => c.thing ? THING_LABEL[c.thing.kind] : c.step ? 'Sit on the steps' : c.prop ? PROP_LABEL[c.prop] : c.kind === 'solo' ? 'Stand on the figure' : 'Stand on the figures';
function endLook() { S.looking = null; S.live.on = S.tips; vf.classList.remove('scanning'); scanBtn.classList.remove('busy'); }
function foundIdeas() { // best first; the kind of photo that suits the place leads
  const m = motion(), L = S.live.cands.map(c => ({ c, R: shifted(c.r, c.t0, m) })).filter(o => o.c.conf >= 0.6 && visibleShare(o.R, S.view) > 0.7).sort((p, q) => q.c.conf - p.c.conf);
  drawAdvice(); const first = S.whoPick === 'solo' || S.whoPick === 'couple' ? S.whoPick : S.advice ? S.advice.kind : 'view', of = k => L.filter(o => o.c.kind === k).map(o => o.c), shots = of('shot');
  const order = first === 'solo' ? ['solo', 'shot', 'couple'] : first === 'couple' || first === 'group' ? ['couple', 'shot', 'solo'] : ['shot', 'solo', 'couple'];
  return order.map(k => k === 'shot' ? shots[0] : of(k)[0]).concat(shots[1], of('detail')[0]).filter(Boolean).slice(0, 4);
}
async function look() {
  if (!S.vw || S.busy || S.looking || stall.on) return;
  const L = S.live, t0 = performance.now(), me = S.looking = {};
  cancelSug(true); if (S.pose) clearPose(true); if (S.idea) endIdea();
  S.anim = null; vf.classList.add('scanning'); scanBtn.classList.add('busy');
  Object.assign(L, { on: true, cands: [], best: null, job: null, jobAt: 0, last: 0 }); S.scene = null; S.advice = null; S.things = []; aiProb = null; sceneHits = 0; aiLast = objLast = poseLast = -1e5; S.lookedAt = 0;
  let list = [];
  while (performance.now() - t0 < 6000) {
    setHint((S.speed || 0) > 0.03 ? 'Hold the phone still…' : 'Looking for the photo…', 'y');
    await sleep(120); if (S.looking !== me) return; if (S.screen !== 'cam') { endLook(); return; }
    const t = performance.now() - t0, ai = AI && AI.placeState === 'ready'; list = foundIdeas();
    if (t > 1300 && list.length && (!ai || S.lookedAt > t0) && (t > 3600 || !ai || (L.best && L.best.length && list.some(c => c.kind === 'shot') && objLast > 0))) break;
  }
  endLook();
  if (!list.length) { scan(); return; } // the AI isn't there yet, or nothing settled: the quick search
  showFind({ list, idx: 0 });
}
function showFind(F) {
  const c = F.list[F.idx], R = shifted(c.r, c.t0); if (S.aligned) S.view = centered(baseSize().w / S.view.w);
  cancelSug(true); if (S.pose) clearPose(true); S.anim = null; S.find = F;
  if (c.kind === 'shot' || c.kind === 'detail') { S.sug = { list: [{ ...R, kind: c.kind, name: c.name, tip: c.tip, line: null, ev: c.ev }], idx: 0, total0: motion().slice() }; setTarget(S.sug.list[0]); if (c.kind === 'shot') setHint(`${placeName()}aim at the frame, or tap it`, 'y'); }
  else useSpot(c);
  $('#nextIdea').hidden = F.list.length < 2; $('#nextIdea').textContent = `Next ${F.idx + 1}/${F.list.length}`;
}

/* ---------- box drag & resize */
let drag = null;
box.addEventListener('pointerdown', e => {
  if (!S.target) return;
  e.stopPropagation(); e.preventDefault();
  try { box.setPointerCapture(e.pointerId); } catch {}
  drag = { mode: e.target === handle ? 'size' : 'move', x0: e.clientX, y0: e.clientY, T: { ...S.target }, moved: false };
  S.anim = null;
});
box.addEventListener('pointermove', e => {
  if (!drag) return;
  const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
  if (!drag.moved && Math.hypot(dx, dy) < 7) return;
  if (!drag.moved) { drag.moved = true; box.classList.add('dragging'); S.follow = false; S.aligned = false; cross.classList.remove('on'); box.classList.remove('locked'); if (S.info) S.info.line = null; }
  const k = S.view.w / S.vfW, r = ratio(), T = { ...drag.T };
  if (drag.mode === 'move') { T.x += dx * k; T.y += dy * k; }
  else {
    const nw = (T.w + dx * k + (T.h + dy * k) * r) / 2;
    T.w = clamp(nw, S.view.w * 0.14, baseSize().w); T.h = T.w / r;
  }
  S.target = clampRect(T);
  setHint('Size the frame. It locks when you let go.', 'y');
});
const endDrag = () => {
  if (!drag) return;
  const d = drag; drag = null; box.classList.remove('dragging');
  if (!d.moved) { glideToTarget(); return; }
  pinTarget(S.target);
  S.hintHold = performance.now() + 1400;
  setHint('Locked. Aim at it, zoom in, or tap the box.', 'y');
};
box.addEventListener('pointerup', endDrag);
box.addEventListener('pointercancel', endDrag);

function glideToTarget() {
  if (!S.target) return;
  S.follow = false;
  animateView(clampRect(S.target), 520, () => { S.follow = true; lockOn(); });
}
function lockOn() {
  if (S.aligned) return;
  S.aligned = true; S.follow = true;
  box.classList.add('locked'); cross.classList.add('on'); shutter.classList.add('ready');
  setHint(S.info ? S.info.tip : 'Locked on. Hold steady and shoot.', 'g');
  if (S.info && S.info.ev) suggestEv(S.info.ev, S.info.ev < -0.5 ? 'Keeps the glow' : 'Keeps the highlights');
  try { navigator.vibrate && navigator.vibrate(12); } catch {}
}

/* ---------- per-frame loop */
function drawBox() {
  if (!S.target || box.hidden) return;
  const V = S.view, s = S.vfW / V.w, T = S.target;
  box.style.transform = `translate3d(${(T.x - V.x) * s}px, ${(T.y - V.y) * s}px, 0)`;
  box.style.width = T.w * s + 'px'; box.style.height = T.h * s + 'px';
  drawLine($('#boxLine'), S.info && S.info.line, T.w * s, T.h * s);
}
const guideSvg = $('#guideLine');
function drawGuide() { // a dashed path from the centre of the screen to the suggested frame
  const on = !!(S.target && !box.hidden && !S.aligned && !drag);
  if (!on) { if (!guideSvg.hidden) guideSvg.hidden = true; return; }
  const V = S.view, s = S.vfW / V.w, T = S.target;
  const tx = (T.x - V.x + T.w / 2) * s, ty = (T.y - V.y + T.h / 2) * s, cx = S.vfW / 2, cy = S.vfH / 2;
  const d = Math.hypot(tx - cx, ty - cy), r = Math.min(T.w, T.h) * s / 2;
  if (d < r + 20) { guideSvg.hidden = true; return; }
  const k = (d - r) / d, ln = guideSvg.firstChild;
  guideSvg.hidden = false;
  ln.setAttribute('x1', cx); ln.setAttribute('y1', cy); ln.setAttribute('x2', cx + (tx - cx) * k); ln.setAttribute('y2', cy + (ty - cy) * k);
}
function drawLine(el, ln, w, h) {
  if (!ln) { if (!el.hidden) el.hidden = true; return; }
  el.hidden = false;
  const x1 = ln[0] * w, y1 = ln[1] * h, x2 = ln[2] * w, y2 = ln[3] * h;
  el.style.width = Math.hypot(x2 - x1, y2 - y1) + 'px';
  el.style.transform = `translate(${x1}px, ${y1}px) rotate(${Math.atan2(y2 - y1, x2 - x1)}rad)`;
}
function guide(now) {
  if (!S.target || drag || S.anim) return;
  const V = S.view, T = S.target;
  const ov = iou(V, T);
  const inside = (Math.max(0, Math.min(T.x + T.w, S.vw) - Math.max(T.x, 0)) * Math.max(0, Math.min(T.y + T.h, S.vh) - Math.max(T.y, 0))) / (T.w * T.h);
  if (S.aligned) {
    if (iou(V, clampRect(T)) < 0.55 || inside < 0.6) { // lost it (moved too far for the sensor)
      S.aligned = false; S.follow = false;
      box.classList.remove('locked'); cross.classList.remove('on'); shutter.classList.remove('ready');
      S.view = centered(baseSize().w / S.view.w);
    } else return;
  }
  if (ov > 0.72) { glideToTarget(); return; }
  if (now < (S.hintHold || 0)) return;
  const dx = (T.x + T.w / 2 - (V.x + V.w / 2)) / V.w, dy = (T.y + T.h / 2 - (V.y + V.h / 2)) / V.h;
  const need = V.w / T.w;
  let msg;
  if (Math.abs(dx) > 0.16 || Math.abs(dy) > 0.16) {
    const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right →' : '← left') : (dy > 0 ? 'down ↓' : 'up ↑');
    msg = dir.startsWith('←') ? `Aim ${dir.slice(2)} ←` : `Aim ${dir}`;
    msg = msg.replace('Aim left ←', '← Aim left');
  } else if (need > 1.15) msg = `Zoom to ${fmtZoom(shownZoom() * need)} — or tap the box`;
  else if (need < 0.87) msg = 'Zoom out a little';
  else msg = 'Almost there…';
  setHint(msg, 'y');
}
function loop(now) {
  requestAnimationFrame(loop);
  if (S.screen !== 'cam' || !S.vw || !S.view) return;
  S.frameNo++;
  const needTrk = (S.sug || S.live.on || S.find) && video.readyState >= 2;
  if (!needTrk) { if (S.trk) resetTracker(); }
  else if (!S.trk) startTracker();
  else if ((S.frameNo & 1) === 0) track();
  if (S.tgt && !drag) S.target = shifted(S.tgt.rect, S.tgt.t0);
  if (S.live.on && !S.sug && !S.busy && !capturing && now - S.live.last > 650 && video.readyState >= 2) liveAnalyze();
  if (!stall.on) aiStep(now);
  if (S.comp && !S.live.on && !S.sug && !S.pose && now - S.live.last > 700) styleStep();
  if (S.anim) stepAnim(now);
  else if (S.follow && S.target) {
    const g = clampRect(S.target);
    S.view = { x: lerp(S.view.x, g.x, 0.35), y: lerp(S.view.y, g.y, 0.35), w: lerp(S.view.w, g.w, 0.35), h: lerp(S.view.h, g.h, 0.35) };
    S.zoom = baseSize().w / S.view.w;
  }
  applyView(); drawBox(); guide(now); drawGuide(); renderLive(); drawLevel();
  if ((S.frameNo & 7) === 0) { buildZoomBar(); sayHint(); }
}
requestAnimationFrame(loop);

/* =========================================================
   On-device AI: what kind of place is this, who is in view, and how well do they match the pose
   ========================================================= */
const Coach = window.SightlineCoach, AI = window.SightlineScene, Comp = window.SightlineCompose;
const aiCv = mkCanvas(240, 320);
S.scene = null; S.people = 0; S.match = null;
const objCv = mkCanvas(360, 480);
let objLast = 0, placing = false, lookTurn = 0, aiProb = null, aiLast = 0, poseLast = 0, sceneHits = 0;
function loadAI() { // after the camera runs, so the viewfinder never waits for it
  if (loadAI.on || !AI) return; loadAI.on = true;
  setTimeout(async () => { // the model behind places, beauty and composition first; the others follow, so the camera is useful after about 10 MB
    AI.loadPlace(); for (let i = 0; i < 80 && AI.placeState === 'loading'; i++) await sleep(250);
    for (const f of ['loadScene', 'loadPose', 'loadFace', 'loadObjects']) await AI[f]().catch(e => console.warn(f, e));
  }, 300);
}
function aiFrame() {
  const V = S.view, h = Math.round(240 / ratio()); if (aiCv.height !== h) aiCv.height = h;
  const x = ctx2d(aiCv); x.imageSmoothingQuality = 'high'; x.drawImage(video, V.x, V.y, V.w, V.h, 0, 0, 240, h);
  return aiCv;
}
function aiStep(now) {
  if (!AI || S.busy || capturing || S.anim || video.readyState < 2) return;
  if (S.live.on && !S.sug && rateStep()) return; // one small job per frame keeps the picture smooth
  const two = S.pose && (POSES.find(p => p.id === S.pose.id)?.figs.length || 1) > 1;
  if (AI.poseReady && (S.pose || S.live.on) && now - poseLast > (S.pose ? (two ? 900 : 420) : 1300)) { // people
    poseLast = now;
    try {
      // the thorough look (is it really a person, are there two?) costs more: with a solo pose only now and then
      const ls = AI.people(aiFrame(), !S.pose || two || lookTurn++ % 6 === 0) || [];
      S.people = Coach.headcount(ls.count || ls.length, S.who && now - S.whoAt < 5000 ? S.who : null);
      if (ls.length) { // head to feet of everyone in view
        const top = Math.min(...ls.map(l => l[0].y - 0.9 * Math.abs(l[11].y - l[0].y))), bot = Math.max(...ls.map(l => Math.max(l[27].y, l[28].y))), feet = ls.every(l => Math.max(l[27].visibility ?? 1, l[28].visibility ?? 1) > 0.5 && Math.max(l[27].y, l[28].y) < 0.985);
        const cxs = ls.map(l => (l[11].x + l[12].x + l[23].x + l[24].x) / 4);
        const l0 = ls.slice().sort((p, q) => p[23].x - q[23].x)[0], hipX = (l0[23].x + l0[24].x) / 2, hipY = (l0[23].y + l0[24].y) / 2, tors = Math.hypot(((l0[11].x + l0[12].x) / 2 - hipX) * ratio(), (l0[11].y + l0[12].y) / 2 - hipY);
        S.pbox = { hipX, hipY, tors, cx: cxs.reduce((p, q) => p + q) / cxs.length, n: ls.length, at: now, top, bottom: bot, h: Math.min(1, bot) - Math.max(0, top), feet };
      } else S.pbox = null;
      const P = S.pose && POSES.find(p => p.id === S.pose.id), m = P && ls.length ? Coach.match(poseLimbs(P, S.pose.flip), ls, ratio()) : null;
      S.match = m ? { score: S.match ? lerp(S.match.score, m.score, 0.5) : m.score, hint: m.hint } : null;
    } catch (e) { poseLast = now + 5000; }
    drawMatch(); if (S.live.on) drawAdvice(); angleTip(); return;
  }
  if (AI.canFind && S.live.on && !S.sug && !S.pose && now - objLast > 2600 && (S.speed || 0) < 0.02) { // something to sit on or lean against
    objLast = now;
    try {
      const V = S.view, h = Math.round(360 / ratio()); if (objCv.height !== h) objCv.height = h; ctx2d(objCv).drawImage(video, V.x, V.y, V.w, V.h, 0, 0, 360, h);
      const seen = AI.objects(objCv); if (seen.some(o => o.kind === 'phone' && o.p > 0.35)) S.phoneAt = now;
      S.things = seen.filter(o => o.kind !== 'phone' && o.p > 0.5 && o.h > 0.1); S.thingsAt = now; S.thingsM = motion().slice(); S.thingsV = { ...V };
    } catch (e) { objLast = now + 8000; }
    return;
  }
  if (!placing && S.live.on && !S.sug && now - aiLast > 1100 && (S.speed || 0) < 0.03) { // place
    aiLast = now; placing = true;
    const mv = motion().slice(), vw = { ...S.view };
    AI.place(aiFrame()).then(({ places: r, who, seat, beauty, rules }) => {
      placing = false; if (rules) { const o = Object.fromEntries(rules.map(q => [q.id, q.p])); if (S.mirror) o.symmetry = Comp.symmetryP(S.mirror.q); S.rules = S.rules ? Object.fromEntries(Object.keys(o).map(k => [k, lerp(S.rules[k], o[k], 0.6)])) : o; } if (beauty != null) judgeView(beauty, mv, vw); if (who) { S.who = who; S.whoAt = performance.now(); S.seat = seat; }
      S.lookedAt = performance.now(); if (!r.length || !S.live.on) return;
      const o = Object.fromEntries(r.map(q => [q.id, q.p]));
      { const car = S.things && performance.now() - S.thingsAt < 6000 && S.things.find(t => t.kind === 'car'); if (car && car.p > 0.6 && car.h > 0.26 && o.street < 0.5 && !o.car) { for (const k in o) o[k] *= 0.3; o.car = 0.7; } } // one car that fills the view: the object model sees it better
      if (o.mirror && !(S.phoneAt && performance.now() - S.phoneAt < 5000)) { const m = 1 - o.mirror; for (const k in o) o[k] = k === 'mirror' ? 0 : o[k] / Math.max(m, 0.05); } // a mirror selfie shows a phone; without one it's just a room
      aiProb = aiProb ? Object.fromEntries(Object.keys(o).map(k => [k, lerp(aiProb[k], o[k], 0.55)])) : o;
      const sc = Coach.sceneOf(Object.entries(aiProb).map(([id, p]) => ({ id, p })).sort((a, b) => b.p - a.p)), id = sc ? sc.key : '';
      // two looks in a row that disagree with what is shown (or that agree there is something), then it changes
      sceneHits = id === (S.scene ? S.scene.key : '') ? 0 : sceneHits + 1;
      if (sceneHits >= (S.scene ? 2 : 1)) { S.scene = sc; sceneHits = 0; S.live.cands = S.live.cands.filter(c => c.kind === 'shot' || c.kind === 'detail'); }
      drawAdvice(); angleTip();
    }).catch(() => { placing = false; aiLast = performance.now() + 4000; });
  }
}
/* composition: the rule the picture follows, or the style picked by hand */
S.comp = store.get('comp', '');
function ruleNow() { if (S.comp) return S.comp; if (!S.rules) return ''; const [id, p] = Object.entries(S.rules).sort((x, y) => y[1] - x[1])[0]; return p > 0.4 ? id : ''; }
const styleBtn = $('#styleRule'), nameStyle = () => { styleBtn.querySelector('span').textContent = S.comp ? Comp.RULES[S.comp].name : 'Auto style'; styleBtn.classList.toggle('on', !!S.comp); };
nameStyle();
styleBtn.onclick = () => { const L = ['', ...Comp.ORDER]; S.comp = L[(L.indexOf(S.comp) + 1) % L.length]; store.set('comp', S.comp); nameStyle(); S.live.best = null; S.live.jobAt = 0; S.live.cands = []; toast(S.comp ? Comp.RULES[S.comp].tip : 'Picks the style that fits the scene', 2600); };
let guideWas = '';
function drawCompGuide(M) {
  const r = !S.sug && !S.pose ? S.comp : '', g = r ? Comp.guide(r, M) : ''; if (g === guideWas) return; guideWas = g; $('#compGuide').innerHTML = g;
}
function styleStep() { // a style you picked yourself: show its lines while you aim
  S.live.last = performance.now(); const V = S.view, ah = Math.round(160 / ratio()), M = analyze(grabView(V, 160, ah).data, 160, ah), ax = Comp.mirrorAxis(M);
  S.mirror = { q: ax.q, x: S.mirror ? lerp(S.mirror.x, ax.x, 0.6) : ax.x, at: performance.now() }; drawCompGuide(M);
}
/** Crops of cv, looked at one by one by TinyCLIP: the most beautiful one that follows the wanted rule comes first. C: rects in cv pixels. */
async function judgeCrops(cv, C) {
  for (const c of C) { const v = await AI.clipEmbed(cv, c.cx, c.cy, c.cw, c.ch), R = AI.compose(v); R.find(q => q.id === 'symmetry').p = Comp.symmetryP(Comp.mirrorAxis(Comp.lightOf(cv, c.cx, c.cy, c.cw, c.ch)).q); R.sort((p, q) => q.p - p.p); c.rules = R; c.beauty = AI.beauty(v); c.rule = S.comp || (R[0].p > 0.35 ? R[0].id : ''); c.judge = c.beauty + (S.comp ? 1.3 * R.find(q => q.id === S.comp).p : 0.35 * R[0].p); }
  return C.sort((p, q) => q.judge - p.judge);
}
/* ---------- beautiful spots nearby: existing photos with a location, judged by the view meter */
const Spots = window.SightlineSpots; let heading = null, here = null;
function compass() { // which way the camera points; iPhones ask for permission once
  if (compass.on) return Promise.resolve(); compass.on = true;
  const h = e => { const v = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? 360 - e.alpha : null); if (v != null) { heading = heading == null ? v : (heading + 0.3 * ((v - heading + 540) % 360 - 180) + 360) % 360; turnArrows(); } };
  const go = () => { addEventListener('deviceorientation', h); addEventListener('deviceorientationabsolute', h); }, D = window.DeviceOrientationEvent;
  return D && D.requestPermission ? D.requestPermission().then(r => { if (r === 'granted') go(); }).catch(() => {}) : (go(), Promise.resolve());
}
function turnArrows() {
  document.querySelectorAll('[data-dir]').forEach(el => { el.style.transform = `rotate(${Math.round(+el.dataset.dir - (heading || 0))}deg)`; });
  const el = $('#aheadName'); if (el && S.marks) { const k = heading != null && Spots.ahead(S.marks, heading); el.textContent = k ? `Straight ahead: ${k.name}, ${Spots.metres(k.m)}` : ''; }
}
async function openSpots() {
  sheet('<h3>Beautiful spots nearby</h3><p>Finds free photos taken around you and shows where they were taken from. For that your position, rounded to about 100 metres, goes to Wikimedia. Your camera picture stays on the phone.</p><button class="btn primary" data-go>Look around me</button><form class="spotName"><input type="search" placeholder="Or type a place" aria-label="Type a place" autocomplete="off" enterkeyhint="search"><button class="btn ghost">Search</button></form><button class="btn ghost" data-no>Not now</button>', (c, x) => {
    c.querySelector('[data-no]').onclick = x;
    c.querySelector('form').onsubmit = e => { e.preventDefault(); const t = c.querySelector('input').value.trim(); if (t) look(t); };
    c.querySelector('[data-go]').onclick = () => look();
    const look = async name => {
      const say = t => { c.innerHTML = `<h3>Beautiful spots nearby</h3><p>${t}</p><button class="btn ghost" data-no>Cancel</button>`; c.querySelector('[data-no]').onclick = x; }, fail = t => { say(t); c.querySelector('[data-no]').insertAdjacentHTML('beforebegin', '<form class="spotName"><input type="search" placeholder="Type a place" aria-label="Type a place" autocomplete="off" enterkeyhint="search"><button class="btn ghost">Search</button></form>'); c.querySelector('form').onsubmit = e => { e.preventDefault(); const t = c.querySelector('input').value.trim(); if (t) look(t); }; };
      compass(); say(name ? 'Finding that place…' : 'Finding where you are…');
      if (name) { try { here = await Spots.find(name); } catch { fail('No connection to the photo service. This part needs internet.'); return; } if (!here) { fail('Couldn’t find that place. Try the name of the town.'); return; } }
      else { let pos; try { pos = await new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, no, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 })); } catch (e) { fail(e && e.code === 1 ? 'Sightline may not use your location. You can allow it in the settings of your browser.' : 'Couldn’t find your position. Try again outside.'); return; }
      here = { lat: pos.coords.latitude, lon: pos.coords.longitude }; }
      say('Looking for photos around you…');
      try {
        let r = await Spots.around(here); if (r.photos.length < 6) r = await Spots.around(here, 6000);
        S.marks = name ? null : r.marks; /* arrows only make sense from where you stand */ if (!r.photos.length) { fail('No photos with a location around here yet. Pick a pose and make the first one.'); return; }
        const judge = AI && AI.placeState === 'ready' ? async im => { const w = Math.min(im.width, im.height * 0.75), h = w / 0.75, v = await AI.clipEmbed(im, (im.width - w) / 2, (im.height - h) / 2, w, h), none = AI.classify(v, window.SIGHTLINE_WHO_MODEL).find(q => q.id === 'none').p; return AI.beauty(v) * (0.55 + 0.45 * none); /* places, not people */ } : async () => 0.5;
        const top = await Spots.best(r.photos, judge, q => { const e = c.querySelector('p'); if (e) e.textContent = `Judging the photos… ${Math.round(q * 100)}%`; });
        if (!top.length) { fail('Nothing special found around here. Look around with the view meter.'); return; }
        const esc = t => t.replace(/[&<>"]/g, q => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[q]);
        c.innerHTML = `<h3>Beautiful spots nearby</h3><p id="aheadName"></p><div class="spotList">${top.map(q => `<div class="spotCard"><a href="${esc(q.page)}" target="_blank" rel="noopener noreferrer"><img src="${esc(q.thumb)}" alt="" loading="lazy"></a><div><b>${esc(q.title)}</b><span>${name ? '' : `<i data-dir="${q.dir}">↑</i>`}${Spots.metres(q.m)}${name ? ' from the centre' : ''} · view ${Math.round(q.score * 100)}${q.heading != null ? ' · look ' + Spots.towards(q.heading) : ''}</span>${(k => k ? `<em>${esc(k.name)} in the background</em>` : '')(Spots.behind(r.marks, q))}<a class="walk" href="${Spots.walk(q)}" target="_blank" rel="noopener noreferrer">Walk there</a><small>${esc([q.by, q.licence].filter(Boolean).join(', '))}</small></div></div>`).join('')}</div><button class="btn ghost" data-no>Close</button>`;
        c.querySelector('[data-no]').onclick = x; turnArrows();
      } catch (e) { fail(e.message === 'busy' ? 'The photo service is busy. Try again in a minute.' : 'No connection to the photo service. This part needs internet.'); }
    };
  });
}
$('#spotsBtn').onclick = openSpots;
/* the view meter: how beautiful is what you point at, and was it nicer a moment ago? */
let best = null, viewNow = null;
function judgeView(b, m, V) {
  const now = performance.now(); viewNow = viewNow == null || now - S.viewAt > 5000 ? b : lerp(viewNow, b, 0.6); S.viewAt = now; S.viewScore = viewNow;
  if (!best || now - best.at > 20000 || viewNow > best.b) best = { b: viewNow, m, V, at: now };
}
function viewTip() { // you passed something nicer: which way back?
  if (viewNow == null || performance.now() - S.viewAt > 5000) return '';
  if (best && best.b - viewNow > 0.12 && best.b > 0.55) {
    const R = shifted({ x: best.V.x, y: best.V.y, w: best.V.w, h: best.V.h }, best.m), dx = (R.x + R.w / 2 - S.view.x - S.view.w / 2) / S.view.w, dy = (R.y + R.h / 2 - S.view.y - S.view.h / 2) / S.view.h;
    if (Math.abs(dx) > 0.18 && Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? '← Nicer back to the left' : 'Nicer back to the right →'; if (Math.abs(dy) > 0.18) return dy < 0 ? '↑ Nicer a bit higher' : '↓ Nicer a bit lower';
  }
  return viewNow > 0.78 ? 'Beautiful, take it' : '';
}
let angleWas = '', angleHits = 0;
function mirrorTip() { // line up the mirror line with the middle
  const mr = S.comp === 'symmetry' && S.mirror && performance.now() - S.mirror.at < 3000 ? S.mirror : null; if (!mr || mr.q < 0.24) return null;
  const d = mr.x - 0.5, lvl = tilt == null || Math.abs(tilt) < 1.5, ok = Math.abs(d) <= 0.025 && lvl;
  return { ok, text: Math.abs(d) > 0.025 ? (d < 0 ? '← A little to the left' : 'A little to the right →') : lvl ? 'Right in the middle, take it' : 'In the middle, now hold it level' };
}
function angleTip() {
  const kind = S.pose ? (POSES.find(p => p.id === S.pose.id)?.figs.length > 1 ? 'couple' : 'solo') : S.advice ? S.advice.kind : 'view';
  const a = S.lens === 'front' ? Coach.selfieAdvice(pitch == null ? null : -pitch, S.pbox) : Coach.angleAdvice(S.scene && S.scene.id, kind, pitch, S.pbox), t = a ? a.text : '';
  angleHits = t === angleWas ? angleHits + 1 : 0; angleWas = t; if (!t || angleHits >= 1) S.angle = a; // steady for two looks before it changes
}
/* the line under the picture is the only place with words: the most useful one wins */
function sayHint() {
  if (S.looking || S.sug || S.busy || stall.on || drag) return;
  if (S.pose) {
    const m = S.match, good = m && m.score >= Coach.GOOD; shutter.classList.toggle('ready', !!good);
    if (performance.now() < S.figTipTo) setHint(S.figTip, 'y');
    else if (m) setHint(`${Math.round(m.score * 100)}% · ${m.hint}`, good ? 'g' : 'y');
    else if (S.angle && !S.angle.ok) setHint(S.angle.text, 'y');
    else setHint('Drag to move the figure, pinch to resize');
    return;
  }
  const mt = mirrorTip(); if (mt) { setHint(mt.text, mt.ok ? 'g' : 'y'); return; }
  if (S.tips) { const o = S.live.top, v = viewTip(); setHint(o ? placeName() + (o.kind === 'shot' || o.kind === 'detail' ? (o.name || 'a good frame') + ', tap it' : spotLabel(o).toLowerCase()) : v || 'Point the camera around', o || v ? 'y' : ''); return; }
  setHint(DEFAULT_HINT);
}
function openExamples() { // the search opens in the browser only when a site is tapped
  const kind = S.pose ? (POSES.find(p => p.id === S.pose.id)?.figs.length > 1 ? 'couple' : 'solo') : S.advice ? S.advice.kind : 'solo', q = Coach.query(S.scene && S.scene.id, kind);
  $('#sheetCard').innerHTML = `<h3>See similar photos</h3><p>Searches for “${q}”. Your camera picture isn’t sent.</p>` + Coach.links(q).map(l => `<a class="linkBtn" href="${l.url}" target="_blank" rel="noopener noreferrer">${l.name}</a>`).join('') + '<p>See one you like? Take a screenshot, come back and let Sightline copy the pose.</p><button class="btn" id="exCopy">Copy a pose from a photo</button><button class="btn ghost" id="exClose">Close</button>';
  $('#sheet').hidden = false; $('#sheet').onclick = e => { if (e.target.id === 'sheet') e.target.hidden = true; };
  $('#exClose').onclick = () => { $('#sheet').hidden = true; };
  $('#exCopy').onclick = () => { $('#sheet').hidden = true; $('#poseFile').click(); };
}
$('#poseWho').onclick = () => { // the same pose for a man or a woman; for two people every pair
  const P = S.pose, p = P && POSES.find(q => q.id === P.id); if (!p || p.figs.length > 2) { toast('This one is for a group'); return; }
  const own = p.figs.map(f => f.g || 'm').join(''), L = p.figs.length === 1 ? [own, own === 'f' ? 'm' : 'f'] : [own, own[1] + own[0], 'ff', 'mm'].filter((v, i, l) => l.indexOf(v) === i), k = (L.indexOf(P.who || own) + 1) % L.length;
  P.who = k ? L[k] : ''; placePose(); const n = { f: 'Woman', m: 'Man' }; toast((P.who || own).split('').map(c => n[c]).join(' and '), 1200);
};
$('#exBtn').onclick = openExamples;
function drawAdvice() { S.advice = Coach.advise(S.scene, { people: S.people, ...S.live.quality }); }
function drawMatch() { vf.classList.toggle('posing', !!S.pose); }
$('#ideaBtn').onclick = () => openPoses('ideas');

/* =========================================================
   Live mode: keeps scanning while you point the camera
   ========================================================= */
const liveEl = $('#live');
const SPOT_POSE = { solo: 'w-hip', couple: 'c-sidebyside' };
function lerpRect(a, b, t) { return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) }; }
function liveAnalyze() {
  const L = S.live; L.last = performance.now();
  if (!S.trk) return;
  if ((S.speed || 0) > 0.03) return; // too much movement for a sharp read; keep what we have
  const V = { ...S.view }, m = motion().slice();
  const aw = 160, ah = Math.round(aw / ratio());
  const M = analyze(grabView(V, aw, ah).data, aw, ah);
  const k = V.w / aw;
  const toS = b => ({ x: V.x + b.x * k, y: V.y + b.y * k, w: b.w * k, h: b.h * k });
  // symmetry is measured, not guessed: the text-trained model is poor at it
  const ax = Comp.mirrorAxis(M); S.mirror = S.mirror && performance.now() - S.mirror.at < 3000 ? { q: lerp(S.mirror.q, ax.q, 0.5), x: lerp(S.mirror.x, ax.x, 0.6), at: performance.now() } : { ...ax, at: performance.now() };
  if (S.rules) S.rules.symmetry = Comp.symmetryP(S.mirror.q);
  const found = [], rule = ruleNow(); drawCompGuide(M);
  if (AI && AI.canFrame && (L.kinds.shot || L.kinds.detail)) { // the AI rates the proposals one per frame (see rateStep); show its latest pick
    if (!L.job && performance.now() - (L.jobAt || 0) > 1500) {
      const cv = L.jobCv || (L.jobCv = mkCanvas(420, 560)); cv.height = Math.round(420 / ratio()); ctx2d(cv).drawImage(video, V.x, V.y, V.w, V.h, 0, 0, 420, cv.height);
      const C0 = L.kinds.shot ? crops(M, ratio(), 10, PROPOSE) : [];
      if (C0.length && (rule === 'symmetry' || ax.q > 0.34)) for (const f of [0.96, 0.72]) { // crops right on the mirror line
        const cw = Math.min(2 * Math.min(ax.x, 1 - ax.x) * M.w, M.w) * f, ch = cw / ratio(); if (cw < M.w * 0.42 || cw > M.w * 0.93) continue; C0.push({ x: ax.x * M.w - cw / 2, y: (M.h - ch) * 0.5, w: cw, h: ch, score: C0[0].score * 1.4 });
      }
      L.job = { M, m, toS, cv, C: C0.concat(L.kinds.detail ? details(M, ratio(), undefined, 6) : []), i: 0 };
    }
    if (L.best && performance.now() - L.bestAt < 6000) for (const b of L.best) if (L.kinds[b.kind]) found.push({ ...b, r: shifted(b.r, b.t0, m) });
  } else {
    if (L.kinds.shot) shotsFrom(M, ratio(), 2, [0.38, 0.47, 0.56, 0.66]).forEach(b => found.push({ kind: 'shot', r: toS(b), ...describe(M, b, 'shot') }));
    if (L.kinds.detail) detailsFrom(M, ratio(), 1).forEach(b => found.push({ kind: 'detail', r: toS(b), ...describe(M, b, 'detail') }));
  }
  if (!S.pose) {
    const props = (L.kinds.solo || L.kinds.couple) ? findProps(M) : [];
    let used = null, steps;
    for (const kind of ['solo', 'couple']) {
      if (!L.kinds[kind] || S.people > 2 || (S.people === 2 && kind === 'solo') || (S.people === 1 && kind === 'couple')) continue; // fits who is there
      let got = null;
      const B = S.pbox; // people already in view: put the figure on them, at their size
      const sitP = S.seat ? S.seat.filter(q => THING_LABEL[q.id]).reduce((t, q) => t + q.p, 0) : 0, top = S.seat && S.seat[0], st = top && S.people && performance.now() - S.whoAt < 4000 && THING_LABEL[top.id] && (top.p > 0.6 || (sitP > 0.75 && top.p > 0.35)) && (top.id === 'stool' && top.p < 0.7 ? 'chair' : top.id);
      if (B && st && S.people === (kind === 'solo' ? 1 : 2) && performance.now() - B.at < 4000 && B.tors > 0.05) { // they sit on something: a pose for that, on them
        const id = thingPose(st, kind), q = id && POSES.find(p => p.id === id);
        if (q) { const f = q.figs.slice().sort((m1, m2) => m1.x - m2.x)[0], b = poseBounds(q), k = B.tors * V.h / (27 * (f.s ?? 1) * (f.g === 'f' ? 0.94 : 1)); found.push({ kind, r: { x: V.x + B.hipX * V.w + (b.x0 - f.x) * k, y: V.y + B.hipY * V.h + (b.y0 - f.y) * k, w: (b.x1 - b.x0) * k, h: (b.y1 - b.y0) * k }, q: 0.95, poseId: id, thing: { kind: st, box: null } }); continue; }
      }
      if (B && !B.feet && S.people === (kind === 'solo' ? 1 : 2) && performance.now() - B.at < 4000) continue; // get them in the frame first
      if (B && S.people === (kind === 'solo' ? 1 : 2) && B.n === S.people && B.feet && B.h > 0.22 && performance.now() - B.at < 4000) {
        const hh = B.h * V.h, ww = hh * (kind === 'solo' ? 0.36 : 0.74);
        got = { kind, r: { x: V.x + B.cx * V.w - ww / 2, y: V.y + Math.max(0, B.top) * V.h, w: ww, h: hh }, q: 0.9, poseId: spotPoseId(kind) };
      }
      const T = S.things && performance.now() - S.thingsAt < 7000 ? S.things : [];
      if (!got && !S.people) for (const o of T) { // a real sofa, chair, bench, bed or car: the pose goes right on it
        if (o.kind === 'car' && !(S.scene && S.scene.id === 'car')) continue; // not against cars in the street
        if (S.scene && (S.scene.id === 'stairs' || S.scene.also === 'stairs') && (o.kind === 'bench' || o.kind === 'chair')) continue; // stone steps look like a bench
        const id = thingPose(o.kind, kind); if (!id) continue;
        const U = S.thingsV, bx = objectBox(POSES.find(p => p.id === id), { x: o.x, y: o.y * U.h / U.w, w: o.w, h: o.h * U.h / U.w }, U.h / U.w); // in shares of the picture's width
        const vis = visibleShare(bx, { x: 0, y: 0, w: 1, h: U.h / U.w }); if (vis < 0.62 || bx.h < 0.2 || bx.y < -0.02) continue; // the head has to be in the picture
        const b2 = { x: U.x + o.x * U.w, y: U.y + o.y * U.h, w: o.w * U.w, h: o.h * U.h };
        got = { kind, r: shifted({ x: U.x + bx.x * U.w, y: U.y + bx.y * U.w, w: bx.w * U.w, h: bx.h * U.w }, S.thingsM, m), q: 0.95, poseId: id, thing: { kind: o.kind, box: shifted(b2, S.thingsM, m) } }; break;
      }
      const st2 = !got && !S.people && S.scene && (S.scene.id === 'stairs' || S.scene.also === 'stairs') ? steps === undefined ? (steps = findSteps(M)) : steps : null;
      if (st2) { // sit on a real step: its height tells how big a person is there (a step shows about 13 units of the figure)
        const id = POSES.find(p => p.id === (kind === 'couple' ? 'c-steplean' : (POSES.find(q => q.id === store.get('pose', null)) || {}).figs?.[0]?.g === 'm' ? 'm-stairs' : 'w3-stairsit'))?.id, q = POSES.find(p => p.id === id);
        if (q) { const f = q.figs.slice().sort((p1, p2) => p2.y - p1.y)[0], b = poseBounds(q), k2 = st2.d ? clamp(st2.d / 13, M.h * 0.42 / 88, M.h * 0.72 / 88) : M.h * 0.52 / 88, x = clamp(rule === 'symmetry' ? S.mirror.x * M.w : st2.x, (b.x1 - b.x0) / 2 * k2, M.w - (b.x1 - b.x0) / 2 * k2); got = { kind, r: toS({ x: x - (b.x1 - b.x0) / 2 * k2, y: st2.y + (b.y0 - f.y - 3) * k2, w: (b.x1 - b.x0) * k2, h: (b.y1 - b.y0) * k2 }), q: 0.9, poseId: id, step: true }; }
      }
      if (!got) for (const pr of props) { // scenery first: something to lean on or sit on
        if (pr === used || (S.scene && !S.scene.props.includes(pr.type))) continue; // no ledges in the waves, no walls in the sky
        const id = propPoseId(pr.type, kind), bx = placeOnProp(M, pr, id, props.horizon);
        if (bx && visibleShare(bx, { x: 0, y: 0, w: M.w, h: M.h }) > 0.8) { got = { kind, r: toS(bx), poseId: id, flip: bx.flip, prop: pr.type, pa: { pr, w: M.w, h: M.h, hz: props.horizon, bx } }; used = pr; break; }
      }
      if (!got) { const b = findSpot(M, kind, !!S.advice && S.advice.kind === kind, !!S.scene && ['door', 'alley'].includes(S.scene.id), rule ? Comp.personSpot(rule, M) : null); if (b) got = { kind, r: toS(b), q: clamp(b.score / 0.7, 0, 1), rule, poseId: S.scene ? spotPoseId(kind) : undefined }; }
      if (got && POSES.find(p => p.id === got.poseId)?.table) { // at a table: close by, cut off by the bottom of the picture
        const hh = V.h * 0.74, ww = hh * (kind === 'solo' ? 0.4 : 0.8), cx = clamp(got.r.x + got.r.w / 2, V.x + V.w * 0.4, V.x + V.w * 0.6);
        got.r = { x: cx - ww / 2, y: V.y + V.h - hh * 0.86, w: ww, h: hh };
      }
      if (got) found.push(got);
    }
  }
  const q = k => { const f = found.find(f => f.kind === k); return f ? f.q ?? 0.85 : 0; };
  L.quality = { shot: found.some(f => f.kind === 'shot' || f.kind === 'detail') ? 0.7 : 0.2, solo: q('solo'), couple: q('couple') };
  // match with what we already show, so suggestions settle instead of flickering
  for (const c of L.cands) c.hit = false;
  for (const f of found) {
    let best = null, bi = 0;
    for (const c of L.cands) if (c.kind === f.kind && !c.hit) { const v = iou(shifted(c.r, c.t0, m), f.r); if (v > bi) { bi = v; best = c; } }
    if (best && bi > 0.3 && best.prop === f.prop && best.poseId === f.poseId) {
      best.r = lerpRect(shifted(best.r, best.t0, m), f.r, 0.35); best.t0 = m;
      best.conf = Math.min(1, best.conf + 0.34); best.hit = true;
      if (f.name) { best.name = f.name; best.tip = f.tip; best.line = f.line; best.ev = f.ev; }
      if (f.pa) best.pa = f.pa; best.thing = f.thing;
    } else L.cands.push({ id: L.nextId++, kind: f.kind, r: f.r, t0: m, conf: 0.34, hit: true, name: f.name, tip: f.tip, line: f.line, ev: f.ev, poseId: f.poseId, flip: f.flip, prop: f.prop, pa: f.pa, thing: f.thing, step: f.step, rule: f.rule });
  }
  for (const c of L.cands) if (!c.hit) c.conf -= 0.2;
  L.cands = L.cands.filter(c => c.conf > 0 && L.kinds[c.kind] && !(S.pose && (c.kind === 'solo' || c.kind === 'couple')));
}
function rateStep() {
  const L = S.live, J = L.job; if (!J) return false;
  try {
    if (J.i < J.C.length) { rate(J.C[J.i++], J.cv, { x: 0, y: 0, w: J.cv.width, h: J.cv.height }, J.M); return true; }
    const pick = (list, n, kind) => topCrops(list, n).map(b => ({ kind, r: J.toS(b), t0: J.m, ...describe(J.M, b, kind) }));
    const det = pick(J.C.filter(c => c.detail), 1, 'detail'), top = topCrops(J.C.filter(c => !c.detail), AI.placeState === 'ready' ? (S.comp ? 5 : 3) : 2);
    if (AI.placeState === 'ready' && top.length) { // the worker looks at the best few; meanwhile the picture keeps moving
      const k = J.cv.width / J.M.w, keep = mkCanvas(J.cv.width, J.cv.height); ctx2d(keep).drawImage(J.cv, 0, 0); L.job = null; L.jobAt = performance.now() + 60000;
      judgeCrops(keep, top.map(b => Object.assign(b, { cx: b.x * k, cy: b.y * k, cw: b.w * k, ch: b.h * k }))).then(T => {
        L.best = T.slice(0, 2).map(b => { const d = { kind: 'shot', r: J.toS(b), t0: J.m, ...describe(J.M, b, 'shot') }; if (b.rule) { d.name = Comp.RULES[b.rule].name.toLowerCase(); d.tip = Comp.RULES[b.rule].tip; if (b.rule === 'symmetry' || b.rule === 'frame') d.line = null; } return d; }).concat(det); L.bestAt = L.jobAt = performance.now();
      }).catch(() => { L.jobAt = performance.now(); });
      return false;
    }
    L.best = pick(J.C.filter(c => !c.detail), 2, 'shot').concat(det); L.bestAt = performance.now();
  } catch (e) { console.warn(e); }
  L.job = null; L.jobAt = performance.now(); return false;
}
const THING_LABEL = { stool: 'On the stool', brick: 'Sit on the wall', sill: 'In the window', sofa: 'Sit on the sofa', chair: 'Take the chair', bench: 'Sit on the bench', bed: 'Sit on the bed', car: 'Lean on the car', bike: 'Pose with the bike', scooter: 'Sit on the scooter' };
const thingPoses = (thing, n) => POSES.filter(p => p.on && p.on[0] === thing && p.figs.length === n && !p.frame && !p.tags.includes('mine'));
function thingPose(thing, kind) { // your own last pick if it fits, otherwise one for the last figure you used
  const L = thingPoses(thing, kind === 'solo' ? 1 : 2), last = POSES.find(p => p.id === store.get('pose', null)), g = last && last.figs.length === 1 ? last.figs[0].g : 'f';
  const easy = L.filter(p => !/turned/.test(p.id)); // turning the chair around is for later
  return (L.find(p => last && p.id === last.id) || easy.find(p => p.figs.length > 1 || p.figs[0].g === g) || L[0] || {}).id;
}
function spotPoseId(kind) {
  const last = store.get('pose', null), p = last && POSES.find(p => p.id === last);
  if (S.scene) return Coach.posesFor(S.scene, kind, p && p.figs.length === 1 ? p.figs[0].g : 'f')[0];
  if (p && (kind === 'solo' ? p.figs.length === 1 : p.figs.length === 2)) return p.id;
  return SPOT_POSE[kind];
}
// where the pose image goes so its figure fills a spot rect (all in vf pixels)
function poseBoxFor(id, sx, sy, sw, sh) {
  const b = poseBounds(POSES.find(p => p.id === id));
  const H = sh / ((b.y1 - b.y0) / 133), W = H * 100 / 133;
  return { x: sx + sw / 2 - (b.x0 + b.x1) / 2 / 100 * W, y: sy + sh - b.y1 / 133 * H, w: W, h: H };
}
function visibleShare(R, V) {
  const ix = Math.max(0, Math.min(R.x + R.w, V.x + V.w) - Math.max(R.x, V.x));
  const iy = Math.max(0, Math.min(R.y + R.h, V.y + V.h) - Math.max(R.y, V.y));
  return ix * iy / (R.w * R.h);
}
function setShown(el, on) { if (el.hidden === on) el.hidden = !on; }
function renderLive() {
  const L = S.live, on = S.tips && !S.sug && !S.looking && !S.pose; setShown(liveEl, on); L.top = null; if (!on) return;
  const V = S.view, s = S.vfW / V.w, m = motion();
  const ready = L.cands.map(c => ({ c, R: shifted(c.r, c.t0, m) }))
    .filter(o => o.c.conf >= 0.6 && visibleShare(o.R, V) > 0.7)
    .sort((a, b) => b.c.conf - a.c.conf);
  // keep the screen calm: one thing, and it stays until something else is clearly better
  const fk = S.advice && S.advice.kind, want = fk === 'solo' ? ['solo', 'shot', 'couple'] : fk === 'couple' || fk === 'group' ? ['couple', 'shot', 'solo'] : ['shot', 'solo', 'couple'];
  const now = ready.find(o => o.c.id === L.topId), top = now || want.map(k => ready.find(o => o.c.kind === k)).find(Boolean), shown = top ? [top] : [];
  L.topId = top ? top.c.id : 0; L.top = top ? top.c : null;
  const keep = new Set();
  for (const { c, R } of shown) {
    keep.add(String(c.id));
    let el = liveEl.querySelector(`[data-id="${c.id}"]`);
    const x = (R.x - V.x) * s, y = (R.y - V.y) * s, w = R.w * s, h = R.h * s;
    if (!el) {
      el = document.createElement('button');
      el.dataset.id = c.id;
      if (c.kind === 'shot' || c.kind === 'detail') {
        el.className = 'cand ' + c.kind; el.innerHTML = `<b></b><i class="ln" hidden></i>`;
        el.setAttribute('aria-label', c.kind === 'shot' ? 'Use this shot' : 'Use this detail');
      }
      else {
        const id = c.poseId || spotPoseId(c.kind); el.dataset.pose = id;
        el.className = 'spot' + (c.prop ? ' prop' : '');
        el.innerHTML = `<img src="${poseURL(POSES.find(p => p.id === id), c.flip, !!c.thing)}" alt="">`;
        el.setAttribute('aria-label', c.kind === 'solo' ? 'Place one person here' : 'Place a couple here');
      }
      liveEl.appendChild(el);
    }
    el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    el.style.width = w + 'px'; el.style.height = h + 'px';
    el.style.opacity = clamp((c.conf - 0.45) / 0.45, 0.4, 1);
    if (c.kind === 'shot' || c.kind === 'detail') {
    }
    if (c.kind === 'solo' || c.kind === 'couple') {
      const pb = c.prop ? { x: 0, y: 0, w, h } : poseBoxFor(el.dataset.pose, 0, 0, w, h), img = el.firstChild;
      img.style.left = pb.x + 'px'; img.style.top = pb.y + 'px'; img.style.width = pb.w + 'px'; img.style.height = pb.h + 'px';
    }
  }
  for (const el of [...liveEl.children]) if (!keep.has(el.dataset.id)) el.remove();
}
liveEl.addEventListener('pointerdown', e => { if (e.target.closest('button')) e.stopPropagation(); });
liveEl.addEventListener('click', e => {
  const el = e.target.closest('button'), c = el && S.live.cands.find(c => String(c.id) === el.dataset.id); if (c) showFind({ list: [c], idx: 0 });
});
function useSpot(c) { // put the figure where it was found
  const R = shifted(c.r, c.t0), V = S.view, s = S.vfW / V.w, id = c.poseId || spotPoseId(c.kind);
  const pb = c.prop ? { x: (R.x - V.x) * s, y: (R.y - V.y) * s, w: R.w * s, h: R.h * s } : poseBoxFor(id, (R.x - V.x) * s, (R.y - V.y) * s, R.w * s, R.h * s);
  setPose(id); S.pose.flip = !!c.flip;
  // remember the spot, so other poses can be tried in exactly the same place
  S.poseCtx = { kind: c.kind, prop: c.prop, pa: c.pa, box: pb, flip: !!c.flip };
  if (c.thing && !c.thing.box) S.poseCtx.thing = { kind: c.thing.kind, box: null };
  else if (c.thing) { const b = shifted(c.thing.box, c.t0); S.poseCtx.thing = { kind: c.thing.kind, box: { x: (b.x - V.x) * s, y: (b.y - V.y) * s, w: b.w * s, h: b.h * s } }; }
  S.pose.x = (pb.x + pb.w / 2) / S.vfW; S.pose.y = (pb.y + pb.h / 2) / S.vfH; S.pose.h = pb.h / S.vfH;
  store.set('poseState', { x: S.pose.x, y: S.pose.y, h: S.pose.h }); placePose();
  S.figTip = placeName() + (S.scene ? spotLabel(c).toLowerCase() : spotLabel(c)); S.figTipTo = performance.now() + 4500;
}
function syncLive() {
  $('#liveBtn').setAttribute('aria-pressed', S.tips); if (!S.live.on) { S.live.cands = []; liveEl.innerHTML = ''; }
}
$('#liveBtn').onclick = () => { S.tips = !S.tips; store.set('tips', S.tips); if (!S.looking) S.live.on = S.tips; syncLive(); };
/* who should be in the photo */
const WHO = [['auto', 'Who: auto'], ['solo', 'One person'], ['couple', 'Two people'], ['view', 'Nobody']]; S.whoPick = store.get('whoPick', 'auto');
function syncWho() { const w = S.whoPick, b = $('#whoBtn'); Object.assign(S.live.kinds, { shot: true, detail: true, solo: w === 'auto' || w === 'solo', couple: w === 'auto' || w === 'couple' }); b.querySelector('span').textContent = (WHO.find(x => x[0] === w) || WHO[0])[1]; b.classList.toggle('on', w !== 'auto'); S.live.cands = []; }
$('#whoBtn').onclick = () => { S.whoPick = WHO[(WHO.findIndex(x => x[0] === S.whoPick) + 1) % WHO.length][0]; store.set('whoPick', S.whoPick); syncWho(); };
syncWho();
/* everything else behind one button */
const panel = $('#panel'), showPanel = on => { panel.hidden = !on; $('#moreBtn').setAttribute('aria-expanded', on); };
$('#moreBtn').onclick = () => showPanel(panel.hidden);
panel.addEventListener('click', e => { const b = e.target.closest('button'); if (!b ? e.target === panel : !['whoBtn', 'styleRule', 'gridBtn', 'liveBtn'].includes(b.id)) showPanel(false); });
vf.addEventListener('pointerdown', () => { if (!$('#ctl').hidden) { $('#ctl').hidden = true; requestAnimationFrame(layout); } });

/* ---------- exposure and colour styles
   The browser can rarely set the camera's real exposure, so these are applied to the picture: shown live
   on the viewfinder and handed to the editor as starting adjustments (which you can still change). */
const STYLES = [
  { id: 'natural', name: 'Natural', warm: 0, tone: 0, sat: 0 },
  { id: 'warm', name: 'Warm', warm: 0.35, tone: 0.1, sat: 0.08 },
  { id: 'golden', name: 'Golden', warm: 0.7, tone: 0.2, sat: 0.16 },
  { id: 'cool', name: 'Cool', warm: -0.45, tone: 0.06, sat: 0 },
  { id: 'punchy', name: 'Punchy', warm: 0.05, tone: 0.55, sat: 0.25 },
  { id: 'soft', name: 'Soft', warm: 0.12, tone: -0.4, sat: -0.1 },
  { id: 'muted', name: 'Muted', warm: 0, tone: -0.12, sat: -0.42 },
  { id: 'mono', name: 'Mono', warm: 0, tone: 0.3, sat: -1 }
];
S.ev = 0; S.style = store.get('style', 'natural'); S.hwEv = false;
const tint = document.createElement('div'); tint.id = 'styleTint'; video.after(tint);
function applyExposure() {
  const st = STYLES.find(x => x.id === S.style) || STYLES[0];
  const track = S.stream?.getVideoTracks()[0], caps = track?.getCapabilities?.() || {};
  S.hwEv = !!caps.exposureCompensation;
  if (S.hwEv) track.applyConstraints({ advanced: [{ exposureCompensation: clamp(S.ev, caps.exposureCompensation.min, caps.exposureCompensation.max) }] }).catch(() => { S.hwEv = false; });
  // warmth as per-channel gains, the same ones the editor uses
  const g = [1 + st.warm * 0.1, 1, 1 - st.warm * 0.12], m = Math.max(...g);
  const bright = (S.hwEv ? 1 : Math.pow(2, S.ev)) * m;
  video.style.filter = (bright !== 1 || st.tone || st.sat) ? `brightness(${bright.toFixed(3)}) contrast(${(1 + st.tone * 0.3).toFixed(3)}) saturate(${(1 + st.sat).toFixed(3)})` : '';
  tint.style.background = st.warm ? `rgb(${g.map(v => Math.round(v / m * 255)).join(',')})` : 'transparent';
  $('#evLbl').textContent = S.ev ? (S.ev > 0 ? '+' : '') + S.ev.toFixed(1) : '';
  $('#evBtn').classList.toggle('on', !!S.ev); $('#styleBtn').classList.toggle('on', S.style !== 'natural');
}
function styleAdjust() { // what the editor starts with
  const st = STYLES.find(x => x.id === S.style) || STYLES[0], a = {};
  if (S.ev && !S.hwEv) a.exposure = Math.round(clamp(S.ev / 1.4 * 100, -100, 100));
  if (st.warm) a.warmth = Math.round(st.warm * 100);
  if (st.tone) a.contrast = Math.round(st.tone * 60);
  if (st.sat) a.saturation = Math.round(st.sat * 100);
  return a;
}
function showCtl(which) {
  const open = $('#ctl').hidden || $('#' + which).hidden;
  $('#ctl').hidden = !open; $('#ctlEv').hidden = which !== 'ctlEv'; $('#ctlStyle').hidden = which !== 'ctlStyle';
  if (open && which === 'ctlStyle') $('#ctlStyle').innerHTML = STYLES.map(x => `<button data-st="${x.id}" class="${x.id === S.style ? 'on' : ''}"><i class="sw ${x.id}"></i>${x.name}</button>`).join('');
  requestAnimationFrame(layout);
}
$('#evBtn').onclick = () => showCtl('ctlEv');
$('#styleBtn').onclick = () => showCtl('ctlStyle');
$('#evRange').oninput = e => { S.ev = +e.target.value; $('#evVal').textContent = (S.ev > 0 ? '+' : '') + S.ev.toFixed(1); applyExposure(); };
$('#evRange').ondblclick = () => { S.ev = 0; $('#evRange').value = 0; $('#evVal').textContent = '0.0'; applyExposure(); };
$('#ctlStyle').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  S.style = b.dataset.st; store.set('style', S.style); applyExposure();
  $('#ctlStyle').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
});
function suggestEv(ev, why) { // used when a find wants a different exposure, like glittering water
  if (S.ev || !ev) return;
  S.ev = ev; $('#evRange').value = ev; $('#evVal').textContent = ev.toFixed(1); applyExposure();
  toast(`${why}: exposure ${ev > 0 ? '+' : ''}${ev.toFixed(1)}`, 2200);
}

/* ---------- level line: keeps the horizon straight using the phone's tilt sensor */
const levelEl = $('#level');
let motionAsked = false, tilt = null, pitch = null;
function enableMotion() {
  if (motionAsked) return; motionAsked = true;
  const listen = () => addEventListener('devicemotion', e => {
    const g = e.accelerationIncludingGravity;
    if (!g || g.x == null || g.y == null) return;
    { // how far the camera looks up (+) or down (-); iPhones report gravity with the opposite sign to Android
      const s = isIOS ? 1 : -1, p = Math.atan2(s * (g.z || 0), Math.hypot(g.x, g.y)) * 180 / Math.PI;
      pitch = pitch == null ? p : lerp(pitch, p, 0.2);
    }
    if (Math.abs(g.z || 0) > 8.3) { tilt = null; return; } // phone lying flat
    let a = Math.atan2(g.x, g.y) * 180 / Math.PI;
    if (a > 90) a -= 180; if (a < -90) a += 180; // some browsers report the axes inverted
    tilt = tilt == null ? a : lerp(tilt, a, 0.25);
  });
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) DeviceMotionEvent.requestPermission().then(r => { if (r === 'granted') listen(); }).catch(() => {});
    else listen();
  } catch {}
}
function drawLevel() {
  const on = tilt != null && S.grid && Math.abs(tilt) < 30;
  setShown(levelEl, on); if (!on) return;
  const level = Math.abs(tilt) < 1.2;
  levelEl.classList.toggle('ok', level);
  levelEl.style.transform = `translate(-50%, -50%) rotate(${level ? 0 : tilt}deg)`;
}
vf.addEventListener('pointerdown', enableMotion, { once: true });

/* ---------- top bar */
function syncTop() {
  $('#ratioLbl').textContent = RATIOS[S.ratioIdx].l;
  $('#gridBtn').setAttribute('aria-pressed', S.grid);
  vf.classList.toggle('noGrid', !S.grid);
  const t = TIMERS[S.timerIdx];
  $('#timerLbl').textContent = t ? t + 's' : '';
  $('#timerBtn').style.color = t ? 'var(--y)' : '';
}
$('#ratioBtn').onclick = () => {
  S.ratioIdx = (S.ratioIdx + 1) % RATIOS.length; store.set('ratio', S.ratioIdx);
  cancelSug(); S.anim = null;
  syncTop(); layout();
  if (S.vw) S.view = centered(S.zoom);
};
$('#gridBtn').onclick = () => { S.grid = !S.grid; store.set('grid', S.grid); syncTop(); };
$('#timerBtn').onclick = () => { S.timerIdx = (S.timerIdx + 1) % TIMERS.length; store.set('timer', S.timerIdx); syncTop(); toast(TIMERS[S.timerIdx] ? `Timer: ${TIMERS[S.timerIdx]} seconds` : 'Timer off', 1200); };
syncTop(); syncLive();

/* =========================================================
   Poses: a see-through mannequin to copy
   ========================================================= */
const { POSES, CATS, poseURL, poseBounds, poseLimbs, placeFigs, objectBox } = window.SightlinePoses;
const { IDEAS, ideaURL } = window.SightlineIdeas;
const poseLayer = $('#poseLayer');
let poseCat = 'all';
const favs = new Set(store.get('favPoses', []));
function setPose(id) {
  const p = POSES.find(p => p.id === id);
  if (!p) { clearPose(); return; }
  const saved = store.get('poseState', null);
  S.pose = { id, x: saved?.x ?? 0.5, y: saved?.y ?? 0.52, h: saved?.h ?? 0.9, flip: false, op: store.get('poseOp', 60) };
  if (p.frame) Object.assign(S.pose, { x: 0.5, y: 0.5, h: 1 }); // its own edges are the edges of the picture
  if (p.shot) { const q = p.shot, r = ratio(), f = Math.max(1, r / q.aspect); Object.assign(S.pose, { h: q.h * f, x: 0.5 + (q.x - q.aspect / 2) * f / r, y: 0.5 + (q.y - 0.5) * f }); } // as big and in the same place as in the photo it came from
  store.set('pose', id);
  poseLayer.innerHTML = `<img src="${poseURL(p, false, !!(p.on && ['mirror', 'pool', 'poolin', 'poolview'].includes(p.on[0])))}" alt="" draggable="false">`;
  poseLayer.hidden = false; $('#poseBar').hidden = false; $('#poseBtn').classList.add('on'); scanBtn.classList.add('x'); S.match = null; S.angle = null; S.figTipTo = 0;
  $('#poseOpacity').value = S.pose.op;
  placePose();
  requestAnimationFrame(layout);
}
/* ---------- pose ideas for the spot that was tapped */
function ideasForSpot(ctx) {
  const n = ctx.kind === 'couple' ? 2 : 1;
  const last = POSES.find(p => p.id === store.get('pose', null));
  const g = last && last.figs.length === 1 ? last.figs[0].g : null;
  let list = ctx.thing ? thingPoses(ctx.thing.kind, n) : POSES.filter(p => p.figs.length === n && (ctx.prop ? p.fit === ctx.prop : !p.fit && !p.on && !p.frame && !p.tags.includes('selfie')));
  if (g && n === 1) list = list.filter(p => p.figs[0].g === g).concat(list.filter(p => p.figs[0].g !== g));
  if (S.scene && !ctx.prop && !ctx.thing) { // poses that suit this kind of place come first
    const fit = Coach.posesFor(S.scene, n === 2 ? 'couple' : 'solo', g || 'f').map(id => POSES.find(p => p.id === id)).filter(p => p && p.figs.length === n);
    list = fit.concat(list.filter(p => !fit.includes(p)));
  }
  return list.slice(0, 14);
}
function refitPose(id) {
  const ctx = S.poseCtx, p = POSES.find(q => q.id === id); if (!ctx || !p || !S.pose) return;
  let box = null, flip = ctx.flip;
  if (ctx.thing && ctx.thing.box && p.on && p.on[0] === ctx.thing.kind) { const r = objectBox(p, ctx.thing.box, S.vfH); box = poseBoxFor(id, r.x, r.y, r.w, r.h); }
  if (ctx.prop && ctx.pa) { // same wall, ledge or rail: let the new pose find its own contact point
    const { pr, w, h, hz, bx } = ctx.pa, k = ctx.box.w / bx.w, ox = ctx.box.x - bx.x * k, oy = ctx.box.y - bx.y * k;
    const nb = placeOnProp({ w, h }, pr, id, hz);
    if (nb) { box = { x: ox + nb.x * k, y: oy + nb.y * k, w: nb.w * k, h: nb.h * k }; flip = nb.flip; }
  }
  if (!box) { // keep the figure standing on the same spot at the same height
    const ob = poseBounds(POSES.find(q => q.id === S.pose.id)), b = poseBounds(p), cb = ctx.box;
    const figH = (ob.y1 - ob.y0) / 133 * cb.h, foot = cb.y + ob.y1 / 133 * cb.h, mid = cb.x + (ob.x0 + ob.x1) / 200 * cb.w;
    const Hn = figH / ((b.y1 - b.y0) / 133), Wn = Hn * 100 / 133;
    box = { x: mid - (b.x0 + b.x1) / 200 * Wn, y: foot - b.y1 / 133 * Hn, w: Wn, h: Hn };
  }
  const op = S.pose.op;
  setPose(id);
  Object.assign(S.pose, { x: (box.x + box.w / 2) / S.vfW, y: (box.y + box.h / 2) / S.vfH, h: box.h / S.vfH, flip, op });
  store.set('poseState', { x: S.pose.x, y: S.pose.y, h: S.pose.h });
  placePose(); showPoseIdeas();
}
function showPoseIdeas() {
  const el = $('#poseIdeas'), ctx = S.poseCtx;
  if (!ctx || !S.pose) { el.hidden = true; return; }
  const list = ideasForSpot(ctx);
  if (list.length < 2) { el.hidden = true; return; }
  el.innerHTML = `<span>${ctx.thing ? { stool: 'Stool poses', brick: 'Wall poses', sill: 'Window poses', sofa: 'Sofa poses', chair: 'Chair poses', bench: 'Bench poses', bed: 'Bed poses', car: 'Car poses', bike: 'Bike poses', scooter: 'Scooter poses' }[ctx.thing.kind] : ctx.prop ? { wall: 'Wall poses', ledge: 'Ledge poses', rail: 'Rail poses' }[ctx.prop] : ctx.kind === 'couple' ? 'Couple poses' : 'Poses'}</span>` +
    list.map(p => `<button data-pose="${p.id}" class="${p.id === S.pose.id ? 'on' : ''}" aria-label="${p.name}"><img src="${poseURL(p)}" alt="" draggable="false"></button>`).join('') +
    `<button class="x" aria-label="All poses">All</button>`;
  el.hidden = false;
}
$('#poseIdeas').addEventListener('pointerdown', e => e.stopPropagation());
$('#poseIdeas').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.classList.contains('x')) { $('#poseIdeas').hidden = true; openPoses(); return; }
  refitPose(b.dataset.pose);
  toast(POSES.find(p => p.id === b.dataset.pose).name, 1200);
});

function clearPose(keep) { // keep: remember it as your last pick
  S.poseCtx = null; $('#poseIdeas').hidden = true;
  S.pose = null; S.match = null; vf.classList.remove('posing'); shutter.classList.remove('ready'); if (!S.sug) { scanBtn.classList.remove('x'); $('#nextIdea').hidden = true; } S.find = null; poseLayer.hidden = true; poseLayer.innerHTML = '';
  $('#poseBar').hidden = true; $('#poseBtn').classList.remove('on');
  if (!keep) store.set('pose', null);
  requestAnimationFrame(layout);
}
function placePose() {
  const P = S.pose; if (!P || !S.vfW) return;
  const h = P.h * S.vfH, w = h * 100 / 133;
  poseLayer.style.width = w + 'px'; poseLayer.style.height = h + 'px';
  poseLayer.style.transform = `translate3d(${P.x * S.vfW - w / 2}px, ${P.y * S.vfH - h / 2}px, 0)`;
  // mirrored poses are drawn mirrored (a CSS flip spoils the lighting filter in some browsers)
  const img = poseLayer.firstChild, PP = POSES.find(p => p.id === P.id), want = poseURL(PP, P.flip, !!(PP.on && ['mirror', 'pool', 'poolin', 'poolview'].includes(PP.on[0])) || !!(S.poseCtx && S.poseCtx.thing && PP.on && PP.on[0] === S.poseCtx.thing.kind), null, P.who || '');
  if (img && img.getAttribute('src') !== want) img.setAttribute('src', want);
  poseLayer.style.opacity = P.op / 100;
}
/* ---------- your own poses: copied from a photo you pick. The photo stays on the phone and isn't kept, only the pose and a cut-out of the furniture are */
function withCut(pose, cut) { if (cut) pose.cut = { href: cut.href, x: cut.x, y: cut.y, w: cut.w, h: cut.h }; return placeFigs(pose); }
const mine = store.get('minePoses', []); POSES.push(...mine);
function saveMine() { // cut-outs take room: if the phone's storage is full, the oldest ones go back to drawn furniture
  const L = POSES.filter(p => p.tags.includes('mine'));
  for (;;) { try { localStorage.setItem('sl.minePoses', JSON.stringify(L)); return; } catch { const o = L.find(p => p.cut); if (!o) return; delete o.cut; } }
}
async function copyPose(file) {
  if (!file) return;
  const url = URL.createObjectURL(file), img = new Image();
  const close = sheet('<h3>Copying the pose</h3><p>Looking for people in your photo…</p>');
  try {
    img.src = url; await img.decode(); await nextFrame();
    await AI.loadPose(); await AI.loadFace().catch(() => {});
    const found = AI.photoPeople(img) || [];
    if (!found.length) { close(); sheet('<h3>No clear pose found</h3><p>Pick a photo where the whole person is easy to see, without a collage or text over it.</p><button class="btn" data-x>OK</button>', (c, x) => { c.querySelector('[data-x]').onclick = x; }); return; }
    const look = await AI.seatOf(img, found).catch(() => null), p = id => look.who.find(w => w.id === id).p;
    if (look && found.length === 2 && p('solo') > 0.8) found.length = 1; // a second body where there's only one person
    if (look && look.view[0].id === 'back' && look.view[0].p > 0.8) found.forEach((o, i) => { if (Math.abs(Coach.figureFrom(o.lm, o.wl, img.naturalWidth / img.naturalHeight).fig.yaw) < 60) found[i] = Coach.turnAround(o); });
    const knees = found.map(o => Coach.figureFrom(o.lm, o.wl, img.naturalWidth / img.naturalHeight)), sits = knees.some(k => k.knee > 50 || !k.whole) || (look && look.seat[0].p > 0.7);
    let seat = look && sits ? look.seat[0].id : 'none', cut = null;
    if (!['none', 'floor', 'steps', 'brick', 'sill'].includes(seat)) { await AI.loadObjects().catch(() => {}); let o = null; try { o = (AI.objects(img) || []).find(t => t.kind === seat && t.p > 0.45); } catch {} cut = await AI.cutout(img, seat, found.length && o && o.h > 0.25 ? o : null).catch(e => { console.warn(e); return null; }); }
    let real = !!cut; const low = look && look.angle[0].id !== 'eye' && look.angle[0].p > 0.6 ? look.angle[0].id : '';
    const hug = found.length === 1 && AI.facesAt(img, found[0].lm) > 1;
    const asp = img.naturalWidth / img.naturalHeight, id = 'mine-' + Date.now().toString(36), n0 = POSES.filter(p => p.tags.includes('mine')).length + 1;
    let sex = found.map((_, i) => found.length === 1 ? 'f' : i % 2 ? 'm' : 'f'), pose;
    let turn = 0; const build = () => { pose = withCut(Coach.poseFrom(found, asp, sex, id + (turn++ ? '-' + turn : ''), `My pose ${n0}`, seat), real ? cut : null); if (low) pose.view = low; };
    const draw = () => {
      build();
      sheet(`<h3>Copy this pose?</h3><div class="copyRow"><img src="${url}" alt="Your photo"><img src="${poseURL(pose)}" alt="The pose"></div>
        ${hug ? '<p>I see two people, but they hold each other so close that I can trace only one. A couple pose from the list may fit better.</p>' : ''}
        ${pose.whole ? '' : '<p>The legs aren’t fully in the photo, so they’re a guess.</p>'}
        <div class="segRow">${sex.map((g, i) => `<button data-g="${i}">${sex.length > 1 ? ['Left', 'Middle', 'Right'][sex.length === 2 && i ? 2 : i] + ': ' : ''}${g === 'f' ? 'Woman' : 'Man'}</button>`).join('')}</div>
        ${found.length === 1 ? `<button class="linkTxt" data-two>${hug ? 'Show couple poses' : 'Two people in your photo?'}</button>` : ''}
        ${hug || (look && found.length === 1 && p('couple') > 0.6) ? `<div class="hugRow">${['c3-noses', 'c7-chinontop', 'c5-wrapped', 'c3-legpop', 'c3-cheekkiss', 'c7-chest', 'c3-tiptoe'].map(id => POSES.find(q => q.id === id)).filter(Boolean).map(q => `<button data-hug="${q.id}" aria-label="${q.name}"><img src="${poseURL(q)}" alt=""></button>`).join('')}</div>` : ''}
        <div class="seatRow">${cut ? `<button data-real class="${real ? 'on' : ''}">As in the photo</button>` : ''}${[['none', 'Nothing'], ['sofa', 'Sofa'], ['chair', 'Chair'], ['stool', 'Stool'], ['bench', 'Bench'], ['bed', 'Bed'], ['brick', 'Wall'], ['sill', 'Window'], ['floor', 'Floor']].map(([k, n]) => `<button data-seat="${k}" class="${!real && k === (seat === 'steps' ? 'none' : seat) ? 'on' : ''}">${n}</button>`).join('')}</div>
        <button class="btn" data-ok>Use this pose</button><button class="btn ghost" data-no>Cancel</button>`, (c, x) => {
        const done = () => { x(); URL.revokeObjectURL(url); };
        c.querySelectorAll('[data-g]').forEach(b => { b.onclick = () => { const i = +b.dataset.g; sex[i] = sex[i] === 'f' ? 'm' : 'f'; draw(); }; });
        c.querySelectorAll('[data-seat]').forEach(b => { b.onclick = () => { seat = b.dataset.seat; real = false; draw(); }; });
        const rb = c.querySelector('[data-real]'); if (rb) rb.onclick = () => { real = true; draw(); };
        c.querySelectorAll('[data-hug]').forEach(b => { b.onclick = async () => { done(); show('cam'); if (!S.stream) await openCamera(); S.poseCtx = null; setPose(b.dataset.hug); }; });
        const two = c.querySelector('[data-two]');
        if (two) two.onclick = () => { done(); openPoses('couples'); toast('People who hold each other tight can look like one person. Pick the couple pose that comes closest.', 4200); };
        c.querySelector('[data-no]').onclick = done; $('#sheet').onclick = e => { if (e.target.id === 'sheet') done(); };
        c.querySelector('[data-ok]').onclick = async () => {
          done(); POSES.push(pose); saveMine(); poseCat = 'mine'; keepCat = true;
          show('cam'); if (!S.stream) await openCamera();
          setPose(pose.id); toast(pose.view === 'low' ? 'Same size and place as in your photo. It looks shot from low down: hold the phone at hip height.' : pose.view === 'high' ? 'Same size and place as in your photo. It looks shot from above: hold the phone high.' : 'Same size and place as in your photo. Saved under My poses.', 4200);
        };
      });
    };
    draw();
  } catch (e) { console.warn(e); close(); toast('Couldn’t read that photo'); URL.revokeObjectURL(url); }
}
$('#poseFile').onchange = e => { const f = e.target.files[0]; e.target.value = ''; copyPose(f); };
$('#poseCopy').onclick = () => $('#poseFile').click();
/* the first tab holds poses for the place in view; couples come first when two people are in view */
function hereList() {
  const seen = S.things && performance.now() - S.thingsAt < 20000 && S.things.find(t => t.kind !== 'car' || (S.scene && S.scene.id === 'car')), on = seen ? POSES.filter(p => p.on && p.on[0] === seen.kind && !p.frame && !p.tags.includes('mine')) : [];
  const solo = S.scene ? Coach.posesFor(S.scene, 'solo', 'f') : [], two = S.scene ? Coach.posesFor(S.scene, 'couple') : [], ids = S.people === 2 ? two.concat(solo) : solo.slice(0, 3).concat(two.slice(0, 3), solo.slice(3), two.slice(3));
  const close = ['w5-facehands', 'm5-collar', 'c5-wrapped', 'w5-over', 'm5-edge', 'w5-nohead']; // half in frame works anywhere
  return !S.scene && !on.length ? [] : [...new Set(on.map(p => p.id).concat(ids, close))].map(id => POSES.find(p => p.id === id)).filter(Boolean);
}
let hereKey = '', keepCat = false;
function openPoses(cat) {
  if (cat) poseCat = cat;
  else if (keepCat) keepCat = false; // just copied one: stay with My poses
  else if (S.scene && S.scene.key !== hereKey) poseCat = 'here'; // a new place: start there, after that keep what you picked
  else if (!S.scene && S.people === 2 && hereKey !== '2') poseCat = 'couples';
  if (S.scene) hereKey = S.scene.key; else { if (poseCat === 'here') poseCat = 'all'; if (S.people === 2) hereKey = '2'; }
  const T = S.things && performance.now() - S.thingsAt < 20000 && S.things[0];
  if (T && AI && !S.people && (!S.cut || S.cut.at !== S.thingsAt)) { // cards show the pose on your own sofa instead of a drawn one
    const at = S.thingsAt; S.cut = { at }; const keep = mkCanvas(objCv.width, objCv.height); ctx2d(keep).drawImage(objCv, 0, 0);
    AI.cutout(keep, T.kind, T).then(c => { if (c && S.cut.at === at) { S.cut = { at, id: Math.round(at), kind: T.kind, href: c.href, a: c.w * keep.width / (c.h * keep.height) }; if (S.screen === 'poses' && poseCat === 'here') renderPoses(); } }).catch(() => {});
  }
  show('poses'); renderPoses(); $('#poseGrid').scrollTop = 0; $('#poseCats').scrollLeft = 0;
}
function renderPoses() {
  $('#poseCats').innerHTML = (S.scene ? [['here', 'Here: ' + S.scene.name]] : []).concat(CATS).map(([k, n]) => `<button data-cat="${k}" class="${poseCat === k ? 'on' : ''}">${n}</button>`).join('');
  $('#poses h2').textContent = poseCat === 'ideas' ? 'Photo ideas' : 'Poses';
  if (poseCat === 'ideas') {
    $('#poseGrid').innerHTML = IDEAS.map(i => `<button class="poseCard idea" data-idea="${i.id}">
      <img src="${ideaURL(i)}" alt="" loading="lazy" draggable="false"><b>${i.name}</b><small>${i.tip}</small></button>`).join('');
    $('#poseEmpty').hidden = true; $('#poseCount').textContent = `${IDEAS.length} ideas`;
    return;
  }
  const list = poseCat === 'here' ? hereList() : POSES.filter(p => poseCat === 'all' || (poseCat === 'fav' ? favs.has(p.id) : p.tags.includes(poseCat)));
  const who = p => p.figs.length > 2 ? `${p.figs.length} people` : p.figs.length === 2 ? 'Two people' : (p.figs[0].g === 'f' ? 'Woman' : 'Man');
  $('#poseGrid').innerHTML = list.map(p => `<button class="poseCard${S.pose?.id === p.id ? ' on' : ''}" data-pose="${p.id}">
      <img src="${poseURL(p, false, false, poseCat === 'here' && S.cut && S.cut.href && p.on && p.on[0] === S.cut.kind ? S.cut : null)}" alt="" loading="lazy" draggable="false"><b>${p.name}</b><small>${who(p)}</small>
      ${p.tags.includes('mine') ? `<span class="fav del" data-del="${p.id}" role="button" aria-label="Delete"><i>✕</i></span>` : ''}<span class="fav${favs.has(p.id) ? ' on' : ''}" data-fav="${p.id}" role="button" aria-label="Favourite"><i>♥</i></span></button>`).join('');
  $('#poseEmpty').textContent = poseCat === 'mine' ? 'Copy a pose from any photo or screenshot with the button above. It’ll be kept here.' : 'Tap the ♥ on any pose to keep it here.';
  $('#poseEmpty').hidden = list.length > 0;
  $('#poseCount').textContent = `${POSES.length} poses`;
}
$('#poseCats').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  poseCat = b.dataset.cat; renderPoses();
  $('#poseGrid').scrollTop = 0;
  $(`[data-cat="${poseCat}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
};
$('#poseGrid').onclick = e => {
  const del = e.target.closest('[data-del]');
  if (del) {
    confirmSheet('Delete this pose?', 'It’ll be removed from My poses.', 'Delete').then(ok => {
      if (!ok) return; const i = POSES.findIndex(p => p.id === del.dataset.del); if (i >= 0) POSES.splice(i, 1);
      if (S.pose && S.pose.id === del.dataset.del) clearPose(); saveMine(); renderPoses();
    }); return;
  }
  const f = e.target.closest('[data-fav]');
  if (f) {
    const id = f.dataset.fav;
    favs.has(id) ? favs.delete(id) : favs.add(id);
    store.set('favPoses', [...favs]); renderPoses(); return;
  }
  const idea = e.target.closest('[data-idea]');
  if (idea) { applyIdea(idea.dataset.idea); return; }
  const b = e.target.closest('[data-pose]'); if (!b) return;
  S.poseCtx = null; $('#poseIdeas').hidden = true; // picked from the list: no longer tied to a spot
  setPose(b.dataset.pose);
  backToCamera();
  toast(POSES.find(p => p.id === b.dataset.pose)?.frame ? 'Come close: the edges of the picture crop the figure on purpose.' : 'Drag to move the pose. Pinch to resize it.', 2800);
};
$('#posesBack').onclick = () => backToCamera();

/* ---------- photo ideas: set the camera up for a kind of photo and keep the tip on screen */
function showIdeaTip(idea) {
  const el = $('#ideaTip'); el.hidden = !idea; if (!idea) return;
  el.querySelector('b').textContent = idea.name; el.querySelector('span').textContent = idea.tip;
}
function endIdea() { // also undo the exposure the idea asked for, unless it was changed by hand since
  if (S.idea && S.idea.ev && S.ev === S.idea.ev) { S.ev = 0; $('#evRange').value = 0; $('#evVal').textContent = '0.0'; applyExposure(); }
  S.idea = null; showIdeaTip(null);
}
async function applyIdea(id) {
  const idea = IDEAS.find(i => i.id === id); if (!idea) return;
  show('cam');
  if (!S.stream) await openCamera();
  if (!S.stream) return;
  endIdea(); cancelSug(true); S.follow = false; S.anim = null;
  setHint(DEFAULT_HINT);
  const lens = idea.front ? 'front' : idea.zoom === 0.5 && S.ultraId ? 'ultra' : 'wide', z = lens === 'wide' ? Math.max(1, idea.zoom) : 1;
  if (lens !== S.lens) {
    S.zoom = z; buildZoomBar.key = '';
    try { await startCamera(lens); } catch { toast('Couldn’t switch cameras'); try { await startCamera('wide'); } catch {} }
  } else { S.zoom = z; animateView(centered(z)); }
  if (idea.pose) {
    setPose(idea.pose);
    S.poseCtx = null; $('#poseIdeas').hidden = true;
    const p = POSES.find(q => q.id === idea.pose), b = poseBounds(p), h = idea.poseH || 0.8;
    // small figures stand on a third; big ones in the middle. Feet stay just above the zoom buttons
    const im = h * 133 / (b.y1 - b.y0), foot = h < 0.5 ? 0.84 : 0.93;
    Object.assign(S.pose, { h: im, x: h < 0.5 ? 0.36 : 0.5, y: foot - (b.y1 / 133 - 0.5) * im });
    placePose();
  } else if (S.pose) clearPose();
  S.idea = idea;
  if (idea.ev) { S.ev = idea.ev; $('#evRange').value = idea.ev; $('#evVal').textContent = idea.ev.toFixed(1); applyExposure(); }
  showIdeaTip(idea);
}
$('#ideaTip').addEventListener('pointerdown', e => e.stopPropagation());
$('#ideaTip button').onclick = endIdea;
$('#poseBtn').onclick = () => { if (!S.pose || !S.poseCtx || ideasForSpot(S.poseCtx).length < 2) openPoses(); else if ($('#poseIdeas').hidden) showPoseIdeas(); else $('#poseIdeas').hidden = true; };
$('#poseFlip').onclick = () => { if (S.pose) { S.pose.flip = !S.pose.flip; placePose(); } };
$('#poseOpacity').addEventListener('input', e => { if (S.pose) { S.pose.op = +e.target.value; placePose(); store.set('poseOp', S.pose.op); } });

/* ---------- capture */
let capturing = false;
/* ---------- sharp capture
   The live view zooms by cropping the camera stream, which runs at a lower resolution than a
   photo. For a zoomed shot we ask the camera for the real thing first: the telephoto lens if
   the phone has one, or the camera's own zoom, which crops the full sensor. Then we
   measure where the new frame sits against the old one and cut out exactly the locked frame. */
function grayOf(src, sx, sy, sw, sh, gw) {
  const gh = Math.max(8, Math.round(gw * sh / sw)), c = mkCanvas(gw, gh), x = ctx2d(c, true);
  x.imageSmoothingQuality = 'high'; x.drawImage(src, sx, sy, sw, sh, 0, 0, gw, gh);
  const d = x.getImageData(0, 0, gw, gh).data, g = new Float32Array(gw * gh);
  for (let i = 0; i < g.length; i++) g[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
  return { g: gradient(g, gw, gh), w: gw, h: gh };
}
// Where does frame B (the zoomed frame) sit inside frame A? B covers A's grid rect (x, y, A.w/s, ...).
// Searches scales lo..hi, with B's centre within `rad` grid pixels of (ex, ey), coarse then fine.
function locate(A, B, lo, hi, ex, ey, rad) {
  const mean = G => { let m = 0; for (let i = 0; i < G.length; i++) m += G[i]; return m / G.length || 1; };
  const mA = mean(A.g), mB = mean(B.g);
  const cost = (s, ox, oy, st) => {
    const bw = A.w / s, bh = bw * B.h / B.w, kx = B.w / bw, ky = B.h / bh;
    if (ox < 0 || oy < 0 || ox + bw > A.w || oy + bh > A.h) return Infinity;
    let e = 0, n = 0;
    for (let y = 1; y < bh - 1; y += st) for (let x = 1; x < bw - 1; x += st) {
      e += Math.abs(A.g[((oy + y) | 0) * A.w + ((ox + x) | 0)] / mA - B.g[((y * ky) | 0) * B.w + ((x * kx) | 0)] / mB); n++;
    }
    return n > 40 ? e / n : Infinity;
  };
  let best = { err: Infinity };
  const f = Math.pow(hi / lo, 1 / 30);
  for (let s = lo; s <= hi * 1.0001; s *= f) {
    const bw = A.w / s, bh = bw * B.h / B.w;
    for (let cy = ey - rad; cy <= ey + rad; cy += 2) for (let cx = ex - rad; cx <= ex + rad; cx += 2) {
      const e = cost(s, cx - bw / 2, cy - bh / 2, 2);
      if (e < best.err) best = { s, x: cx - bw / 2, y: cy - bh / 2, err: e };
    }
  }
  if (!isFinite(best.err)) return best;
  for (let it = 0; it < 2; it++) { // refine: half-pixel offsets, finer scales
    const b0 = best;
    for (let ds = -2; ds <= 2; ds++) for (let dy = -1.5; dy <= 1.5; dy += 0.5) for (let dx = -1.5; dx <= 1.5; dx += 0.5) {
      const sc = b0.s * Math.pow(f, ds / 3), bw0 = A.w / b0.s, bw = A.w / sc;
      const ox = b0.x + bw0 / 2 - bw / 2 + dx, oy = b0.y + (bw0 - bw) * B.h / B.w / 2 + dy;
      const e = cost(sc, ox, oy, 1);
      if (e < best.err || (ds === 0 && dx === 0 && dy === 0)) { if (e <= best.err) best = { s: sc, x: ox, y: oy, err: e }; }
    }
  }
  return best;
}
const nextVideoFrame = () => new Promise(r => video.requestVideoFrameCallback ? video.requestVideoFrameCallback(() => r()) : setTimeout(r, 40));
async function settle(ms) { const t = performance.now() + ms; while (performance.now() < t) await nextVideoFrame(); }
async function sharpCapture(V) {
  const zoom = baseSize().w / V.w; // how far the live view is cropped
  if (zoom < 1.5 || S.lens === 'ultra' || S.lens === 'front') return null;
  const track = S.stream?.getVideoTracks()[0];
  const caps = track?.getCapabilities?.() || {};
  const hw = caps.zoom && caps.zoom.max > 1.2 ? caps.zoom : null;
  const useTele = !hw && S.teleId && zoom >= 1.9;
  if (!hw && !useTele) return null;
  const old = { vw: S.vw, vh: S.vh };
  let want = 1, lo, hi;
  if (hw) { // hardware zoom crops the centre, so it must still contain the frame we want
    const dx = Math.abs(V.x + V.w / 2 - old.vw / 2) + V.w / 2, dy = Math.abs(V.y + V.h / 2 - old.vh / 2) + V.h / 2;
    want = Math.min(zoom * 0.9, old.vw / (2 * dx) * 0.96, old.vh / (2 * dy) * 0.96, hw.max);
    if (want < 1.3) return null;
    lo = want * 0.75; hi = want * 1.3;
  } else { lo = 1.7; hi = 6.5; } // we don't know this phone's telephoto: 2×, 3×, 4× and 5× all exist
  // A: what the camera sees now, the part that can contain the new frame (gradient image)
  const span = 1 / lo * 1.12, Aw = Math.min(old.vw, old.vw * span), Ah = Math.min(old.vh, old.vh * span);
  const Ax = (old.vw - Aw) / 2, Ay = (old.vh - Ah) / 2, gw = 150, A = grayOf(video, Ax, Ay, Aw, Ah, gw), aScale = gw / Aw;
  try {
    if (hw) await track.applyConstraints({ advanced: [{ zoom: want }] });
    else { $('#busy').hidden = false; await startCamera('tele'); }
    await settle(hw ? 450 : 700);
    const B = grayOf(video, 0, 0, video.videoWidth, video.videoHeight, 64);
    const sA = s => s * Aw / old.vw; // a zoom of s over the whole frame, as a scale inside A
    const r = locate(A, B, sA(lo), sA(hi), A.w / 2, A.h / 2, Math.round(A.w * 0.12 * (hw ? 0.5 : 1)));
    if (!(r.err < 0.75)) return null; // true matches score ≤ 0.67 in tests, wrong ones ≥ 0.8
    const bx = Ax + r.x / aScale, by = Ay + r.y / aScale, bW = (A.w / r.s) / aScale; // in old pixels
    const k = video.videoWidth / bW; // new pixels per old pixel
    let cx = (V.x - bx) * k, cy = (V.y - by) * k;
    const cw = V.w * k, ch = V.h * k;
    if (cw <= V.w * 1.15 || cx < -cw * 0.03 || cy < -ch * 0.03 || cx + cw > video.videoWidth * 1.03 || cy + ch > video.videoHeight * 1.03) return null;
    cx = clamp(cx, 0, video.videoWidth - cw); cy = clamp(cy, 0, video.videoHeight - ch);
    const c = mkCanvas(Math.min(cw, video.videoWidth), Math.min(ch, video.videoHeight)), x = ctx2d(c);
    x.imageSmoothingQuality = 'high';
    x.drawImage(video, cx, cy, c.width, c.height, 0, 0, c.width, c.height);
    return { c, gain: k, zoomReal: r.s * old.vw / Aw };
  } catch { return null; }
  finally {
    try { if (hw) await track.applyConstraints({ advanced: [{ zoom: hw.min || 1 }] }); else if (useTele) await startCamera('wide'); } catch {}
    $('#busy').hidden = true;
  }
}
// gentle sharpening for frames we had to enlarge
function sharpen(c, amt) {
  const w = c.width, h = c.height, x = ctx2d(c, true), im = x.getImageData(0, 0, w, h), d = im.data, o = new Uint8ClampedArray(d);
  for (let y = 1; y < h - 1; y++) for (let X = 1; X < w - 1; X++) {
    const i = (y * w + X) * 4;
    for (let k = 0; k < 3; k++) {
      const v = o[i + k], blur = (o[i + k - 4] + o[i + k + 4] + o[i + k - w * 4] + o[i + k + w * 4]) / 4;
      d[i + k] = v + (v - blur) * amt;
    }
  }
  x.putImageData(im, 0, 0);
}

shutter.onclick = async () => {
  if (!S.vw || capturing) return;
  if (stall.on || noPicture() === 'black') { toast('No picture from the camera yet'); return; }
  capturing = true;
  const t = TIMERS[S.timerIdx];
  for (let i = t; i > 0; i--) { $('#count').textContent = i; await sleep(1000); }
  $('#count').textContent = '';
  if (noPicture() === 'black') { capturing = false; toast('The camera paused, so no photo was taken'); return; }
  const f = $('#flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
  const V = clampRect(S.view);
  const zoomLbl = fmtZoom(shownZoom()), infoName = S.aligned && S.info ? S.info.name : '';
  const mm = S.lens === 'front' ? 0 : Math.round(24 * shownZoom()); // iPhone main camera ≈ 24 mm
  // the plain crop first, so there is always a photo even if the lens switch fails
  let w = V.w, h = V.h;
  const minLong = 1600, long = Math.max(w, h);
  const up = long < minLong ? minLong / long : 1;
  let c = mkCanvas(w * up, h * up), x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  x.drawImage(video, V.x, V.y, V.w, V.h, 0, 0, c.width, c.height);
  const sharp = await sharpCapture(V);
  if (sharp) {
    const L2 = Math.max(sharp.c.width, sharp.c.height), u2 = L2 < minLong ? minLong / L2 : 1;
    if (u2 > 1) { const c2 = mkCanvas(sharp.c.width * u2, sharp.c.height * u2), x2 = ctx2d(c2); x2.imageSmoothingQuality = 'high'; x2.drawImage(sharp.c, 0, 0, c2.width, c2.height); c = c2; }
    else c = sharp.c;
  } else if (up > 1.4 && c.width * c.height < 6e6) sharpen(c, Math.min(0.8, (up - 1) * 0.35));
  await sleep(180);
  cancelSug(true); setHint(DEFAULT_HINT);
  S.zoom = 1; S.anim = null; S.view = centered(1);
  capturing = false;
  openEditor(c, { from: 'camera', zoom: zoomLbl, mm, name: infoName, when: Date.now(), adj: styleAdjust() });
};

/* =========================================================
   Editor
   ========================================================= */
const LOOKS = [
  { id: 'original', name: 'Original' },
  { id: 'cine', name: 'Cine', con: .32, lift: [.015, .04, .06], gamma: [1, 1, 1.03], gain: [1, .97, .9], sat: .85, sh: [-8, 4, 14], hi: [16, 5, -10] },
  { id: 'honey', name: 'Honey', con: .14, lift: [.06, .04, .01], gamma: [1.06, 1.03, .95], gain: [1, .97, .86], sat: 1.06, sh: [8, 4, -4], hi: [12, 6, -10] },
  { id: 'clay', name: 'Clay', con: .2, lift: [.07, .045, .04], gamma: [1.02, .98, .95], gain: [.98, .92, .86], sat: .7, sh: [10, 2, -2], hi: [8, 2, -6] },
  { id: 'coast', name: 'Coast', con: .18, lift: [0, .03, .06], gamma: [.98, 1.02, 1.07], gain: [.95, 1, 1.04], sat: 1.12, sh: [-4, 4, 10], hi: [0, 4, 8] },
  { id: 'dusk', name: 'Dusk', con: .24, lift: [.05, .02, .08], gamma: [1.03, .97, 1.02], gain: [1, .92, .95], sat: .95, sh: [12, -6, 16], hi: [16, 4, -6] },
  { id: 'summer', name: 'Summer', con: .3, lift: [.01, .01, 0], gamma: [1.05, 1.03, .98], gain: [1.02, 1, .94], sat: 1.28, sh: [0, 0, 0], hi: [8, 4, -6] },
  { id: 'moss', name: 'Moss', con: .12, lift: [.05, .07, .05], gamma: [.98, 1.04, .98], gain: [.94, .98, .9], sat: .8, sh: [-2, 8, 4], hi: [6, 6, -6] },
  { id: 'noir', name: 'Noir', con: .6, mono: true, lift: [0, 0, 0], gamma: [.95, .95, .95], gain: [1, 1, 1] },
  { id: 'silver', name: 'Silver', con: .1, mono: true, lift: [.08, .08, .09], gamma: [1.05, 1.05, 1.05], gain: [.95, .95, .96], sh: [0, 0, 4], hi: [4, 2, 0] }
];
const ADJ = [
  ['exposure', 'Exposure'], ['contrast', 'Contrast'], ['highlights', 'Highlights'], ['shadows', 'Shadows'],
  ['saturation', 'Saturation'], ['warmth', 'Warmth'], ['tint', 'Tint'], ['fade', 'Fade']
];
const FX = [['grain', 'Grain'], ['vignette', 'Vignette'], ['glow', 'Glow'], ['leak', 'Light leak']];
const FRAMES = [['none', 'None'], ['caption', 'Caption'], ['thin', 'Border'], ['instant', 'Instant'], ['black', 'Black'], ['matte', 'Matte'], ['date', 'Date']];
const ASPECTS = [['fit', 'Original', 0], ['1:1', '1:1', 1], ['4:5', '4:5', 4 / 5], ['9:16', '9:16', 9 / 16], ['16:9', '16:9', 16 / 9]];
const UNSIGNED = new Set(['fade', 'grain', 'vignette', 'glow', 'leak', 'strength']);

function defaults() {
  return { look: 'original', strength: 100, exposure: 0, contrast: 0, highlights: 0, shadows: 0, saturation: 0, warmth: 0, tint: 0, fade: 0, grain: 0, vignette: 0, glow: 0, leak: 0, frame: 'none', aspect: 'fit', crop: -1 };
}
const ED = { src: null, P: defaults(), committed: null, hist: [], fut: [], tab: 'looks', sel: { adjust: 'exposure', effects: 'grain' }, ideas: {}, base: null, glow: null, thumbBase: null, lookThumbs: {}, meta: {}, baseKey: '' };

function openEditor(canvas, meta) {
  freeCanvas(ED.src);
  ED.src = canvas; ED.meta = meta || {};
  ED.P = Object.assign(defaults(), ED.meta.adj || {}); ED.committed = clone(ED.P); ED.hist = []; ED.fut = []; ED.ideas = {}; ED.baseKey = '';
  ED.tab = 'looks';
  show('editor');
  if (AI && !AI.canFrame) AI.loadScene().then(() => { if (ED.P.crop < 0 && ED.tab !== 'crop') ED.ideas = {}; }).catch(() => {}); // better crop ideas once it's there
  rebase();
  renderTabs();
  requestAnimationFrame(() => { fitEdCanvas(); render(); });
}

/* ---------- crop */
function aspectRatioOf(id) {
  const a = ASPECTS.find(a => a[0] === id);
  return a && a[2] ? a[2] : ED.src.width / ED.src.height;
}
function fullCrop(r) {
  const W = ED.src.width, H = ED.src.height;
  let w = W, h = W / r; if (h > H) { h = H; w = H * r; }
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}
function ideasFor(aspect) {
  if (ED.ideas[aspect]) return ED.ideas[aspect];
  const r = aspectRatioOf(aspect), W = ED.src.width, H = ED.src.height;
  const aw = 220, ah = Math.round(aw * H / W);
  const c = mkCanvas(aw * 2, ah * 2), x = ctx2d(c); x.imageSmoothingQuality = 'high'; x.drawImage(ED.src, 0, 0, c.width, c.height);
  const c2 = mkCanvas(aw, ah), x2 = ctx2d(c2, true); x2.imageSmoothingQuality = 'high'; x2.drawImage(c, 0, 0, aw, ah);
  const img = x2.getImageData(0, 0, aw, ah);
  const k = W / aw;
  const MA = analyze(img.data, aw, ah), shots = bestShots(MA, r, 3, [0.42, 0.5, 0.58, 0.66, 0.75, 0.84], c, { x: 0, y: 0, w: c.width, h: c.height }, [0.5, 0.6, 0.72, 0.84]);
  const dets = bestDetails(MA, r, 2, [0.2, 0.26, 0.32, 0.4], c, { x: 0, y: 0, w: c.width, h: c.height });
  freeCanvas(c); freeCanvas(c2);
  return ED.ideas[aspect] = shots.map(b => ({ ...b, kind: 'shot' }))
    .concat(dets.map(b => ({ ...b, kind: 'detail' })))
    .map(b => ({ x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k, kind: b.kind }));
}
function cropRect(P = ED.P) {
  const r = aspectRatioOf(P.aspect);
  if (P.crop >= 0) { const i = ideasFor(P.aspect)[P.crop]; if (i) return i; }
  return fullCrop(r);
}

/* ---------- base images (preview-sized crops) */
function rebase() {
  const R = cropRect(), key = JSON.stringify(R);
  if (key === ED.baseKey) return;
  ED.baseKey = key;
  const maxSide = 1100, sc = Math.min(1, maxSide / Math.max(R.w, R.h));
  const c = mkCanvas(R.w * sc, R.h * sc), x = ctx2d(c, true);
  x.imageSmoothingQuality = 'high';
  x.drawImage(ED.src, R.x, R.y, R.w, R.h, 0, 0, c.width, c.height);
  ED.base = x.getImageData(0, 0, c.width, c.height);
  ED.glow = null;
  ED.work = c;
  // thumbs
  const ts = 150 / Math.max(R.w, R.h);
  const t = mkCanvas(R.w * ts, R.h * ts), tx = ctx2d(t, true);
  tx.imageSmoothingQuality = 'high'; tx.drawImage(c, 0, 0, t.width, t.height);
  ED.thumbBase = tx.getImageData(0, 0, t.width, t.height);
  ED.thumbCanvas = t;
  ED.lookThumbs = {};
}
function glowBuffer(img) {
  const w = img.width, h = img.height;
  const c = mkCanvas(w, h); ctx2d(c).putImageData(img, 0, 0);
  const sw = Math.max(4, Math.round(w / 14)), sh = Math.max(4, Math.round(h / 14));
  const s = mkCanvas(sw, sh), sx = ctx2d(s); sx.imageSmoothingQuality = 'high'; sx.drawImage(c, 0, 0, sw, sh);
  const s2 = mkCanvas(sw, sh), sx2 = ctx2d(s2); // a soft blur by drawing shifted copies: Safari before iOS 18 ignores canvas filters
  let n = 0; for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) if (dx * dx + dy * dy <= 20) { sx2.globalAlpha = 1 / ++n; sx2.drawImage(s, dx * 0.8, dy * 0.8); }
  const x = ctx2d(c, true); x.imageSmoothingQuality = 'high'; x.clearRect(0, 0, w, h); x.drawImage(s2, 0, 0, w, h);
  const out = x.getImageData(0, 0, w, h);
  freeCanvas(c); freeCanvas(s); freeCanvas(s2);
  return out;
}

/* ---------- pixel pipeline */
function sCurve(v, c) { const s = v * v * (3 - 2 * v); return v + c * (s - v) * 1.5; }
function toneLUT(P) {
  const e = Math.pow(2, P.exposure / 100 * 1.4), c = P.contrast / 100, hi = P.highlights / 100, sh = P.shadows / 100, f = P.fade / 100;
  const w = P.warmth / 100, t = P.tint / 100;
  const gains = [1 + w * 0.1 + t * 0.04, 1 - t * 0.08, 1 - w * 0.12 + t * 0.04];
  return gains.map(g => {
    const a = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      let v = i / 255 * g * e;
      if (v > 0.8) v = 0.8 + 0.2 * (1 - Math.exp(-(v - 0.8) / 0.2));
      v += sh * 1.25 * v * (1 - v) * (1 - v);
      v += hi * 1.25 * v * v * (1 - v);
      v = clamp(v, 0, 1);
      v = sCurve(v, c);
      v = f * 0.16 + v * (1 - f * 0.22);
      a[i] = clamp(v, 0, 1) * 255 + 0.5;
    }
    return a;
  });
}
function lookLUT(L) {
  return [0, 1, 2].map(ch => {
    const a = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      let v = sCurve(i / 255, L.con || 0);
      v = clamp(v, 0, 1);
      v = L.lift[ch] + (L.gain[ch] - L.lift[ch]) * Math.pow(v, 1 / L.gamma[ch]);
      a[i] = clamp(v, 0, 1) * 255 + 0.5;
    }
    return a;
  });
}
function process(src, dst, P, glow) {
  const w = src.width, h = src.height, s = src.data, d = dst.data;
  const T = toneLUT(P), T0 = T[0], T1 = T[1], T2 = T[2];
  const L = LOOKS.find(l => l.id === P.look);
  const has = L && L.id !== 'original' && P.strength > 0;
  const K = has ? lookLUT(L) : null;
  const st = P.strength / 100, sat = 1 + P.saturation / 100;
  const lsat = has ? (L.sat ?? 1) : 1, mono = has && L.mono;
  const shc = (has && L.sh) || [0, 0, 0], hic = (has && L.hi) || [0, 0, 0];
  const gl = P.glow / 100 * 1.3, vg = P.vignette / 100, lk = P.leak / 100, gr = P.grain / 100 * 46;
  const g = glow && glow.data;
  const cx = w / 2, cy = h / 2, md2 = cx * cx + cy * cy;
  const lx = w * 0.02, ly = h * 0.08, lr2 = Math.pow(Math.max(w, h) * 0.6, 2);
  let seed = 0x9e3779b9;
  for (let y = 0; y < h; y++) {
    const dy2 = (y - cy) * (y - cy), ldy2 = (y - ly) * (y - ly);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) << 2;
      let r = T0[s[i]], gg = T1[s[i + 1]], b = T2[s[i + 2]];
      if (sat !== 1) { const l = 0.2126 * r + 0.7152 * gg + 0.0722 * b; r = l + (r - l) * sat; gg = l + (gg - l) * sat; b = l + (b - l) * sat; }
      if (K) {
        let lr = K[0][clamp(r | 0, 0, 255)], lg = K[1][clamp(gg | 0, 0, 255)], lb = K[2][clamp(b | 0, 0, 255)];
        const l = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
        if (mono) { lr = lg = lb = 0.3 * lr + 0.59 * lg + 0.11 * lb; }
        else if (lsat !== 1) { lr = l + (lr - l) * lsat; lg = l + (lg - l) * lsat; lb = l + (lb - l) * lsat; }
        const lum = l / 255, ws = (1 - lum) * (1 - lum), wh = lum * lum;
        lr += shc[0] * ws + hic[0] * wh; lg += shc[1] * ws + hic[1] * wh; lb += shc[2] * ws + hic[2] * wh;
        r += (lr - r) * st; gg += (lg - gg) * st; b += (lb - b) * st;
      }
      if (gl && g) {
        r += gl * Math.max(0, g[i] - 110) * 0.9; gg += gl * Math.max(0, g[i + 1] - 110) * 0.85; b += gl * Math.max(0, g[i + 2] - 110) * 0.75;
      }
      if (lk) {
        const dd = ((x - lx) * (x - lx) + ldy2) / lr2;
        if (dd < 1) { const q = (1 - dd) * (1 - dd) * lk; r += 230 * q; gg += 95 * q; b += 20 * q; }
      }
      if (vg) {
        const dd = ((x - cx) * (x - cx) + dy2) / md2;
        if (dd > 0.2) { const q = (dd - 0.2) / 0.8; const f = 1 - vg * 0.85 * q * q * (3 - 2 * q); r *= f; gg *= f; b *= f; }
      }
      if (gr) {
        seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
        const n = ((seed >>> 0) / 4294967296 - 0.5) * gr; r += n; gg += n; b += n;
      }
      d[i] = r; d[i + 1] = gg; d[i + 2] = b; d[i + 3] = 255;
    }
  }
  return dst;
}
function dateText() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `'${p(d.getFullYear() % 100)} ${p(d.getMonth() + 1)} ${p(d.getDate())}`;
}
function composeFrame(img, frame) {
  const w = img.width, h = img.height, m = Math.min(w, h);
  let pad = [0, 0, 0, 0], bg = null;
  if (frame === 'thin') { const p = m * 0.035; pad = [p, p, p, p]; bg = '#ffffff'; }
  if (frame === 'instant') { const p = w * 0.055; pad = [p, p, w * 0.22, p]; bg = '#fbfaf6'; }
  if (frame === 'black') { const p = m * 0.045; pad = [p, p, p, p]; bg = '#000000'; }
  if (frame === 'matte') { const p = m * 0.09; pad = [p, p, p, p]; bg = '#ebe7df'; }
  if (frame === 'caption') { const p = w * 0.035; pad = [p, p, w * 0.12, p]; bg = '#ffffff'; }
  const c = mkCanvas(w + pad[1] + pad[3], h + pad[0] + pad[2]), x = ctx2d(c);
  if (bg) { x.fillStyle = bg; x.fillRect(0, 0, c.width, c.height); }
  x.drawImage(img, Math.round(pad[3]), Math.round(pad[0]));
  if (frame === 'caption') {
    const cx = c.width / 2, top = pad[0] + h + w * 0.042;
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#1c1c1e';
    x.font = `600 ${Math.max(9, w * 0.024)}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
    x.fillText(ED.meta.title || (/iPhone/.test(navigator.userAgent) ? 'Shot on iPhone · Sightline' : 'Shot with Sightline'), cx, top);
    x.fillStyle = '#8e8e93'; x.font = `${Math.max(8, w * 0.018)}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
    const d = ED.meta.when ? new Date(ED.meta.when) : new Date();
    const when = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + '  ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    x.fillText([ED.meta.mm ? ED.meta.mm + 'mm' : '', ED.meta.zoom, ED.meta.name, when].filter(Boolean).join('  ·  '), cx, top + w * 0.034);
  }
  if (frame === 'date') {
    const fs = Math.max(10, m * 0.052);
    x.font = `bold ${fs}px "Courier New", Courier, monospace`;
    x.textAlign = 'right'; x.textBaseline = 'bottom';
    x.shadowColor = 'rgba(255,110,20,.85)'; x.shadowBlur = fs * 0.35;
    x.fillStyle = '#ff9a3d';
    x.fillText(dateText(), w - m * 0.06, h - m * 0.05);
  }
  return c;
}

/* ---------- preview render */
let renderQueued = false, comparing = false;
function render() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    if (S.screen !== 'editor' || !ED.base) return;
    rebase();
    const P = ED.P;
    if (P.glow && !ED.glow) ED.glow = glowBuffer(ED.base);
    const out = new ImageData(ED.base.width, ED.base.height);
    if (comparing) out.data.set(ED.base.data); else process(ED.base, out, P, ED.glow);
    const c = ED.work; ctx2d(c).putImageData(out, 0, 0);
    const f = composeFrame(c, comparing ? 'none' : P.frame);
    const ec = $('#edCanvas');
    ec.width = f.width; ec.height = f.height; ctx2d(ec).drawImage(f, 0, 0);
    freeCanvas(f);
    fitEdCanvas();
    if (ED.tab === 'looks' || ED.tab === 'frames') refreshThumbs();
  });
}
function fitEdCanvas() {
  const st = $('#edStage'), ec = $('#edCanvas');
  if (!st.clientWidth || !ec.width) return;
  const W = st.clientWidth - 32, H = st.clientHeight - 22;
  const k = Math.min(W / ec.width, H / ec.height);
  ec.style.width = ec.width * k + 'px'; ec.style.height = ec.height * k + 'px';
}
function thumbURL(P) {
  const out = new ImageData(ED.thumbBase.width, ED.thumbBase.height);
  process(ED.thumbBase, out, P, null);
  const c = mkCanvas(out.width, out.height); ctx2d(c).putImageData(out, 0, 0);
  const f = composeFrame(c, P.frame);
  const url = f.toDataURL('image/jpeg', 0.8);
  freeCanvas(c); freeCanvas(f);
  return url;
}
function refreshThumbs() {
  if (ED.tab === 'looks') {
    for (const L of LOOKS) {
      if (!ED.lookThumbs[L.id]) ED.lookThumbs[L.id] = thumbURL({ ...defaults(), look: L.id });
      const el = document.querySelector(`[data-look="${L.id}"] .pic`);
      if (el && el.dataset.u !== ED.lookThumbs[L.id]) { el.style.backgroundImage = `url(${ED.lookThumbs[L.id]})`; el.dataset.u = ED.lookThumbs[L.id]; }
    }
  }
  if (ED.tab === 'frames') {
    const k = JSON.stringify({ ...ED.P, frame: '' }) + ED.baseKey;
    if (refreshThumbs.fk === k) return;
    refreshThumbs.fk = k;
    for (const [id] of FRAMES) {
      const el = document.querySelector(`[data-frame="${id}"] .pic`);
      if (el) el.style.backgroundImage = `url(${thumbURL({ ...ED.P, frame: id })})`;
    }
  }
}

/* ---------- tabs & controls */
function renderTabs() {
  document.querySelectorAll('#edTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === ED.tab));
  const P = ED.P, panel = $('#edPanel');
  let html = '';
  if (ED.tab === 'looks') {
    html = `<div class="strip">${LOOKS.map(L => `<button class="tile${P.look === L.id ? ' on' : ''}" data-look="${L.id}"><i class="pic"></i><span>${L.name}</span></button>`).join('')}</div>`;
  } else if (ED.tab === 'adjust' || ED.tab === 'effects') {
    const list = ED.tab === 'adjust' ? ADJ : FX, sel = ED.sel[ED.tab];
    html = `<div class="strip">${list.map(([k, n]) => `<button class="knob${sel === k ? ' on' : ''}" data-knob="${k}"><b class="ring${P[k] ? ' set' : ''}">${P[k] > 0 && !UNSIGNED.has(k) ? '+' : ''}${P[k]}</b><span>${n}</span></button>`).join('')}</div>`;
  } else if (ED.tab === 'frames') {
    refreshThumbs.fk = '';
    html = `<div class="strip">${FRAMES.map(([k, n]) => `<button class="tile${P.frame === k ? ' on' : ''}" data-frame="${k}"><i class="pic" style="background-size:contain;background-color:#111"></i><span>${n}</span></button>`).join('')}</div>`;
  } else if (ED.tab === 'crop') {
    const ideas = ideasFor(P.aspect);
    const full = fullCrop(aspectRatioOf(P.aspect));
    let nI = 0, nD = 0;
    const tiles = [{ i: -1, n: P.aspect === 'fit' ? 'Full' : 'Centre', R: full }].concat(ideas.map((R, i) => ({ i, n: R.kind === 'detail' ? `◎ Detail ${++nD}` : `✦ Idea ${++nI}`, R })));
    html = `<div class="cropWrap"><div class="aspRow">${ASPECTS.map(([k, n]) => `<button data-asp="${k}" class="${P.aspect === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="strip">${tiles.map(t => `<button class="tile${P.crop === t.i ? ' on' : ''}" data-crop="${t.i}"><i class="pic" style="background-image:url(${cropThumb(t.R)})"></i><span>${t.n}</span></button>`).join('')}</div></div>`;
  }
  panel.innerHTML = html;
  const sl = (ED.tab === 'adjust' || ED.tab === 'effects') ? ED.sel[ED.tab] : (ED.tab === 'looks' && P.look !== 'original' ? 'strength' : null);
  showSlider(sl);
  if (ED.tab === 'looks' || ED.tab === 'frames') refreshThumbs();
  const on = panel.querySelector('.on');
  on && on.scrollIntoView({ block: 'nearest', inline: 'center' });
  $('#edUndo').disabled = !ED.hist.length; $('#edRedo').disabled = !ED.fut.length;
}
function cropThumb(R) {
  const k = 90 / Math.max(R.w, R.h);
  const c = mkCanvas(R.w * k, R.h * k), x = ctx2d(c); x.imageSmoothingQuality = 'high';
  x.drawImage(ED.src, R.x, R.y, R.w, R.h, 0, 0, c.width, c.height);
  const u = c.toDataURL('image/jpeg', 0.75); freeCanvas(c); return u;
}
function showSlider(key) {
  const row = $('#edSlider');
  if (!key) { row.hidden = true; return; }
  row.hidden = false;
  const name = key === 'strength' ? 'Strength' : (ADJ.concat(FX).find(a => a[0] === key) || [])[1];
  $('#edSlName').textContent = name;
  const r = $('#edRange'); r.dataset.key = key;
  r.min = UNSIGNED.has(key) ? 0 : -100; r.max = 100; r.value = ED.P[key];
  $('#edVal').textContent = ED.P[key];
}
$('#edTabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; ED.tab = b.dataset.tab; renderTabs(); };
$('#edPanel').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const P = ED.P;
  if (b.dataset.look) {
    if (P.look !== b.dataset.look) { P.look = b.dataset.look; P.strength = 100; commit(); }
  } else if (b.dataset.knob) {
    ED.sel[ED.tab] = b.dataset.knob;
  } else if (b.dataset.frame) {
    P.frame = b.dataset.frame; commit();
  } else if (b.dataset.asp) {
    P.aspect = b.dataset.asp; P.crop = ideasFor(P.aspect).length ? 0 : -1; commit();
  } else if (b.dataset.crop != null) {
    P.crop = +b.dataset.crop; commit();
  }
  renderTabs(); render();
};
$('#edRange').addEventListener('input', e => {
  const k = e.target.dataset.key; ED.P[k] = +e.target.value;
  $('#edVal').textContent = ED.P[k];
  const ring = document.querySelector(`[data-knob="${k}"] .ring`);
  if (ring) { ring.textContent = (ED.P[k] > 0 && !UNSIGNED.has(k) ? '+' : '') + ED.P[k]; ring.classList.toggle('set', !!ED.P[k]); }
  render();
});
$('#edRange').addEventListener('change', () => { commit(); $('#edUndo').disabled = !ED.hist.length; });
$('#edVal').onclick = () => {
  const k = $('#edRange').dataset.key; if (!k) return;
  ED.P[k] = k === 'strength' ? 100 : 0; commit(); renderTabs(); render();
};
function commit() {
  if (JSON.stringify(ED.P) === JSON.stringify(ED.committed)) return;
  ED.hist.push(ED.committed); ED.fut = []; ED.committed = clone(ED.P);
  if (ED.hist.length > 60) ED.hist.shift();
}
$('#edUndo').onclick = () => {
  if (!ED.hist.length) return;
  ED.fut.push(clone(ED.P)); ED.P = ED.hist.pop(); ED.committed = clone(ED.P); renderTabs(); render();
};
$('#edRedo').onclick = () => {
  if (!ED.fut.length) return;
  ED.hist.push(clone(ED.P)); ED.P = ED.fut.pop(); ED.committed = clone(ED.P); renderTabs(); render();
};
// press and hold the photo to compare with the original
const stage = $('#edStage');
stage.addEventListener('pointerdown', () => { comparing = true; $('#edBadge').hidden = false; render(); });
const stopCompare = () => { if (!comparing) return; comparing = false; $('#edBadge').hidden = true; render(); };
stage.addEventListener('pointerup', stopCompare); stage.addEventListener('pointercancel', stopCompare); stage.addEventListener('pointerleave', stopCompare);

$('#edDelete').onclick = async () => {
  const ok = await confirmSheet('Delete this photo?', 'It hasn’t been saved yet.', 'Delete photo');
  if (ok) leaveEditor();
};
function leaveEditor() {
  freeCanvas(ED.src); ED.src = null; ED.base = null; ED.glow = null;
  if (ED.meta.from === 'gallery' || ED.meta.from === 'import') openGallery();
  else backToCamera();
}

/* ---------- save */
function renderFull() {
  const R = cropRect();
  const c = mkCanvas(R.w, R.h), x = ctx2d(c, true);
  x.drawImage(ED.src, R.x, R.y, R.w, R.h, 0, 0, c.width, c.height);
  const img = x.getImageData(0, 0, c.width, c.height);
  const glow = ED.P.glow ? glowBuffer(img) : null;
  process(img, img, ED.P, glow);
  x.putImageData(img, 0, 0);
  const f = composeFrame(c, ED.P.frame);
  if (f !== c) freeCanvas(c);
  return f;
}
const toBlob = (c, type, q) => new Promise(res => c.toBlob(res, type, q));
function fileName() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `Sightline-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.jpg`;
}
$('#edSave').onclick = async () => {
  busy('Developing…');
  await nextFrame();
  let blob;
  try {
    const f = renderFull();
    blob = await toBlob(f, 'image/jpeg', 0.92);
    freeCanvas(f);
  } catch (err) { busy(false); toast('Couldn’t save that photo. Try again.'); return; }
  let saved = true;
  try { await DB.add(blob); } catch { saved = false; }
  busy(false);
  refreshGalleryThumb();
  saveSheet(blob, saved);
};
function canShareFiles(file) {
  try { return !!(navigator.canShare && navigator.canShare({ files: [file] })); } catch { return false; }
}
async function shareBlob(blob) {
  const file = new File([blob], fileName(), { type: 'image/jpeg' });
  try { await navigator.share({ files: [file] }); return true; }
  catch (e) { if (e && e.name === 'AbortError') return false; toast('Sharing isn’t available here. Press and hold the photo to save it.'); return false; }
}
function saveSheet(blob, saved) {
  const url = URL.createObjectURL(blob);
  const file = new File([blob], fileName(), { type: 'image/jpeg' });
  const share = canShareFiles(file);
  sheet(`<h3>${saved ? 'Saved to your shots' : 'Your photo is ready'}</h3>
    <img src="${url}" alt="Your edited photo">
    ${share ? `<p>Tap <b>Save to Photos</b>, then choose <b>Save Image</b>.</p><button class="btn primary" data-share>Save to Photos</button>`
            : `<p>Press and hold the photo, then tap <b>Save to Photos</b>.</p>`}
    <button class="btn ghost" data-done>Back to camera</button>`, (c, close) => {
    const done = () => { close(); URL.revokeObjectURL(url); leaveEditor(); };
    if (share) c.querySelector('[data-share]').onclick = async () => { if (await shareBlob(blob)) toast('Saved'); };
    c.querySelector('[data-done]').onclick = done;
    $('#sheet').onclick = null;
  });
}

/* =========================================================
   Gallery (stored on this phone with IndexedDB)
   ========================================================= */
const DB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res, rej) => {
      const rq = indexedDB.open('sightline', 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore('shots', { keyPath: 'id', autoIncrement: true });
      rq.onsuccess = () => { this.db = rq.result; res(this.db); };
      rq.onerror = () => rej(rq.error);
    });
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction('shots', mode), st = t.objectStore('shots');
      const r = fn(st);
      t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error);
    });
  },
  add(blob) { return this.tx('readwrite', s => s.add({ blob, created: Date.now() })); },
  del(id) { return this.tx('readwrite', s => s.delete(id)); },
  all() { return this.tx('readonly', s => s.getAll()); }
};
let galURLs = [], lastThumbURL = null;
async function refreshGalleryThumb() {
  try {
    const all = await DB.all();
    const last = all[all.length - 1];
    if (lastThumbURL) URL.revokeObjectURL(lastThumbURL);
    lastThumbURL = last ? URL.createObjectURL(last.blob) : null;
    $('#galleryBtn').style.backgroundImage = lastThumbURL ? `url(${lastThumbURL})` : '';
  } catch {}
}
async function openGallery() {
  show('gallery');
  galURLs.forEach(u => URL.revokeObjectURL(u)); galURLs = [];
  let all = [];
  try { all = await DB.all(); } catch {}
  all.reverse();
  $('#galEmpty').hidden = all.length > 0;
  $('#galCount').textContent = all.length ? `${all.length} photo${all.length > 1 ? 's' : ''}` : '';
  const grid = $('#galGrid');
  grid.innerHTML = all.map(s => { const u = URL.createObjectURL(s.blob); galURLs.push(u); return `<button data-id="${s.id}" style="background-image:url(${u})" aria-label="Photo"></button>`; }).join('');
  grid.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const shot = all.find(s => s.id === +b.dataset.id); if (shot) openViewer(shot);
  };
}
let viewing = null, viewURL = null;
function openViewer(shot) {
  viewing = shot;
  if (viewURL) URL.revokeObjectURL(viewURL);
  viewURL = URL.createObjectURL(shot.blob);
  $('#viewImg').src = viewURL; $('#viewer').hidden = false;
  const file = new File([shot.blob], 'x.jpg', { type: 'image/jpeg' });
  $('#viewShare').hidden = !canShareFiles(file);
}
function closeViewer() { $('#viewer').hidden = true; viewing = null; }
$('#viewClose').onclick = closeViewer;
$('#viewShare').onclick = async () => { if (viewing && await shareBlob(viewing.blob)) toast('Saved'); };
$('#viewDelete').onclick = async () => {
  if (!viewing) return;
  const ok = await confirmSheet('Delete this photo?', 'It will be removed from Sightline. Copies already in your Photos stay put.', 'Delete');
  if (!ok) return;
  await DB.del(viewing.id); closeViewer(); openGallery(); refreshGalleryThumb();
};
$('#viewEdit').onclick = async () => {
  if (!viewing) return;
  const c = await loadImageToCanvas(viewing.blob);
  closeViewer();
  if (c) openEditor(c, { from: 'gallery' });
};
$('#galleryBtn').onclick = openGallery;
$('#galBack').onclick = () => { if (S.stream) backToCamera(); else show('start'); };
$('#galImport').onclick = () => $('#fileIn').click();
$('#startImport').onclick = () => $('#fileIn').click();

async function loadImageToCanvas(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image(); img.src = url;
    await img.decode();
    const maxSide = 4096, k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = mkCanvas(img.naturalWidth * k, img.naturalHeight * k), x = ctx2d(c);
    x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } catch { toast('Couldn’t open that photo'); return null; }
  finally { URL.revokeObjectURL(url); }
}
$('#fileIn').onchange = async e => {
  const f = e.target.files && e.target.files[0]; e.target.value = '';
  if (!f) return;
  busy('Opening…');
  const c = await loadImageToCanvas(f);
  busy(false);
  if (!c) return;
  openEditor(c, { from: 'import' });
  // jump straight to the shot finder for imported photos
  ED.tab = 'crop'; ED.P.crop = ideasFor('fit').length ? 0 : -1; ED.committed = clone(ED.P);
  renderTabs(); render();
  toast('✦ Sightline found these shots in your photo');
};

/* =========================================================
   Start-up
   ========================================================= */
function backToCamera() {
  show('cam');
  if (!S.stream) openCamera();
  else video.play().catch(() => {});
}
async function openCamera() {
  const msg = $('#startMsg'); msg.hidden = true;
  try {
    await startCamera('wide');
    store.set('camOK', true);
    show('cam'); loadAI();
  } catch (err) {
    show('start');
    msg.hidden = false;
    msg.textContent = (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError'))
      ? 'Camera access is turned off. In Settings › Safari › Camera, choose Allow, then try again.'
      : 'Couldn’t start the camera on this device. You can still choose a photo.';
  }
}
$('#startBtn').onclick = () => { enableMotion(); openCamera(); };

const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
$('#installTip').hidden = !(isIOS && !isStandalone);

refreshGalleryThumb();
if (store.get('camOK', false)) openCamera();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// test hook
window.__sightline = { findSteps, locate, grayOf, findProps, placeOnProp, propPoseId,  S, ED, findShots, analyze, shotsFrom, detailsFrom, findSpot };
}
