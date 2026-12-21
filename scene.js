'use strict';
/* On-device AI: MediaPipe (vendor/) with two small Google models.
   - Scene: an image embedding plus a layer trained on example photos (scene-model.js, made by tools/scene_train.html)
     says what kind of place the camera sees: sunset, sea, hills, stairs, …
   - People: body landmarks, to see how many people stand in view and how well one of them matches the mannequin.
   Loaded in the background after the camera starts. Nothing is sent anywhere; without it the app works as before. */
(() => {
const BASE = new URL('.', document.currentScript.src).href;
let vision, files, embedder, poser, facer, finder;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// a dropped connection shouldn't switch the AI off for good: try a few times (a failed import needs a new address)
async function retry(fn, n = 4) { for (let i = 0; ; i++) try { return await fn(i); } catch (e) { if (i >= n - 1) throw e; await sleep(600 * (i + 1)); } }
const lib = async () => {
  if (!vision) vision = await retry(i => import(BASE + 'vendor/vision_bundle.mjs' + (i ? '?r=' + i : '')));
  if (!files) files = await vision.FilesetResolver.forVisionTasks(BASE + 'vendor/wasm');
  return vision;
};
const make = (kind, model, opts) => retry(async () => {
  const v = await lib();
  return v[kind].createFromOptions(files, { baseOptions: { modelAssetPath: BASE + 'vendor/models/' + model, delegate: 'CPU' }, runningMode: 'IMAGE', ...opts });
}, 3);
let loadingE, loadingP;
const loadScene = () => loadingE || (loadingE = make('ImageEmbedder', 'mobilenet_v3_small.tflite', { l2Normalize: true }).then(e => embedder = e));
const loadPose = () => loadingP || (loadingP = make('PoseLandmarker', 'pose_landmarker_lite.task', { numPoses: 3, minPoseDetectionConfidence: 0.5 }).then(p => poser = p));
let loadingF;
const loadFace = () => loadingF || (loadingF = make('FaceDetector', 'blaze_face_short_range.tflite', { minDetectionConfidence: 0.6 }).then(f => facer = f));
/** 1024 numbers that describe the picture (canvas or image). */
const embed = src => embedder ? embedder.embed(src).embeddings[0].floatEmbedding : null;
/**
 * The kind of place, from the better but slower TinyCLIP model in a worker (clip-worker.js, place-model.js). If it can't load,
 * the small embedder above answers instead (scene-model.js: right for 8 of 10 unseen photos, TinyCLIP for 9 of 10).
 */
let clip, clipState = '', clipSeq = 0; const waiting = new Map(), sq = document.createElement('canvas'); sq.width = sq.height = 224;
function loadPlace() {
  if (clipState) return; clipState = 'loading';
  const fail = e => { console.warn('TinyCLIP unavailable', e); clipState = 'failed'; waiting.forEach(w => w[1](e)); waiting.clear(); };
  try {
    clip = new Worker(BASE + 'clip-worker.js', { type: 'module' });
    clip.onerror = e => fail(e.message);
    clip.onmessage = ({ data: d }) => {
      if (d.ready) { clipState = 'ready'; return; } if (d.failed) { fail(d.failed); return; }
      const w = waiting.get(d.id); waiting.delete(d.id); if (w) d.v ? w[0](d.v) : w[1](d.error);
    };
  } catch (e) { fail(e); }
}
function clipEmbed(src, x = 0, y = 0, w = src.width, h = src.height) {
  const g = sq.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(src, x, y, w, h, 0, 0, 224, 224);
  const px = g.getImageData(0, 0, 224, 224).data, id = ++clipSeq;
  return new Promise((ok, no) => { waiting.set(id, [ok, no]); clip.postMessage({ id, px }, [px.buffer]); });
}
/** The trained places, plus a café, snow, a skyline… when the text model is sure of it. */
function withExtra(base, ext) {
  const X = window.SIGHTLINE_EXTRA_MODEL.extra, top = ext[0], need = { car: 0.5, skyline: 0.6, pool: 0.9 }[top.id] || 0.75, k = X.includes(top.id) && top.p > need ? Math.max(top.p, 0.7) : 0;
  return base.map(b => ({ id: b.id, p: b.p * (1 - k) })).concat(X.map(id => ({ id, p: k && id === top.id ? k : 0 }))).sort((a, b) => b.p - a.p);
}
/** How beautiful a view is, 0..1: ordinary photos sit around .45, the kind people save around .8. v: a TinyCLIP embedding. */
function beauty(v, M = window.SIGHTLINE_BEAUTY_MODEL) { let z = M.b; for (let i = 0; i < v.length; i++) z += M.w[i] * v[i]; return 1 / (1 + Math.exp(-z)); }
/** Which rules of composition a picture follows, strongest first: [{ id, p }, …]; more than one can apply. v: a TinyCLIP embedding. */
const compose = (v, M = window.SIGHTLINE_COMPOSE_MODEL) => M.classes.map((id, i) => { let z = M.b[i]; const w = M.W[i]; for (let k = 0; k < v.length; k++) z += w[k] * v[k]; return { id, p: 1 / (1 + Math.exp(-z)) }; }).sort((a, b) => b.p - a.p);
/** Where is this, and who is in it: { places: [{ id, p }…], who: [{ id: 'none' | 'solo' | 'couple' | 'group', p }…] or null }. */
/**
 * Cuts a piece of furniture (or a car, a bike) out of a picture, without the people on it. Loaded only when needed.
 * kind: 'sofa', 'chair', …; box: where it is ({ x, y, w, h } in shares of the picture), if known.
 * Returns { href, x, y, w, h } (a small transparent picture and its place, in shares) or null when it isn't clean enough.
 */
const VOC = { sofa: [18], chair: [9, 18], stool: [9], bench: [9, 18], bed: [18], car: [7], bike: [2], scooter: [14] };
let loadingC, cutter, labeler;
const loadCut = () => loadingC || (loadingC = Promise.all([
  make('InteractiveSegmenter', 'magic_touch.tflite', { outputConfidenceMasks: true, outputCategoryMask: false, runningMode: undefined }).then(c => cutter = c),
  make('ImageSegmenter', 'deeplab_v3.tflite', { outputCategoryMask: true, outputConfidenceMasks: false }).then(c => labeler = c)]));
async function cutout(img, kind, box) {
  await loadCut();
  const W0 = img.naturalWidth || img.width, H0 = img.naturalHeight || img.height, k = 512 / Math.max(W0, H0), W = Math.round(W0 * k), H = Math.round(H0 * k), c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, W, H);
  const seg = labeler.segment(c), cm = seg.categoryMask, lab = cm.getAsUint8Array().slice(), lw = cm.width, lh = cm.height; seg.close && seg.close();
  const at = (x, y) => lab[Math.min(lh - 1, y * lh / H | 0) * lw + Math.min(lw - 1, x * lw / W | 0)], want = VOC[kind] || [9, 18], n = 24;
  // a point well inside the thing and not on a person: vote over a coarse grid
  let best = null;
  for (let j = 1; j < n; j++) for (let i = 1; i < n; i++) {
    const x = i / n * W, y = j / n * H; if (at(x, y) === 15) continue;
    let v = 0; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const q = at(Math.max(0, Math.min(W - 1, x + a * W / 50)), Math.max(0, Math.min(H - 1, y + b * H / 50))); v += want.includes(q) ? 1 : q === 15 ? -0.5 : 0; }
    if (box) { const u = (x / W - box.x) / box.w, w = (y / H - box.y) / box.h; if (u < 0 || u > 1 || w < 0 || w > 1) continue; v += 8 * Math.exp(-((u - 0.5) ** 2 + (w - 0.6) ** 2) * 6); }
    if (!best || v > best.v) best = { v, x, y };
  }
  if (!best || best.v < (box ? 4 : 10)) return null;
  const r = cutter.segment(c, { keypoint: { x: best.x / W, y: best.y / H } }), m = r.confidenceMasks[0], conf = m.getAsFloat32Array().slice(), mw = m.width, mh = m.height; r.close && r.close();
  // stay clear of people (their outline leaves shreds), and, with somebody on it, close to what is surely the thing itself
  const spread = (ids, r) => { const I = new Uint32Array((lw + 1) * (lh + 1)); for (let y = 0; y < lh; y++) { let q = 0; for (let x = 0; x < lw; x++) { q += ids.includes(lab[y * lw + x]) ? 1 : 0; I[(y + 1) * (lw + 1) + x + 1] = I[y * (lw + 1) + x + 1] + q; } } return (x, y) => { const a = Math.max(0, (x * lw / W | 0) - r), b = Math.min(lw, (x * lw / W | 0) + r + 1), c2 = Math.max(0, (y * lh / H | 0) - r), e = Math.min(lh, (y * lh / H | 0) + r + 1); return I[e * (lw + 1) + b] - I[c2 * (lw + 1) + b] - I[e * (lw + 1) + a] + I[c2 * (lw + 1) + a] > 0; }; };
  const body = lab.reduce((n, v) => n + (v === 15), 0) / lab.length, sureN = lab.reduce((n, v) => n + want.includes(v), 0) / lab.length, busy = body > 0.06, nearBody = spread([15], 8), nearIt = busy && sureN > 0.015 ? spread(want, 9) : () => true;
  const D = g.getImageData(0, 0, W, H), d = D.data; let x0 = W, x1 = 0, y0 = H, y1 = 0, area = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let a = conf[(y * mh / H | 0) * mw + (x * mw / W | 0)]; if (box && (x / W < box.x - 0.03 || x / W > box.x + box.w + 0.03 || y / H < box.y - 0.04 || y / H > box.y + box.h + 0.04)) a = 0;
    if (a > 0.2 && (nearBody(x, y) || !nearIt(x, y))) a = 0;
    d[(y * W + x) * 4 + 3] = (a < 0.35 ? 0 : a > 0.65 ? 1 : (a - 0.35) / 0.3) * 255;
  }
  if (busy) { // fill the hole where somebody sits: per row, blend the colours left and right of it
    for (let y = 0; y < H; y++) {
      let a = -1, b = -1; for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 200) { if (a < 0) a = x; b = x; } if (a < 0 || b - a < W * 0.1) continue;
      for (let x = a; x <= b; x++) { if (d[(y * W + x) * 4 + 3] > 200 || !nearBody(x, y)) continue; const l = x - 1; let r = x; while (r <= b && d[(y * W + r) * 4 + 3] <= 200) r++; if (r > b) break; const mean = (q, dir) => { let t = [0, 0, 0], n = 0; for (let i = 0; i < 6; i++) { const j = q + dir * i; if (j < 0 || j >= W || d[(y * W + j) * 4 + 3] <= 200) break; for (let e = 0; e < 3; e++) t[e] += d[(y * W + j) * 4 + e]; n++; } return n ? t.map(v => v / n) : null; }, p = mean(l, -1), q = mean(r, 1); if (p && q) for (let i = x; i < r; i++) { const f = (i - l) / (r - l), o = (y * W + i) * 4; for (let e = 0; e < 3; e++) d[o + e] = p[e] * (1 - f) + q[e] * f; d[o + 3] = 254; } x = r; }
    }
    for (let x = 0; x < W; x++) for (let y = 2; y < H - 2; y++) { const o = (y * W + x) * 4; if (d[o + 3] === 254) for (let e = 0; e < 3; e++) d[o + e] = (d[o + e] + d[o - W * 4 + e] * (d[o - W * 4 + 3] > 200 ? 1 : 0) + d[o + W * 4 + e] * (d[o + W * 4 + 3] > 200 ? 1 : 0)) / (1 + (d[o - W * 4 + 3] > 200 ? 1 : 0) + (d[o + W * 4 + 3] > 200 ? 1 : 0)); }
  }
  // keep the pieces that matter: anything smaller than a tenth of the biggest one goes
  const id = new Int32Array(W * H), sizes = [0], st = []; let n2 = 0;
  for (let i = 0; i < W * H; i++) { if (id[i] || d[i * 4 + 3] < 100) continue; id[i] = ++n2; sizes[n2] = 0; st.push(i); while (st.length) { const q = st.pop(), x = q % W; sizes[n2]++; for (const r2 of [x ? q - 1 : -1, x < W - 1 ? q + 1 : -1, q - W, q + W]) if (r2 >= 0 && r2 < W * H && !id[r2] && d[r2 * 4 + 3] >= 100) { id[r2] = n2; st.push(r2); } } }
  const big = Math.max(...sizes);
  for (let i = 0; i < W * H; i++) { if (!d[i * 4 + 3]) continue; if (!id[i] || sizes[id[i]] < big * 0.1) { d[i * 4 + 3] = 0; continue; } const x = i % W, y = i / W | 0; area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const sh = area / (W * H); if (sh < (busy ? 0.06 : 0.015) || sh > 0.72 || x1 - x0 < W * 0.08 || (busy && area < (x1 - x0) * (y1 - y0) * 0.22)) return null;
  g.putImageData(D, 0, 0); const q = Math.min(1, 340 / Math.max(x1 - x0, y1 - y0)), o = document.createElement('canvas'); o.width = Math.max(8, Math.round((x1 - x0) * q)); o.height = Math.max(8, Math.round((y1 - y0) * q));
  const og = o.getContext('2d'); og.imageSmoothingQuality = 'high'; og.drawImage(c, x0, y0, x1 - x0, y1 - y0, 0, 0, o.width, o.height);
  return { href: o.toDataURL('image/webp', 0.82), x: x0 / W, y: y0 / H, w: (x1 - x0) / W, h: (y1 - y0) / H, share: sh };
}
/** What the people in a photo sit on, best guess first: [{ id: 'sofa' | 'chair' | 'floor' | 'none' | …, p }…], and how many there are. found: from photoPeople. */
async function seatOf(img, found) {
  loadPlace(); for (let i = 0; i < 60 && clipState === 'loading'; i++) await sleep(200);
  if (clipState !== 'ready') return null;
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height, L = found.flatMap(f => f.lm).filter(p => (p.visibility ?? 1) > 0.3), xs = L.map(p => p.x * W), ys = L.map(p => p.y * H);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2, side = Math.min(Math.max(W, H), Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 1.35);
  const x = Math.max(0, Math.min(W - Math.min(side, W), cx - side / 2)), y = Math.max(0, Math.min(H - Math.min(side, H), cy - side / 2)), v = await clipEmbed(img, x, y, Math.min(side, W), Math.min(side, H));
  return { seat: classify(v, window.SIGHTLINE_SEAT_MODEL), who: classify(v, window.SIGHTLINE_WHO_MODEL), view: classify(v, window.SIGHTLINE_VIEW_MODEL), angle: classify(await clipEmbed(img), window.SIGHTLINE_ANGLE_MODEL) };
}
async function place(src) {
  if (clipState === 'ready' && window.SIGHTLINE_PLACE_MODEL) { const v = await clipEmbed(src); return { places: withExtra(classify(v, window.SIGHTLINE_PLACE_MODEL), classify(v, window.SIGHTLINE_EXTRA_MODEL)), who: classify(v, window.SIGHTLINE_WHO_MODEL), seat: classify(v, window.SIGHTLINE_SEAT_MODEL), beauty: beauty(v), rules: compose(v) }; }
  return { places: clipState === 'failed' && embedder ? classify(embed(src)) : [], who: null };
}
/** How much this part of a picture looks like a photo framed on purpose. Only for comparing crops of the same scene. */
const cc = document.createElement('canvas'); cc.width = 240; cc.height = 320;
function framing(src, x, y, w, h, W = window.SIGHTLINE_CROP_MODEL) {
  const g = cc.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, x, y, w, h, 0, 0, 240, 320);
  const f = embed(cc); let s = 0; for (let i = 0; i < f.length; i++) s += W[i] * f[i]; return s;
}
/** Probabilities per scene type, best first: [{ id, p }, …]. Types can overlap (a sunset over the sea). */
function classify(f, M = window.SIGHTLINE_SCENE_MODEL) {
  if (!M || !f) return [];
  const z = M.W.map((r, k) => { let s = M.b[k]; for (let i = 0; i < r.length; i++) s += r[i] * f[i]; return s * M.scale; });
  const m = Math.max(...z), e = z.map(v => Math.exp(v - m)), t = e.reduce((a, b) => a + b);
  return M.classes.map((id, i) => ({ id, p: e[i] / t })).sort((a, b) => b.p - a.p);
}
const near = (a, b, k) => { const t = Math.hypot((a[11].x + a[12].x - a[23].x - a[24].x) / 2, (a[11].y + a[12].y - a[23].y - a[24].y) / 2) || 0.1; return [0, 11, 12, 23, 24].reduce((s, i) => s + Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y), 0) / 5 < t * k; };
const sure = l => [11, 12, 23, 24].every(i => (l[i].visibility ?? 1) > 0.5);
/** Is this body really a person? Palm trees and lanterns sometimes get a skeleton too. 0..1, from the picture around the body. */
const pc = document.createElement('canvas'); pc.width = pc.height = 224;
function bodyCrop(src, l) {
  const W = src.width, H = src.height, cx = (l[11].x + l[12].x + l[23].x + l[24].x) / 4 * W, top = Math.min(...l.slice(0, 11).map(p => p.y)) * H, hip = (l[23].y + l[24].y) / 2 * H, side = Math.max(24, Math.abs(hip - top) * 1.55);
  const x = pc.getContext('2d'); x.fillStyle = '#777'; x.fillRect(0, 0, 224, 224); x.imageSmoothingQuality = 'high'; x.drawImage(src, cx - side / 2, top - side * 0.16, side, side, 0, 0, 224, 224);
  return pc;
}
function personP(src, l, M = window.SIGHTLINE_PERSON_MODEL) {
  if (!embedder || !M) return 1;
  const f = embed(bodyCrop(src, l)); let z = M.b; for (let i = 0; i < f.length; i++) z += M.w[i] * f[i];
  return 1 / (1 + Math.exp(-M.K * z));
}
/** Everyone clearly in view: [landmarks, …]. If only one is found, look again at the left and right part: people who touch are easily taken for one. */
const part = document.createElement('canvas');
function people(src, deep = true) {
  let found = bodies(src, deep);
  if (found && deep) { found = found.filter(l => personP(src, l) > 0.5); if (found.length === 1 && facesAt(src, found[0]) > 1) found.count = 2; }
  return found; // count: 2 when a second face shows somebody whose body wasn't found (a tight hug)
}
/** Furniture and cars in view, best first: [{ kind: 'sofa' | 'chair' | 'bench' | 'bed' | 'car' | 'bike' | 'scooter', p, x, y, w, h }] as shares of the picture. */
const THINGS = { couch: 'sofa', chair: 'chair', bench: 'bench', bed: 'bed', car: 'car', bicycle: 'bike', motorcycle: 'scooter', 'cell phone': 'phone' };
let loadingO;
const loadObjects = () => loadingO || (loadingO = make('ObjectDetector', 'efficientdet_lite0_int8.tflite', { scoreThreshold: 0.35, maxResults: 14 }).then(d => finder = d));
function objects(src) {
  if (!finder) return null;
  const W = src.naturalWidth || src.width, H = src.naturalHeight || src.height;
  return finder.detect(src).detections.map(d => { const c = d.categories[0], b = d.boundingBox; return { kind: THINGS[c.categoryName], p: c.score, x: b.originX / W, y: b.originY / H, w: b.width / W, h: b.height / H }; }).filter(o => o.kind).sort((a, b) => b.p * Math.sqrt(b.w * b.h) - a.p * Math.sqrt(a.w * a.h));
}
/** How many faces there are around one body. Two people in a hug look like one body, but often still show two faces. */
const fc = document.createElement('canvas'); fc.width = fc.height = 256;
function facesAt(src, l) {
  if (!facer) return 0;
  const W = src.naturalWidth || src.width, H = src.naturalHeight || src.height, top = Math.min(...l.slice(0, 11).map(p => p.y)) * H, body = Math.max(20, (l[23].y + l[24].y) / 2 * H - top), side = body * 1.1;
  const x = fc.getContext('2d'); x.fillStyle = '#777'; x.fillRect(0, 0, 256, 256); x.imageSmoothingQuality = 'high'; x.drawImage(src, (l[11].x + l[12].x) / 2 * W - side / 2, top - side * 0.22, side, side, 0, 0, 256, 256);
  return facer.detect(fc).detections.filter(d => { const w = d.boundingBox.width / 256 * side; return w > body * 0.14 && w < body * 0.6; }).length;
}
function bodies(src, deep = true) {
  if (!poser) return null;
  const W = src.width, H = src.height, out = poser.detect(src).landmarks.filter(sure);
  if (!deep || out.length !== 1) return out;
  for (const f of [0, 0.4]) {
    part.width = Math.round(W * 0.6); part.height = H; part.getContext('2d').drawImage(src, W * f, 0, W * 0.6, H, 0, 0, part.width, H);
    for (const l of poser.detect(part).landmarks.filter(sure)) { const q = l.map(o => ({ ...o, x: f + o.x * 0.6 })); if (!out.some(o => near(o, q, 0.45))) out.push(q); }
  }
  return out;
}
/**
 * Everyone in a still photo: [{ lm, wl }, …], biggest first. Takes its time: looks at the whole picture and at overlapping
 * parts of it, because people who touch are easily taken for one.
 */
