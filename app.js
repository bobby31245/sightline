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
  busy: false, lastHint: ''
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
async function startCamera(lens = 'wide') {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('nocam');
  stopCamera();
  const base = { width: { ideal: 4032 }, height: { ideal: 3024 }, frameRate: { ideal: 30 } };
  let c = { ...base, facingMode: { ideal: 'environment' } };
  if (lens === 'ultra' && S.ultraId) c = { ...base, deviceId: { exact: S.ultraId } };
  else if (lens === 'wide' && S.wideId) c = { ...base, deviceId: { exact: S.wideId } };
  const stream = await navigator.mediaDevices.getUserMedia({ video: c, audio: false });
  S.stream = stream; S.lens = lens;
  video.srcObject = stream;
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
  cancelSug(true);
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
function zoomStops() { return (S.ultraId ? [0.5] : []).concat([1, 2, 3, 5]); }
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
  }).join('');
}
$('#zoomBar').addEventListener('pointerdown', e => e.stopPropagation());
$('#zoomBar').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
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

/* ---------- motion tracking: keeps the yellow box glued to the scene */
function anchorTracker() {
  if (!S.vw || !S.target) return;
  const F = grabGray();
  const prevTotal = S.trk ? S.trk.total : [0, 0];
  S.trk = { ref: F, T0: { ...S.target }, d: [0, 0], err0: null, base: prevTotal.slice(), total: prevTotal.slice() };
}
function track() {
  const k = S.trk; if (!k) return;
  const F = grabGray();
  if (F.w0 !== k.ref.w0 || F.h0 !== k.ref.h0) { anchorTracker(); return; }
  // coarse search at half resolution around last estimate
  const pdx = Math.round(k.d[0] / 2), pdy = Math.round(k.d[1] / 2);
  let best = { e: Infinity, dx: 0, dy: 0 };
  for (let dy = pdy - 9; dy <= pdy + 9; dy++) for (let dx = pdx - 9; dx <= pdx + 9; dx++) {
    const e = diffAt(k.ref.l1, F.l1, F.w1, F.h1, dx, dy, 2);
    if (e < best.e) best = { e, dx, dy };
  }
  if (!isFinite(best.e)) { anchorTracker(); return; }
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
  // light temporal smoothing to kill jitter
  k.d = [lerp(k.d[0], nd[0], 0.6), lerp(k.d[1], nd[1], 0.6)];
  if (k.err0 == null) k.err0 = fb.e;
  const scx = S.vw / F.w0, scy = S.vh / F.h0;
  const T = { x: k.T0.x + k.d[0] * scx, y: k.T0.y + k.d[1] * scy, w: k.T0.w, h: k.T0.h };
  S.target = T;
  k.total = [k.base[0] + k.d[0] * scx, k.base[1] + k.d[1] * scy];
  // re-anchor when the view has drifted far or the match is getting poor
  if (Math.abs(k.d[0]) > F.w0 * 0.22 || Math.abs(k.d[1]) > F.h0 * 0.22 || fb.e > k.err0 * 1.9 + 4) {
    k.ref = F; k.T0 = { ...T }; k.d = [0, 0]; k.err0 = null; k.base = k.total.slice();
  }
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
/**
 * px: RGBA pixels (w×h). r: crop aspect (w/h).
 * Returns up to n crop rects {x,y,w,h,score} in pixel coords of the analysed image.
 */
function findShots(px, w, h, r, n = 3, sizes = [0.3, 0.37, 0.45, 0.53, 0.62, 0.72]) {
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
    if (out.every(o => iou(o, c) < 0.3)) out.push(c);
    if (out.length >= n) break;
  }
  return out;
}

/* =========================================================
   Scan flow
   ========================================================= */
