'use strict';
/* Pose library: shaded 3D-style mannequins built from joint angles.
   Box is 100 × 133 (3:4). Angles are degrees on screen: 0 = down, 90 = right, -90 = left, 180 = up.
   Limbs: [upper, lower, upperLen = 1, lowerLen = 1, behindBody = 0, handOrFootAngle].
   Lengths < 1 point toward the camera. la/ll = limbs on the left of the picture, ra/rl = on the right.
   g: 'm' or 'f' body shape. t: torso angle (180 upright). h: head tilt. hip/sh: hip and shoulder line tilt. */
(() => {
const BODY = {
  m: { s: 1, torso: 30, shW: 9.6, chest: 8.2, waist: 6.7, hipW: 7.4, hipJ: 4.4, neckR: 2.9, head: [5.5, 7.1],
       upper: 17, fore: 15, thigh: 24, shin: 23,
       ua: [3.5, 3.15, 2.4], fa: [2.5, 2.6, 1.65], th: [5.5, 4.8, 3.35], sn: [3.2, 3.6, 1.8], hand: 2.1, foot: 2.3 },
  f: { s: .94, torso: 29, shW: 8.3, chest: 7.3, waist: 5.5, hipW: 8.4, hipJ: 4.9, neckR: 2.3, head: [5.3, 6.9],
       upper: 16.5, fore: 14.5, thigh: 24.5, shin: 23.5,
       ua: [2.9, 2.5, 2.0], fa: [2.05, 2.1, 1.35], th: [5.6, 4.6, 3.05], sn: [2.9, 3.25, 1.55], hand: 1.8, foot: 2 }
};
const COLORS = {
  m: { fill: '#bccbe0', line: '#6f86a8' },
  f: { fill: '#f0cdd8', line: '#b7849a' },
  x: { fill: '#d3cbeb', line: '#857ab0' }
};

// ---------- geometry helpers
const rad = a => a * Math.PI / 180;
const dir = a => [Math.sin(rad(a)), Math.cos(rad(a))];
const add = (p, d, l) => [p[0] + d[0] * l, p[1] + d[1] * l];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const f1 = n => Math.round(n * 100) / 100;
function smooth(pts) { // closed Catmull-Rom → cubic Béziers
  const n = pts.length; let d = `M${f1(pts[0][0])} ${f1(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    d += `C${f1(p1[0] + (p2[0] - p0[0]) / 6)} ${f1(p1[1] + (p2[1] - p0[1]) / 6)} ${f1(p2[0] - (p3[0] - p1[0]) / 6)} ${f1(p2[1] - (p3[1] - p1[1]) / 6)} ${f1(p2[0])} ${f1(p2[1])}`;
  }
  return d + 'Z';
}
// tapered limb outline: radii at start, bulge (at tm) and end, with round caps
function limbPath(a, b, r0, rm, r1, tm = 0.4) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 0.01;
  const u = [dx / L, dy / L], n = [-u[1], u[0]];
  const ts = [0, 0.12, tm, 0.88, 1];
  const r = t => t <= tm ? r0 + (rm - r0) * Math.sin((t / tm) * Math.PI / 2) : rm + (r1 - rm) * (1 - Math.cos(((t - tm) / (1 - tm)) * Math.PI / 2));
  const side = sg => ts.map(t => add(add(a, u, L * t), n, sg * r(t)));
  const left = side(1), right = side(-1).reverse();
  const capB = [add(add(b, u, r1 * 0.7), n, r1 * 0.7), add(b, u, r1), add(add(b, u, r1 * 0.7), n, -r1 * 0.7)];
  const capA = [add(add(a, u, -r0 * 0.7), n, -r0 * 0.7), add(a, u, -r0), add(add(a, u, -r0 * 0.7), n, r0 * 0.7)];
  return smooth([...left, ...capB, ...right, ...capA]);
}
function egg(c, rx, ry, ang, jaw = 0.78) { // head: wider crown, narrower chin
  const pts = [], ca = Math.cos(rad(-ang)), sa = Math.sin(rad(-ang));
  for (let i = 0; i < 14; i++) {
    const th = i / 14 * Math.PI * 2;
    const down = Math.max(0, Math.cos(th));
    const k = 1 - (1 - jaw) * down * down;
    const x = Math.sin(th) * rx * k, y = Math.cos(th) * ry;
    pts.push([c[0] + x * ca - y * sa, c[1] + x * sa + y * ca]);
  }
  return smooth(pts);
}
const rot = (v, a) => { const c = Math.cos(rad(a)), s = Math.sin(rad(a)); return [v[0] * c - v[1] * s, v[0] * s + v[1] * c]; };

// ---------- one figure
/* A small 3D skeleton, seen from the front of the picture and painted back to front.
   Two ways to write a figure:
   - flat (la, ra, ll, rl): screen angles, as described at the top; lengths below 1 point toward the camera.
   - 3D (yaw set): yaw = the way the body faces (0 camera, 90 picture-right, 180 away, -90 picture-left),
     lean (toward picture-right), bend (forward), head: [turn, nod, tilt], and limbs
     al, ar, ll, lr = [angle from hanging, heading, lower angle, lower heading]. Headings are relative to the body:
     0 forward, 90 / -90 to its sides, 180 back. al / ll are the limbs on picture-left when it faces the camera. */
const HAIR = { m: '#5d6b82', f: '#8f5f70', x: '#655f86' };
const v3 = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
function figure(f, uid, acc) {
  const B = BODY[f.g || 'm'], s = (f.s ?? 1) * B.s, col = COLORS[f.c || f.g || 'm'], fem = (f.g || 'm') === 'f', flat = f.yaw == null;
  const R = v => v * s, yaw = rad(flat ? clamp(f.turn || 0, -1, 1) * 72 : f.yaw);
  const F = flat && f.away ? [0, 0, -1] : [Math.sin(yaw), 0, Math.cos(yaw)], X = [Math.cos(yaw), 0, -Math.sin(yaw)]; // facing, and the body's side axis
  // up along the spine (y is down on screen, z toward the viewer)
  let up;
  if (flat) { const u = dir(f.t ?? 180); up = [u[0], u[1], 0]; }
  else { const l = rad(f.lean || 0), q = rad(f.bend || 0); up = [Math.sin(l) + F[0] * Math.sin(q), -Math.cos(l) * Math.cos(q), F[2] * Math.sin(q)]; const n = Math.hypot(...up); up = up.map(v => v / n); }
  const roll = (v, deg) => { const c = Math.cos(rad(deg)), k = Math.sin(rad(deg)); return [v[0] * c - v[1] * k, v[0] * k + v[1] * c, v[2]]; };
  const base = flat ? roll(X, (f.t ?? 180) > 0 ? 180 - (f.t ?? 180) : -180 - f.t) : X;
  const hipX = roll(base, f.hip || 0), shX = roll(base, f.sh || 0), midX = roll(base, ((f.hip || 0) + (f.sh || 0)) / 2);
  const pel = [f.x, f.y, f.z || 0], at = (k, ax = [0, 0, 0], u = 0, fw = 0) => v3(v3(v3(pel, up, R(k)), ax, R(u)), F, R(fw));
  const T = B.torso, neck = at(T);
  const shL = at(T - 2.6, shX, -B.shW), shR = at(T - 2.6, shX, B.shW), hiL = at(-2.5, hipX, -B.hipJ), hiR = at(-2.5, hipX, B.hipJ);
  // limb directions
  const w3 = (a, h) => { const A = rad(a), H = rad(h), k = Math.sin(A), sd = k * Math.sin(H), fw = k * Math.cos(H); return [X[0] * sd + F[0] * fw, Math.cos(A), X[2] * sd + F[2] * fw]; };
  const flat3 = (a, l, back) => { const d = dir(a), k = Math.min(1, l), z = Math.sqrt(1 - k * k) * (back ? -1 : 1); return [d[0] * l, d[1] * l, z]; };
  const limb = (root, L, l1, l2, isLeg, i) => {
    const d1 = flat ? flat3(L[0], L[2] ?? 1, L[4]) : w3(L[0], L[1]), d2 = flat ? flat3(L[1], L[3] ?? 1, L[4] || isLeg) : w3(L[2], L[3]);
    const a = v3(root, d1, R(l1)), b = v3(a, d2, R(l2));
    let d3; // hand or foot
    if (!isLeg) d3 = flat && L[5] != null ? flat3(L[5], 1) : d2;
    else if (flat) d3 = flat3(L[5] ?? (L[1] + (i ? 1 : -1) * 28), 1);
    else if (d2[1] > 0.45) { const sp = (i ? 1 : -1) * 0.22; d3 = [F[0] * 0.95 + X[0] * sp, 0.2 + 0.62 * Math.max(0, F[2]), F[2] * 0.95 + X[2] * sp]; } // standing: toes the way the body faces
    else d3 = v3(d2.map(v => v * 0.75), F, 0.6);
    const bias = flat && L[4] ? -14 : 0;
    return { root, a, b, c: v3(b, d3, R(isLeg ? 5.4 : 5)), bias, i };
  };
  const arms = [limb(shL, flat ? f.la : f.al, B.upper, B.fore, false, 0), limb(shR, flat ? f.ra : f.ar, B.upper, B.fore, false, 1)];
  const legs = [limb(hiL, f.ll, B.thigh, B.shin, true, 0), limb(hiR, flat ? f.rl : f.lr, B.thigh, B.shin, true, 1)];
  if (f.legFront) legs[f.legFront === 'l' ? 0 : 1].bias += 6;
  // head
  const [hT, hN, hR] = flat ? [f.turn ? 0 : clamp((f.h || 0) * 0.6, -14, 14), 0, 0] : (f.head || [0, 0, 0]);
  const hy = yaw + rad(hT), tilt = flat ? (f.h || 0) : -(hR || 0);
  const hu = roll(up, -tilt), nod = rad(hN || 0), face0 = flat && f.away ? [0, 0, -1] : [Math.sin(hy), 0, Math.cos(hy)];
  const headUp = v3(hu.map(v => v * Math.cos(nod)), face0, Math.sin(nod)), face = v3(face0.map(v => v * Math.cos(nod)), hu, -Math.sin(nod));
  const neckTop = v3(neck, headUp, R(3.2)), headC = v3(v3(neckTop, headUp, R(B.head[1] * 0.86)), face, R(0.9));
  if (acc && acc.joints) { acc.joints.push({ al: arms[0], ar: arms[1], ll: legs[0], lr: legs[1], x: pel[0] }); return ''; }
  if (acc) {
    const r = R(B.head[1]);
    acc.push([headC[0] - r, headC[1] - r], [headC[0] + r, headC[1] + r], shL, shR, hiL, hiR);
    for (const A of arms.concat(legs)) acc.push(A.a, A.b);
    for (const A of legs) acc.push(A.c, [A.b[0], A.b[1] + R(3)]);
    return '';
  }
  const defs = [], parts = [], k01 = v => Math.max(0, Math.min(1, v));
  const shade = (hex, k) => '#' + [1, 3, 5].map(i => Math.round(k01(parseInt(hex.slice(i, i + 2), 16) / 255 * k) * 255).toString(16).padStart(2, '0')).join('');
  const depth = z => 1 + clamp(z / R(95), -0.24, 0.08); // further away: a little darker
  const sw = f1(0.42 * s);
  const seg = (a, b, r0, r1, r2, bulge, dp) => { // light to shadow across the limb, light from the upper left
    const id = uid + 'g' + (gN++), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    let n = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L]; if (n[0] * -0.6 + n[1] * -0.8 < 0) n = [-n[0], -n[1]];
    const p0 = add(m, n, r1 * 1.1), p1 = add(m, n, -r1 * 1.1);
    defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f1(p0[0])}" y1="${f1(p0[1])}" x2="${f1(p1[0])}" y2="${f1(p1[1])}"><stop offset="0" stop-color="${shade(col.fill, 0.86 * dp)}"/><stop offset=".28" stop-color="${shade(col.fill, 1.1 * dp)}"/><stop offset=".62" stop-color="${shade(col.fill, 0.92 * dp)}"/><stop offset="1" stop-color="${shade(col.fill, 0.6 * dp)}"/></linearGradient>`);
    return `<path d="${limbPath(a, b, r0, r1, r2, bulge)}" fill="url(#${id})" stroke="${shade(col.line, dp)}" stroke-width="${sw}" filter="url(#${uid}L)"/>`;
  };
  const near = z => 1 + clamp(z / R(160), -0.08, 0.14); // closer to the camera: a little bigger
  const zm = (p, q) => (p[2] + q[2]) / 2 - pel[2];
  for (const A of arms) {
    const z1 = zm(A.root, A.a) + A.bias, z2 = zm(A.a, A.b) + A.bias, n1 = near(z1), n2 = near(z2), lift = Math.abs(F[2]) > 0.5 && !A.bias && z1 > -R(5) ? R(4) : 0;
    parts.push([z1 + lift, seg(A.root, A.a, R(B.ua[0]) * n1, R(B.ua[1]) * n1, R(B.ua[2]) * n1, 0.3, depth(z1)), 1]);
    parts.push([z2 + (A.bias ? 0 : R(z2 > -R(3) ? 4.5 : 0)), seg(A.a, A.b, R(B.fa[0]) * n2, R(B.fa[1]) * n2, R(B.fa[2]) * n2, 0.3, depth(z2)) + seg(A.b, A.c, R(B.hand) * n2, R(B.hand * 1.12) * n2, R(B.hand * 0.8) * n2, 0.5, depth(z2)), 1]);
  }
  for (const A of legs) {
    const z1 = zm(A.root, A.a) + A.bias, z2 = zm(A.a, A.b) + A.bias, n1 = near(z1), n2 = near(z2);
    parts.push([z2 - R(1.6), seg(A.b, A.c, R(B.foot * 0.95), R(B.foot), R(B.foot * 0.8), 0.5, depth(z2) * 0.95) + seg(A.a, A.b, R(B.sn[0]) * n2, R(B.sn[1]) * n2, R(B.sn[2]) * n2, 0.3, depth(z2))]);
    parts.push([z1 - R(Math.abs(F[2]) > 0.5 ? 1.5 : 0.5), seg(A.root, A.a, R(B.th[0]) * n1, R(B.th[1]) * n1, R(B.th[2]) * n1, 0.25, depth(z1))]);
  }
  // torso: elliptical sections, so the outline is right from every side (chest forward, seat back)
  const cY = Math.abs(F[2]), sY = Math.abs(F[0]), px = [-up[1], up[0]], pl = Math.hypot(...px) || 1, perp = [px[0] / pl, px[1] / pl];
  const sec = (k, ax, w, d, fw) => { const c = at(k, [0, 0, 0], 0, fw), e = Math.hypot(w * cY, d * sY), t = ax === hipX ? f.hip || 0 : ax === shX ? f.sh || 0 : ((f.hip || 0) + (f.sh || 0)) / 2, q = rot(perp, t); return [add(c, q, -R(e)), add(c, q, R(e))]; };
  const rows = [
    sec(T + 0.6, shX, B.neckR * 1.05, B.neckR, -0.2), sec(T - 0.4, shX, B.shW * 0.72, 3.1, -0.3), sec(T - 2.6, shX, B.shW * 1.08, 4.1, 0),
    sec(T - 8.5, shX, B.chest, fem ? 5.9 : 5.7, fem ? 1.5 : 0.8), sec(T * 0.4, midX, B.waist, fem ? 4.1 : 4.9, 0),
    sec(1.2, hipX, B.hipW, fem ? 6.3 : 5.5, fem ? -1.5 : -0.9), sec(-3.4, hipX, B.hipW * 0.82, 5, -1)];
  const torso = smooth([...rows.map(r => r[0]), at(-5.2), ...rows.slice().reverse().map(r => r[1])]);
  const tg = uid + 'g' + (gN++), hg = uid + 'g' + (gN++), rg = uid + 'g' + (gN++);
  const radial = (id, c, r, h, hi) => `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${f1(c[0])}" cy="${f1(c[1])}" r="${f1(r)}"><stop offset="0" stop-color="${shade(h, hi)}"/><stop offset=".55" stop-color="${h}"/><stop offset="1" stop-color="${shade(h, 0.66)}"/></radialGradient>`;
  const hc = [headC[0] - R(B.head[0]) * 0.4, headC[1] - R(B.head[1]) * 0.45], hair = HAIR[f.c || f.g || 'm'];
  defs.push(radial(tg, at(T * 0.65, shX, -B.shW * 0.35 * Math.sign(F[2] || 1)), R(T * 0.95), col.fill, 1.12), radial(hg, hc, R(B.head[1]) * 1.9, col.fill, 1.12), radial(rg, hc, R(B.head[1]) * 1.7, hair, 1.35));
  parts.push([0, seg(at(T - 2), neckTop, R(B.neckR), R(B.neckR * 0.95), R(B.neckR * 0.9), 0.5, 0.88) + `<path d="${torso}" fill="url(#${tg})" stroke="${col.line}" stroke-width="${sw}" filter="url(#${uid}L)"/>`, 1]);
  // head: an egg, a cap of hair at the back and top, and a nose on the side the face is on
  const hs = Math.abs(face0[0]), hw = R(B.head[0] * (1 + 0.14 * hs)), hh = R(B.head[1]), ang = Math.atan2(headUp[0], -headUp[1]) * 180 / Math.PI;
  const E = (c, a, b, fill, line) => `<ellipse cx="${f1(c[0])}" cy="${f1(c[1])}" rx="${f1(a)}" ry="${f1(b)}" transform="rotate(${f1(ang)} ${f1(c[0])} ${f1(c[1])})" fill="${fill}"${line ? ` stroke="${line}" stroke-width="${sw}"` : ''} filter="url(#${uid}L)"/>`;
  const head = `<path d="${egg(headC, hw, hh, -ang)}" fill="url(#${hg})" stroke="${col.line}" stroke-width="${sw}" filter="url(#${uid}L)"/>`;
  const back = v3(v3(headC, face, -R(2)), headUp, R(1.5)), hfill = `url(#${rg})`, hl = shade(hair, 0.8);
  const cap = E(back, hw * 1.05, hh * 0.93, hfill, hl);
  const tail = fem ? `<path d="${limbPath(v3(back, face, -R(1.2)), v3(v3(back, headUp, -R(12.5)), face, -R(2.4)), R(3.6), R(3.4), R(1.1), 0.4)}" fill="${hfill}" stroke="${hl}" stroke-width="${sw}" filter="url(#${uid}L)"/>` : '';
  let hd;
  if (face0[2] < -0.25) hd = head + cap + tail; // seen from behind
  else {
    const nose = v3(v3(headC, face, R(B.head[0] * (1 + 0.14 * hs)) * 0.98), headUp, -R(0.7));
    // a fringe: the part of the hair cap that shows above the forehead
    const cid = uid + 'c' + (gN++), front = Math.max(0, face0[2]), part = (fem ? 0.3 : -0.35) * front; // where the hair parts, as a share of the head's width
    const at2 = (u, v) => { const q = [Math.cos(ang * Math.PI / 180), Math.sin(ang * Math.PI / 180)]; return [headC[0] + q[0] * u * hw - q[1] * v * hh, headC[1] + q[1] * u * hw + q[0] * v * hh]; }; // u to the picture-right, v down
    const shift = face0[0] * 0.55, low = fem ? 0.12 : -0.3, P2 = q => `${f1(q[0])} ${f1(q[1])}`;
    const pt = at2(part - shift * 0.2, -0.66), l1 = at2(-1.15 - shift * 0.5, low - (shift < 0 ? 0.35 * -shift : 0)), r1 = at2(1.15 - shift * 0.5, low - (shift > 0 ? 0.35 * shift : 0));
    const lock = `M${P2(l1)} Q${P2(at2(-0.62 - shift * 0.6, -0.42))} ${P2(pt)} Q${P2(at2(0.62 - shift * 0.6, -0.42))} ${P2(r1)} L${P2(at2(1.4, -1.5))} L${P2(at2(-1.4, -1.5))} Z`;
    defs.push(`<clipPath id="${cid}"><path d="${egg(headC, hw * 1.03, hh * 1.03, -ang)}"/></clipPath>`);
    hd = tail + cap + head + `<g clip-path="url(#${cid})"><path d="${lock}" fill="${hfill}" stroke="${hl}" stroke-width="${sw}"/></g>` + E(nose, R(1), R(1.45), shade(col.fill, 1.03), shade(col.line, 1.05));
  }
  parts.push([R(face0[2] < -0.25 ? 2 : 1), hd, 1]);
  parts.sort((a, b) => a[0] - b[0]);
  return `<defs>${defs.join('')}</defs>` + parts.map(p => p[2] ? `<g filter="url(#${uid}S)">${p[1]}</g>` : p[1]).join('');
}
let gN = 0;
const clamp01 = v => Math.max(0, Math.min(1, v));