/** The faces around a body: [{ x, y, w }] in shares of the picture. */
function facesNear(img, l) {
  if (!facer) return []; const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height, top = Math.min(...l.slice(0, 11).map(p => p.y)) * H, body = Math.max(20, (l[23].y + l[24].y) / 2 * H - top), F = [];
  for (const k of [1.1, 0.8, 1.5]) { const side = body * k, x0 = (l[11].x + l[12].x) / 2 * W - side / 2, y0 = top - side * 0.22, x = fc.getContext('2d'); x.fillStyle = '#777'; x.fillRect(0, 0, 256, 256); x.drawImage(img, x0, y0, side, side, 0, 0, 256, 256);
    for (const d of facer.detect(fc).detections) { const b = d.boundingBox, w = b.width / 256 * side, f = { x: (x0 + (b.originX + b.width / 2) / 256 * side) / W, y: (y0 + (b.originY + b.height / 2) / 256 * side) / H, w: w / W }; if (w > body * 0.14 && w < body * 0.6 && !F.some(g => Math.hypot((g.x - f.x) * W, (g.y - f.y) * H) < w * 0.7)) F.push(f); } }
  return F;
}
/**
 * Two people in a hug come back as one body. With two faces known, cover one person at a time (everything on their side of the line between the
 * faces, except far below, where the legs are) and look again. Returns two bodies or null.
 */