async function scan() {
  if (!S.vw || S.busy) return;
  S.busy = true;
  S.follow = false; S.aligned = false; S.anim = null;
  cancelSug(true);
  vf.classList.add('scanning'); scanBtn.classList.add('busy');
  setHint('Looking for the shot…', 'y');
  const t0 = performance.now();
  const V = { ...S.view };
  const aw = 200, ah = Math.round(aw / ratio());
  const c = mkCanvas(aw * 2, ah * 2), x = ctx2d(c); x.imageSmoothingQuality = 'high';
  x.drawImage(video, V.x, V.y, V.w, V.h, 0, 0, c.width, c.height);
  const c2 = mkCanvas(aw, ah), x2 = ctx2d(c2, true); x2.imageSmoothingQuality = 'high';
  x2.drawImage(c, 0, 0, aw, ah);
  const img = x2.getImageData(0, 0, aw, ah);
  freeCanvas(c); freeCanvas(c2);
  const ideas = findShots(img.data, aw, ah, ratio(), 3).map(b => ({
    x: V.x + b.x * V.w / aw, y: V.y + b.y * V.h / ah, w: b.w * V.w / aw, h: b.h * V.w / aw
  }));
  await sleep(Math.max(0, 950 - (performance.now() - t0)));
  vf.classList.remove('scanning'); scanBtn.classList.remove('busy');
  S.busy = false;
  if (S.screen !== 'cam') return;
  if (!ideas.length) { setHint('Nothing stood out. Try another angle.', ''); return; }
  S.trk = null;
  S.sug = { list: ideas, idx: 0, total0: [0, 0] };
  setTarget(ideas[0]);
  S.sug.total0 = S.trk ? S.trk.total.slice() : [0, 0];
}
function setTarget(R) {
  S.target = clampRect(R);
  S.aligned = false; S.follow = false;
  anchorTracker();
  box.hidden = false; box.classList.remove('locked', 'pop'); void box.offsetWidth; box.classList.add('pop');
  cross.classList.remove('on'); shutter.classList.remove('ready');
  scanBtn.classList.add('x'); scanBtn.setAttribute('aria-label', 'Clear suggestion');
  const n = S.sug.list.length;
  $('#nextIdea').hidden = n < 2;
  $('#nextIdea').textContent = `Idea ${S.sug.idx + 1} of ${n} ›`;
  setHint('Size the frame. It locks when you let go.', 'y');
  S.hintHold = performance.now() + 2200;
}
function cancelSug(silent) {
  const had = !!S.sug;
  S.sug = null; S.target = null; S.trk = null; S.aligned = false; S.follow = false;
  box.hidden = true; cross.classList.remove('on'); shutter.classList.remove('ready');
  scanBtn.classList.remove('x'); scanBtn.setAttribute('aria-label', 'Find a shot');
  $('#nextIdea').hidden = true;
  if (!silent) setHint(DEFAULT_HINT);
  if (had && S.view && !silent) animateView(centered(baseSize().w / S.view.w));
}
$('#nextIdea').onclick = () => {
  const sg = S.sug; if (!sg) return;
  sg.idx = (sg.idx + 1) % sg.list.length;
  const cur = S.trk ? S.trk.total : [0, 0];
  const R = sg.list[sg.idx];
  S.anim = null;
  if (S.aligned) S.view = centered(baseSize().w / S.view.w);
  setTarget({ ...R, x: R.x + cur[0] - sg.total0[0], y: R.y + cur[1] - sg.total0[1] });
};
scanBtn.onclick = () => { if (S.sug) cancelSug(); else scan(); };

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
  if (!drag.moved) { drag.moved = true; box.classList.add('dragging'); S.follow = false; S.aligned = false; cross.classList.remove('on'); box.classList.remove('locked'); }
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
  anchorTracker();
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
  setHint('Locked on. Hold steady and shoot.', 'g');
  try { navigator.vibrate && navigator.vibrate(12); } catch {}
}

/* ---------- per-frame loop */
function drawBox() {
  if (!S.target || box.hidden) return;
  const V = S.view, s = S.vfW / V.w, T = S.target;
  box.style.transform = `translate3d(${(T.x - V.x) * s}px, ${(T.y - V.y) * s}px, 0)`;
  box.style.width = T.w * s + 'px'; box.style.height = T.h * s + 'px';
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
  if (S.trk && !drag && (S.frameNo & 1) === 0 && video.readyState >= 2) track();
  if (S.anim) stepAnim(now);
  else if (S.follow && S.target) {
    const g = clampRect(S.target);
    S.view = { x: lerp(S.view.x, g.x, 0.35), y: lerp(S.view.y, g.y, 0.35), w: lerp(S.view.w, g.w, 0.35), h: lerp(S.view.h, g.h, 0.35) };
    S.zoom = baseSize().w / S.view.w;
  }
  applyView(); drawBox(); guide(now);
  if ((S.frameNo & 7) === 0) buildZoomBar();
}
requestAnimationFrame(loop);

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
syncTop();