// a mirrored pose built from mirrored joints, so the lighting still comes from the upper left
const negL = L => L && [-L[0], -L[1], ...L.slice(2, 5)].concat(L.length > 5 ? [-L[5]] : []);
const neg3 = L => [L[0], -L[1], L[2], -L[3]];
function mirrorPose(pose) {
  return { ...pose, wallR: pose.wall, wall: undefined,
    steps: pose.steps && pose.steps.map(([a, b, y]) => [100 - b, 100 - a, y]),
    door: pose.door && [100 - pose.door[1], 100 - pose.door[0], pose.door[2]],
    bench: pose.bench && [100 - pose.bench[1], 100 - pose.bench[0], pose.bench[2]],
    table: pose.table && [100 - pose.table[1], 100 - pose.table[0], pose.table[2], 100 - (pose.table[3] ?? 50)],
    seat: pose.seat && [100 - pose.seat[1], 100 - pose.seat[0], pose.seat[2]],
    figs: pose.figs.map(f => f.yaw != null ? { ...f, x: 100 - f.x, yaw: -f.yaw, lean: -(f.lean || 0), sh: -(f.sh || 0), hip: -(f.hip || 0), head: f.head && [-f.head[0], f.head[1], -(f.head[2] || 0)],
      al: neg3(f.ar), ar: neg3(f.al), ll: neg3(f.lr), lr: neg3(f.ll) } : ({ ...f, x: 100 - f.x, t: -(f.t ?? 180), h: -(f.h || 0), sh: -(f.sh || 0), hip: -(f.hip || 0), turn: -(f.turn || 0),
      la: negL(f.ra), ra: negL(f.la), ll: negL(f.rl), rl: negL(f.ll), legFront: f.legFront === 'l' ? 'r' : f.legFront === 'r' ? 'l' : f.legFront })) };
}
let uidN = 0;
function poseSVG(pose, opts = {}) {
  if (opts.flip) { pose = mirrorPose(pose); opts = { ...opts, flip: false }; }
  const uid = 'q' + (uidN++).toString(36);
  const filt = `<filter id="${uid}L" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
<feGaussianBlur in="SourceAlpha" stdDeviation="1.5" result="b"/>
<feDiffuseLighting in="b" surfaceScale="3.2" diffuseConstant="1.05" lighting-color="#ffffff" result="d"><feDistantLight azimuth="240" elevation="48"/></feDiffuseLighting>
<feSpecularLighting in="b" surfaceScale="3.2" specularConstant=".55" specularExponent="16" lighting-color="#ffffff" result="sp"><feDistantLight azimuth="240" elevation="42"/></feSpecularLighting>
<feComposite in="sp" in2="SourceAlpha" operator="in" result="sp2"/>
<feComposite in="SourceGraphic" in2="d" operator="arithmetic" k1=".95" k2=".18" k3="0" k4="0" result="lit"/>
<feComposite in="lit" in2="sp2" operator="arithmetic" k1="0" k2="1" k3=".8" k4="0" result="all"/>
<feComposite in="all" in2="SourceAlpha" operator="in"/>
</filter>
<filter id="${uid}S" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx=".7" dy="1" stdDeviation=".9" flood-color="#1a2030" flood-opacity=".38"/></filter>
<radialGradient id="${uid}G"><stop offset="0" stop-color="#000" stop-opacity=".42"/><stop offset=".6" stop-color="#000" stop-opacity=".16"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`;
  const seat = pose.seat ? `<rect x="${pose.seat[0]}" y="${pose.seat[2]}" width="${pose.seat[1] - pose.seat[0]}" height="${137 - pose.seat[2]}" rx="2.5" fill="rgba(150,160,185,.18)" stroke="rgba(120,135,165,.5)" stroke-width=".7" stroke-dasharray="2.4 1.8"/>` : '';
  const prop = 'fill="rgba(150,160,185,.2)" stroke="rgba(120,135,165,.55)" stroke-width=".7" stroke-dasharray="2.4 1.8"';
  const wall = pose.wall != null ? `<rect x="-3" y="4" width="${pose.wall + 3}" height="133" rx="2" ${prop}/>`
    : pose.wallR != null ? `<rect x="${100 - pose.wallR}" y="4" width="${pose.wallR + 3}" height="133" rx="2" ${prop}/>` : '';
  const rail = pose.rail ? `<rect x="-3" y="${pose.rail[0] - 1.6}" width="106" height="3.2" rx="1.6" ${prop}/>` : '';
  const steps = (pose.steps || []).map(([a, b, y]) => `<rect x="${a}" y="${y}" width="${b - a}" height="${137 - y}" ${prop}/>`).join('');
  const door = pose.door ? `<path d="M${pose.door[0]} 137V${pose.door[2]}H${pose.door[1]}V137" fill="none" stroke="rgba(120,135,165,.55)" stroke-width="2.4" stroke-dasharray="3.4 2.2"/>` : '';
  const bench = pose.bench ? [0, 7.5, 15].map(d => `<rect x="${pose.bench[0]}" y="${pose.bench[2] + d}" width="${pose.bench[1] - pose.bench[0]}" height="4.6" rx="1.4" fill="rgba(150,160,185,.62)" stroke="rgba(120,135,165,.8)" stroke-width=".7"/>`).join('') : '';
  // a round café table in front, with a cup: table: [x0, x1, y, cupX]
  let table = '';
  if (pose.table) {
    const [a, b, y, cup = 50] = pose.table, cx = (a + b) / 2, r = (b - a) / 2;
    table = `<path d="M${f1(cx - 1.6)} ${f1(y + 3)}V135h3.2V${f1(y + 3)}z" fill="rgba(110,116,130,.75)"/><ellipse cx="${f1(cx)}" cy="${f1(y + 1.6)}" rx="${f1(r)}" ry="${f1(r * 0.17)}" fill="rgba(120,126,142,.9)"/><ellipse cx="${f1(cx)}" cy="${y}" rx="${f1(r)}" ry="${f1(r * 0.17)}" fill="rgba(214,217,224,.93)" stroke="rgba(120,135,165,.7)" stroke-width=".5"/>`
      + `<g transform="translate(${f1(cup)} ${f1(y + 0.8)})"><ellipse cx="0" cy="0" rx="4.4" ry="1.1" fill="#f7f7f5" stroke="#a9adb8" stroke-width=".35"/><path d="M-2.6 -3.6h5.2c0 2.400 -.9 3.700 -2.600 3.700s-2.600 -1.300 -2.600 -3.700z" fill="#fff" stroke="#a9adb8" stroke-width=".35"/><ellipse cx="0" cy="-3.6" rx="2.6" ry=".7" fill="#8a5a3c"/></g>`;
  }
  const figs = pose.figs.map(f => figure(f, uid)).join('');
  // a soft shadow where the feet meet the ground (or under the seat)
  const bd = boundsOf(pose.figs), gy = pose.seat ? pose.seat[2] + 0.5 : bd.y1 - 0.6;
  const ground = `<ellipse cx="${f1((bd.x0 + bd.x1) / 2)}" cy="${f1(Math.min(131, gy))}" rx="${f1((bd.x1 - bd.x0) * 0.62 + 4)}" ry="3.2" fill="url(#${uid}G)"/>`;
  const flip = opts.flip ? ' transform="translate(100 0) scale(-1 1)"' : '';
  return `<svg viewBox="0 0 100 133" xmlns="http://www.w3.org/2000/svg"${opts.size ? ` width="${opts.size[0]}" height="${opts.size[1]}"` : ''}><defs>${filt}</defs><g${flip}>${seat}${wall}${steps}${door}${pose.seat || pose.steps || pose.table ? '' : ground}${pose.rail && !pose.rail[1] ? rail : ''}${figs}${pose.rail && pose.rail[1] ? rail : ''}${bench}${table}</g></svg>`;
}
const boundsCache = new Map();
function poseBounds(pose) {
  if (!boundsCache.has(pose.id)) {
    const acc = [];
    pose.figs.forEach(f => figure(f, 'b', acc));
    const xs = acc.map(p => p[0]), ys = acc.map(p => p[1]);
    boundsCache.set(pose.id, { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
  }
  return boundsCache.get(pose.id);
}
/** Screen directions of every limb: [{ x, al: [upper, lower], … }] with [dx, dy] per part, one entry per person. */
function poseLimbs(pose, flip = false) {
  const acc = { joints: [] }; (flip ? mirrorPose(pose) : pose).figs.forEach(f => figure(f, 'b', acc));
  const d = (a, b) => [b[0] - a[0], b[1] - a[1]];
  return acc.joints.map(j => Object.fromEntries([['x', j.x], ...['al', 'ar', 'll', 'lr'].map(k => [k, [d(j[k].root, j[k].a), d(j[k].a, j[k].b)]])])).sort((a, b) => a.x - b.x);
}
const urlCache = new Map();
function poseURL(pose, flip = false) {
  const key = pose.id + (flip ? '~' : '');
  if (!urlCache.has(key)) urlCache.set(key, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(poseSVG(pose, { size: [600, 798], flip })));
  return urlCache.get(key);
}

// ---------- the library
const M = (x, y, o = {}) => ({ g: 'm', x, y, t: 180, h: 0, la: [-12, -6], ra: [12, 6], ll: [-4, -2], rl: [4, 2], ...o });
const W = (x, y, o = {}) => ({ g: 'f', x, y, t: 180, h: 0, la: [-10, -4], ra: [10, 4], ll: [-3, 2], rl: [3, -2], ...o });
const sitM = (x, y, o = {}) => M(x, y, { la: [-14, 8], ra: [14, -8], ll: [-34, -4, .5], rl: [34, 4, .5], ...o });
const sitW = (x, y, o = {}) => W(x, y, { la: [-12, 14], ra: [12, -14], ll: [-12, 2, .5], rl: [14, -4, .5], ...o });

const POSES = [
  // ===== Women
  { id: 'w-hip', name: 'Hand on hip', tags: ['women', 'standing'], figs: [W(50, 81, { hip: 7, sh: -4, h: -6, la: [-10, -3], ra: [44, -40], ll: [-1, 1], rl: [9, -10] })] },
  { id: 'w-hair', name: 'Hand in hair', tags: ['women', 'standing'], figs: [W(50, 81, { hip: -6, sh: 4, h: 10, ra: [146, -126], la: [-10, -4], ll: [-9, 4], rl: [2, 0] })] },
  { id: 'w-cross', name: 'Leg cross', tags: ['women', 'standing'], figs: [W(50, 81, { hip: 5, h: -8, la: [-12, 18], ra: [10, 4], ll: [10, 14], rl: [-6, -16], legFront: 'r' })] },
  { id: 'w-walk', name: 'Walk away glance', tags: ['women', 'standing'], figs: [W(50, 80, { h: 24, sh: 4, la: [-14, -6], ra: [18, 10], ll: [-10, -4], rl: [12, 30] })] },
  { id: 'w-shy', name: 'Soft & shy', tags: ['women', 'standing'], figs: [W(50, 81, { h: -14, sh: 3, la: [-6, 24], ra: [6, -24], ll: [-1, 8], rl: [6, -4] })] },
  { id: 'w-twirl', name: 'Twirl', tags: ['women', 'fun'], figs: [W(50, 80, { t: 176, h: 14, la: [-100, -150], ra: [58, 22], ll: [-3, -1], rl: [20, -42] })] },
  { id: 'w-skirt', name: 'Holding the dress', tags: ['women', 'standing'], figs: [W(50, 81, { h: 8, hip: -4, la: [-24, -32], ra: [24, 32], ll: [-6, 0], rl: [8, 14] })] },
  { id: 'w-wall', name: 'Wall lean', tags: ['women', 'standing'], figs: [W(48, 81, { t: 173, h: 12, sh: -4, la: [-128, -176], ra: [14, -26], ll: [-1, 0], rl: [-14, -28], legFront: 'r' })] },
  { id: 'w-sun', name: 'Shade the sun', tags: ['women', 'standing'], figs: [W(50, 81, { h: 12, hip: 6, ra: [160, -110, 1, .95], la: [-10, -4], ll: [-2, 2], rl: [10, -4] })] },
  { id: 'w-sit', name: 'Ledge sit', tags: ['women', 'sitting', 'scene'], seat: [26, 74, 97], figs: [sitW(50, 94, { h: -8 })] },
  { id: 'w-sidesit', name: 'Side sit', tags: ['women', 'sitting', 'scene'], seat: [18, 82, 104], figs: [W(46, 101, { t: 174, h: 10, la: [-26, -18], ra: [10, -30], ll: [70, 120, .8, .8], rl: [62, 115, .8, .8] })] },
  { id: 'w-knees', name: 'Hug knees', tags: ['women', 'sitting'], seat: [22, 78, 107], figs: [W(50, 104, { h: 10, ll: [-160, -6, .62, .9], rl: [158, 6, .62, .9], la: [-12, 66, 1, .9], ra: [12, -66, 1, .9] })] },
  { id: 'w-chin', name: 'Chin on hand', tags: ['women', 'sitting'], seat: [26, 74, 97], figs: [sitW(50, 94, { t: 176, h: -12, ra: [6, -172, 1, .95], la: [-10, 44] })] },
  { id: 'w-floor', name: 'Lean back', tags: ['women', 'sitting'], figs: [W(50, 104, { t: 168, h: 16, la: [-30, -20], ra: [30, 20], ll: [-14, -4, .5, .5], rl: [-162, 12, .5, .85] })] },
  // ===== Men
  { id: 'm-pocket', name: 'Hands in pockets', tags: ['men', 'standing'], figs: [M(50, 81, { h: -4, la: [-14, 28, 1, .85], ra: [14, -28, 1, .85], ll: [-8, -2], rl: [8, 2] })] },
  { id: 'm-cross', name: 'Arms crossed', tags: ['men', 'standing'], figs: [M(50, 81, { h: -6, la: [-14, 92, 1, .85], ra: [14, -92, 1, .85], ll: [-8, -3], rl: [8, 3] })] },
  { id: 'm-jacket', name: 'Jacket over shoulder', tags: ['men', 'standing'], figs: [M(50, 81, { h: 10, sh: -3, ra: [150, -150, 1, .8], la: [-14, 26, 1, .85], ll: [-2, -1], rl: [12, 4] })] },
  { id: 'm-lean', name: 'Wall lean', tags: ['men', 'standing'], figs: [M(48, 81, { t: 172, h: 8, la: [-16, 30, 1, .85], ra: [14, -96, 1, .85], ll: [-1, 0], rl: [-12, -24], legFront: 'r' })] },
  { id: 'm-collar', name: 'Fix the cuff', tags: ['men', 'standing'], figs: [M(50, 81, { h: -16, la: [-10, 70, 1, .9], ra: [16, -70, 1, .9], ll: [-6, -2], rl: [8, 3] })] },
  { id: 'm-look', name: 'Look away', tags: ['men', 'standing'], figs: [M(50, 81, { h: 22, sh: 3, hip: -3, la: [-12, -6], ra: [16, -28, 1, .85], ll: [-10, -2], rl: [3, 1] })] },
  { id: 'm-step', name: 'Step forward', tags: ['men', 'standing'], figs: [M(50, 80, { h: -4, la: [-20, -10], ra: [18, 26], ll: [-16, -6], rl: [10, 34] })] },
  { id: 'm-power', name: 'Hands on hips', tags: ['men', 'standing'], figs: [M(50, 80, { la: [-44, 40], ra: [44, -40], ll: [-12, -6], rl: [12, 6] })] },
  { id: 'm-sit', name: 'Laid-back sit', tags: ['men', 'sitting', 'scene'], seat: [20, 80, 97], figs: [sitM(50, 94, { h: 6, la: [-30, -6], ra: [14, -40], ll: [-40, -4, .5], rl: [70, 0, .85, 1] })] },
  { id: 'm-elbows', name: 'Elbows on knees', tags: ['men', 'sitting'], seat: [24, 76, 99], figs: [sitM(50, 97, { h: -10, la: [-8, 50, .8, .9], ra: [8, -50, .8, .9] })] },
  { id: 'm-crouch', name: 'Crouch', tags: ['men', 'sitting'], figs: [M(50, 108, { t: 178, h: -6, ll: [-150, -12, .7, .9], rl: [150, 6, .7, .9], la: [-6, 30, 1, .9], ra: [14, -10] })] },
  { id: 'm-stairs', name: 'Step sit', tags: ['men', 'sitting', 'scene'], seat: [22, 78, 96], figs: [sitM(50, 93, { h: 8, ll: [-34, -4, .5], rl: [140, 10, .55, .95], ra: [50, -40, .9, .9], la: [-10, 30] })] },
  // ===== Couples
  { id: 'c-leanin', name: 'Lean in', tags: ['couples', 'sitting', 'scene'], seat: [8, 92, 99], figs: [
    sitM(34, 96, { s: .9, ra: [24, 44], la: [-14, 6] }),
    sitW(58, 96, { s: .9, t: 200, h: -24, la: [-30, -64], ra: [12, -8] })] },
  { id: 'c-hug', name: 'Back hug', tags: ['couples', 'standing'], figs: [
    M(50, 79, { s: .98, h: 12, la: [-28, 72, 1, .9], ra: [28, -72, 1, .9], ll: [-10, -3, 1, 1, 1], rl: [10, 3, 1, 1, 1] }),
    W(50, 84, { s: .9, h: -8, la: [-10, 30], ra: [10, -30], ll: [-4, 2], rl: [4, -2] })] },
  { id: 'c-forehead', name: 'Forehead touch', tags: ['couples', 'standing'], figs: [
    M(39, 81, { s: .97, t: 172, h: 16, ra: [30, 70], la: [-6, -2] }),
    W(61, 83, { s: .94, t: 189, h: -16, la: [-34, -74], ra: [8, 2] })] },
  { id: 'c-walk', name: 'Hand in hand', tags: ['couples', 'standing'], figs: [
    M(33, 81, { s: .96, h: 10, ra: [16, 22], la: [-18, -8], ll: [-14, -4], rl: [12, 26] }),
    W(67, 83, { s: .92, h: -14, la: [-16, -22], ra: [16, 8], ll: [-12, -28], rl: [12, 4] })] },
  { id: 'c-twirl', name: 'Spin her', tags: ['couples', 'fun'], figs: [
    M(34, 81, { s: .97, t: 176, ra: [150, 170], la: [-14, -6], h: 14 }),
    W(64, 83, { s: .92, t: 186, h: -10, la: [-150, -168], ra: [70, 20], ll: [-2, 0], rl: [26, -40] })] },
  { id: 'c-shoulder', name: 'Head on shoulder', tags: ['couples', 'standing'], figs: [
    M(40, 81, { s: .97, ra: [20, 40], la: [-10, -4], h: 6 }),
    W(59, 84, { s: .92, t: 194, h: -26, la: [-24, -60], ra: [10, 4], ll: [-6, 0], rl: [6, -4] })] },
  { id: 'c-piggy', name: 'Piggyback', tags: ['couples', 'fun'], figs: [
    W(50, 74, { s: .9, h: 12, la: [-36, 80, 1, .9], ra: [36, -80, 1, .9], ll: [-62, 10, .85, .9, 1], rl: [62, -10, .85, .9, 1] }),
    M(50, 82, { s: .97, h: -6, la: [-50, 30, 1, .9], ra: [50, -30, 1, .9], ll: [-8, -3], rl: [8, 3] })] },
  { id: 'c-dip', name: 'The dip', tags: ['couples', 'fun'], figs: [
    W(58, 92, { s: .92, t: 225, h: -30, la: [-160, -150], ra: [120, 60], ll: [-10, -6], rl: [40, 10] }),
    M(42, 81, { s: .97, t: 166, h: 28, la: [-12, -6], ra: [80, 110, 1, .9], ll: [-14, -4], rl: [14, 20] })] },
  { id: 'c-proposal', name: 'Big question', tags: ['couples', 'fun'], figs: [
    M(34, 104, { s: .94, t: 176, h: 14, ra: [70, 95], la: [-10, 6], ll: [-2, 0, .8, .25], rl: [55, 4, .8, 1] }),
    W(68, 83, { s: .92, h: -12, la: [-40, -95], ra: [24, 170, 1, .9] })] },
  { id: 'c-backtoback', name: 'Back to back', tags: ['couples', 'standing'], figs: [
    M(40, 81, { s: .97, t: 186, h: -16, la: [-14, 92, 1, .85], ra: [14, -92, 1, .85], ll: [-9, -4], rl: [2, 1] }),
    W(60, 83, { s: .92, t: 174, h: 16, la: [-10, 20], ra: [14, -40, 1, .85], ll: [-2, -1], rl: [9, -6] })] },
  { id: 'c-sidebyside', name: 'Side by side', tags: ['couples', 'standing'], figs: [
    M(36, 81, { s: .97, ra: [26, 52], la: [-14, 26, 1, .85], h: 6 }),
    W(63, 83, { s: .92, la: [-12, -4], ra: [12, -28, 1, .85], h: -8, hip: 6, rl: [10, -8] })] },
  { id: 'c-kiss', name: 'Cheek kiss', tags: ['couples', 'standing'], figs: [
    M(42, 81, { s: .97, t: 176, h: 6, la: [-12, -6], ra: [24, 40] }),
    W(58, 84, { s: .92, t: 190, h: -22, la: [-40, -110], ra: [12, 4], rl: [8, 24] })] },
  { id: 'c-picnic', name: 'Picnic lean', tags: ['couples', 'sitting'], figs: [
    M(36, 104, { s: .9, t: 170, h: 10, la: [-30, -20], ra: [28, 50], ll: [-14, -4, .5, .5], rl: [-162, 12, .5, .85] }),
    W(62, 106, { s: .86, t: 196, h: -18, la: [-30, -50], ra: [20, -10], ll: [60, 110, .8, .8], rl: [55, 115, .8, .8] })] },
  // ===== Lean & sit: poses that use the scene. wall: x of a wall on the left; rail: [y, inFront]; seat: [x0, x1, y]
  { id: 'w-shoulder', name: 'Shoulder on the wall', tags: ['women', 'scene'], fit: 'wall', wall: 38.6, figs: [W(52, 81, { t: 186, h: -12, sh: 4, la: [-3, 3], ra: [30, -40, 1, .85], ll: [6, 2], rl: [-16, -30], legFront: 'r' })] },
  { id: 'w-wallhair', name: 'Wall, hand in hair', tags: ['women', 'scene'], fit: 'wall', wall: 38.6, figs: [W(52, 81, { t: 186, h: -16, sh: 4, la: [-3, 3], ra: [150, -150, 1, .9], ll: [4, 2], rl: [-10, -24], legFront: 'r' })] },
  { id: 'm-shoulder', name: 'Shoulder on the wall', tags: ['men', 'scene'], fit: 'wall', wall: 36.8, figs: [M(53, 81, { t: 186, h: -8, la: [-3, 4], ra: [16, -30, 1, .85], ll: [6, 2], rl: [-14, -28], legFront: 'r' })] },
  { id: 'm-wallcross', name: 'Wall, arms crossed', tags: ['men', 'scene'], fit: 'wall', wall: 36.2, figs: [M(53, 81, { t: 186, h: 10, la: [-14, 92, 1, .85], ra: [14, -92, 1, .85], ll: [6, 2], rl: [-14, -28], legFront: 'r' })] },
  { id: 'c-wall', name: 'Against the wall', tags: ['couples', 'scene'], fit: 'wall', wall: 24.4, figs: [
    M(40, 81, { s: .95, t: 186, h: 12, la: [-3, 4], ra: [20, 40], ll: [4, 2], rl: [-10, -20], legFront: 'r' }),
    W(65, 83, { s: .9, t: 184, h: -14, la: [-40, -80], ra: [10, 4], ll: [-6, -2], rl: [6, 2] })] },
  { id: 'w-footwall', name: 'Foot up on the wall', tags: ['women', 'scene'], fit: 'wall', wall: 38.6, figs: [W(52, 81, { t: 186, h: -10, sh: 4, la: [-6, 10, 1, .9, 1], ra: [26, -30, 1, .85], ll: [4, 2], rl: [14, -60, .9, .85, 1] })] },
  { id: 'm-footwall', name: 'Pockets, foot on the wall', tags: ['men', 'scene'], fit: 'wall', wall: 36.8, figs: [M(53, 81, { t: 186, h: 8, la: [-14, 28, 1, .85], ra: [14, -28, 1, .85], ll: [4, 2], rl: [14, -60, .9, .85, 1] })] },
  { id: 'c-wallpin', name: 'Hand on the wall', tags: ['couples', 'scene'], fit: 'wall', wall: 24.4, figs: [
    W(38, 84, { s: .9, t: 185, h: 12, la: [-6, 8], ra: [30, 60, 1, .9], ll: [-2, 0], rl: [12, -40, .9, .85, 1] }),
    M(63, 81, { s: .97, t: 174, h: -14, la: [-150, -160, 1, .95], ra: [14, -30, 1, .85], ll: [-6, -2], rl: [8, 3] })] },
  { id: 'w-ledgeknee', name: 'Ledge, knee up', tags: ['women', 'sitting', 'scene'], seat: [26, 74, 97], figs: [sitW(50, 94, { h: 12, ll: [-160, -6, .62, .9], rl: [14, -4, .5], la: [-14, 60, 1, .9], ra: [24, -10] })] },
  { id: 'w-railhead', name: 'Head on the rail', tags: ['women', 'scene'], fit: 'rail', rail: [76, 1], figs: [W(50, 88, { s: 1, t: 180, h: 26, la: [-14, 82, .85, .95], ra: [14, -82, .85, .95] })] },
  { id: 'm-railelbows', name: 'Elbows back on the rail', tags: ['men', 'scene'], fit: 'rail', rail: [69, 0], figs: [M(50, 81, { t: 177, h: -8, la: [-24, 70, 1, .55, 1], ra: [24, -70, 1, .55, 1], ll: [-4, -2], rl: [14, -18] })] },
  { id: 'w-ledgecross', name: 'Ledge, legs crossed', tags: ['women', 'sitting', 'scene'], seat: [26, 74, 97], figs: [sitW(50, 94, { h: 10, ll: [22, 8, .5], rl: [14, -4, .5], legFront: 'l', la: [-22, 34], ra: [12, -14] })] },
  { id: 'm-ledge', name: 'Ledge, hands down', tags: ['men', 'sitting', 'scene'], seat: [20, 80, 97], figs: [sitM(50, 94, { h: -6, la: [-30, -10], ra: [30, 10], ll: [-8, -2, .5], rl: [8, 4, .5] })] },
  { id: 'c-ledge', name: 'Ledge together', tags: ['couples', 'sitting', 'scene'], seat: [8, 92, 99], figs: [
    sitM(37, 96, { s: .9, ra: [24, 44], la: [-14, 6] }),
    sitW(61, 96, { s: .88, t: 194, h: -24, la: [-24, -60], ra: [12, -8] })] },
  { id: 'w-railback', name: 'Lean back on the rail', tags: ['women', 'scene'], fit: 'rail', rail: [81.5, 0], figs: [W(50, 81, { t: 182, h: 10, la: [-40, -8, 1, .9], ra: [40, 8, 1, .9], ll: [-4, 2], rl: [16, -20], legFront: 'r' })] },
  { id: 'w-railarms', name: 'Arms on the rail', tags: ['women', 'scene'], fit: 'rail', rail: [71, 1], figs: [W(50, 81, { h: 12, la: [-10, 80, .9, .95], ra: [10, -80, .9, .95] })] },
  { id: 'm-railback', name: 'Lean back on the rail', tags: ['men', 'scene'], fit: 'rail', rail: [81, 0], figs: [M(50, 81, { h: -6, la: [-42, -6, 1, .9], ra: [42, 6, 1, .9], ll: [-6, -2], rl: [14, -18] })] },
  { id: 'c-railback', name: 'On the rail together', tags: ['couples', 'scene'], fit: 'rail', rail: [81, 0], figs: [
    M(36, 81, { s: .95, h: 8, la: [-42, -6, 1, .9], ra: [30, 60] }),
    W(62, 80, { s: .9, h: -12, la: [-14, -4], ra: [40, 8, 1, .9] })] },
  // ===== Stairs, doorways, benches and flat walls. steps: [[x0, x1, y]…] back to front; door: [x0, x1, top]; bench: [x0, x1, y] seen from behind
  { id: 'c-stairdown', name: 'Down the steps together', tags: ['couples', 'stairs', 'scene'], fit: 'stairs', steps: [[-3, 103, 113], [-3, 50, 128]], figs: [
    W(73, 68, { s: .9, t: 182, h: -16, la: [-24, -32], ra: [14, 8], ll: [-14, 4], rl: [7, -4] }),
    M(28, 82, { s: .94, t: 178, h: 18, la: [-14, -8], ra: [28, 46], ll: [-7, -2], rl: [13, 24, 1, .92] })] },
  { id: 'c-steplean', name: 'Lean back on me', tags: ['couples', 'stairs', 'sitting'], fit: 'stairs', steps: [[-3, 103, 82], [-3, 103, 103], [-3, 103, 122]], figs: [
    M(50, 80, { s: .92, h: 12, la: [-34, -8, .9, .85], ra: [34, 8, .9, .85], ll: [-58, -6, .8, .9], rl: [58, 6, .8, .9] }),
    W(50, 101, { s: .86, h: -14, la: [-16, 40, .9, .9], ra: [16, -40, .9, .9], ll: [-20, 14, .55, .8], rl: [8, -8, .6, .85] })] },
  { id: 'm-stepwrist', name: 'Wrist over the knee', tags: ['men', 'stairs', 'sitting'], fit: 'stairs', steps: [[-3, 103, 94], [-3, 103, 114]], figs: [
    M(50, 92, { t: 176, h: -10, la: [-34, 70, .9, .95], ra: [58, 22, .95, .9], ll: [-58, 0, .72, .95], rl: [52, 6, .74, 1] })] },
  { id: 'm-stepdown', name: 'Coming down the steps', tags: ['men', 'stairs'], fit: 'stairs', steps: [[-3, 103, 116], [-3, 103, 128]], figs: [
    M(50, 80, { h: 12, la: [-14, 30, 1, .85], ra: [20, -112, 1, .8], ll: [-7, -2], rl: [10, 12, .95, .74] })] },
  { id: 'm-stepup', name: 'Look back going up', tags: ['men', 'stairs'], fit: 'stairs', steps: [[56, 103, 108], [34, 103, 119], [-3, 103, 130]], figs: [
    M(45, 81, { t: 174, turn: .6, h: 16, la: [-22, 6], ra: [16, 40], ll: [-14, -20], rl: [58, -4, .9, .72], legFront: 'r' })] },
  { id: 'w-stepside', name: 'Sideways on the steps', tags: ['women', 'stairs', 'sitting'], fit: 'stairs', steps: [[-3, 60, 95], [-3, 103, 114]], figs: [
    W(35, 93, { t: 188, turn: .6, h: -6, la: [-40, -14], ra: [26, 70, .9, .9], ll: [100, 6, .9, .82], rl: [66, 26, .95, .8] })] },
  { id: 'w-doorarm', name: 'Arm up the doorframe', tags: ['women', 'door', 'scene'], fit: 'door', door: [22, 82, 8], figs: [
    W(50, 81, { t: 176, hip: 7, sh: -5, h: 8, la: [-138, -160], ra: [42, -44], ll: [-2, 2], rl: [12, -16], legFront: 'r' })] },
  { id: 'w-doorpush', name: 'Hand on the frame', tags: ['women', 'door', 'scene'], fit: 'door', door: [12, 82, 8], figs: [
    W(55, 81, { t: 183, hip: -5, sh: 3, h: -10, la: [-84, -96, 1, 1, 0, -150], ra: [30, -46, 1, .8], ll: [-4, 2], rl: [16, 8] })] },
  { id: 'm-doorlean', name: 'Lean in the doorway', tags: ['men', 'door', 'scene'], fit: 'door', door: [20, 65.4, 6], figs: [
    M(50, 81, { t: 174, h: 6, la: [-14, 28, 1, .85], ra: [8, -26, 1, .85], ll: [16, 24], rl: [-10, -4], legFront: 'l' })] },
  { id: 'm-doorhold', name: 'Hold the door', tags: ['men', 'door', 'scene'], fit: 'door', door: [22, 80, 6], figs: [
    M(48, 81, { t: 182, h: -18, sh: 4, la: [-14, 28, 1, .85], ra: [112, 158], ll: [-9, -3], rl: [6, 2] })] },
  { id: 'c-door', name: 'Across the doorway', tags: ['couples', 'door', 'scene'], fit: 'door', door: [15, 85.5, 6], figs: [
    M(28, 81, { s: .95, t: 186, h: -8, turn: .5, la: [-6, 18, 1, .85], ra: [16, 58], ll: [4, 2], rl: [22, 10] }),
    W(72, 83, { s: .92, t: 174, h: 8, turn: -.5, la: [-20, -58], ra: [6, -14], ll: [-20, -8], rl: [-4, -2] })] },
  { id: 'c-benchback', name: 'Bench from behind', tags: ['couples', 'bench', 'sitting'], fit: 'bench', bench: [6, 94, 82], figs: [
    M(40, 97, { away: 1, s: .98, h: 10, la: [-14, 6], ra: [60, 86, .7, .5], ll: [-8, -2, .3, .9], rl: [8, 2, .3, .9] }),
    W(59, 98, { away: 1, s: .95, t: 186, h: -24, la: [-8, 10], ra: [12, -6], ll: [-6, 2, .3, .9], rl: [8, -2, .3, .9] })] },
  { id: 'c-reach', name: 'Reach across the bench', tags: ['couples', 'bench', 'sitting'], seat: [3, 97, 101], figs: [
    sitM(21, 98, { s: .84, h: 16, ra: [80, 92], la: [-14, 10] }),
    sitW(79, 98, { s: .84, h: -16, la: [-80, -92], ra: [12, -12] })] },
  { id: 'c-behind', name: 'Hug over the backrest', tags: ['couples', 'bench'], seat: [12, 88, 99], figs: [
    M(53, 75, { s: .92, t: 178, h: -14, la: [-26, 40, 1, .9], ra: [26, -40, 1, .9], ll: [-6, -2, 1, 1, 1], rl: [6, 2, 1, 1, 1] }),
    sitW(48, 96, { s: .92, h: 14, la: [-20, 128, .9, .9], ra: [14, -20] })] },
  { id: 'm-armsout', name: 'Arms along the backrest', tags: ['men', 'bench', 'sitting'], seat: [4, 96, 98], figs: [
    sitM(50, 95, { h: 8, la: [-76, -92], ra: [76, 92], ll: [-22, -2, .5], rl: [66, -72, .62, .7, 0, -20] })] },
  { id: 'w-flatwall', name: 'Back on the wall, foot up', tags: ['women', 'scene', 'flatwall'], fit: 'flatwall', figs: [
    W(50, 81, { h: 14, sh: 2, la: [-18, 20, 1, .8, 1], ra: [18, -20, 1, .8, 1], ll: [-1, 0], rl: [18, -10, .62, .72], legFront: 'r' })] },
  { id: 'm-flatwall', name: 'Back on the wall, look off', tags: ['men', 'scene', 'flatwall'], fit: 'flatwall', figs: [
    M(50, 81, { h: -18, la: [-14, 28, 1, .85], ra: [14, -28, 1, .85], ll: [-16, -8, .62, .74], rl: [3, 1], legFront: 'l' })] },
  // ===== Looking at the view
  { id: 'w-view', name: 'Gaze at the view', tags: ['women', 'view', 'back'], figs: [W(50, 81, { away: 1, hip: 5, h: 10, la: [-16, 6], ra: [148, -138, 1, .8], ll: [-2, 1], rl: [10, -6] })] },
  { id: 'm-view', name: 'Take in the view', tags: ['men', 'view', 'back'], figs: [M(50, 81, { away: 1, h: 8, la: [-34, 34, 1, .9], ra: [12, 4], ll: [-8, -3], rl: [9, 3] })] },
  { id: 'f-summit', name: 'Made it to the top', tags: ['men', 'view', 'fun'], figs: [M(50, 81, { la: [-142, -156], ra: [142, 156], ll: [-13, -8], rl: [13, 8] })] },
  { id: 'c-view', name: 'Watch the view together', tags: ['couples', 'view'], figs: [
    M(40, 81, { away: 1, s: .96, h: 8, la: [-12, -4], ra: [46, 82, .75, .55] }),
    W(59, 83, { away: 1, s: .93, t: 185, h: -22, la: [-14, 26, 1, .8], ra: [12, 2], ll: [-4, 0], rl: [7, -4] })] },
  { id: 'c-follow', name: 'Follow me', tags: ['couples', 'view', 'fun'], figs: [
    M(20, 79, { s: .86, h: 12, la: [-16, -8], ra: [36, 50], ll: [-12, -4], rl: [10, 22, 1, .9] }),
    W(75, 82, { s: .96, t: 183, h: -24, la: [-28, -46], ra: [22, 30], ll: [-10, -22, 1, .9], rl: [12, 4] })] },
  { id: 'c-lift', name: 'Lift her up', tags: ['couples', 'fun'], figs: [
    M(48, 82, { s: .98, h: 6, la: [-52, 125, .8, .75], ra: [52, -125, .8, .75], ll: [-9, -3], rl: [9, 3] }),
    W(52, 57, { s: .86, t: 186, h: 20, la: [-32, 6, .9, .9], ra: [32, -6, .9, .9], ll: [-10, -4, .9, .9, 1], rl: [14, -60, .85, .8, 1] })] },
  { id: 's-laugh', name: 'Caught laughing', tags: ['selfie', 'men'], figs: [M(50, 86, { h: 8, la: [-132, -160, .6, .45], ra: [36, -145, .75, 1] })] },
  // ===== From every side: built in 3D after poses people really use (walking past, facing each other, seen from behind)
  { id: 'w3-pass', name: 'Walk past, side on', tags: ['women', 'standing', 'side'], figs: [{ g: 'f', x: 50, y: 82, yaw: -84, bend: 3, al: [24, 180, 12, 180], ar: [24, 0, 40, 0], ll: [27, 0, 16, 0], lr: [20, 180, 42, 180] }] },
  { id: 'm3-pass', name: 'Stride past', tags: ['men', 'standing', 'side'], figs: [{ g: 'm', x: 50, y: 82, yaw: 80, bend: 5, al: [26, 0, 72, 0], ar: [22, 180, 8, 180], ll: [18, 180, 40, 180], lr: [30, 0, 16, 0] }] },
  { id: 'w3-profile', name: 'Side profile, chin up', tags: ['women', 'standing', 'side'], figs: [{ g: 'f', x: 50, y: 81, yaw: 88, bend: -3, head: [0, -12, 0], al: [14, 180, 10, 0], ar: [16, 180, 14, 0], ll: [4, 180, 8, 180], lr: [14, 0, 6, 180] }] },
  { id: 'w3-over', name: 'Look over the shoulder', tags: ['women', 'standing', 'back'], figs: [{ g: 'f', x: 50, y: 81, yaw: 152, hip: 4, head: [-74, 0, 4], al: [12, -90, 8, 0], ar: [38, 90, 36, -70], ll: [4, 180, 6, 180], lr: [12, 0, 8, 180] }] },
  { id: 'm3-away', name: 'Walk away, look back', tags: ['men', 'standing', 'back'], figs: [{ g: 'm', x: 50, y: 81, yaw: 165, head: [-62, 0, 0], al: [20, 0, 34, 0], ar: [20, 180, 10, 180], ll: [16, 180, 40, 180], lr: [22, 0, 10, 0] }] },
  { id: 'w3-hat', name: 'From behind, hand on hat', tags: ['women', 'back', 'view'], figs: [{ g: 'f', x: 50, y: 81, yaw: 180, hip: 5, head: [0, -6, 4], al: [10, -90, 6, -90], ar: [116, 82, 150, -92], ll: [5, -90, 2, -90], lr: [8, 60, 6, 180] }] },
  { id: 'm3-backpockets', name: 'From behind, hands in pockets', tags: ['men', 'back', 'view'], figs: [{ g: 'm', x: 50, y: 81, yaw: 180, head: [18, -4, 0], al: [26, -100, 26, 70], ar: [26, 100, 26, -70], ll: [9, -90, 4, -90], lr: [9, 90, 4, 90] }] },
  { id: 'm3-handsback', name: 'Hands behind the back', tags: ['men', 'standing', 'side'], figs: [{ g: 'm', x: 50, y: 81, yaw: 36, head: [18, 0, 0], al: [26, 215, 34, 110], ar: [26, 145, 34, -110], ll: [5, 180, 6, 180], lr: [12, 20, 4, 180] }] },
  { id: 'm3-aside', name: 'Weight on one leg, look aside', tags: ['men', 'standing', 'side'], figs: [{ g: 'm', x: 50, y: 81, yaw: 22, hip: -4, sh: 3, head: [58, 4, 0], al: [20, -80, 30, 40], ar: [12, 90, 16, 0], ll: [6, -60, 3, 180], lr: [20, 40, 6, 60] }] },
  { id: 'm3-armhead', name: 'Hand behind the head', tags: ['men', 'standing', 'side'], figs: [{ g: 'm', x: 50, y: 81, yaw: -16, lean: 2, head: [-14, 0, 5], al: [22, -90, 30, 40], ar: [122, 86, 146, -100], ll: [10, -90, 4, -90], lr: [8, 70, 6, 180] }] },
  { id: 'm3-chair', name: 'Side on a chair', tags: ['men', 'sitting', 'side', 'bench'], seat: [20, 58, 99], figs: [{ g: 'm', x: 40, y: 96, yaw: 72, bend: -6, head: [-44, 0, 0], al: [62, 185, 40, 60], ar: [34, 30, 74, 0], ll: [84, -14, 8, 180], lr: [78, 30, 14, 0] }] },
  { id: 'w3-kneehug', name: 'Side on a ledge, knee up', tags: ['women', 'sitting', 'side', 'scene'], seat: [10, 76, 108], figs: [{ g: 'f', x: 32, y: 105, yaw: 80, bend: 6, head: [-34, 4, 0], al: [58, -8, 62, 12], ar: [56, 8, 64, -10], ll: [82, -6, 80, 0], lr: [128, 0, 36, 180] }] },
  { id: 'w3-wallside', name: 'Back on the wall, side view', tags: ['women', 'scene', 'side'], fit: 'wall', wall: 41, figs: [{ g: 'f', x: 50, y: 82, yaw: 86, bend: -4, head: [-24, -8, 0], al: [16, 172, 14, 20], ar: [18, 172, 20, 20], ll: [10, 0, 2, 0], lr: [44, 0, 50, 180] }] },
  { id: 'm3-wallside', name: 'Lean back, look out', tags: ['men', 'scene', 'side'], fit: 'wall', wall: 40, figs: [{ g: 'm', x: 50, y: 82, yaw: 84, bend: -5, head: [-14, 0, 0], al: [24, 160, 40, 30], ar: [24, 160, 44, 20], ll: [12, 0, 4, 0], lr: [48, 0, 48, 180] }] },
  { id: 'c3-seaside', name: 'On the sea wall, from behind', tags: ['couples', 'sitting', 'back', 'view', 'scene'], seat: [8, 92, 104], figs: [
    { g: 'm', x: 37, y: 101, yaw: 180, bend: -4, lean: 3, head: [-14, 0, 0], al: [14, -100, 10, 180], ar: [26, 96, 14, 170], ll: [82, -10, 6, 0], lr: [82, 10, 6, 0] },
    { g: 'f', x: 60, y: 101, yaw: 180, bend: -4, lean: -6, head: [22, 0, -10], al: [30, -100, 12, 175], ar: [12, 90, 10, 180], ll: [82, -8, 6, 0], lr: [82, 8, 6, 0] }] },
  { id: 'c3-armround', name: 'Arm around, watching the view', tags: ['couples', 'sitting', 'back', 'view', 'bench', 'scene'], seat: [8, 92, 104], figs: [
    { g: 'f', x: 59, y: 101, yaw: 184, bend: 2, lean: -9, head: [24, 0, -14], al: [16, -70, 60, 40], ar: [14, 80, 60, -30], ll: [82, -8, 6, 0], lr: [82, 8, 6, 0] },
    { g: 'm', x: 38, y: 101, yaw: 178, bend: 2, lean: 4, head: [-26, 0, 6], al: [84, -98, 26, -100], ar: [16, 70, 50, 0], ll: [82, -12, 6, 0], lr: [82, 12, 6, 0] }] },
  { id: 'm3-kick', name: 'Arms crossed, one leg out', tags: ['men', 'standing', 'fun', 'view'], figs: [{ g: 'm', x: 44, y: 82, yaw: 14, lean: -16, head: [-10, 6, 6], al: [26, -30, 98, 72], ar: [26, 30, 94, -72], ll: [4, -90, 3, 180], lr: [48, 78, 50, 80] }] },
  { id: 'm3-cross', name: 'Crossing, hand in pocket', tags: ['men', 'standing', 'side'], figs: [{ g: 'm', x: 50, y: 81, yaw: -38, bend: 3, head: [44, 2, 0], al: [22, -120, 34, 10], ar: [28, 40, 66, -10], ll: [14, 180, 26, 180], lr: [20, 0, 6, 0] }] },
  { id: 'm3-facesun', name: 'Face to the sun, knee up', tags: ['men', 'sitting', 'side', 'view', 'scene'], seat: [14, 80, 106], figs: [{ g: 'm', x: 36, y: 103, yaw: 74, bend: -14, head: [0, -16, 0], al: [34, 195, 12, 180], ar: [52, 14, 40, 0], ll: [84, -8, 10, 180], lr: [122, 4, 32, 180] }] },
  { id: 'm3-cap', name: 'Seated, hand on the cap', tags: ['men', 'sitting', 'bench', 'scene'], seat: [18, 74, 104], figs: [{ g: 'm', x: 44, y: 101, yaw: 34, bend: -8, head: [-16, 14, 0], al: [20, -60, 58, 50], ar: [104, 50, 130, -130], ll: [82, -12, 8, 0], lr: [74, 24, 46, 14] }] },
  { id: 'c3-lamppost', name: 'Both sides of a lamppost', tags: ['couples', 'standing', 'side'], figs: [
    { g: 'f', x: 35, y: 83, yaw: 52, lean: 9, head: [34, -4, 4], al: [14, -40, 50, 60], ar: [30, 50, 92, 30], ll: [20, -100, 12, -80], lr: [14, -110, 10, -90] },
    { g: 'm', x: 64, y: 81, yaw: -40, lean: -7, head: [-44, 6, -4], al: [26, -50, 60, 40], ar: [12, 70, 16, 0], ll: [12, 100, 10, 90], lr: [20, 80, 14, 80] }] },
  { id: 'c3-corner', name: 'On the wall, holding hands', tags: ['couples', 'standing', 'side'], figs: [
    { g: 'm', x: 37, y: 81, yaw: -14, lean: 3, head: [62, 6, 6], al: [10, -80, 14, 20], ar: [20, 70, 12, 40], ll: [10, -40, 4, 0], lr: [14, 10, 10, -20] },
    { g: 'f', x: 64, y: 83, yaw: 16, lean: -3, head: [-62, -8, -6], al: [22, -70, 14, -50], ar: [14, 70, 30, 20], ll: [16, 0, 8, 30], lr: [12, 50, 6, 0] }] },
  { id: 'c3-legpop', name: 'Hug with a leg up', tags: ['couples', 'standing', 'side'], figs: [
    { g: 'm', x: 41, y: 81, yaw: 84, bend: 2, head: [0, 12, 0], al: [48, 14, 84, 74], ar: [42, -10, 84, -70], ll: [8, 180, 6, 180], lr: [10, 0, 4, 0] },
    { g: 'f', x: 58, y: 80, yaw: -84, bend: 6, head: [0, -12, 0], al: [108, 10, 112, 78], ar: [112, -10, 108, -78], ll: [6, 180, 4, 180], lr: [14, 180, 88, 180] }] },
  { id: 'c3-crossing', name: 'Crossing, close together', tags: ['couples', 'standing'], figs: [
    { g: 'm', x: 40, y: 81, yaw: 8, lean: 2, head: [30, 8, 8], al: [14, -90, 10, 0], ar: [46, 100, 50, 60], ll: [16, 0, 4, 0], lr: [12, 180, 30, 180] },
    { g: 'f', x: 58, y: 83, yaw: -12, lean: -5, head: [-10, 4, -14], al: [24, -40, 88, -50], ar: [30, 40, 134, -70], ll: [12, 180, 28, 180], lr: [18, 0, 6, 0] }] },
  { id: 'w3-cheer', name: 'Both arms up', tags: ['women', 'standing', 'fun', 'view'], figs: [{ g: 'f', x: 50, y: 82, yaw: 4, hip: 3, head: [4, -6, 4], al: [138, -92, 168, -60], ar: [136, 92, 166, 60], ll: [4, -60, 3, 180], lr: [12, 10, 26, 170] }] },
  { id: 'w3-railback', name: 'Lean back, arms on the rail', tags: ['women', 'standing', 'side', 'view'], figs: [{ g: 'f', x: 52, y: 83, yaw: -34, bend: -8, hip: -3, head: [-18, -8, -8], al: [46, -132, 40, -120], ar: [46, 132, 40, 120], ll: [16, 0, 6, 0], lr: [22, 0, 40, 176] }] },
  { id: 'w3-hairup', name: 'Side on, hands in the hair', tags: ['women', 'standing', 'side', 'view'], figs: [{ g: 'f', x: 50, y: 82, yaw: -74, bend: -9, head: [10, -10, 0], al: [128, -22, 128, 158], ar: [132, 24, 126, -158], ll: [6, 180, 8, 180], lr: [20, 0, 34, 180] }] },
  { id: 'w3-wave', name: 'Small wave, hip out', tags: ['women', 'standing'], figs: [{ g: 'f', x: 50, y: 82, yaw: 10, hip: -5, sh: 3, head: [-6, 2, -8], al: [36, -80, 152, -80], ar: [10, 80, 14, 20], ll: [6, -80, 3, 180], lr: [10, 40, 10, 160] }] },
  { id: 'g3-away', name: 'Three ways to look', tags: ['friends', 'standing', 'side'], figs: [
    { g: 'f', x: 52, y: 91.8, s: 0.8, c: 'x', z: -14, yaw: 40, head: [40, 0, 0], al: [12, -80, 14, 0], ar: [12, 80, 14, 0], ll: [5, -40, 3, 180], lr: [9, 30, 5, 180] },
    { g: 'm', x: 30, y: 87.3, s: 0.86, yaw: -50, head: [-24, 0, 0], al: [12, -80, 16, 0], ar: [14, 70, 40, 0], ll: [5, -40, 3, 180], lr: [9, 30, 5, 180] },
    { g: 'f', x: 73, y: 88.1, s: 0.88, yaw: 62, head: [14, -4, 0], al: [14, -80, 16, 0], ar: [12, 70, 14, 0], ll: [5, -40, 3, 180], lr: [9, 30, 5, 180] }] },
  { id: 'g3-shrug', name: 'On top of the world', tags: ['friends', 'standing', 'fun', 'view'], figs: [
    { g: 'f', x: 50, y: 98.8, s: 0.65, yaw: 0, head: [0, -4, 0], al: [42, -88, 104, -84], ar: [42, 88, 104, 84], ll: [10, -80, 6, -80], lr: [10, 80, 6, 80] },
    { g: 'm', x: 28, y: 93.1, s: 0.74, yaw: 12, al: [36, -84, 100, -70], ar: [38, 84, 102, 80], ll: [11, -80, 6, -80], lr: [11, 80, 6, 80] },
    { g: 'm', x: 72, y: 93.1, s: 0.74, c: 'x', yaw: -12, al: [38, -84, 102, -80], ar: [36, 84, 100, 70], ll: [11, -80, 6, -80], lr: [11, 80, 6, 80] }] },
  { id: 'g3-lookback', name: 'Walk off, look back', tags: ['friends', 'back', 'view'], figs: [
    { g: 'm', x: 28, y: 88.3, s: 0.84, yaw: 172, head: [-70, 0, 0], al: [16, 0, 26, 0], ar: [18, 180, 10, 180], ll: [18, 0, 6, 0], lr: [14, 180, 36, 180] },
    { g: 'f', x: 51, y: 88.1, s: 0.88, yaw: 186, head: [74, 0, 0], al: [18, 180, 10, 180], ar: [16, 0, 26, 0], ll: [14, 180, 36, 180], lr: [18, 0, 6, 0] },
    { g: 'f', x: 74, y: 89.9, s: 0.84, c: 'x', yaw: 192, head: [66, 0, 0], al: [14, 0, 30, 0], ar: [16, 180, 10, 180], ll: [18, 0, 6, 0], lr: [14, 180, 34, 180] }] },
  { id: 'g3-shoulders', name: 'Arms around, facing the view', tags: ['friends', 'back', 'view'], figs: [
    { g: 'f', x: 26, y: 88.1, s: 0.88, yaw: 180, lean: 3, al: [76, -92, 92, -96], ar: [12, 80, 16, 0], ll: [5, -40, 3, 180], lr: [9, 30, 5, 180] },
    { g: 'm', x: 50, y: 86.3, s: 0.88, yaw: 180, al: [74, -90, 84, -92], ar: [74, 90, 84, 92], ll: [5, -40, 3, 180], lr: [9, 30, 5, 180] },
    { g: 'f', x: 74, y: 88.1, s: 0.88, c: 'x', yaw: 180, lean: -3, al: [12, -80, 16, 0], ar: [76, 92, 92, 96], ll: [5, -40, 3, 180], lr: [9, 30, 5, 180] }] },
  { id: 'g3-stride', name: 'Side by side, mid-step', tags: ['friends', 'standing', 'fun'], figs: [
    { g: 'f', x: 15, y: 93.7, s: 0.76, yaw: 14, head: [40, 0, 4], al: [20, 180, 10, 180], ar: [18, 0, 34, 0], ll: [18, 0, 6, 0], lr: [12, 180, 34, 180] },
    { g: 'm', x: 38, y: 90.2, s: 0.8, yaw: 4, head: [34, 0, 0], al: [18, 0, 36, 0], ar: [20, 180, 10, 180], ll: [12, 180, 34, 180], lr: [18, 0, 6, 0] },
    { g: 'f', x: 62, y: 91.8, s: 0.8, c: 'x', yaw: -4, head: [-34, 4, 0], al: [20, 180, 10, 180], ar: [18, 0, 34, 0], ll: [18, 0, 6, 0], lr: [12, 180, 34, 180] },
    { g: 'm', x: 85, y: 91.2, s: 0.78, c: 'x', yaw: -14, head: [-36, 0, -4], al: [18, 0, 36, 0], ar: [20, 180, 10, 180], ll: [12, 180, 34, 180], lr: [18, 0, 6, 0] }] },
  { id: 'g3-lean', name: 'Heads together', tags: ['friends', 'standing', 'fun'], figs: [
    { g: 'm', x: 50, y: 84.4, s: 0.92, z: -8, yaw: 0, head: [0, 4, 0], al: [58, -90, 40, -60], ar: [58, 90, 40, 60], ll: [5, -40, 3, 180], lr: [9, 30, 5, 180] },
    { g: 'f', x: 30, y: 87.2, s: 0.9, yaw: 16, lean: 9, head: [-8, 0, 12], al: [30, -80, 150, -80], ar: [30, 60, 60, 100], ll: [10, -60, 5, 0], lr: [14, 20, 8, 180] },
    { g: 'f', x: 70, y: 87.2, s: 0.9, c: 'x', yaw: -16, lean: -9, head: [8, 0, -12], al: [30, -60, 60, -100], ar: [30, 80, 150, 80], ll: [14, -20, 8, 180], lr: [10, 60, 5, 0] }] },
  { id: 'w3-stairup', name: 'Climb, look over the shoulder', tags: ['women', 'standing', 'stairs', 'back'], fit: 'stairs', steps: [[22, 78, 96], [14, 86, 112], [6, 94, 128]], figs: [{ g: 'f', x: 50, y: 68, s: .94, yaw: 158, head: [-74, 0, 0], al: [24, -70, 20, -40], ar: [20, 80, 40, 0], ll: [6, 180, 8, 180], lr: [48, 0, 30, 180] }] },
  { id: 'w3-stairsit', name: 'On the steps, chin on hand', tags: ['women', 'sitting', 'stairs', 'scene'], fit: 'stairs', steps: [[20, 80, 96], [12, 88, 112], [4, 96, 128]], figs: [{ g: 'f', x: 47, y: 92, s: 1, yaw: 28, bend: 16, head: [-20, 6, 0], al: [44, -10, 40, 50], ar: [46, 0, 142, -80], ll: [70, -14, 12, 180], lr: [84, 14, 16, 0] }] },
  { id: 'w3-doorhand', name: 'Hand high on the frame', tags: ['women', 'standing', 'door'], fit: 'door', door: [22, 80, 12], figs: [{ g: 'f', x: 54, y: 82, yaw: -14, lean: 4, hip: 4, head: [18, -4, 4], al: [12, -80, 16, 10], ar: [118, 82, 162, 60], ll: [5, -40, 3, 180], lr: [16, -30, 10, -40] }] },
  { id: 'w3-benchside', name: 'Side on the bench, arm over the back', tags: ['women', 'sitting', 'side', 'bench', 'scene'], seat: [10, 88, 101], figs: [{ g: 'f', x: 46, y: 98, yaw: 48, bend: -4, head: [-40, 0, 0], al: [66, -150, 50, -130], ar: [40, 20, 60, -40], ll: [82, -10, 10, 0], lr: [86, 6, 26, -50] }] },
  { id: 'w3-lakeview', name: 'On the ground, watching the lake', tags: ['women', 'sitting', 'back', 'view'], figs: [{ g: 'f', x: 58, y: 122, s: 1.1, yaw: 218, bend: 14, head: [-14, 4, 0], al: [62, -6, 72, 30], ar: [58, 10, 70, -30], ll: [130, -10, 26, 0], lr: [124, 10, 34, 0] }] },
  { id: 'w3-rockview', name: 'Knees up, side on to the sun', tags: ['women', 'sitting', 'side', 'view'], figs: [{ g: 'f', x: 40, y: 122, s: 1.1, yaw: 112, bend: 8, head: [-8, -4, 0], al: [56, -10, 66, 26], ar: [54, 14, 66, -26], ll: [131, -8, 28, 0], lr: [118, 10, 44, 0] }] },
  { id: 'w3-hairback', name: 'From behind, hand in the hair', tags: ['women', 'standing', 'back', 'view'], figs: [{ g: 'f', x: 50, y: 82, yaw: 186, hip: 4, head: [16, -6, 5], al: [12, -80, 16, 0], ar: [112, 84, 142, -96], ll: [5, -40, 3, 180], lr: [12, 40, 12, 180] }] },
  { id: 'm3-glasses', name: 'Fix the sunglasses', tags: ['men', 'standing'], figs: [{ g: 'm', x: 50, y: 81, yaw: 8, hip: -2, head: [-18, 12, 0], al: [72, -50, 134, 74], ar: [18, 80, 36, -40], ll: [9, -80, 4, -60], lr: [12, 60, 8, 40] }] },
  { id: 'm3-openstance', name: 'Feet apart, thumbs in pockets', tags: ['men', 'standing'], figs: [{ g: 'm', x: 50, y: 81, yaw: -6, sh: 2, head: [10, 4, 3], al: [22, -96, 40, 52], ar: [22, 96, 40, -52], ll: [11, -84, 5, -80], lr: [11, 84, 5, 80] }] },
  // at a café table
  { id: 'w3-cafecheek', name: 'Cheek in hand', tags: ['women', 'cafe', 'sitting'], table: [10, 90, 100, 66], figs: [{ g: 'f', x: 50, y: 111, s: 1.25, yaw: 6, bend: 12, head: [-6, 4, -12], al: [44, -24, 146, 62], ar: [34, 30, 78, -50], ll: [84, -14, 6, 0], lr: [84, 14, 6, 0] }] },
  { id: 'w3-cafesip', name: 'Mid-sip, looking away', tags: ['women', 'cafe', 'sitting', 'side'], table: [4, 72, 100, 22], figs: [{ g: 'f', x: 62, y: 111, s: 1.25, yaw: -48, bend: 4, head: [-14, 2, 0], al: [36, -10, 118, 22], ar: [42, 20, 128, -26], ll: [84, -8, 6, 0], lr: [88, 4, 14, -30] }] },
  { id: 'w3-cafepoint', name: 'Both hands up', tags: ['women', 'cafe', 'sitting', 'fun'], table: [10, 90, 102, 50], figs: [{ g: 'f', x: 50, y: 113, s: 1.25, yaw: -4, bend: -3, head: [4, -4, 6], al: [46, -86, 168, -70], ar: [46, 86, 168, 70], ll: [84, -14, 6, 0], lr: [84, 14, 6, 0] }] },
  { id: 'w3-cafechair', name: 'Sideways on the chair', tags: ['women', 'cafe', 'sitting', 'side'], seat: [40, 80, 106], table: [-4, 40, 94, 16], figs: [{ g: 'f', x: 60, y: 103, s: 1.05, yaw: -52, bend: 6, head: [40, 0, -4], al: [34, -20, 74, -10], ar: [46, 10, 70, -40], ll: [80, 0, 6, 0], lr: [92, -4, 26, -10] }] },
  { id: 'm3-cafethink', name: 'Hand at the mouth, look aside', tags: ['men', 'cafe', 'sitting'], table: [10, 90, 102, 70], figs: [{ g: 'm', x: 50, y: 113, s: 1.2, yaw: 14, bend: 10, head: [46, 6, 0], al: [26, -30, 82, 54], ar: [46, 20, 148, -40], ll: [84, -16, 6, 0], lr: [84, 16, 6, 0] }] },
  { id: 'm3-cafeback', name: 'Lean back, arm over the chair', tags: ['men', 'cafe', 'sitting'], table: [2, 70, 103, 34], figs: [{ g: 'm', x: 56, y: 113, s: 1.2, yaw: -24, bend: -10, head: [50, -2, 0], al: [36, 6, 74, 10], ar: [62, 128, 30, 100], ll: [84, -16, 6, 0], lr: [82, 22, 6, 0] }] },
  { id: 'c3-cafetalk', name: 'Across the table', tags: ['couples', 'cafe', 'sitting', 'side'], table: [26, 74, 102, 60], figs: [
    { g: 'm', x: 15, y: 112, s: 1.08, yaw: 74, bend: 12, head: [6, 2, 0], al: [42, -6, 84, 14], ar: [36, 14, 92, -10], ll: [84, 0, 8, 0], lr: [82, 8, 14, 0] },
    { g: 'f', x: 85, y: 112, s: 1.08, yaw: -74, bend: 14, head: [-6, -2, 8], al: [40, -10, 86, 8], ar: [46, 8, 140, -14], ll: [82, -8, 14, 0], lr: [84, 0, 8, 0] }] },
  { id: 'c3-cafeclose', name: 'Same side of the table', tags: ['couples', 'cafe', 'sitting'], table: [8, 92, 103, 72], figs: [
    { g: 'm', x: 36, y: 113, s: 1.12, yaw: 14, lean: 3, head: [20, 6, 6], al: [30, -20, 80, 40], ar: [50, 104, 40, 80], ll: [84, -14, 6, 0], lr: [84, 14, 6, 0] },
    { g: 'f', x: 62, y: 114, s: 1.12, yaw: -12, bend: 6, lean: -6, head: [-8, 0, -16], al: [36, -10, 80, 30], ar: [38, 24, 82, -40], ll: [84, -14, 6, 0], lr: [84, 14, 6, 0] }] },
  { id: 'c3-runaway', name: 'Run off, arms wide', tags: ['couples', 'standing', 'back', 'view', 'fun'], figs: [
    { g: 'm', x: 34, y: 88, s: .84, yaw: 170, bend: 6, al: [18, -88, 26, -90], ar: [96, 92, 104, 90], ll: [30, 0, 40, 180], lr: [16, 180, 62, 180] },
    { g: 'f', x: 68, y: 89.5, s: .84, yaw: 190, bend: 6, head: [30, 0, 0], al: [96, -92, 104, -90], ar: [18, 88, 26, 90], ll: [18, 180, 66, 180], lr: [30, 0, 40, 180] }] },
  { id: 'w3-crouch', name: 'Crouch, arms on the knees', tags: ['women', 'sitting', 'standing'], figs: [{ g: 'f', x: 52, y: 112, s: 1.1, yaw: -42, bend: 14, head: [36, 0, 8], al: [48, -6, 78, 50], ar: [54, 8, 138, -30], ll: [98, -6, 18, 180], lr: [112, 6, 26, 180] }] },
  { id: 'w3-railspread', name: 'Arms wide on the railing', tags: ['women', 'standing', 'view'], figs: [{ g: 'f', x: 50, y: 82, yaw: -8, hip: 4, sh: -3, head: [40, -6, 8], al: [54, -104, 66, -96], ar: [54, 104, 66, 96], ll: [6, -20, 4, 180], lr: [16, -40, 10, -50] }] },
  { id: 'm3-slouch', name: 'Slouch in the chair', tags: ['men', 'sitting', 'side', 'cafe', 'scene'], seat: [34, 88, 108], figs: [{ g: 'm', x: 62, y: 105, s: 1.02, yaw: -46, bend: -24, head: [28, 18, 0], al: [30, -40, 60, 20], ar: [120, 60, 150, -130], ll: [74, -16, 30, 0], lr: [82, 10, 44, 8] }] },
  { id: 'm3-heroside', name: 'Hand on the hip, look past', tags: ['men', 'standing', 'side'], figs: [{ g: 'm', x: 50, y: 81, yaw: -52, bend: -3, head: [-22, -6, 0], al: [14, -70, 18, 0], ar: [40, 128, 72, -46], ll: [12, 0, 6, 0], lr: [14, 150, 12, 180] }] },
  { id: 'c3-cheekkiss', name: 'Kiss on the cheek, side on', tags: ['couples', 'standing', 'side'], figs: [
    { g: 'm', x: 38, y: 81, yaw: 78, bend: 3, head: [0, 10, 0], al: [14, 10, 24, 0], ar: [26, 10, 40, 20], ll: [6, 180, 5, 180], lr: [10, 0, 5, 0] },
    { g: 'f', x: 57, y: 83, yaw: 52, bend: -5, lean: -4, head: [-44, -10, -10], al: [16, -60, 24, 20], ar: [16, 60, 34, 0], ll: [6, 0, 5, 0], lr: [12, 0, 18, 180] }] },
  { id: 'c3-pull', name: 'Pull each other along', tags: ['couples', 'standing', 'side', 'fun'], figs: [
    { g: 'm', x: 26, y: 89, s: .84, yaw: 82, bend: -10, head: [-10, 0, 0], al: [20, 180, 30, 180], ar: [74, 0, 84, 0], ll: [24, 0, 10, 0], lr: [8, 0, 24, 180] },
    { g: 'f', x: 73, y: 90, s: .84, yaw: -78, bend: -12, head: [12, -8, 0], al: [72, 4, 82, 0], ar: [28, 170, 40, 180], ll: [8, 0, 26, 180], lr: [26, 0, 10, 0] }] },
  { id: 'c3-dance', name: 'Dance in the street', tags: ['couples', 'standing', 'side', 'fun'], figs: [
    { g: 'm', x: 59, y: 81, yaw: -66, bend: 8, lean: -3, head: [-8, 10, 0], al: [46, 0, 74, 40], ar: [50, 10, 80, -50], ll: [22, 0, 14, 0], lr: [10, 180, 20, 180] },
    { g: 'f', x: 42, y: 83, yaw: 70, bend: 2, lean: 8, head: [20, -8, 10], al: [104, 10, 112, 70], ar: [100, -12, 110, -70], ll: [22, 180, 24, 180], lr: [10, 180, 20, 180] }] },
  { id: 'c3-backs', name: 'Back to back, side on', tags: ['couples', 'standing', 'side'], figs: [
    { g: 'f', x: 42, y: 83, s: .94, yaw: -88, bend: -3, head: [0, -10, 0], al: [8, 180, 14, 0], ar: [8, 180, 14, 0], ll: [8, 0, 2, 180], lr: [3, 180, 5, 180] },
    { g: 'm', x: 56, y: 81, s: .97, yaw: 88, bend: -3, head: [0, -4, 0], al: [8, 180, 22, 0], ar: [10, 170, 24, 0], ll: [3, 180, 5, 180], lr: [10, 0, 2, 180] }] },
  { id: 'c3-behind', name: 'Arms around, from behind', tags: ['couples', 'back', 'view'], figs: [
    { g: 'm', x: 58, y: 81, s: .97, yaw: 180, lean: -2, head: [8, 0, -8], al: [14, -90, 8, 0], ar: [46, 100, 40, 150], ll: [8, -90, 3, -90], lr: [6, 90, 3, 90] },
    { g: 'f', x: 41, y: 83, s: .92, z: -2, yaw: 180, lean: 5, head: [-6, 0, 22], al: [44, -100, 48, 170], ar: [12, 90, 8, 0], ll: [5, -90, 3, -90], lr: [7, 80, 3, 90] }] },
  { id: 'c3-noses', name: 'Nose to nose', tags: ['couples', 'standing', 'side'], figs: [
    { g: 'm', x: 38, y: 81, s: .97, yaw: 82, bend: 3, head: [0, 14, 0], al: [36, 14, 76, 48], ar: [38, -6, 74, -48], ll: [6, 180, 5, 180], lr: [9, 0, 3, 180] },
    { g: 'f', x: 60, y: 83, s: .95, yaw: -82, bend: 2, head: [0, -14, 0], al: [66, 0, 104, 52], ar: [60, 0, 110, -52], ll: [6, 0, 4, 180], lr: [6, 180, 8, 180] }] },
  { id: 'c3-tiptoe', name: 'Tiptoe kiss', tags: ['couples', 'standing', 'side', 'fun'], figs: [
    { g: 'm', x: 38, y: 81, s: .97, yaw: 80, bend: 4, head: [0, 16, 0], al: [40, 12, 70, 50], ar: [44, -8, 66, -50], ll: [8, 180, 6, 180], lr: [9, 0, 3, 180] },
    { g: 'f', x: 59, y: 80, s: .95, yaw: -82, bend: 7, head: [0, -16, 0], al: [100, 0, 112, 58], ar: [98, 0, 114, -58], ll: [2, 180, 6, 180], lr: [10, 180, 88, 180] }] },
  { id: 'c3-temple', name: 'Head on the shoulder, ankles crossed', tags: ['couples', 'standing', 'side'], figs: [
    { g: 'm', x: 60, y: 81, s: .97, yaw: -18, head: [-24, 10, -8], al: [30, -60, 52, 30], ar: [26, 95, 28, -40], ll: [6, -90, 3, -90], lr: [14, 60, 4, 60] },
    { g: 'f', x: 41, y: 83, s: .93, yaw: 34, lean: 6, head: [0, 4, 20], al: [20, 10, 78, 40], ar: [24, 30, 70, 20], ll: [10, 60, 12, 90], lr: [4, -80, 10, -90] }] },
  { id: 'c3-stroll', name: 'Arm around, walking', tags: ['couples', 'standing', 'side'], figs: [
    { g: 'm', x: 58, y: 81, s: .97, yaw: -14, head: [-34, 10, -8], al: [74, -82, 46, 30], ar: [18, 160, 10, 0], ll: [18, 0, 6, 180], lr: [14, 180, 34, 180] },
    { g: 'f', x: 41, y: 83, s: .92, z: 3, yaw: 12, head: [18, -4, 10], al: [16, 150, 14, 0], ar: [30, 60, 40, 60], ll: [16, 180, 38, 180], lr: [16, 0, 5, 180] }] },
  { id: 'c3-spinlift', name: 'Lift and spin', tags: ['couples', 'fun', 'side'], figs: [
    { g: 'm', x: 40, y: 82, s: .97, yaw: 78, bend: -6, head: [0, -18, 0], al: [76, 8, 92, 55], ar: [74, -8, 94, -55], ll: [14, 180, 8, 180], lr: [14, 0, 2, 0] },
    { g: 'f', x: 60, y: 62, s: .92, yaw: -84, bend: 16, head: [0, 10, 0], al: [84, 4, 70, 55], ar: [80, -4, 74, -55], ll: [12, 180, 74, 180], lr: [6, 180, 88, 180] }] },
  { id: 'c3-lead', name: 'Lead the way', tags: ['couples', 'view', 'back', 'fun'], figs: [
    { g: 'f', x: 32, y: 78, s: .84, yaw: 172, head: [-70, 0, 4], al: [44, -96, 52, -110], ar: [18, 100, 24, 0], ll: [18, 0, 8, 180], lr: [14, 180, 40, 180] },
    { g: 'm', x: 72, y: 82, s: .98, yaw: 196, head: [0, 0, 0], al: [16, -170, 8, 0], ar: [34, 62, 56, 60], ll: [18, 180, 40, 180], lr: [18, 0, 6, 180] }] },
  // ===== Friends
  { id: 'g-trio', name: 'Shoulder to shoulder', tags: ['friends', 'standing'], figs: [
    W(22, 84, { s: .88, ra: [70, 100], la: [-8, -4] }),
    W(78, 84, { s: .88, la: [-70, -100], ra: [8, 4] }),
    M(50, 82, { s: .86, la: [-100, -95, .9, .7], ra: [100, 95, .9, .7] })] },
  { id: 'g-squad', name: 'Squad sit', tags: ['friends', 'sitting'], seat: [4, 96, 103], figs: [
    sitW(22, 100, { s: .82, h: 10 }),
    sitM(50, 98, { s: .8, la: [-12, 60, 1, .9], ra: [12, -60, 1, .9] }),
    sitW(78, 100, { s: .82, h: -10, ra: [6, -170, 1, .95] })] },
  { id: 'g-jump', name: 'Jump together', tags: ['friends', 'fun'], figs: [
    W(29, 74, { s: .82, la: [-150, -170], ra: [150, 170], ll: [-130, -15, .7, 1], rl: [130, 15, .7, 1] }),
    M(70, 72, { s: .82, la: [-140, -150], ra: [140, 150], ll: [-24, -26], rl: [24, 26] })] },
  // ===== Selfie & fun
  { id: 's-arm', name: 'Arm-out selfie', tags: ['selfie', 'women'], figs: [W(50, 86, { h: -10, ra: [140, 160, .6, .45], la: [-10, -4] })] },
  { id: 's-peace', name: 'Peace sign', tags: ['selfie', 'women'], figs: [W(50, 84, { h: 10, ra: [22, 178, 1, .95], la: [-8, -4] })] },
  { id: 's-duo', name: 'Duo selfie', tags: ['selfie', 'couples'], figs: [
    M(38, 90, { s: .92, h: 14, la: [-140, -160, .6, .45], ra: [30, 60] }),
    W(63, 92, { s: .88, h: -18, la: [-20, -40], ra: [10, 4] })] },
  { id: 'f-jump', name: 'Jump', tags: ['fun', 'men'], figs: [M(50, 70, { la: [-150, -170], ra: [150, 170], ll: [-130, -15, .7, 1], rl: [130, 15, .7, 1], h: 8 })] },
  { id: 'f-star', name: 'Star jump', tags: ['fun', 'women'], figs: [W(50, 72, { la: [-128, -130], ra: [128, 130], ll: [-28, -30], rl: [28, 30] })] }
];

const CATS = [['all', 'All'], ['ideas', '✦ Photo ideas'], ['fav', '♥ Favourites'], ['mine', 'My poses'], ['women', 'Women'], ['men', 'Men'], ['couples', 'Couples'], ['friends', 'Friends'], ['photo', 'From photos'], ['scene', 'Lean & sit'], ['side', 'From the side'], ['back', 'From behind'], ['view', 'Views'], ['stairs', 'Stairs'], ['door', 'Doorways'], ['bench', 'Benches'], ['cafe', 'Café'], ['sitting', 'Sitting'], ['selfie', 'Selfie'], ['fun', 'Fun']];
// ---------- poses traced from real photos (poses-photo.js): figures come without a position,
// so stand them in the box, feet on the ground, and give seated ones a seat
function boundsOf(figs) {
  const acc = []; figs.forEach(f => figure(f, 'b', acc));
  return { x0: Math.min(...acc.map(p => p[0])), x1: Math.max(...acc.map(p => p[0])), y0: Math.min(...acc.map(p => p[1])), y1: Math.max(...acc.map(p => p[1])) };
}
/** Fit a pose in the 100 × 133 box: not too big, in the middle, feet on the ground. */
function placeFigs(pose) {
  let b = boundsOf(pose.figs); const k = Math.min(122 / (b.y1 - b.y0), 92 / (b.x1 - b.x0), 1.25);
  pose.figs.forEach(f => { f.s = (f.s ?? 1) * k; f.x *= k; f.y *= k; });
  b = boundsOf(pose.figs); const dx = 50 - (b.x0 + b.x1) / 2, dy = 129.5 - b.y1;
  pose.figs.forEach(f => { f.x = f1(f.x + dx); f.y = f1(f.y + dy); f.s = f1(f.s); });
  return pose;
}
const CAT_TAG = { women: 'women', men: 'men', couples: 'couples' }, seenNames = {};
for (const [cat, list] of Object.entries(window.SIGHTLINE_PHOTO_POSES || {})) list.forEach((q, i) => {
  const figs = q.figs.map((f, j) => ({ ...f, x: 50 + (q.rel[j] ? q.rel[j][0] : 0), y: 81 + (q.rel[j] ? q.rel[j][1] : 0) }));
  let b = boundsOf(figs);
  const tall = b.y1 - b.y0, fit = Math.min(1, 122 / tall, 92 / (b.x1 - b.x0));
  if (fit < 1) { figs.forEach(f => { f.s = (f.s ?? 1) * fit; f.x = 50 + (f.x - 50) * fit; f.y = 81 + (f.y - 81) * fit; }); b = boundsOf(figs); }
  const dx = 50 - (b.x0 + b.x1) / 2, dy = 129.5 - b.y1;
  figs.forEach(f => { f.x += dx; f.y += dy; });
  const nm = (seenNames[q.name] = (seenNames[q.name] || 0) + 1) > 1 ? `${q.name} ${seenNames[q.name]}` : q.name;
  const pose = { id: 'p-' + cat[0] + i, name: nm, tags: [CAT_TAG[cat], 'photo'].concat(q.sitting ? ['sitting', 'scene'] : []), figs };
  if (q.sitting) { const py = Math.max(...figs.map(f => f.y)); b = boundsOf(figs); pose.seat = [Math.max(2, b.x0 - 4), Math.min(98, b.x1 + 4), Math.min(127, py + 3)]; }
  POSES.push(pose);
});
// what a pose needs from the scene: 'wall', 'ledge' (anything with a seat) or 'rail'
POSES.forEach(p => { if (!p.fit && p.seat) p.fit = 'ledge'; });
window.SightlinePoses = { POSES, CATS, poseSVG, poseURL, poseBounds, poseLimbs, placeFigs };
})();