function splitHug(img, F) {
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height, k = 640 / Math.max(W, H), c = document.createElement('canvas'); c.width = Math.round(W * k); c.height = Math.round(H * k); const g = c.getContext('2d'), out = [];
  for (const i of [0, 1]) {
    const me = F[i], ot = F[1 - i], ax = me.x * c.width, ay = me.y * c.height, bx = ot.x * c.width, by = ot.y * c.height, r = Math.max(me.w, ot.w) * c.width; let best = null;
    for (const [push, blur] of [[0.5, 0], [0.62, 0], [0.4, 1]]) { // where the cover starts between the two faces
      g.drawImage(img, 0, 0, c.width, c.height); g.save();
      const mx = ax + (bx - ax) * push, my = ay + (by - ay) * push, dx = bx - ax, dy = (by - ay) * 0.35, n = Math.hypot(dx, dy) || 1; g.translate(mx, my); g.rotate(Math.atan2(dy, dx)); g.fillStyle = '#8a8a86';
      if (blur) { g.beginPath(); g.ellipse(n * (1 - push), 0, r * 0.95, r * 1.25, 0, 0, 7); g.fill(); } else g.fillRect(0, -c.height * 2, c.width * 2, c.height * 4);
      g.restore();
      const q = poser.detect(c); q.landmarks.forEach((l, j) => { const d = Math.hypot((l[0].x - me.x) * W, (l[0].y - me.y) * H) / (me.w * W), d2 = Math.hypot((l[0].x - ot.x) * W, (l[0].y - ot.y) * H) / (ot.w * W); if (d > 0.9 || d > d2) return; const v = [11, 12, 23, 24].reduce((t, z) => t + (l[z].visibility ?? 1), 0) / 4 - d * 0.3; if (!best || v > best.v) best = { v, lm: l, wl: q.worldLandmarks[j] }; });
    }
    if (!best) return null; out.push({ lm: best.lm, wl: best.wl });
  }
  const T = o => Math.hypot((o.lm[11].x + o.lm[12].x - o.lm[23].x - o.lm[24].x) / 2 * W, (o.lm[11].y + o.lm[12].y - o.lm[23].y - o.lm[24].y) / 2 * H), a = T(out[0]), b = T(out[1]); // same size, more or less, and not the same body twice
  return a / b > 0.55 && a / b < 1.8 && Math.hypot((out[0].lm[11].x + out[0].lm[12].x - out[1].lm[11].x - out[1].lm[12].x) / 2 * W, (out[0].lm[11].y + out[0].lm[12].y - out[1].lm[11].y - out[1].lm[12].y) / 2 * H) > a * 0.12 ? out : null;
}
function photoPeople(img, max = 3) {
  if (!poser) return null;
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height, out = [], c = document.createElement('canvas');
  const look = (x, y, w, h) => {
    const k = 640 / Math.max(w, h); c.width = Math.round(w * k); c.height = Math.round(h * k); c.getContext('2d').drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
    const r = poser.detect(c);
    r.landmarks.forEach((l, i) => {
      if (!sure(l)) return;
      const lm = l.map(o => ({ x: (x + o.x * w) / W, y: (y + o.y * h) / H, z: o.z, visibility: o.visibility }));
      if (!out.some(o => near(o.lm, lm, 0.45))) out.push({ lm, wl: r.worldLandmarks[i] });
    });
  };
  look(0, 0, W, H);
  if (out.length < 2) for (const f of [0, 0.4]) look(W * f, 0, W * 0.6, H);
  const tall = o => Math.hypot(o.lm[11].x - o.lm[23].x, (o.lm[11].y - o.lm[23].y) * H / W);
  out.sort((a, b) => tall(b) - tall(a));
  if (out.length === 1 && max > 1) { const F = facesNear(img, out[0].lm); if (F.length === 2) { const two = splitHug(img, F); if (two) { two.hug = true; return two; } } }
  return out.filter(o => tall(o) > tall(out[0]) * 0.5).slice(0, max);
}
window.SightlineScene = { beauty, compose, cutout, seatOf, loadObjects, objects, get canFind() { return !!finder; }, loadPlace, place, clipEmbed, get placeState() { return clipState; }, framing, get canFrame() { return !!embedder && !!window.SIGHTLINE_CROP_MODEL; }, photoPeople, loadFace, facesAt, bodies, bodyCrop, loadScene, loadPose, embed, classify, people, get ready() { return !!embedder; }, get poseReady() { return !!poser; } };
})();