/* =========================================================
   Poses: a see-through mannequin to copy
   ========================================================= */
const { POSES, CATS, poseURL } = window.SightlinePoses;
const poseLayer = $('#poseLayer');
let poseCat = 'all';
const favs = new Set(store.get('favPoses', []));
function setPose(id) {
  const p = POSES.find(p => p.id === id);
  if (!p) { clearPose(); return; }
  const saved = store.get('poseState', null);
  S.pose = { id, x: saved?.x ?? 0.5, y: saved?.y ?? 0.52, h: saved?.h ?? 0.9, flip: false, op: store.get('poseOp', 60) };
  store.set('pose', id);
  poseLayer.innerHTML = `<img src="${poseURL(p)}" alt="" draggable="false">`;
  poseLayer.hidden = false; $('#poseBar').hidden = false; $('#poseBtn').classList.add('on');
  $('#poseOpacity').value = S.pose.op;
  placePose();
  requestAnimationFrame(layout);
}
function clearPose() {
  S.pose = null; poseLayer.hidden = true; poseLayer.innerHTML = '';
  $('#poseBar').hidden = true; $('#poseBtn').classList.remove('on');
  store.set('pose', null);
  requestAnimationFrame(layout);
}
function placePose() {
  const P = S.pose; if (!P || !S.vfW) return;
  const h = P.h * S.vfH, w = h * 100 / 133;
  poseLayer.style.width = w + 'px'; poseLayer.style.height = h + 'px';
  poseLayer.style.transform = `translate3d(${P.x * S.vfW - w / 2}px, ${P.y * S.vfH - h / 2}px, 0) scaleX(${P.flip ? -1 : 1})`;
  poseLayer.style.opacity = P.op / 100;
}
function openPoses() { show('poses'); renderPoses(); }
function renderPoses() {
  $('#poseCats').innerHTML = CATS.map(([k, n]) => `<button data-cat="${k}" class="${poseCat === k ? 'on' : ''}">${n}</button>`).join('');
  const list = POSES.filter(p => poseCat === 'all' || (poseCat === 'fav' ? favs.has(p.id) : p.tags.includes(poseCat)));
  const who = p => p.figs.length > 2 ? `${p.figs.length} people` : p.figs.length === 2 ? 'Two people' : (p.figs[0].g === 'f' ? 'Woman' : 'Man');
  $('#poseGrid').innerHTML = list.map(p => `<button class="poseCard${S.pose?.id === p.id ? ' on' : ''}" data-pose="${p.id}">
      <img src="${poseURL(p)}" alt="" loading="lazy" draggable="false"><b>${p.name}</b><small>${who(p)}</small>
      <span class="fav${favs.has(p.id) ? ' on' : ''}" data-fav="${p.id}" role="button" aria-label="Favourite"><i>♥</i></span></button>`).join('');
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
  const f = e.target.closest('[data-fav]');
  if (f) {
    const id = f.dataset.fav;
    favs.has(id) ? favs.delete(id) : favs.add(id);
    store.set('favPoses', [...favs]); renderPoses(); return;
  }
  const b = e.target.closest('[data-pose]'); if (!b) return;
  setPose(b.dataset.pose);
  backToCamera();
  toast('Drag to move the pose. Pinch to resize it.', 2400);
};
$('#posesBack').onclick = () => backToCamera();
$('#poseBtn').onclick = openPoses;
$('#poseOpen').onclick = openPoses;
$('#poseClear').onclick = clearPose;
$('#poseFlip').onclick = () => { if (S.pose) { S.pose.flip = !S.pose.flip; placePose(); } };
$('#poseOpacity').addEventListener('input', e => { if (S.pose) { S.pose.op = +e.target.value; placePose(); store.set('poseOp', S.pose.op); } });
if (store.get('pose', null)) setPose(store.get('pose', null));

