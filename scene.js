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
  const X = window.SIGHTLINE_EXTRA_MODEL.extra, top = ext[0], k = X.includes(top.id) && top.p > 0.75 ? top.p : 0;
  return base.map(b => ({ id: b.id, p: b.p * (1 - k) })).concat(X.map(id => ({ id, p: k && id === top.id ? k : 0 }))).sort((a, b) => b.p - a.p);
}
/** Where is this, and who is in it: { places: [{ id, p }…], who: [{ id: 'none' | 'solo' | 'couple' | 'group', p }…] or null }. */
/** What the people in a photo sit on, best guess first: [{ id: 'sofa' | 'chair' | 'floor' | 'none' | …, p }…], and how many there are. found: from photoPeople. */
async function seatOf(img, found) {
  loadPlace(); for (let i = 0; i < 60 && clipState === 'loading'; i++) await sleep(200);
  if (clipState !== 'ready') return null;
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height, L = found.flatMap(f => f.lm).filter(p => (p.visibility ?? 1) > 0.3), xs = L.map(p => p.x * W), ys = L.map(p => p.y * H);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2, side = Math.min(Math.max(W, H), Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 1.35);
  const x = Math.max(0, Math.min(W - Math.min(side, W), cx - side / 2)), y = Math.max(0, Math.min(H - Math.min(side, H), cy - side / 2)), v = await clipEmbed(img, x, y, Math.min(side, W), Math.min(side, H));
  return { seat: classify(v, window.SIGHTLINE_SEAT_MODEL), who: classify(v, window.SIGHTLINE_WHO_MODEL) };
}
async function place(src) {
  if (clipState === 'ready' && window.SIGHTLINE_PLACE_MODEL) { const v = await clipEmbed(src); return { places: withExtra(classify(v, window.SIGHTLINE_PLACE_MODEL), classify(v, window.SIGHTLINE_EXTRA_MODEL)), who: classify(v, window.SIGHTLINE_WHO_MODEL) }; }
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
/** Furniture and cars in view, best first: [{ kind: 'sofa' | 'chair' | 'bench' | 'bed' | 'car', p, x, y, w, h }] as shares of the picture. */
const THINGS = { couch: 'sofa', chair: 'chair', bench: 'bench', bed: 'bed', car: 'car' };
let loadingO;
const loadObjects = () => loadingO || (loadingO = make('ObjectDetector', 'efficientdet_lite0_int8.tflite', { scoreThreshold: 0.45, maxResults: 12 }).then(d => finder = d));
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
  return out.filter(o => tall(o) > tall(out[0]) * 0.5).slice(0, max);
}
window.SightlineScene = { seatOf, loadObjects, objects, get canFind() { return !!finder; }, loadPlace, place, clipEmbed, get placeState() { return clipState; }, framing, get canFrame() { return !!embedder && !!window.SIGHTLINE_CROP_MODEL; }, photoPeople, loadFace, facesAt, bodies, bodyCrop, loadScene, loadPose, embed, classify, people, get ready() { return !!embedder; }, get poseReady() { return !!poser; } };
})();
