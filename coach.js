'use strict';
/* What to do with the scene in view: which poses suit it, whether a view, solo or couple photo works best,
   and how closely a person matches the mannequin. Pure functions; app.js feeds them. */
(() => {
// lines that look like something to lean or sit on are only trusted where they usually are one; furniture comes from the object detector
// solo: [women, men]; props: things to lean or sit on that make sense there; view/solo/couple: how well each kind of photo usually works
const SCENES = {
  sunset: { name: 'Sunset', view: .62, solo: .5, couple: .72, props: [], f: ['w3-hat', 'w3-hairback', 'w3-hairup', 'w-view', 'w3-profile', 'w-twirl'], m: ['m3-backpockets', 'm-view', 'm3-facesun', 'f-summit'], c: ['c3-noses', 'c7-liftup', 'c3-behind', 'c3-armround', 'c-view', 'c3-spinlift', 'c3-tiptoe'], ideas: ['i-sunthird', 'i-tiny', 'i-glitter'] },
  sea: { name: 'Sea', view: .66, solo: .55, couple: .6, props: [], f: ['w3-hat', 'w6-leap', 'w3-hairup', 'w3-pass', 'w-skirt', 'w-view'], m: ['m3-backpockets', 'm3-pass', 'm3-facesun', 'm-view'], c: ['c3-behind', 'c6-jump', 'c3-stroll', 'c3-runaway', 'c3-seaside', 'c-follow', 'c3-lead'], ideas: ['i-glitter', 'i-tiny', 'i-layers'] },
  hills: { name: 'Mountains', view: .8, solo: .62, couple: .52, props: ['rail'], f: ['w3-hat', 'w3-rockview', 'w3-cheer', 'w-view', 'w3-over', 'w3-railback'], m: ['f-summit', 'm3-backpockets', 'm3-kick', 'm-view'], c: ['c3-behind', 'c3-armround', 'c-view', 'c3-lead'], ideas: ['i-tiny', 'i-layerhills', 'i-layers'] },
  water: { name: 'Reflections', view: .82, solo: .48, couple: .56, props: [], f: ['w3-lakeview', 'w-view', 'w3-hat', 'w3-profile'], m: ['m-view', 'm3-backpockets'], c: ['c7-chinontop', 'c3-behind', 'c-view', 'c3-noses'], ideas: ['i-mirror', 'i-layers', 'i-glitter'] },
  forest: { name: 'Forest', view: .58, solo: .62, couple: .6, props: [], f: ['w3-over', 'w3-pass', 'w-walk', 'w-twirl'], m: ['m3-away', 'm3-aside', 'm-pocket'], c: ['c3-stroll', 'c3-cheekkiss', 'c3-pull', 'c3-lead', 'c3-temple', 'c-follow'], ideas: ['i-path', 'i-up', 'i-layers'] },
  stairs: { name: 'Stairs', view: .3, solo: .74, couple: .7, props: [], f: ['w-stepside', 'w3-stairup', 'w3-stairsit', 'w3-over'], m: ['m-stepwrist', 'm-stepdown', 'm-stepup'], c: ['c-stairdown', 'c-steplean', 'c3-lead'], ideas: ['i-stairs', 'i-path'] },
  door: { name: 'Doorway', view: .42, solo: .78, couple: .58, props: ['wall'], f: ['w-doorarm', 'w3-doorhand', 'w-doorpush', 'w3-over'], m: ['m-doorlean', 'm-doorhold', 'm3-aside'], c: ['c-door', 'c3-noses', 'c3-temple'], ideas: ['i-door', 'i-frame'] },
  alley: { name: 'Alley', view: .5, solo: .76, couple: .62, props: ['wall'], f: ['w3-over', 'w6-jacketback', 'w3-pass', 'w-walk'], m: ['m6-coffeelean', 'm3-away', 'm3-pass', 'm3-aside'], c: ['c3-stroll', 'c3-lead', 'c3-tiptoe'], ideas: ['i-path', 'i-frame'] },
  street: { name: 'Street', view: .5, solo: .7, couple: .62, props: [], f: ['w6-coffeewalk', 'w3-pass', 'w6-coffeebag', 'w3-over', 'w6-umbrella'], m: ['m6-jacket', 'm7-walthink', 'm3-cross', 'm3-heroside', 'm3-glasses', 'm3-openstance', 'm3-pass', 'm3-aside', 'm3-handsback'], c: ['c3-crossing', 'c7-chest', 'c3-dance', 'c3-lamppost', 'c3-legpop', 'c3-stroll', 'c-walk', 'c3-temple'], ideas: ['i-path', 'i-onething', 'i-up'] },
  wall: { name: 'Plain wall', view: .15, solo: .82, couple: .6, props: ['wall', 'ledge'], f: ['w-flatwall', 'w7-reach', 'w7-armframe', 'w3-profile', 'w-hip'], m: ['m-flatwall', 'm7-armsover', 'm7-sole', 'm3-armhead', 'm3-handsback'], c: ['c3-corner', 'c3-backs', 'c3-temple', 'c-backtoback'], ideas: ['i-shadow'] },
  room: { name: 'Indoors', view: .36, solo: .64, couple: .56, props: [], f: ['w-chin', 'w3-cafecheek', 'w3-cafesip', 'w3-cafechair', 'w3-kneehug', 'w-sidesit'], m: ['m3-chair', 'm7-chairtilt', 'm3-cafethink', 'm3-cafeback', 'm3-cap', 'm-armsout', 'm-elbows'], c: ['c7-hair', 'c7-floor', 'c-leanin', 'c3-cafeclose', 'c3-cafetalk', 'c3-temple', 'c-picnic'], ideas: ['i-frame', 'i-layers'] },
  // recognised from text descriptions (who-model.js)
  mirror: { name: 'Mirror', view: .1, solo: .85, couple: .6, props: [], f: ['w6-mirrorhip', 'w6-mirrorbag', 'w6-mirrorfloor', 'w6-mirrorback'], m: ['m6-mirror', 'm3-openstance'], c: ['c6-mirror', 'c3-temple'], ideas: ['i-frame'] },
  cafe: { name: 'Café', view: .3, solo: .74, couple: .66, props: [], f: ['w3-cafecheek', 'w3-cafesip', 'w6-coffeewalk', 'w3-cafepoint', 'w3-cafechair', 'w-chin'], m: ['m3-cafethink', 'm3-cafeback', 'm3-slouch', 'm3-cap'], c: ['c3-cafeclose', 'c3-cafetalk', 'c-leanin'], ideas: ['i-frame', 'i-layers'] },
  snow: { name: 'Snow', view: .6, solo: .62, couple: .66, props: [], f: ['w-twirl', 'w3-over', 'w3-pass', 'w3-cheer'], m: ['m3-away', 'm-pocket', 'm3-kick'], c: ['c3-cheekkiss', 'c3-pull', 'c3-noses', 'c3-stroll'], ideas: ['i-tiny', 'i-path'] },
  flowers: { name: 'Flowers', view: .6, solo: .7, couple: .58, props: [], f: ['w6-flowers', 'w3-crouch', 'w3-profile', 'w-twirl', 'w3-lakeview', 'w-skirt'], m: ['m3-aside', 'm-pocket', 'm3-away'], c: ['c6-flowers', 'c3-noses', 'c3-temple', 'c3-cheekkiss', 'c-follow'], ideas: ['i-layers', 'i-onething'] },
  skyline: { name: 'City view', view: .72, solo: .62, couple: .64, props: ['rail'], f: ['w3-railspread', 'w3-hairback', 'w-view', 'w3-railback'], m: ['m-view', 'm3-backpockets', 'm3-heroside'], c: ['c3-behind', 'c-view', 'c3-armround'], ideas: ['i-layers', 'i-tiny'] },
  pool: { name: 'Pool', view: .5, solo: .72, couple: .6, props: ['ledge'], f: ['w6-pooledge', 'w6-poolarms', 'w6-poolview', 'w6-poollie', 'w3-hairup'], m: ['m6-pooledge', 'm3-facesun', 'm3-glasses'], c: ['c6-pool', 'c6-jump', 'c3-seaside'], ideas: ['i-mirror', 'i-glitter'] },
  car: { name: 'Car', view: .45, solo: .78, couple: .6, props: [], f: ['w3-over', 'w-hip', 'w3-railback'], m: ['m3-heroside', 'm3-glasses', 'm3-openstance'], c: ['c3-corner', 'c3-temple', 'c-sidebyside'], ideas: ['i-onething'] },
  monument: { name: 'Landmark', view: .58, solo: .7, couple: .64, props: [], f: ['w3-cheer', 'w3-over', 'w3-hat', 'w-twirl'], m: ['m3-openstance', 'm3-backpockets', 'f-summit'], c: ['c3-behind', 'c3-crossing', 'c3-dance'], ideas: ['i-up', 'i-tiny', 'i-frame'] },
  bridge: { name: 'Bridge', view: .62, solo: .64, couple: .64, props: ['rail'], f: ['w3-railspread', 'w3-pass', 'w3-over'], m: ['m3-pass', 'm3-backpockets', 'm3-handsback'], c: ['c3-behind', 'c3-stroll', 'c3-lead'], ideas: ['i-path', 'i-mirror'] },
  food: { name: 'Food', view: .95, solo: .2, couple: .2, props: [], f: ['w3-cafecheek', 'w3-cafepoint'], m: ['m3-cafethink'], c: ['c3-cafetalk'], ideas: ['i-onething'] },
  field: { name: 'Open field', view: .6, solo: .66, couple: .66, props: [], f: ['w6-leap', 'w-twirl', 'w6-jumptuck', 'w3-hairback', 'w3-rockview', 'w-skirt'], m: ['m6-heelclick', 'm3-away', 'm3-facesun', 'm3-aside'], c: ['c6-jump', 'c3-runaway', 'c3-dance', 'c-follow', 'c3-lead'], ideas: ['i-tiny', 'i-path', 'i-sunthird'] }
};
/** What to call a good crop here, and one tip for it. */
const SHOT = {
  sunset: ['sunset', 'Expose for the sky, let the land go dark'], sea: ['sea view', 'Keep the horizon level and off the middle'], hills: ['mountain view', 'Stack the ridges, leave some sky'],
  water: ['reflection', 'Get low and put the waterline on a third'], forest: ['forest light', 'Let the path or a trunk lead in'], stairs: ['steps', 'Let the steps run from corner to corner'],
  door: ['doorway', 'Stand straight in front, keep the frame upright'], alley: ['alley lines', 'Centre the far end and hold straight'], street: ['street scene', 'Wait for one person to walk in'],
  wall: ['wall texture', 'Fill the frame, keep it square'], room: ['cosy corner', 'Shoot toward the window light, from the side'],
  mirror: ['mirror shot', 'Hold the phone in front of your face and stand at an angle'], cafe: ['café corner', 'Sit by the window and let its light fall from the side'], snow: ['snow scene', 'Make it a little brighter: cameras turn snow grey'], flowers: ['flowers', 'Get down to flower height and shoot through them'],
  skyline: ['city view', 'Shoot just after sunset, while the sky is still blue'], pool: ['poolside', 'Low sun gives the best sparkles'], car: ['car shot', 'Kneel to headlight height, from a front corner'],
  monument: ['landmark', 'Step back and zoom in: it stays straight'], bridge: ['bridge lines', 'Let the railing lead to the far end'], food: ['food shot', 'Straight from above, or low from the side; avoid lamp light'], field: ['open field', 'Go low so the grass fills the front'] };
/**
 * The scene we are sure enough about, or null. probs: [{ id, p }, …] best first.
 * Places overlap (a sunset over the sea), so a strong second one counts too: `also`, and both in the name.
 */
function sceneOf(probs) {
  const [a, b] = probs || []; if (!a || !SCENES[a.id]) return null;
  const two = b && SCENES[b.id] && b.p >= 0.22 && b.p > a.p * 0.4;
  if (a.p < 0.42 && !(two && a.p + b.p >= 0.62)) return null;
  const s = SCENES[a.id]; if (!two) return { id: a.id, key: a.id, p: a.p, ...s };
  const t = SCENES[b.id], k = a.p / (a.p + b.p), mix = q => s[q] * k + t[q] * (1 - k);
  return { ...s, id: a.id, also: b.id, key: [a.id, b.id].sort().join('+'), p: a.p + b.p, name: `${s.name} · ${t.name}`, view: mix('view'), solo: mix('solo'), couple: mix('couple'), props: [...new Set(s.props.concat(t.props))], ideas: weave(s.ideas, t.ideas) };
}
const weave = (a, b) => [...new Set(a.flatMap((v, i) => [v, b[i]]).concat(b).filter(Boolean))];
/** Suitable poses for a scene (from sceneOf, or an id), best first; for two places at once, taken in turn from both. */
function posesFor(scene, kind, g = 'f') {
  const one = id => { const s = SCENES[id]; return !s ? [] : kind === 'couple' ? s.c : g === 'm' ? s.m.concat(s.f) : s.f.concat(s.m); };
  if (typeof scene === 'string') return one(scene);
  return scene.also ? weave(one(scene.id), one(scene.also)) : one(scene.id);
}
/**
 * How many people: the body model needs shoulders and hips, so it misses portraits and takes a hug for one person. TinyCLIP looks at the
 * whole picture and is right more often, but sees somebody in some empty scenes. So it may overrule the bodies only when it's sure.
 */
function headcount(bodies, who) {
  if (!who) return bodies;
  const p = id => who.find(w => w.id === id).p, c = p('couple'), g = p('group'), s = p('solo');
  if (bodies === 0) return c > 0.75 ? 2 : g > 0.8 ? 3 : s > 0.88 ? 1 : 0;
  if (bodies === 1) return c > 0.6 ? 2 : g > 0.75 ? 3 : p('none') > 0.97 ? 0 : 1;
  return g > 0.85 ? Math.max(3, bodies) : c > 0.6 ? 2 : s > 0.7 ? 1 : bodies;
}
/**
 * View, solo or couple? People in view decide first; otherwise the kind of place, weighed by how strong
 * the best crop is and how clean the best standing spots are (all 0..1).
 */
function advise(scene, { people = 0, shot = 0.5, solo = 0, couple = 0 } = {}) {
  if (people === 1) return { kind: 'solo', why: 'One person in view' };
  if (people === 2) return { kind: 'couple', why: 'Two people in view' };
  if (people > 2) return { kind: 'group', why: `${people} people in view` };
  if (!scene) return null;
  const v = scene.view * (0.7 + 0.5 * shot), s = scene.solo * (0.35 + 0.85 * solo), c = scene.couple * (0.35 + 0.85 * couple), m = Math.max(v, s, c);
  return m === v ? { kind: 'view', why: 'The view is the subject' } : m === c ? { kind: 'couple', why: 'Good spot for two' } : { kind: 'solo', why: 'Good spot for one person' };
}
/** MediaPipe landmarks → limb directions, matching the figure's al (their right arm), ar, ll, lr. */
const LM = { al: [12, 14, 16], ar: [11, 13, 15], ll: [24, 26, 28], lr: [23, 25, 27] };
const NAMES = { al: 'right arm', ar: 'left arm', ll: 'right leg', lr: 'left leg' };
function personLimbs(lm, aspect) {
  const o = { x: (lm[23].x + lm[24].x) / 2 };
  for (const k in LM) { const [a, b, c] = LM[k].map(i => lm[i]); o[k] = [[(b.x - a.x) * aspect, b.y - a.y, Math.min(a.visibility ?? 1, b.visibility ?? 1)], [(c.x - b.x) * aspect, c.y - b.y, Math.min(b.visibility ?? 1, c.visibility ?? 1)]]; }
  return o;
}
/**
 * 0..1 and the limb that is furthest off. Compares directions, so size and place don't matter. One arm in the wrong place should
 * show, so the worst limb counts extra.
 */
const TUNE = { k: 0.5, worst: 0.35 };
function matchOne(fig, per, T = TUNE) {
  let s = 0, w = 0, worst = null, low = 1;
  const len = o => ['al', 'ar', 'll', 'lr'].reduce((t, k) => t + Math.hypot(...o[k][0].slice(0, 2)) + Math.hypot(...o[k][1].slice(0, 2)), 0) / 8 + 1e-6, lf = len(fig), lp = len(per);
  const like = (a, b, k) => Math.exp(-Math.pow(Math.hypot(a[0] / lf - b[0] / lp, a[1] / lf - b[1] / lp) / k, 2)); // difference as a share of a limb's length
  for (const k in LM) {
    let e = 0, ew = 0;
    for (const j of [0, 1]) {
      const a = fig[k][j], b = per[k][j]; if (b[2] < 0.4) continue;
      const q = like(a, b, T.k), wt = k[0] === 'a' ? 1.2 : 1;
      s += q * wt; w += wt; e += 1 - q; ew++;
    }
    if (!ew) continue;
    low = Math.min(low, 1 - e / ew);
    if (!worst || e / ew > worst.e) worst = { k, e: e / ew, up: fig[k][1][1] / lf + fig[k][0][1] / lf < per[k][1][1] / lp + per[k][0][1] / lp };
  }
  if (w <= 4) return { score: 0, worst };
  return { score: (1 - T.worst) * s / w + T.worst * low, worst };
}
const GOOD = 0.78; // see tools and HANDOFF: about 9 in 10 right copies score at least this
function match(figs, people, aspect) {
  if (!figs.length || people.length < figs.length) return null;
  const ps = people.map(l => personLimbs(l, aspect)).sort((a, b) => a.x - b.x).slice(0, figs.length), r = figs.map((f, i) => matchOne(f, ps[i]));
  const lo = r.reduce((a, b) => a.score < b.score ? a : b), score = r.reduce((t, x) => t + x.score, 0) / r.length;
  const w = lo.worst;
  return { score, hint: score >= GOOD || !w ? 'Great, hold it' : `${w.up ? 'Raise' : 'Lower'} the ${NAMES[w.k]}` };
}
/**
 * Advice on where to hold the phone. pitch: degrees the camera looks up (+) or down (-), null without a sensor.
 * box: the people in view as shares of the frame { top, bottom, h, feet }, or null. Returns { text, ok } or null.
 */
const LOW = { stairs: 'Go lower and tilt up a little: the steps look taller', sunset: 'Go lower, so they stand out against the sky', hills: 'Go lower, so the person rises above the hills' };
function angleAdvice(sceneId, kind, pitch, box) {
  if (box && kind !== 'view') { // someone in view: fix what is cut off first
    if (box.top < 0.03) return { text: 'Tilt up a little: leave room above the head' };
    if (box.h > 0.55 && !box.feet) return { text: 'Step back or tilt down: the feet are cut off' };
    if (box.h < 0.3 && !['hills', 'sea', 'sunset', 'skyline', 'monument', 'field', 'snow'].includes(sceneId)) return { text: 'Step closer, or zoom in' };
    if (pitch != null && pitch < -14) return { text: 'Lower the phone to hip height and hold it upright' };
    if (LOW[sceneId] && pitch != null && pitch < 1) return { text: LOW[sceneId] };
    if (pitch != null && pitch > 24) return { text: 'Step back and tilt up less' };
    return pitch == null ? null : { text: 'Good angle', ok: true };
  }
  if (sceneId === 'mirror') return { text: 'Clean the glass, turn the flash off and stand at an angle', ok: true };
  if (pitch == null || !sceneId || sceneId === 'food') return null;
  if (['door', 'alley', 'street', 'wall', 'room', 'cafe', 'car'].includes(sceneId)) return Math.abs(pitch) > 11 ? { text: pitch > 0 ? 'Hold the phone upright: walls lean back when you tilt up' : 'Hold the phone upright, or crouch instead of tilting down' } : { text: 'Good angle, lines stay straight', ok: true };
  if (pitch < -32) return null; // pointing at the ground on purpose
  if (sceneId === 'water') return pitch > 8 ? { text: 'Tilt down a little to catch more of the reflection' } : { text: 'Good angle. Lower to the water is even better', ok: true };
  if (sceneId === 'stairs') return pitch < -12 ? { text: 'Go to the bottom step and look up' } : { text: 'Good angle', ok: true };
  if (pitch < -14) return { text: 'Tilt up a little: too much ground' };
  if (pitch > 26 && sceneId !== 'forest') return { text: 'Tilt down a little: keep some ground in the frame' };
  return { text: 'Good angle', ok: true };
}
/** The front camera: from slightly above looks best. pitch: degrees that camera looks up. */
function selfieAdvice(pitch, box) {
  if (box && box.top < 0.02) return { text: 'Leave a little room above your head' };
  if (pitch == null) return null;
  if (pitch > 8) return { text: 'Hold the phone higher: from below is rarely flattering' };
  if (pitch < -35) return { text: 'Lower the phone a little' };
  return { text: 'Good angle', ok: true };
}
/** Search words for examples of this kind of photo in this kind of place. */
const PLACE = { sunset: 'sunset', sea: 'beach', hills: 'mountains', water: 'lake', forest: 'forest', stairs: 'stairs', door: 'doorway', alley: 'old street alley', street: 'city street', wall: 'plain wall', room: 'indoor', mirror: 'mirror selfie', cafe: 'cafe', snow: 'snow winter', flowers: 'flower field', skyline: 'city skyline rooftop', pool: 'pool', car: 'car', monument: 'landmark travel', bridge: 'bridge', food: 'food table', field: 'open field' };
const query = (sceneId, kind) => `${PLACE[sceneId] || ''} ${{ solo: 'solo photo pose', couple: 'couple photo pose', group: 'friends photo pose', view: 'photography composition' }[kind] || 'photo pose'}`.trim();
const links = q => [['Pinterest', 'https://www.pinterest.com/search/pins/?q='], ['TikTok', 'https://www.tiktok.com/search?q='], ['Instagram', 'https://www.instagram.com/explore/search/keyword/?q=']].map(([name, u]) => ({ name, url: u + encodeURIComponent(q) }));
/**
 * A person in a photo → a figure for poses.js. lm: landmarks in the picture (0..1), wl: the same in metres (z: + is away).
 * Directions on screen come from the picture; depth comes from the metric ones. B: the body sizes of the figure.
 */
const deg = r => r * 180 / Math.PI, wrap = a => ((a + 540) % 360) - 180, lim = (v, a, b) => Math.max(a, Math.min(b, v));
/** Someone seen from behind who was taken for facing us: swap left and right, front and back. */
function turnAround(o) {
  const sw = l => { const r = l.slice(); for (const [a, b] of [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]]) { r[a] = l[b]; r[b] = l[a]; } return r; };
  return { lm: sw(o.lm), wl: sw(o.wl).map(p => ({ ...p, z: -p.z })) };
}
function figureFrom(lm, wl, aspect) {
  const P = i => [lm[i].x * aspect, lm[i].y], w = i => [wl[i].x, wl[i].y, -wl[i].z], inside = o => o.x > -0.01 && o.x < 1.01 && o.y > -0.01 && o.y < 0.995, vis = (...i) => Math.min(...i.map(k => inside(lm[k]) ? lm[k].visibility ?? 1 : 0)); // outside the picture is guesswork
  const sub = (a, b) => a.map((v, i) => v - b[i]), mid = (a, b) => a.map((v, i) => (v + b[i]) / 2), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const dir3 = (a, b) => { // unit direction a → b: angle on screen from the picture, how much it points at the camera from the metres
    const d = sub(w(b), w(a)), n = Math.hypot(...d) || 1, q = sub(P(b), P(a)), m = Math.hypot(...q) || 1, flat = Math.hypot(d[0], d[1]) / n;
    return [q[0] / m * flat, q[1] / m * flat, d[2] / n];
  };
  // which way the body faces: from its side axis (hips and shoulders together)
  const ax = sub(w(11), w(12)).map((v, i) => v + sub(w(23), w(24))[i]), yaw = deg(Math.atan2(-ax[2], ax[0])), Y = yaw * Math.PI / 180;
  const F = [Math.sin(Y), 0, Math.cos(Y)], X = [Math.cos(Y), 0, -Math.sin(Y)];
  const sw = mid(w(11), w(12)), hw = mid(w(23), w(24)), sp = mid(P(11), P(12)), hp = mid(P(23), P(24));
  const u3 = sub(sw, hw), un = Math.hypot(...u3) || 1, uq = sub(sp, hp), um = Math.hypot(...uq) || 1, uf = Math.hypot(u3[0], u3[1]) / un, up = [uq[0] / um * uf, uq[1] / um * uf, u3[2] / un];
  const fwd = dot(up, F), sq = lim(Math.abs(F[0]) > 0.5 ? fwd : fwd * 0.6, -0.5, 0.95), sl = lim(up[0] - F[0] * sq, -0.8, 0.8);
  const slope = (a, b) => { const q = sub(P(a), P(b)); if (Math.abs(X[0]) < 0.5) return 0; return Math.round(lim(wrap(deg(Math.atan2(q[1], q[0])) - (X[0] < 0 ? 180 : 0)), -16, 16)); };
  const limb = (a, b, c, isLeg, side) => {
    const v = vis(a, b), v2 = vis(b, c); if (v < 0.3) return { L: isLeg ? [5, 0, 3, 180] : [10, 90 * side, 14, 40 * side], ok: false };
    const one = (i, j) => { const d = dir3(i, j); return [Math.round(deg(Math.acos(lim(d[1], -1, 1)))), Math.round(deg(Math.atan2(dot(d, X), dot(d, F))))]; };
    const A = one(a, b); return { L: A.concat(v2 < 0.3 ? (isLeg ? [6, 180] : A) : one(b, c)), ok: v2 >= 0.3 };
  };
  const al = limb(12, 14, 16, false, -1), ar = limb(11, 13, 15, false, 1), ll = limb(24, 26, 28, true), lr = limb(23, 25, 27, true);
  const nose = sub(w(0), mid(w(7), w(8))), nn = Math.hypot(...nose) || 1, turn = lim(wrap(deg(Math.atan2(nose[0], nose[2])) - yaw), -85, 85), nod = lim(deg(Math.asin(lim(nose[1] / nn, -1, 1))) - 14, -30, 40);
  const seg = [[12, 14], [14, 16], [11, 13], [13, 15], [24, 26], [26, 28], [23, 25], [25, 27]].filter(([a, b]) => vis(a, b) >= 0.3);
  let px = um * 1.7, mt = un * 1.7; for (const [a, b] of seg) { px += Math.hypot(...sub(P(a), P(b))); const d = sub(w(b), w(a)); mt += Math.hypot(d[0], d[1]); }
  return {
    fig: { yaw: Math.round(yaw), bend: Math.round(deg(Math.asin(sq))), lean: Math.round(deg(Math.asin(sl))), hip: slope(23, 24), sh: slope(11, 12), head: [Math.round(turn), Math.round(nod), Math.abs(F[2]) > 0.5 ? Math.round(lim(slope(7, 8), -16, 16) * 0.8) : 0], al: al.L, ar: ar.L, ll: ll.L, lr: lr.L },
    x: hp[0], y: hp[1], body: px / mt, whole: ll.ok && lr.ok, knee: Math.min(ll.L[0], lr.L[0])
  };
}
/** Everybody in a photo → a pose. found: [{ lm, wl }, …]; sex: ['f', 'm', …] from left to right. */
function poseFrom(found, aspect, sex, id, name, seat = null) {
  const r = found.map(o => figureFrom(o.lm, o.wl, aspect)).sort((a, b) => a.x - b.x), UNIT = 60; // one metre of person is about 60 units of figure
  const k = UNIT / r[0].body, figs = r.map((o, i) => ({ g: sex[i] || 'f', x: 50 + (o.x - r[0].x) * k, y: 60 + (o.y - r[0].y) * k, s: lim(o.body / r[0].body, 0.55, 1.5), ...(i && sex[i] === sex[0] ? { c: 'x' } : {}), ...o.fig }));
  const seated = r.some(o => o.knee > 58);
  if (found.hug || (r.length === 2 && Math.abs(r[0].x - r[1].x) < 0.16 && (!seat || seat === 'none'))) figs.forEach((f, i) => { // close together: what hides behind the other is guesswork, so stand normally, at a believable size
    for (const [k, s] of [['ll', -1], ['lr', 1]]) if (f[k][0] > 34 || (f[k][0] > 20 && f[k][2] > 60)) f[k] = [7, 40 * s, 5, 180];
    f.s = lim(f.s, 0.88, 1.12); if (Math.abs(f.bend) > 34) f.bend = Math.sign(f.bend) * 12; if (Math.abs(f.lean) > 22) f.lean = Math.sign(f.lean) * 8;
    if (i) { f.y = figs[0].y + lim(f.y - figs[0].y, -5, 5); f.x = figs[0].x + Math.max(9, Math.min(26, f.x - figs[0].x)); }
  });
  // seat: what they sit on ('sofa', 'chair', … or 'none', 'floor', 'steps'), from the photo or picked by hand
  const thing = seat && !['none', 'floor', 'steps'].includes(seat) ? { kind: seat } : null;
  if (thing) figs.forEach((f, i) => { if (r[i].knee < (r[i].whole ? 50 : 40) && Math.abs(f.lean) < 45 && Math.abs(f.bend) < 45 && seat !== 'stool') { f.ll = [82, -12, 8, 0]; f.lr = [80, 16, 12, 0]; } }); // legs outside the photo: sitting, not standing
  return { id, name, tags: ['mine', figs.length === 2 ? 'couples' : figs.length > 2 ? 'friends' : figs[0].g === 'm' ? 'men' : 'women'].concat(seated || thing ? ['sitting'] : [], thing ? [{ stool: 'chair', brick: 'lowwall', sill: 'window' }[thing.kind] || thing.kind] : seat === 'floor' ? ['floor'] : []), figs, ...(thing ? { thing } : {}), whole: r.every(o => o.whole), seated, from: { k, x: r[0].x, y: r[0].y, aspect } };
}
window.SightlineCoach = { turnAround, headcount, SHOT, selfieAdvice, poseFrom, figureFrom, angleAdvice, query, links, SCENES, sceneOf, posesFor, advise, match, matchOne, TUNE, GOOD, personLimbs };
})();