/* ---------- capture */
let capturing = false;
shutter.onclick = async () => {
  if (!S.vw || capturing) return;
  capturing = true;
  const t = TIMERS[S.timerIdx];
  for (let i = t; i > 0; i--) { $('#count').textContent = i; await sleep(1000); }
  $('#count').textContent = '';
  const f = $('#flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
  const V = clampRect(S.view);
  let w = V.w, h = V.h;
  const minLong = 1600, long = Math.max(w, h);
  const up = long < minLong ? minLong / long : 1;
  const c = mkCanvas(w * up, h * up), x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  x.drawImage(video, V.x, V.y, V.w, V.h, 0, 0, c.width, c.height);
  await sleep(180);
  cancelSug(true); setHint(DEFAULT_HINT);
  S.zoom = 1; S.anim = null; S.view = centered(1);
  capturing = false;
  openEditor(c, { from: 'camera' });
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
const FRAMES = [['none', 'None'], ['thin', 'Border'], ['instant', 'Instant'], ['black', 'Black'], ['matte', 'Matte'], ['date', 'Date']];
const ASPECTS = [['fit', 'Original', 0], ['1:1', '1:1', 1], ['4:5', '4:5', 4 / 5], ['9:16', '9:16', 9 / 16], ['16:9', '16:9', 16 / 9]];
const UNSIGNED = new Set(['fade', 'grain', 'vignette', 'glow', 'leak', 'strength']);

function defaults() {
  return { look: 'original', strength: 100, exposure: 0, contrast: 0, highlights: 0, shadows: 0, saturation: 0, warmth: 0, tint: 0, fade: 0, grain: 0, vignette: 0, glow: 0, leak: 0, frame: 'none', aspect: 'fit', crop: -1 };
}
const ED = { src: null, P: defaults(), committed: null, hist: [], fut: [], tab: 'looks', sel: { adjust: 'exposure', effects: 'grain' }, ideas: {}, base: null, glow: null, thumbBase: null, lookThumbs: {}, meta: {}, baseKey: '' };

function openEditor(canvas, meta) {
  freeCanvas(ED.src);
  ED.src = canvas; ED.meta = meta || {};
  ED.P = defaults(); ED.committed = clone(ED.P); ED.hist = []; ED.fut = []; ED.ideas = {}; ED.baseKey = '';
  ED.tab = 'looks';
  show('editor');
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
  freeCanvas(c); freeCanvas(c2);
  const k = W / aw;
  return ED.ideas[aspect] = findShots(img.data, aw, ah, r, 3, [0.42, 0.5, 0.58, 0.66, 0.75, 0.84])
    .map(b => ({ x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k }));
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
  const s2 = mkCanvas(sw, sh), sx2 = ctx2d(s2); sx2.filter = 'blur(2px)'; sx2.drawImage(s, 0, 0);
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
  const c = mkCanvas(w + pad[1] + pad[3], h + pad[0] + pad[2]), x = ctx2d(c);
  if (bg) { x.fillStyle = bg; x.fillRect(0, 0, c.width, c.height); }
  x.drawImage(img, Math.round(pad[3]), Math.round(pad[0]));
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
    const tiles = [{ i: -1, n: P.aspect === 'fit' ? 'Full' : 'Centre', R: full }].concat(ideas.map((R, i) => ({ i, n: `Idea ${i + 1}`, R })));
    html = `<div class="cropWrap"><div class="aspRow">${ASPECTS.map(([k, n]) => `<button data-asp="${k}" class="${P.aspect === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="strip">${tiles.map(t => `<button class="tile${P.crop === t.i ? ' on' : ''}" data-crop="${t.i}"><i class="pic" style="background-image:url(${cropThumb(t.R)})"></i><span>${t.i >= 0 ? '✦ ' : ''}${t.n}</span></button>`).join('')}</div></div>`;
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
    show('cam');
  } catch (err) {
    show('start');
    msg.hidden = false;
    msg.textContent = (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError'))
      ? 'Camera access is turned off. In Settings › Safari › Camera, choose Allow, then try again.'
      : 'Couldn’t start the camera on this device. You can still choose a photo.';
  }
}
$('#startBtn').onclick = openCamera;

const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
$('#installTip').hidden = !(isIOS && !isStandalone);

refreshGalleryThumb();
if (store.get('camOK', false)) openCamera();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// test hook
window.__sightline = { S, ED, findShots };
}
