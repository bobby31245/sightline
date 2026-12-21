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
  // persp: how strongly things close to the lens grow, like a phone held near a hand or a shoe
  const grow = z => 1 / Math.max(0.3, 1 - z * f.persp / R(75)), near = z => f.persp ? Math.max(0.7, grow(z)) : 1 + clamp(z / R(160), -0.08, 0.14);
  const zm = (p, q) => (p[2] + q[2]) / 2 - pel[2];
  if (f.persp) for (const A of arms.concat(legs)) for (const k of ['a', 'b', 'c']) { const q = A[k], g = Math.max(0.7, grow(q[2] - pel[2])), o = A.root; A[k] = [o[0] + (q[0] - o[0]) * g, o[1] + (q[1] - o[1]) * g, q[2]]; }
  for (const A of arms) {
    const z1 = zm(A.root, A.a) + A.bias, z2 = zm(A.a, A.b) + A.bias, n1 = near(z1), n2 = near(z2), lift = Math.abs(F[2]) > 0.5 && !A.bias && z1 > -R(5) ? R(4) : 0;
    parts.push([z1 + lift, seg(A.root, A.a, R(B.ua[0]) * n1, R(B.ua[1]) * n1, R(B.ua[2]) * n1, 0.3, depth(z1)), 1]);
    parts.push([z2 + (A.bias ? 0 : R(z2 > -R(3) ? 4.5 : 0)), seg(A.a, A.b, R(B.fa[0]) * n2, R(B.fa[1]) * n2, R(B.fa[2]) * n2, 0.3, depth(z2)) + seg(A.b, A.c, R(B.hand) * n2, R(B.hand * 1.12) * (f.persp ? near(A.c[2] - pel[2]) * 1.15 : n2), R(B.hand * 0.8) * (f.persp ? near(A.c[2] - pel[2]) * 1.15 : n2), 0.5, depth(z2)), 1]);
  }
  for (const A of legs) {
    const z1 = zm(A.root, A.a) + A.bias, z2 = zm(A.a, A.b) + A.bias, n1 = near(z1), n2 = near(z2);
    parts.push([z2 - R(1.6), seg(A.b, A.c, R(B.foot * 0.95) * (f.persp ? n2 : 1), R(B.foot) * (f.persp ? near(A.c[2] - pel[2]) * 1.25 : 1), R(B.foot * 0.8) * (f.persp ? near(A.c[2] - pel[2]) * 1.25 : 1), 0.5, depth(z2) * 0.95) + seg(A.a, A.b, R(B.sn[0]) * n2, R(B.sn[1]) * n2, R(B.sn[2]) * n2, 0.3, depth(z2))]);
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
    let features = E(nose, R(1), R(1.45), shade(col.fill, 1.03), shade(col.line, 1.05));
    if (s > 1.6) { // close-ups: lowered eyes, brows and a soft nose instead of a button
      const sd = [headUp[1] * face[2] - headUp[2] * face[1], headUp[2] * face[0] - headUp[0] * face[2], headUp[0] * face[1] - headUp[1] * face[0]], ln = (a, b, c, w) => `<path d="M${f1(a[0])} ${f1(a[1])}Q${f1(b[0])} ${f1(b[1])} ${f1(c[0])} ${f1(c[1])}" fill="none" stroke="${shade(col.line, 0.72)}" stroke-width="${f1(R(w))}" stroke-linecap="round"/>`;
      const on = (u, v, k = 0.93) => v3(v3(v3(headC, face, hw * k * Math.sqrt(Math.max(0, 1 - u * u))), sd, u * hw * k), headUp, v * hh);
      features = '';
      for (const q of [-1, 1]) { const e = on(q * 0.42, 0.02); if (e[2] - headC[2] < hw * 0.12) continue; features += ln(on(q * 0.24, 0), on(q * 0.42, -0.1), on(q * 0.6, 0.02), 0.42) + ln(on(q * 0.2, 0.19), on(q * 0.42, 0.27), on(q * 0.64, 0.18), 0.5); }
      if (Math.abs(face0[2]) < 0.4) features += E(nose, R(0.9), R(1.3), shade(col.fill, 1.03), shade(col.line, 1.05)); // in profile the nose sticks out
      else features += ln(on(0.02, 0.04, 1), on(0.1, -0.22, 1.12), on(-0.06, -0.26, 1), 0.4) + ln(on(-0.2, -0.52), on(0, -0.57, 1), on(0.2, -0.51), 0.5);
    }
    hd = tail + cap + head + `<g clip-path="url(#${cid})"><path d="${lock}" fill="${hfill}" stroke="${hl}" stroke-width="${sw}"/></g>` + features;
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
    hold: pose.hold && pose.hold.map(([t, i, s, b]) => [t, i, s === 'r' ? 'l' : 'r', b]),
    cut: pose.cut && !pose.cut.m ? { ...pose.cut, x: 100 - pose.cut.x - pose.cut.w } : pose.cut,
    on: pose.on && [pose.on[0], 100 - pose.on[2], 100 - pose.on[1], pose.on[3], pose.on[4] === 'l' ? 'r' : pose.on[4] === 'r' ? 'l' : pose.on[4]],
    seat: pose.seat && [100 - pose.seat[1], 100 - pose.seat[0], pose.seat[2]],
    figs: pose.figs.map(f => f.yaw != null ? { ...f, x: 100 - f.x, yaw: -f.yaw, lean: -(f.lean || 0), sh: -(f.sh || 0), hip: -(f.hip || 0), head: f.head && [-f.head[0], f.head[1], -(f.head[2] || 0)],
      al: neg3(f.ar), ar: neg3(f.al), ll: neg3(f.lr), lr: neg3(f.ll) } : ({ ...f, x: 100 - f.x, t: -(f.t ?? 180), h: -(f.h || 0), sh: -(f.sh || 0), hip: -(f.hip || 0), turn: -(f.turn || 0),
      la: negL(f.ra), ra: negL(f.la), ll: negL(f.rl), rl: negL(f.ll), legFront: f.legFront === 'l' ? 'r' : f.legFront === 'r' ? 'l' : f.legFront })) };
}
let uidN = 0;
/**
 * Furniture, drawn plainly so the pose stays the subject. on: [kind, x0, x1, seat height y, option]. Returns [behind the figure, in front of it].
 * Kinds: sofa, bench, chair (option: l, r = back on that side, b = back behind you, f = turned around, back in front), stool, bed (l, r = pillow side), brick (low wall), box, sill (window seat), car.
 */
function furniture([kind, a, b, y, o]) {
  const w = b - a, m = (a + b) / 2, G = 130, st = 'stroke="#8d95a6" stroke-width=".6"', dk = `fill="#aab0be" ${st}`, md = `fill="#bdc3cf" ${st}`, lt = `fill="#d0d5de" ${st}`;
  const R = (x, yy, ww, h, r, f) => `<rect x="${f1(x)}" y="${f1(yy)}" width="${f1(ww)}" height="${f1(h)}" rx="${r}" ${f}/>`, L = (x1, y1, x2, y2, ww = 2.2) => `<path d="M${f1(x1)} ${f1(y1)}L${f1(x2)} ${f1(y2)}" stroke="#9aa1b1" stroke-width="${ww}" stroke-linecap="round" fill="none"/>`;
  if (kind === 'sofa') { const n = w > 60 ? 2 : 1, cw = (w - 12) / n; let s = L(a + 5, G - 5, a + 4, G, 2) + L(b - 5, G - 5, b - 4, G, 2) + R(a + 3, y - 23, w - 6, 34, 6, dk); for (let i = 0; i < n; i++) s += R(a + 6 + i * cw, y - 20, cw, 21, 4, md) + R(a + 6 + i * cw, y - 1, cw, 8.5, 3, lt); return [s + R(a + 2, y + 7, w - 4, G - 5 - y - 7, 3, dk) + R(a - 2, y - 11, 9.5, G - 4 - y + 11, 4.5, md) + R(b - 7.5, y - 11, 9.5, G - 4 - y + 11, 4.5, md), '']; }
  if (kind === 'chair') { const seat = R(a, y, w, 3.4, 1.6, lt), legs = L(a + 2, y + 3, a, G) + L(b - 2, y + 3, b, G), rest = R(a + 1, y - 27, w - 2, 9, 3, md) + L(a + 2.5, y - 20, a + 2.5, y) + L(b - 2.5, y - 20, b - 2.5, y);
    if (o === 'l') return [legs + L(a + 1, y + 2, a - 4, y - 26) + R(a - 6.5, y - 28, 4, 13, 2, md) + seat, '']; if (o === 'r') return [legs + L(b - 1, y + 2, b + 4, y - 26) + R(b + 2.5, y - 28, 4, 13, 2, md) + seat, ''];
    return o === 'f' ? [seat, L(a + 2, y - 2, a, G) + L(b - 2, y - 2, b, G) + rest] : [rest + legs + seat, '']; }
  if (kind === 'bench') return [L(a + 8, y + 3, a + 6, G) + L(b - 8, y + 3, b - 6, G) + L(a + 8, y + 2, a + 7, y - 21) + L(b - 8, y + 2, b - 7, y - 21) + R(a, y - 22, w, 5, 1.5, md) + R(a, y - 14, w, 5, 1.5, md) + R(a, y, w, 4, 1.5, lt), ''];
  if (kind === 'stool') return [L(m - w * 0.3, y + 3, a - 2, G) + L(m + w * 0.3, y + 3, b + 2, G) + L(a + 1, y + (G - y) * 0.62, b - 1, y + (G - y) * 0.62, 1.6) + R(a, y, w, 4, 2, lt), ''];
  if (kind === 'bed') { const l = o !== 'r', px = l ? a + 3 : b - 23; return [R(l ? a - 4 : b, y - 24, 4, G - y + 24, 1.5, dk) + R(a, y + 9, w, G - y - 11, 2, dk) + R(a, y, w, 11, 4, lt) + R(px, y - 6, 20, 8, 4, `fill="#e4e7ed" ${st}`), '']; }
  if (kind === 'brick') { let s = R(a, y, w, G - y + 6, 1, md) + R(a - 1.5, y - 0.5, w + 3, 3.6, 1.2, lt); for (let r = 0, yy = y + 9; yy < G + 4; yy += 6, r++) { s += L(a + 1, yy, b - 1, yy, 0.5); for (let x = a + (r % 2 ? 7 : 14); x < b - 2; x += 14) s += L(x, yy, x, Math.min(yy + 6, G + 5), 0.5); } return [s, '']; }
  if (kind === 'box') return [R(a, y, w, G - y + 6, 1, dk) + `<path d="M${f1(a)} ${f1(y)}l5 -4h${f1(w - 10)}l5 4z" ${lt}/>`, ''];
  if (kind === 'sill') return [R(a - 3, 6, w + 6, y - 3, 1.5, `fill="#dfe8f2" ${st}`) + L(m, 7, m, y, 1.4) + L(a - 2, y * 0.42, b + 2, y * 0.42, 1.4) + R(a - 6, y, w + 12, 5, 1.5, lt) + R(a - 3, y + 5, w + 6, G - y, 1, md), ''];
  if (kind === 'car') return [`<path d="M${f1(a)} ${f1(y + 3)}q2 -3 10 -3h${f1(w * 0.42)}q4 0 6 -3l${f1(w * 0.14)} -19q1.500 -2 5 -2H${f1(b + 30)}V121H${f1(a + 3)}q-4 0 -4 -5z" ${md}/><circle cx="${f1(a + 17)}" cy="120" r="9.500" fill="#767d8d"/><circle cx="${f1(a + 17)}" cy="120" r="4.500" fill="#c9cdd6"/><ellipse cx="${f1(a + 4)}" cy="${f1(y + 9)}" rx="2.600" ry="3.400" fill="#f1f2ea" ${st}/>`, ''];
  if (kind === 'mirror') return [R(a - 3, y - 2, w + 6, G - y + 1, o === 'arch' ? w / 2 : 5, 'fill="#b59f86" stroke="#8a775f" stroke-width=".6"') + R(a, y + 1, w, G - y - 5, o === 'arch' ? w / 2 : 3, 'fill="#e6edf3" stroke="#c6d0da" stroke-width=".6"') + `<path d="M${a + 8} ${y + 34}L${a + 34} ${y + 8}M${a + 8} ${y + 46}L${a + 46} ${y + 8}" stroke="#fff" stroke-width="2" opacity=".7"/>`, ''];
  if (kind === 'bike') { const r = 17, x1 = a + r + 1, x2 = b - r - 1, wy = G - r, cx = a + w * 0.44, wh = x => `<circle cx="${f1(x)}" cy="${wy}" r="${r}" fill="none" stroke="#4d5464" stroke-width="2"/><circle cx="${f1(x)}" cy="${wy}" r="1.600" fill="#4d5464"/>` + [0, 45, 90, 135].map(q => { const c = Math.cos(rad(q)) * r, s2 = Math.sin(rad(q)) * r; return `<path d="M${f1(x - c)} ${f1(wy - s2)}L${f1(x + c)} ${f1(wy + s2)}" stroke="#8d95a6" stroke-width=".35"/>`; }).join(''), F = (q, n, t, u) => `<path d="M${f1(q)} ${f1(n)}L${f1(t)} ${f1(u)}" stroke="#6f9a8d" stroke-width="2.600" stroke-linecap="round"/>`, sx = a + w * 0.34, hx = b - w * 0.24;
    return [wh(x1) + wh(x2) + F(x1, wy, cx, wy) + F(x1, wy, sx, y + 9) + F(cx, wy, sx - 1, y + 4) + F(cx, wy, hx, y + 9) + F(sx, y + 9, hx, y + 6) + F(x2, wy, hx - 1, y - 6) + `<path d="M${f1(hx - 1)} ${f1(y - 6)}q-1 -5 5 -5M${f1(hx - 1)} ${f1(y - 6)}l-7 1" stroke="#4d5464" stroke-width="2" fill="none" stroke-linecap="round"/><ellipse cx="${f1(sx - 1)}" cy="${f1(y + 2)}" rx="7" ry="2.200" fill="#4d5464"/>` + `<path d="M${f1(a + 4)} ${f1(wy - r - 4)}h22" stroke="#4d5464" stroke-width="1.800"/><circle cx="${f1(cx)}" cy="${wy}" r="4" fill="none" stroke="#4d5464" stroke-width="1.400"/>`, '']; }
  if (kind === 'scooter') { const wy = G - 12, X = q => f1(a + q), Y = q => f1(y + q), wh = q => `<circle cx="${X(q)}" cy="${wy}" r="12" fill="#4d5464"/><circle cx="${X(q)}" cy="${wy}" r="5" fill="#d5d9e1"/>`, cl = 'fill="#8fbcae" stroke="#5d8a7d" stroke-width=".7"';
    return [wh(20) + wh(82) + `<path d="M${X(4)} ${Y(22)}C${X(4)} ${Y(6)} ${X(16)} ${Y(2)} ${X(30)} ${Y(3)}L${X(48)} ${Y(5)}C${X(50)} ${Y(18)} ${X(52)} ${Y(30)} ${X(56)} ${Y(32)}L${X(70)} ${Y(32)}L${X(74)} ${Y(-6)}C${X(76)} ${Y(-11)} ${X(82)} ${Y(-10)} ${X(83)} ${Y(-4)}L${X(88)} ${Y(24)}C${X(95)} ${Y(26)} ${X(96)} ${Y(34)} ${X(94)} ${Y(37)}L${X(70)} ${Y(39)}L${X(34)} ${Y(38)}C${X(18)} ${Y(38)} ${X(6)} ${Y(34)} ${X(4)} ${Y(22)}Z" ${cl}/>` + `<path d="M${X(9)} ${Y(4)}C${X(12)} ${Y(-3)} ${X(44)} ${Y(-3)} ${X(50)} ${Y(4)}Z" fill="#7a5a48"/><circle cx="${X(82)}" cy="${Y(-10)}" r="3.600" fill="#f6f4e8" stroke="#5d8a7d" stroke-width=".7"/><path d="M${X(77)} ${Y(-9)}l-7 -4M${X(78)} ${Y(-12)}l1 -9" stroke="#4d5464" stroke-width="1.800" stroke-linecap="round"/><circle cx="${X(79.5)}" cy="${Y(-23)}" r="3" fill="#d5d9e1" stroke="#4d5464" stroke-width=".7"/>`, '']; }
  const water = (yy, hh, al) => `<rect x="-3" y="${f1(yy)}" width="106" height="${f1(hh)}" fill="#7fc4d6" opacity="${al}"/>` + [0.2, 0.5, 0.8].map((q, i) => `<path d="M${-2 + i * 7} ${f1(yy + hh * q)}q6 -2 12 0t12 0t12 0t12 0t12 0t12 0t12 0t12 0" stroke="#e4f5f9" stroke-width=".9" fill="none" opacity=".8"/>`).join('');
  if (kind === 'pool') return [R(-3, y, 106, 6, 0, lt) + R(-3, y + 6, 106, 40, 0, 'fill="#5fb0c6"'), water(y + 13, 40, 0.55)]; // sitting on the edge, legs in the water
  if (kind === 'poolin') return [water(-3, y + 6, 0.75), R(-3, y, 106, 40, 0, lt) + L(-3, y + 6, 103, y + 6, 0.6) + L(24, y, 20, 137, 0.6) + L(70, y, 74, 137, 0.6)]; // in the water, seen from the deck
  if (kind === 'poolview') return ['<rect x="-3" y="-3" width="106" height="' + f1(y + 3) + '" fill="#dfe9f1"/><path d="M-3 ' + f1(y - 4) + 'Q20 ' + f1(y - 22) + ' 44 ' + f1(y - 8) + 'T103 ' + f1(y - 14) + 'V' + f1(y) + 'H-3z" fill="#b8c6cf"/>' + R(-3, y, 106, 5, 0, lt) + water(y + 5, 50, 0.7), water(y + 22, 40, 0.6)];
  return ['', ''];
}
/** Something in the hand, drawn at the hand's own size. u: size of the figure, [x, y]: the hand, e: the elbow side (for the direction of the arm). */
function handThing(kind, [x, y], [ex, ey], u) {
  const P = (d, f, k = '') => `<path d="${d}" fill="${f}" ${k}/>`, ln = 'stroke="#4d5464" stroke-width=".35"'; let g = '';
  if (kind === 'phone') g = '<rect x="-2.700" y="-6.200" width="5.400" height="10.800" rx="1.200" fill="#2b2f3a"/><rect x="-2" y="-5.400" width="2.400" height="2.800" rx=".7" fill="#4a5060"/><circle cx="-1.300" cy="-4.700" r=".5" fill="#9aa3b5"/><circle cx="-.300" cy="-3.500" r=".5" fill="#9aa3b5"/>';
  if (kind === 'cup') g = P('M-2.500 -5.500h5l-.700 9.500h-3.600z', '#fbfaf7', ln) + P('M-2.300 -2.600h4.600l-.3 4h-4z', '#a9794f') + '<rect x="-2.900" y="-6.700" width="5.800" height="1.500" rx=".6" fill="#3a3f4c"/>';
  if (kind === 'bag') g = P('M-5 9C-5 -1 5 -1 5 9', 'none', 'stroke="#6e4a34" stroke-width="1"') + P('M-7.500 8.500h15l1.300 11.500q.2 1.500 -1.300 1.500h-15q-1.500 0 -1.300 -1.500z', '#8d5f43', 'stroke="#5f3f2c" stroke-width=".5"') + '<rect x="-1" y="10" width="2" height="2.600" rx=".5" fill="#e4c07a"/>';
  if (kind === 'flowers') g = P('M-3.200 -2L0 10L3.200 -2z', '#e9e2d3', 'stroke="#b9ad93" stroke-width=".4"') + [[-4.500, -5, '#7fa07a', 3], [4.500, -5, '#7fa07a', 3], [0, -10, '#8fb088', 3], [-3, -7, '#e79aa8', 3], [2.800, -7.500, '#f3d9c4', 3], [0, -4, '#d9738a', 3.100], [-5.800, -8.500, '#f6eedd', 2.300], [5.600, -10, '#e79aa8', 2.300], [-1.200, -11.500, '#f3c9b0', 2.500]].map(([a, b, c, r]) => `<circle cx="${a}" cy="${b}" r="${r}" fill="${c}"/><circle cx="${a}" cy="${b}" r="${r * 0.35}" fill="#fff" opacity=".45"/>`).join('');
  if (kind === 'jacket') g = P('M-1 -1C-6 2 -9 10 -10 34C-6 37 5 37 9 33C9 18 7 6 2 0z', '#5b6275', 'stroke="#3d4353" stroke-width=".5"') + P('M0 0C-2 10 -2 24 -1 35M4 5C6 14 6 24 5 34', 'none', 'stroke="#3d4353" stroke-width=".5"');
  if (kind === 'umbrella') g = '<path d="M0 5V-36" stroke="#4d5464" stroke-width="1" stroke-linecap="round"/><path d="M0 5q0 3 -2.500 3" stroke="#4d5464" stroke-width="1" fill="none"/>' + P('M-30 -26C-26 -46 26 -46 30 -26Q22.500 -30 15 -26Q7.500 -30 0 -26Q-7.500 -30 -15 -26Q-22.500 -30 -30 -26z', '#b9606d', 'stroke="#8c4350" stroke-width=".5"') + P('M0 -41Q-14 -38 -15 -26M0 -41Q14 -38 15 -26M0 -41V-26', 'none', 'stroke="#8c4350" stroke-width=".4"');
  if (kind === 'book') g = P('M-8 -5Q-4 -7 0 -5Q4 -7 8 -5V3Q4 1 0 3Q-4 1 -8 3z', '#f5f1e8', ln) + P('M0 -5V3', 'none', ln);
  return `<g transform="translate(${f1(x)} ${f1(y)}) scale(${f1(u)})">${g}</g>`;
}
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
  const cut = pose.cut, [behind, before] = cut ? [`<image href="${cut.href}" x="${cut.x}" y="${cut.y}" width="${cut.w}" height="${cut.h}" preserveAspectRatio="none"/>`, ''] : pose.on ? furniture(pose.on) : ['', ''];
  // things in the hand go with their figure: in front of it, or (jacket over the shoulder) behind
  const held = [[], []];
  for (const [thing, i, side, back] of pose.hold || []) {
    const j = { joints: [] }, f = pose.figs[i]; figure(f, 'b', j); const A = j.joints[0][side === 'r' ? 'al' : 'ar'], q = 0.7;
    held[back ? 1 : 0].push([i, handThing(thing, [A.b[0] + (A.c[0] - A.b[0]) * q, A.b[1] + (A.c[1] - A.b[1]) * q], A.a, (f.s ?? 1) * (f.g === 'f' ? 0.96 : 1))]);
  }
  const mine = (k, i) => held[k].filter(q => q[0] === i).map(q => q[1]).join('');
  const figs = pose.figs.map((f, i) => mine(1, i) + figure(f, uid) + mine(0, i)).join('');
  // a soft shadow where the feet meet the ground (or under the seat)
  const bd = boundsOf(pose.figs), gy = pose.seat ? pose.seat[2] + 0.5 : bd.y1 - 0.6;
  const ground = `<ellipse cx="${f1((bd.x0 + bd.x1) / 2)}" cy="${f1(Math.min(131, gy))}" rx="${f1((bd.x1 - bd.x0) * 0.62 + 4)}" ry="3.2" fill="url(#${uid}G)"/>`;
  const flip = opts.flip ? ' transform="translate(100 0) scale(-1 1)"' : '';
  return `<svg viewBox="0 0 100 133" xmlns="http://www.w3.org/2000/svg"${opts.size ? ` width="${opts.size[0]}" height="${opts.size[1]}"` : ''}><defs>${filt}</defs><g${flip}>${pose.on || cut ? behind : seat}${wall}${steps}${door}${pose.seat || pose.steps || pose.table || pose.on || cut || pose.frame ? '' : ground}${pose.rail && !pose.rail[1] ? rail : ''}${figs}${pose.rail && pose.rail[1] ? rail : ''}${bench}${table}${before}</g></svg>`;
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
/** The same pose for other people. who: 'f' or 'm' for one person, 'ff', 'mm' or 'fm' for two (from left to right as drawn). */
function castAs(pose, who) {
  if (!who) return pose;
  const seen = {}, figs = pose.figs.map((f, i) => { const g = who[i] || f.g, was = f.g || 'm'; seen[g] = (seen[g] || 0) + 1; const q = { ...f, g }; delete q.c; if (seen[g] > 1) q.c = 'x'; if (g !== was && !pose.on && !pose.frame && f.y > 70 && f.y < 95) q.y = f1(f.y + (g === 'f' ? 1.9 : -1.9) * (f.s ?? 1)); return q; }); // feet stay on the ground
  return { ...pose, figs };
}
function poseURL(pose, flip = false, bare = false, cut = null, who = '') { // bare: without furniture, because the real one is in view; cut: { id, href, a } a cut-out of the real one to draw instead (a: width / height)
  const k = pose.id + (flip ? '~' : '') + (bare && pose.on ? '!' : '') + (cut ? '#' + cut.id : '') + (who ? '%' + who : '');
  if (!urlCache.has(k)) {
    pose = castAs(pose, who); let q = pose;
    if (bare && pose.on) q = { ...pose, on: ['none', 0, 0, 0], cut: null };
    else if (cut && pose.on && REAL[pose.on[0]]) { const [kind, a, b, , o] = pose.on, h = REAL[kind][0], w = h * cut.a, m = kind === 'car' ? a + w * 0.42 : (Math.max(a, -4) + Math.min(b, 104)) / 2; if (o !== 'f') q = { ...pose, cut: { href: cut.href, x: m - w / 2, y: 130 - h, w, h } }; }
    urlCache.set(k, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(poseSVG(q, { size: [600, 798], flip })));
  }
  return urlCache.get(k);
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
  { id: 'w-twirl', name: 'Twirl', tags: ['women', 'fun'], figs: [W(50, 80, { t: 176, h: 14, la: [-100, -150], ra: [58, 22], ll: [-3, -1], rl: [20, -42] })] },
  { id: 'w-skirt', name: 'Holding the dress', tags: ['women', 'standing'], figs: [W(50, 81, { h: 8, hip: -4, la: [-24, -32], ra: [24, 32], ll: [-6, 0], rl: [8, 14] })] },
  { id: 'w-wall', name: 'Wall lean', tags: ['women', 'standing'], figs: [W(48, 81, { t: 173, h: 12, sh: -4, la: [-128, -176], ra: [14, -26], ll: [-1, 0], rl: [-14, -28], legFront: 'r' })] },
  { id: 'w-sun', name: 'Shade the sun', tags: ['women', 'standing'], figs: [W(50, 81, { h: 12, hip: 6, ra: [160, -110, 1, .95], la: [-10, -4], ll: [-2, 2], rl: [10, -4] })] },
  { id: 'w-sit', name: 'Ledge sit', tags: ['women', 'sitting', 'scene'], seat: [26, 74, 97], figs: [sitW(50, 94, { h: -8 })] },
  { id: 'w-sidesit', name: 'Side sit', tags: ['women', 'sitting', 'scene'], seat: [18, 82, 104], figs: [W(46, 101, { t: 174, h: 10, la: [-26, -18], ra: [10, -30], ll: [70, 120, .8, .8], rl: [62, 115, .8, .8] })] },
  { id: 'w-chin', name: 'Chin on hand', tags: ['women', 'sitting'], seat: [26, 74, 97], figs: [sitW(50, 94, { t: 176, h: -12, ra: [6, -172, 1, .95], la: [-10, 44] })] },
  // ===== Men
  { id: 'm-pocket', name: 'Hands in pockets', tags: ['men', 'standing'], figs: [M(50, 81, { h: -4, la: [-14, 28, 1, .85], ra: [14, -28, 1, .85], ll: [-8, -2], rl: [8, 2] })] },
  { id: 'm-cross', name: 'Arms crossed', tags: ['men', 'standing'], figs: [M(50, 81, { h: -6, la: [-14, 92, 1, .85], ra: [14, -92, 1, .85], ll: [-8, -3], rl: [8, 3] })] },
  { id: 'm-jacket', name: 'Jacket over shoulder', tags: ['men', 'standing'], figs: [M(50, 81, { h: 10, sh: -3, ra: [150, -150, 1, .8], la: [-14, 26, 1, .85], ll: [-2, -1], rl: [12, 4] })] },
  { id: 'm-lean', name: 'Wall lean', tags: ['men', 'standing'], figs: [M(48, 81, { t: 172, h: 8, la: [-16, 30, 1, .85], ra: [14, -96, 1, .85], ll: [-1, 0], rl: [-12, -24], legFront: 'r' })] },
  { id: 'm-collar', name: 'Fix the cuff', tags: ['men', 'standing'], figs: [M(50, 81, { h: -16, la: [-10, 70, 1, .9], ra: [16, -70, 1, .9], ll: [-6, -2], rl: [8, 3] })] },
  { id: 'm-step', name: 'Step forward', tags: ['men', 'standing'], figs: [M(50, 80, { h: -4, la: [-20, -10], ra: [18, 26], ll: [-16, -6], rl: [10, 34] })] },
  { id: 'm-power', name: 'Hands on hips', tags: ['men', 'standing'], figs: [M(50, 80, { la: [-44, 40], ra: [44, -40], ll: [-12, -6], rl: [12, 6] })] },
  { id: 'm-sit', name: 'Laid-back sit', tags: ['men', 'sitting', 'scene'], seat: [20, 80, 97], figs: [sitM(50, 94, { h: 6, la: [-30, -6], ra: [14, -40], ll: [-40, -4, .5], rl: [70, 0, .85, 1] })] },
  { id: 'm-elbows', name: 'Elbows on knees', tags: ['men', 'sitting'], seat: [24, 76, 99], figs: [sitM(50, 97, { h: -10, la: [-8, 50, .8, .9], ra: [8, -50, .8, .9] })] },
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
  // ===== on: real furniture. frame: 1 = the picture edge cuts the figure on purpose, so it fills the viewfinder
  { id: 'w4-sofacheek', name: 'Sofa, cheek on the hand', tags: ['women', 'sofa', 'sitting', 'style'], on: ['sofa', 6, 94, 106], figs: [{ g: 'f', x: 42, y: 103, s: 1.08, yaw: 22, bend: 8, lean: 4, head: [-18, 4, 10], al: [34, -40, 40, 10], ar: [44, 40, 152, -96], ll: [80, 10, 16, 40], lr: [84, 24, 28, 50] }] },
  { id: 'w4-sofalean', name: 'Recline on the armrest', tags: ['women', 'sofa', 'sitting', 'side', 'style'], on: ['sofa', 4, 96, 106], figs: [{ g: 'f', x: 34, y: 103, s: 1.05, yaw: 48, bend: -16, lean: -10, head: [30, -4, 0], al: [66, -100, 78, -70], ar: [34, 20, 50, -20], ll: [80, 14, 50, 30], lr: [76, 4, 62, 20] }] },
  { id: 'w4-sofaankle', name: 'Ankle on the knee, hand in the hair', tags: ['women', 'sofa', 'sitting', 'style'], on: ['sofa', 6, 94, 104], figs: [{ g: 'f', x: 50, y: 101, s: 1.04, yaw: -8, bend: -6, head: [10, -4, -6], al: [36, -40, 70, 20], ar: [116, 74, 136, -124], ll: [72, -24, 20, -30], lr: [84, 36, 84, -84] }] },
  { id: 'w4-sofacurl', name: 'Curl up on the sofa', tags: ['women', 'sofa', 'sitting', 'side'], on: ['sofa', 6, 94, 106], figs: [{ g: 'f', x: 34, y: 103, s: 1.08, yaw: 68, bend: -4, head: [-46, 4, 8], al: [58, -6, 74, 20], ar: [56, 10, 78, -20], ll: [126, -6, 34, 0], lr: [118, 6, 26, 0] }] },
  { id: 'w4-sofalie', name: 'Lie along the sofa, head on hand', tags: ['women', 'sofa', 'lying', 'style'], on: ['sofa', 0, 100, 108], figs: [{ g: 'f', x: 50, y: 103, s: 1.02, yaw: 4, lean: -62, head: [6, 0, 46], al: [74, -88, 152, 64], ar: [44, 60, 70, -20], ll: [86, 84, 84, 88], lr: [80, 74, 96, 96] }] },
  { id: 'w4-sofatummy', name: 'On your front, feet in the air', tags: ['women', 'sofa', 'lying', 'side', 'fun'], on: ['sofa', 0, 100, 108], figs: [{ g: 'f', x: 46, y: 104, s: 1, yaw: 84, bend: 66, head: [-20, -58, 0], al: [20, -10, 84, 10], ar: [26, 20, 92, -10], ll: [92, 180, 158, 180], lr: [90, 176, 132, 180] }] },
  { id: 'w4-sofaperch', name: 'Perch on the armrest', tags: ['women', 'sofa', 'sitting', 'side', 'style'], on: ['sofa', -40, 52, 106], figs: [{ g: 'f', x: 51, y: 91, s: 1.02, yaw: 38, bend: 2, head: [-30, 0, 4], al: [30, -150, 18, 180], ar: [30, 30, 62, -30], ll: [62, 0, 16, 10], lr: [46, 24, 24, 30] }] },
  { id: 'm4-sofawide', name: 'Arms along the backrest', tags: ['men', 'sofa', 'sitting', 'style'], on: ['sofa', 2, 98, 105], figs: [{ g: 'm', x: 50, y: 102, s: 1.02, yaw: 4, bend: -10, head: [16, 0, -4], al: [66, -106, 84, -96], ar: [66, 106, 84, 98], ll: [80, -34, 10, -20], lr: [80, 34, 10, 20] }] },
  { id: 'm4-sofaankle', name: 'Ankle on the knee, arm over the back', tags: ['men', 'sofa', 'sitting', 'style'], on: ['sofa', 6, 94, 105], figs: [{ g: 'm', x: 44, y: 102, s: 1.02, yaw: 12, bend: -8, head: [34, 4, 0], al: [40, -30, 72, 30], ar: [82, 108, 88, 96], ll: [80, -8, 8, 0], lr: [86, 46, 86, -70] }] },
  { id: 'm4-sofaforward', name: 'Edge of the sofa, hands clasped', tags: ['men', 'sofa', 'sitting'], on: ['sofa', 6, 94, 105], figs: [{ g: 'm', x: 50, y: 102, s: 1.05, yaw: -14, bend: 34, head: [20, -16, 6], al: [36, -10, 60, 56], ar: [38, 16, 62, -50], ll: [78, -24, 6, 0], lr: [78, 24, 6, 0] }] },
  { id: 'm4-sofalie', name: 'Stretch out, knee up', tags: ['men', 'sofa', 'lying', 'side'], on: ['sofa', 0, 100, 108], figs: [{ g: 'm', x: 52, y: 104, s: .96, yaw: 82, bend: -64, head: [-40, 26, 0], al: [70, 20, 100, 40], ar: [122, 180, 62, 6], ll: [92, -4, 90, 0], lr: [128, 4, 40, 0] }] },
  { id: 'c4-sofalap', name: 'Legs over the lap', tags: ['couples', 'sofa', 'sitting', 'style'], on: ['sofa', 0, 100, 106], figs: [
    { g: 'm', x: 30, y: 103, s: 1, yaw: 10, bend: -6, head: [46, 4, 6], al: [70, -108, 84, -96], ar: [40, 20, 76, 10], ll: [80, -16, 6, 0], lr: [80, 14, 6, 0] },
    { g: 'f', x: 68, y: 103, s: 1, yaw: -60, bend: -10, head: [-16, 0, 8], al: [44, 0, 84, 20], ar: [58, 130, 60, 150], ll: [92, -14, 60, 0], lr: [96, -6, 74, 0] }] },
  { id: 'c4-sofacuddle', name: 'Feet up, head on the shoulder', tags: ['couples', 'sofa', 'sitting'], on: ['sofa', 2, 98, 106], figs: [
    { g: 'm', x: 40, y: 103, s: 1.02, yaw: 6, bend: -6, head: [14, 4, 10], al: [30, -40, 60, 40], ar: [66, 104, 40, 70], ll: [80, -20, 6, 0], lr: [80, 12, 6, 0] },
    { g: 'f', x: 60, y: 103, s: 1, yaw: -30, bend: 4, lean: -10, head: [0, 4, -20], al: [40, -10, 70, 20], ar: [44, 30, 76, -40], ll: [100, 20, 60, 60], lr: [108, 40, 54, 80] }] },
  { id: 'm4-chairturned', name: 'Chair turned around', tags: ['men', 'chair', 'sitting', 'style'], on: ['chair', 36, 64, 104, 'f'], figs: [{ g: 'm', x: 50, y: 101, s: 1.06, yaw: 6, bend: 12, head: [-14, 6, 8], al: [62, -20, 86, 66], ar: [62, 22, 84, -66], ll: [74, -48, 4, -20], lr: [74, 48, 4, 20] }] },
  { id: 'm4-chairslide', name: 'Slouch, foot to the camera', tags: ['men', 'chair', 'sitting', 'style'], on: ['chair', 36, 66, 102, 'b'], figs: [{ g: 'm', x: 50, y: 100, s: 1.06, yaw: -12, bend: -20, head: [16, -14, 4], al: [32, -60, 50, 30], ar: [40, 50, 78, -40], ll: [66, -4, 40, 6], lr: [86, 40, 88, -76] }] },
  { id: 'm4-chairfist', name: 'Head on the fist', tags: ['men', 'chair', 'sitting', 'side', 'style'], on: ['chair', 28, 56, 103, 'l'], figs: [{ g: 'm', x: 42, y: 100, s: 1.05, yaw: 52, bend: -4, lean: 6, head: [-16, 10, 12], al: [30, -10, 66, 10], ar: [54, 26, 152, -84], ll: [82, -12, 14, 0], lr: [80, 16, 26, 10] }] },
  { id: 'w4-chairside', name: 'Side saddle, arm over the back', tags: ['women', 'chair', 'sitting', 'side', 'style'], on: ['chair', 34, 62, 103, 'l'], figs: [{ g: 'f', x: 48, y: 100, s: 1.06, yaw: 62, bend: 2, head: [-52, 0, 6], al: [64, -170, 40, 180], ar: [34, 10, 70, -10], ll: [80, -4, 14, 0], lr: [88, 8, 34, 10] }] },
  { id: 'w4-chairknee', name: 'One foot on the seat', tags: ['women', 'chair', 'sitting', 'style'], on: ['chair', 36, 66, 103, 'b'], figs: [{ g: 'f', x: 50, y: 100, s: 1.06, yaw: -20, bend: 6, head: [24, 2, 8], al: [54, -14, 70, 40], ar: [56, 6, 80, -30], ll: [80, -20, 6, 0], lr: [138, 18, 24, 20] }] },
  { id: 'w4-chairturned', name: 'Turned around, chin on the arms', tags: ['women', 'chair', 'sitting', 'style'], on: ['chair', 37, 63, 104, 'f'], figs: [{ g: 'f', x: 50, y: 101, s: 1.08, yaw: -8, bend: 20, head: [14, -4, 12], al: [58, -16, 90, 72], ar: [58, 18, 88, -72], ll: [76, -42, 4, -20], lr: [76, 42, 4, 20] }] },
  { id: 'w4-stool', name: 'Bar stool, one leg long', tags: ['women', 'chair', 'sitting', 'style'], on: ['stool', 38, 60, 88], figs: [{ g: 'f', x: 49, y: 84.5, s: 1, yaw: -26, bend: 2, head: [30, -4, 6], al: [24, -30, 12, 20], ar: [22, 150, 10, 160], ll: [70, -8, 24, 180], lr: [44, 14, 30, 10] }] },
  { id: 'm4-stool', name: 'Bar stool, heel on the ring', tags: ['men', 'chair', 'sitting', 'style'], on: ['stool', 38, 62, 88], figs: [{ g: 'm', x: 50, y: 84.5, s: .98, yaw: 24, bend: 10, head: [-18, 4, 0], al: [30, -16, 66, 50], ar: [32, 20, 64, -46], ll: [72, -10, 26, 180], lr: [40, 20, 12, 0] }] },
  { id: 'c4-stool', name: 'On the stool, wrapped up', tags: ['couples', 'chair', 'sitting', 'style'], on: ['stool', 34, 56, 88], figs: [
    { g: 'm', x: 58, y: 81, s: 1, yaw: -34, bend: 8, head: [-16, 10, -10], al: [48, 0, 80, 30], ar: [44, 10, 84, -40], ll: [6, -20, 4, 0], lr: [12, 60, 8, 180] },
    { g: 'f', x: 44, y: 84.5, s: .98, yaw: 14, bend: -4, head: [30, -8, 14], al: [22, -40, 50, 40], ar: [40, 40, 96, -10], ll: [70, -10, 22, 180], lr: [60, 14, 20, 10] }] },
  { id: 'w4-lowwall', name: 'Leg stretched along the wall', tags: ['women', 'lowwall', 'sitting', 'side', 'style'], on: ['brick', -4, 104, 104], figs: [{ g: 'f', x: 34, y: 101, s: 1.04, yaw: 74, bend: -16, head: [-34, -8, 0], al: [42, 184, 22, 180], ar: [40, 176, 20, 170], ll: [90, -4, 86, 0], lr: [126, 4, 34, 0] }] },
  { id: 'm4-lowwall', name: 'One foot up on the wall', tags: ['men', 'lowwall', 'sitting', 'style'], on: ['brick', -4, 104, 100], figs: [{ g: 'm', x: 46, y: 97, s: 1.02, yaw: 14, bend: 4, head: [30, 0, 0], al: [28, -110, 14, 180], ar: [66, 40, 74, 10], ll: [78, -14, 8, 0], lr: [126, 42, 22, -140] }] },
  { id: 'w4-wallswing', name: 'Ankles crossed, face to the sky', tags: ['women', 'lowwall', 'sitting', 'style'], on: ['brick', -4, 104, 98], figs: [{ g: 'f', x: 50, y: 95, s: 1.04, yaw: -10, bend: -12, head: [8, -22, 6], al: [26, -130, 10, 180], ar: [26, 130, 10, 180], ll: [74, -4, 12, 40], lr: [72, 8, 16, -40] }] },
  { id: 'm4-wallsideways', name: 'Sideways on the wall, look back', tags: ['men', 'lowwall', 'sitting', 'side', 'style'], on: ['brick', -4, 104, 102], figs: [{ g: 'm', x: 40, y: 99, s: 1.02, yaw: 82, bend: 12, head: [-60, 0, 0], al: [36, 0, 66, 20], ar: [40, 10, 70, -20], ll: [84, 0, 10, 0], lr: [78, 6, 20, 0] }] },
  { id: 'c4-lowwall', name: 'On the wall, arms around the neck', tags: ['couples', 'lowwall', 'sitting', 'style'], on: ['brick', 36, 110, 92], figs: [
    { g: 'm', x: 36, y: 81, s: 1, yaw: 80, bend: 4, head: [0, -8, 0], al: [46, 6, 76, 10], ar: [44, -4, 80, -8], ll: [6, 180, 4, 180], lr: [10, 0, 4, 0] },
    { g: 'f', x: 62, y: 88.5, s: 1, yaw: -80, bend: 8, head: [0, 10, 0], al: [84, 4, 92, 20], ar: [88, -4, 90, -20], ll: [82, 0, 8, 0], lr: [80, 6, 20, 180] }] },
  { id: 'c4-wallapart', name: 'Same wall, opposite ways', tags: ['couples', 'lowwall', 'sitting', 'side', 'style'], on: ['brick', -4, 104, 103], figs: [
    { g: 'm', x: 42, y: 100, s: .96, yaw: -84, bend: -4, head: [-4, -4, 0], al: [36, 0, 62, 0], ar: [40, 10, 66, 0], ll: [84, 0, 12, 0], lr: [122, 0, 36, 0] },
    { g: 'f', x: 58, y: 100, s: .96, yaw: 84, bend: -4, head: [8, -6, 0], al: [40, 0, 66, 10], ar: [36, 0, 60, 0], ll: [120, 0, 38, 0], lr: [86, 0, 14, 0] }] },
  { id: 'w4-sill', name: 'Window seat, look outside', tags: ['women', 'window', 'sitting', 'side', 'style'], on: ['sill', 14, 86, 104], figs: [{ g: 'f', x: 32, y: 101, s: 1.04, yaw: 80, bend: -8, head: [40, 0, 0], al: [52, -6, 70, 10], ar: [50, 8, 72, -8], ll: [124, -4, 36, 0], lr: [112, 6, 44, 0] }] },
  { id: 'm4-sill', name: 'In the window, one leg down', tags: ['men', 'window', 'sitting', 'side', 'style'], on: ['sill', 14, 86, 102], figs: [{ g: 'm', x: 34, y: 99, s: 1, yaw: 66, bend: -8, head: [20, 4, 0], al: [28, -30, 50, 20], ar: [60, 8, 80, 0], ll: [70, -40, 8, 0], lr: [122, 8, 36, 0] }] },
  { id: 'w4-windowstand', name: 'At the window, hand on the frame', tags: ['women', 'window', 'standing', 'side', 'style'], on: ['sill', 34, 98, 88], figs: [{ g: 'f', x: 32, y: 82, yaw: 70, bend: 2, head: [6, -4, 0], al: [20, -20, 60, 40], ar: [104, 6, 140, 0], ll: [6, 180, 4, 180], lr: [16, 0, 30, 180] }] },
  { id: 'w4-bededge', name: 'Edge of the bed, lean back', tags: ['women', 'bed', 'sitting', 'style'], on: ['bed', -6, 106, 108, 'l'], figs: [{ g: 'f', x: 54, y: 105, s: 1.08, yaw: 26, bend: -22, head: [-20, -10, 6], al: [34, -160, 16, 180], ar: [34, 160, 16, 180], ll: [80, -4, 12, 10], lr: [84, 14, 34, 20] }] },
  { id: 'm4-bedforward', name: 'Edge of the bed, elbows on knees', tags: ['men', 'bed', 'sitting', 'side'], on: ['bed', -6, 106, 108, 'l'], figs: [{ g: 'm', x: 52, y: 105, s: 1.05, yaw: 46, bend: 30, head: [-26, -6, 0], al: [30, 0, 70, 20], ar: [32, 10, 72, -20], ll: [80, -10, 10, 0], lr: [78, 14, 4, 0] }] },
  { id: 'w4-bedback', name: 'Lie back, arm over the head', tags: ['women', 'bed', 'lying', 'style'], on: ['bed', -6, 106, 112, 'l'], figs: [{ g: 'f', x: 54, y: 107, s: 1, yaw: 74, bend: -78, head: [-56, 10, 0], al: [96, 150, 100, 60], ar: [118, 178, 70, 10], ll: [126, -6, 42, 0], lr: [96, 6, 84, 0] }] },
  { id: 'c4-bedtalk', name: 'Sunday morning, side by side', tags: ['couples', 'bed', 'sitting', 'fun'], on: ['bed', -6, 106, 110, 'l'], figs: [
    { g: 'm', x: 36, y: 106, s: 1, yaw: 40, bend: -14, head: [20, 6, 0], al: [30, -170, 20, 180], ar: [50, 20, 80, -20], ll: [90, -6, 80, 0], lr: [118, 10, 40, 0] },
    { g: 'f', x: 64, y: 106, s: 1, yaw: -36, bend: 6, head: [-26, -6, 10], al: [46, -10, 70, 30], ar: [50, 14, 76, -30], ll: [106, -40, 84, 80], lr: [106, 40, 84, -80] }] },
  { id: 'w4-floorlean', name: 'Side sit, lean on one arm', tags: ['women', 'floor', 'sitting', 'style'], figs: [{ g: 'f', x: 46, y: 122, s: 1.12, yaw: 16, lean: -14, bend: -4, head: [14, 0, 14], al: [36, -96, 20, -100], ar: [30, 60, 70, -20], ll: [86, 40, 88, 120], lr: [98, 54, 70, 150] }] },
  { id: 'm4-floorwall', name: 'Against the wall, arm on the knee', tags: ['men', 'floor', 'sitting', 'side', 'style'], wall: 22, figs: [{ g: 'm', x: 31, y: 122, s: 1.12, yaw: 76, bend: -4, head: [-42, 0, 0], al: [32, -10, 50, 10], ar: [70, 6, 60, 0], ll: [88, -6, 88, 0], lr: [130, 6, 30, 0] }] },
  { id: 'w4-floorwall', name: 'Against the wall, one long leg', tags: ['women', 'floor', 'sitting', 'side', 'style'], wall: 22, figs: [{ g: 'f', x: 32, y: 122, s: 1.12, yaw: 72, bend: -6, head: [-6, -18, 0], al: [54, -6, 70, 20], ar: [30, 14, 24, 0], ll: [130, -8, 32, 0], lr: [90, 4, 88, 0] }] },
  { id: 'm4-floorcross', name: 'Cross-legged, lean in', tags: ['men', 'floor', 'sitting'], figs: [{ g: 'm', x: 50, y: 121, s: 1.12, yaw: -8, bend: 14, head: [12, 0, 6], al: [34, -20, 54, 30], ar: [36, 20, 58, -30], ll: [92, -56, 78, 70], lr: [92, 56, 76, -70] }] },
  { id: 'm4-liegrass', name: 'On your back, hands behind the head', tags: ['men', 'floor', 'lying', 'side', 'view'], figs: [{ g: 'm', x: 58, y: 123, s: 1, yaw: 86, bend: -80, head: [-10, 10, 0], al: [116, 176, 74, 6], ar: [120, 184, 70, -6], ll: [126, -4, 34, 0], lr: [118, 4, 88, 0] }] },
  { id: 'w4-liefront', name: 'On your front, chin on the hands', tags: ['women', 'floor', 'lying', 'side', 'fun'], figs: [{ g: 'f', x: 44, y: 123, s: 1.04, yaw: 68, bend: 60, head: [-34, -50, 0], al: [16, 0, 126, 40], ar: [20, 10, 128, -40], ll: [92, 178, 150, 180], lr: [90, 172, 118, 184] }] },
  { id: 'c4-laphead', name: 'Head on the lap', tags: ['couples', 'floor', 'lying', 'style'], figs: [
    { g: 'm', x: 36, y: 123, s: .94, yaw: -84, bend: -78, head: [30, 10, 0], al: [70, 0, 96, 60], ar: [60, 20, 90, 10], ll: [126, 0, 40, 0], lr: [100, 0, 74, 0] },
    { g: 'f', x: 76, y: 122, s: 1, yaw: -70, bend: 6, head: [0, 26, 0], al: [40, 0, 66, 20], ar: [44, 10, 70, -10], ll: [92, -10, 86, 30], lr: [92, 10, 88, -30] }] },
  { id: 'w4-carhood', name: 'Lean on the hood', tags: ['women', 'car', 'standing', 'style'], on: ['car', 20, 100, 90], figs: [{ g: 'f', x: 44, y: 85, s: 1, yaw: -22, bend: -10, head: [20, -6, 6], al: [30, -150, 16, 180], ar: [30, 150, 16, 180], ll: [22, -6, 14, 10], lr: [28, 2, 20, -20] }] },
  { id: 'm4-carsit', name: 'On the hood, foot on the bumper', tags: ['men', 'car', 'sitting', 'style'], on: ['car', 24, 104, 88], figs: [{ g: 'm', x: 50, y: 85, s: 1, yaw: -34, bend: 14, head: [24, 0, 0], al: [36, -6, 64, 40], ar: [40, 10, 62, -40], ll: [84, -8, 14, 180], lr: [50, 20, 18, 0] }] },
  { id: 'c4-car', name: 'Against the car, close', tags: ['couples', 'car', 'standing', 'style'], on: ['car', 24, 104, 88], figs: [
    { g: 'm', x: 56, y: 83, s: 1, yaw: -30, bend: -8, head: [-10, 8, -4], al: [36, -10, 80, 40], ar: [32, 140, 20, 170], ll: [18, -10, 10, 0], lr: [24, 14, 14, 0] },
    { g: 'f', x: 41, y: 83, s: 1, yaw: 50, bend: 4, head: [16, -8, 8], al: [30, 0, 80, 20], ar: [48, 6, 92, -20], ll: [6, 180, 4, 180], lr: [14, 0, 34, 180] }] },
  // half in the picture: the edge does the cropping
  { id: 'w5-facehands', name: 'Hands around the face', tags: ['women', 'half', 'style'], frame: 1, figs: [{ g: 'f', x: 50, y: 142, s: 2.9, yaw: 4, head: [-4, 0, 6], al: [36, -12, 158, 62], ar: [34, 14, 157, -64], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'w5-over', name: 'Over the shoulder, close', tags: ['women', 'half', 'back', 'style'], frame: 1, figs: [{ g: 'f', x: 46, y: 136, s: 2.5, yaw: 150, head: [-84, 2, -6], al: [14, -80, 20, 0], ar: [50, 20, 130, -40], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'w5-profileneck', name: 'Profile, hand on the neck', tags: ['women', 'half', 'side', 'style'], frame: 1, figs: [{ g: 'f', x: 44, y: 140, s: 2.7, yaw: 76, bend: -4, head: [6, -16, 0], al: [20, 0, 30, 0], ar: [58, 4, 132, 180], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'w5-edge', name: 'Step in from the side', tags: ['women', 'half', 'style'], frame: 1, figs: [{ g: 'f', x: 96, y: 130, s: 2.3, yaw: -18, lean: -10, head: [-6, 0, -8], al: [40, -40, 120, 40], ar: [14, 80, 20, 0], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'w5-nohead', name: 'Outfit shot, cut above the chin', tags: ['women', 'half', 'standing', 'style'], frame: 1, figs: [{ g: 'f', x: 50, y: 62, s: 1.95, yaw: 14, hip: 5, sh: -3, head: [0, 0, 0], al: [36, -96, 64, 70], ar: [14, 80, 26, -20], ll: [5, -30, 3, 180], lr: [16, 10, 8, -20] }] },
  { id: 'w5-legs', name: 'Only the legs, crossed', tags: ['women', 'half', 'sitting', 'lowwall', 'style'], frame: 1, on: ['brick', -10, 110, 48], figs: [{ g: 'f', x: 40, y: 42, s: 1.9, yaw: 34, bend: -6, al: [20, -140, 10, 180], ar: [22, 30, 50, -10], ll: [82, 0, 14, 10], lr: [88, 14, 30, 20] }] },
  { id: 'm5-collar', name: 'Fix the collar, look down', tags: ['men', 'half', 'style'], frame: 1, figs: [{ g: 'm', x: 50, y: 134, s: 2.3, yaw: 16, head: [-10, 22, -4], al: [34, -30, 132, 58], ar: [34, 26, 128, -58], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'm5-cover', name: 'Hand over the face', tags: ['men', 'half', 'style'], frame: 1, figs: [{ g: 'm', x: 52, y: 146, s: 2.8, yaw: -6, head: [6, 10, -6], al: [60, 24, 158, 84], ar: [12, 80, 14, 0], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'm5-headback', name: 'Head back, eyes to the light', tags: ['men', 'half', 'side', 'style'], frame: 1, figs: [{ g: 'm', x: 44, y: 140, s: 2.5, yaw: 72, bend: -6, head: [4, -34, 0], al: [14, 0, 18, 0], ar: [16, 20, 24, 0], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'm5-edge', name: 'Lean in, half out of the frame', tags: ['men', 'half', 'style'], frame: 1, figs: [{ g: 'm', x: 2, y: 132, s: 2.2, yaw: 24, lean: 8, head: [10, 0, 6], al: [14, -80, 16, 0], ar: [60, 60, 156, -20], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'm5-jacket', name: 'Hands on the lapels, no face', tags: ['men', 'half', 'standing', 'style'], frame: 1, figs: [{ g: 'm', x: 50, y: 66, s: 1.9, yaw: -10, head: [0, 0, 0], al: [30, -70, 116, 62], ar: [30, 70, 112, -62], ll: [8, -40, 4, 0], lr: [10, 40, 5, 0] }] },
  { id: 'c5-foreheads', name: 'Forehead to forehead', tags: ['couples', 'half', 'side', 'style'], frame: 1, figs: [
    { g: 'm', x: 29, y: 140, s: 2.2, yaw: 84, bend: 4, head: [0, 14, 0], al: [30, 0, 60, 10], ar: [50, 0, 120, 0], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] },
    { g: 'f', x: 72, y: 144, s: 2.2, yaw: -84, bend: 4, head: [0, -6, 0], al: [66, 0, 134, 0], ar: [40, 0, 70, 0], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'c5-wrapped', name: 'Wrapped from behind, close', tags: ['couples', 'half', 'style'], frame: 1, figs: [
    { g: 'm', x: 58, y: 136, s: 2.25, z: -16, yaw: -8, head: [-14, 14, -14], al: [40, -60, 74, 60], ar: [40, 60, 76, -64], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] },
    { g: 'f', x: 46, y: 142, s: 2.2, z: 6, yaw: 8, head: [16, -10, 10], al: [26, -30, 96, 50], ar: [26, 30, 100, -40], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'c5-hands', name: 'Just the hands and the walk', tags: ['couples', 'half', 'back', 'style'], frame: 1, figs: [
    { g: 'm', x: 20, y: 48, s: 1.8, yaw: 176, al: [16, -90, 14, -80], ar: [18, 180, 10, 180], ll: [18, 0, 6, 0], lr: [14, 180, 34, 180] },
    { g: 'f', x: 80, y: 48, s: 1.8, yaw: 184, al: [16, 0, 30, 0], ar: [18, 90, 16, 80], ll: [14, 180, 34, 180], lr: [18, 0, 6, 0] }] },
  { id: 'm4-crouch', name: 'Low squat, look up', tags: ['men', 'floor', 'sitting', 'style'], figs: [{ g: 'm', x: 50, y: 110, s: 1.1, yaw: 30, bend: 18, head: [-22, -10, 0], al: [48, -8, 74, 40], ar: [50, 12, 66, -36], ll: [96, -18, 12, 186], lr: [108, 22, 26, 176] }] },
  { id: 'c4-piggy', name: 'Piggyback, mid-laugh', tags: ['couples', 'standing', 'fun'], figs: [
    { g: 'f', x: 47, y: 68, z: -13, s: .96, yaw: 16, bend: 22, head: [14, -14, 14], al: [66, 6, 60, 60], ar: [66, -6, 58, -50], ll: [74, -34, 34, 0], lr: [74, 34, 34, 0] },
    { g: 'm', x: 50, y: 82, yaw: 16, bend: 14, head: [-10, -8, -6], al: [36, -60, 72, 10], ar: [36, 60, 72, -10], ll: [18, 0, 6, 0], lr: [14, 180, 34, 180] }] },
  // ===== mirrors, things in the hand (hold: [thing, figure, 'r' | 'l' = their right or left hand, behind?]), wheels, movement and water
  { id: 'w6-mirrorhip', name: 'Mirror, hand on the hip', tags: ['women', 'mirror', 'standing', 'style'], on: ['mirror', 14, 86, 4], hold: [['phone', 0, 'r']], figs: [{ g: 'f', x: 50, y: 82, s: .96, yaw: 6, hip: 5, sh: -3, head: [-4, 6, -4], al: [60, 30, 160, 50], ar: [38, 98, 66, -72], ll: [5, -40, 3, 180], lr: [16, 40, 12, 160] }] },
  { id: 'w6-mirrorbag', name: 'Mirror, bag on the arm', tags: ['women', 'mirror', 'hold', 'standing', 'style'], on: ['mirror', 14, 86, 4], hold: [['phone', 0, 'l'], ['bag', 0, 'r']], figs: [{ g: 'f', x: 50, y: 82, s: .96, yaw: -14, hip: -4, head: [10, 6, 4], al: [16, -86, 12, -60], ar: [60, -30, 160, -50], ll: [16, -30, 10, 180], lr: [6, 30, 3, 180] }] },
  { id: 'w6-mirrorfloor', name: 'Floor in front of the mirror', tags: ['women', 'mirror', 'sitting', 'floor', 'style'], on: ['mirror', 10, 90, 4], hold: [['phone', 0, 'r']], figs: [{ g: 'f', x: 52, y: 119, s: 1.08, yaw: -22, bend: 6, head: [16, 6, 8], al: [62, 24, 152, 46], ar: [50, 20, 70, -40], ll: [94, -30, 80, 100], lr: [130, 12, 26, 0] }] },
  { id: 'w6-mirrorback', name: 'Back to the mirror, look over', tags: ['women', 'mirror', 'standing', 'back', 'style'], on: ['mirror', 14, 86, 4], hold: [['phone', 0, 'l']], figs: [{ g: 'f', x: 48, y: 82, s: .96, yaw: 146, hip: 4, head: [-88, 4, 0], al: [14, -80, 18, 0], ar: [58, 140, 140, 150], ll: [5, -40, 3, 180], lr: [14, 30, 26, 180] }] },
  { id: 'm6-mirror', name: 'Mirror, phone low, hand in pocket', tags: ['men', 'mirror', 'standing', 'style'], on: ['mirror', 12, 88, 2], hold: [['phone', 0, 'r']], figs: [{ g: 'm', x: 50, y: 82, s: .96, yaw: 10, head: [-8, 16, -4], al: [34, 14, 118, 44], ar: [22, 96, 38, -50], ll: [9, -80, 4, -70], lr: [11, 70, 6, 60] }] },
  { id: 'c6-mirror', name: 'Mirror together, arms around', tags: ['couples', 'mirror', 'style'], on: ['mirror', 8, 92, 2], hold: [['phone', 1, 'r']], figs: [
    { g: 'm', x: 57, y: 81, s: .96, z: -10, yaw: -8, head: [-12, 14, -14], al: [30, -70, 74, 60], ar: [34, 60, 78, -66], ll: [8, -60, 4, 0], lr: [9, 60, 4, 0] },
    { g: 'f', x: 46, y: 83, s: .96, z: 4, yaw: 8, head: [2, 6, 8], al: [60, 30, 160, 50], ar: [24, 40, 84, -50], ll: [5, -40, 3, 180], lr: [14, 30, 22, 180] }] },
  { id: 'w6-coffeewalk', name: 'Coffee in hand, mid-step', tags: ['women', 'hold', 'standing', 'style'], hold: [['cup', 0, 'l']], figs: [{ g: 'f', x: 50, y: 82, yaw: 18, head: [34, 0, 4], al: [20, 180, 14, 180], ar: [28, 20, 112, -20], ll: [18, 0, 6, 0], lr: [12, 180, 32, 180] }] },
  { id: 'w6-coffeebag', name: 'Coffee, bag, cap down', tags: ['women', 'hold', 'standing', 'style'], hold: [['cup', 0, 'l'], ['bag', 0, 'r']], figs: [{ g: 'f', x: 50, y: 82, yaw: -8, hip: 3, head: [4, 24, 0], al: [14, -80, 14, -40], ar: [30, 30, 126, -44], ll: [5, -40, 3, 180], lr: [12, 30, 14, 170] }] },
  { id: 'm6-coffeelean', name: 'Coffee, back to the wall', tags: ['men', 'hold', 'standing', 'side', 'style'], wall: 24, hold: [['cup', 0, 'l']], figs: [{ g: 'm', x: 36, y: 82, yaw: 74, bend: -5, head: [-46, 4, 0], al: [18, 20, 32, 0], ar: [32, 6, 104, 0], ll: [10, 0, 2, 0], lr: [44, 0, 48, 180] }] },
  { id: 'm6-jacket', name: 'Jacket over the shoulder', tags: ['men', 'hold', 'standing', 'side', 'style'], hold: [['jacket', 0, 'r', 1]], figs: [{ g: 'm', x: 50, y: 81, yaw: 34, head: [28, -4, 0], al: [44, -20, 156, 150], ar: [22, 92, 40, -40], ll: [18, 0, 6, 0], lr: [10, 180, 26, 180] }] },
  { id: 'w6-jacketback', name: 'Jacket on one finger, walk off', tags: ['women', 'hold', 'standing', 'back', 'style'], hold: [['jacket', 0, 'l']], figs: [{ g: 'f', x: 50, y: 82, yaw: 168, head: [-66, 0, 0], al: [16, 0, 24, 0], ar: [48, 30, 158, 170], ll: [18, 0, 6, 0], lr: [14, 180, 36, 180] }] },
  { id: 'w6-flowers', name: 'Bouquet up to the face', tags: ['women', 'hold', 'standing', 'style'], hold: [['flowers', 0, 'l']], figs: [{ g: 'f', x: 50, y: 82, yaw: -16, head: [12, 8, 8], al: [40, 8, 104, 40], ar: [42, 8, 118, -44], ll: [5, -40, 3, 180], lr: [10, 30, 12, 170] }] },
  { id: 'c6-flowers', name: 'Flowers behind the back', tags: ['couples', 'hold', 'standing', 'side', 'fun'], hold: [['flowers', 0, 'r']], figs: [
    { g: 'm', x: 36, y: 81, yaw: 70, head: [4, 6, 0], al: [24, 186, 42, 176], ar: [20, 20, 40, 0], ll: [6, 180, 4, 180], lr: [10, 0, 5, 0] },
    { g: 'f', x: 67, y: 82, yaw: -72, bend: 6, head: [-6, -8, 6], al: [30, 0, 70, 30], ar: [34, 10, 84, -30], ll: [6, 0, 4, 0], lr: [12, 0, 28, 180] }] },
  { id: 'w6-umbrella', name: 'Under the umbrella', tags: ['women', 'hold', 'standing', 'style'], hold: [['umbrella', 0, 'l']], figs: [{ g: 'f', x: 46, y: 84, s: .94, yaw: 14, hip: -3, head: [20, -8, 4], al: [16, -70, 40, 40], ar: [40, 40, 122, -30], ll: [14, -20, 10, 170], lr: [5, 30, 3, 180] }] },
  { id: 'm6-book', name: 'Read on the bench', tags: ['men', 'hold', 'bench', 'sitting', 'style'], on: ['bench', 6, 94, 105], hold: [['book', 0, 'l']], figs: [{ g: 'm', x: 46, y: 102, s: 1.02, yaw: 18, bend: 8, head: [-4, 24, 0], al: [34, 4, 78, 40], ar: [34, 14, 82, -30], ll: [80, -8, 8, 0], lr: [86, 40, 86, -70] }] },
  { id: 'w6-bikestand', name: 'Beside the bike', tags: ['women', 'bike', 'standing', 'style'], on: ['bike', 4, 104, 73], figs: [{ g: 'f', x: 56, y: 82, yaw: 36, hip: 3, head: [-20, -4, 4], al: [30, 150, 22, 160], ar: [52, 30, 70, 10], ll: [6, 180, 5, 180], lr: [14, 10, 20, 180] }] },
  { id: 'm6-bikesit', name: 'On the bike, foot down', tags: ['men', 'bike', 'sitting', 'side', 'style'], on: ['bike', 0, 100, 73], figs: [{ g: 'm', x: 36, y: 74, yaw: 76, bend: 22, head: [-50, 0, 0], al: [62, 4, 70, 0], ar: [60, -4, 72, 0], ll: [16, 10, 6, 180], lr: [58, 0, 14, 180] }] },
  { id: 'c6-bike', name: 'Ride on the back', tags: ['couples', 'bike', 'sitting', 'side', 'fun'], on: ['bike', 2, 102, 73], figs: [
    { g: 'f', x: 20, y: 78, s: .94, yaw: 62, bend: 10, head: [-20, -4, 12], al: [58, 6, 80, 10], ar: [56, 16, 84, -10], ll: [66, 30, 12, 20], lr: [70, 44, 16, 30] },
    { g: 'm', x: 42, y: 73, s: .98, yaw: 78, bend: 18, head: [-14, -4, 0], al: [60, 4, 70, 0], ar: [58, -4, 74, 0], ll: [40, 6, 20, 180], lr: [62, 0, 20, 180] }] },
  { id: 'w6-scootside', name: 'Side saddle on the scooter', tags: ['women', 'bike', 'sitting', 'style'], on: ['scooter', 2, 102, 84], figs: [{ g: 'f', x: 40, y: 80, s: 1, yaw: 22, bend: -2, head: [-24, 0, 6], al: [26, -120, 14, 180], ar: [46, 70, 60, 60], ll: [70, -6, 12, 10], lr: [80, 14, 22, 0] }] },
  { id: 'w6-scootlean', name: 'Chin on the hand, over the handlebars', tags: ['women', 'bike', 'sitting', 'side', 'style'], on: ['scooter', 0, 100, 84], figs: [{ g: 'f', x: 38, y: 80, s: 1, yaw: 66, bend: 34, head: [-40, -20, 10], al: [54, 0, 88, 10], ar: [56, 6, 150, -40], ll: [40, 10, 10, 180], lr: [62, 4, 10, 0] }] },
  { id: 'm6-scoot', name: 'On the scooter, look back', tags: ['men', 'bike', 'sitting', 'side', 'style'], on: ['scooter', 0, 100, 84], figs: [{ g: 'm', x: 36, y: 80, s: 1, yaw: 98, bend: 6, head: [-84, 0, 0], al: [56, 4, 76, 0], ar: [58, -4, 74, 0], ll: [44, -4, 8, 180], lr: [64, 2, 12, 0] }] },
  { id: 'w6-leap', name: 'Big leap', tags: ['women', 'move', 'fun', 'side', 'style'], figs: [{ g: 'f', x: 50, y: 60, s: .94, yaw: 76, bend: -8, head: [-20, -14, 0], al: [104, 0, 112, 0], ar: [98, 180, 106, 180], ll: [84, 0, 82, 0], lr: [76, 180, 88, 180] }] },
  { id: 'w6-jumptuck', name: 'Jump, legs tucked', tags: ['women', 'move', 'fun', 'style'], figs: [{ g: 'f', x: 50, y: 66, s: 1, yaw: -18, bend: 14, head: [12, -8, 4], al: [58, -100, 84, -110], ar: [62, 100, 86, 110], ll: [96, -14, 40, 180], lr: [84, 16, 66, 180] }] },
  { id: 'm6-heelclick', name: 'Heel click', tags: ['men', 'move', 'fun', 'style'], figs: [{ g: 'm', x: 46, y: 70, s: 1, yaw: 6, lean: -16, head: [-6, -6, 10], al: [70, -96, 96, -90], ar: [110, 90, 130, 80], ll: [40, 70, 50, 86], lr: [56, 96, 34, 30] }] },
  { id: 'w6-backbend', name: 'Arch back, one arm up', tags: ['women', 'move', 'side', 'style'], figs: [{ g: 'f', x: 46, y: 84, s: 1, yaw: 80, bend: -34, head: [0, -40, 0], al: [150, 186, 160, 180], ar: [30, 170, 20, 180], ll: [6, 0, 20, 180], lr: [30, 0, 10, 0] }] },
  { id: 'm6-lowdance', name: 'Wide and low', tags: ['men', 'move', 'style'], figs: [{ g: 'm', x: 50, y: 98, s: 1.05, yaw: -10, bend: 18, lean: 6, head: [16, 10, -6], al: [44, -60, 96, 40], ar: [66, 96, 70, 90], ll: [62, -78, 6, 0], lr: [58, 80, 10, 90] }] },
  { id: 'c6-jump', name: 'Jump, hand in hand', tags: ['couples', 'move', 'fun', 'view'], figs: [
    { g: 'm', x: 32, y: 70, s: .9, yaw: 10, head: [10, -8, 0], al: [124, -90, 140, -80], ar: [108, 92, 120, 92], ll: [40, -60, 60, 180], lr: [30, 50, 70, 180] },
    { g: 'f', x: 69, y: 72, s: .9, yaw: -10, head: [-10, -10, 0], al: [104, -92, 116, -92], ar: [126, 90, 142, 80], ll: [30, -40, 74, 180], lr: [44, 60, 56, 180] }] },
  { id: 'w6-pooledge', name: 'Pool edge, lean back', tags: ['women', 'pool', 'sitting', 'side', 'style'], on: ['pool', 46, 0, 104], figs: [{ g: 'f', x: 40, y: 101, s: 1.05, yaw: 58, bend: -18, head: [-20, -14, 0], al: [36, 190, 20, 180], ar: [34, 170, 18, 180], ll: [78, -4, 14, 0], lr: [82, 10, 26, 0] }] },
  { id: 'w6-poolarms', name: 'In the water, arms on the edge', tags: ['women', 'pool', 'half', 'style'], frame: 1, on: ['poolin', 0, 100, 112], figs: [{ g: 'f', x: 50, y: 128, s: 1.75, yaw: 10, bend: 24, head: [-24, -6, 18], al: [54, -10, 88, 74], ar: [54, 14, 90, -72], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'w6-poolview', name: 'In the water, face the view', tags: ['women', 'pool', 'back', 'view', 'style'], on: ['poolview', 0, 100, 84], figs: [{ g: 'f', x: 50, y: 112, s: 1.2, yaw: 180, head: [16, 0, 0], al: [64, -84, 88, -80], ar: [64, 84, 88, 80], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'm6-pooledge', name: 'Pool edge, hands clasped', tags: ['men', 'pool', 'sitting', 'style'], on: ['pool', -4, 0, 100], figs: [{ g: 'm', x: 50, y: 97, s: 1.05, yaw: 14, bend: 22, head: [18, 0, 0], al: [34, -8, 62, 50], ar: [36, 14, 64, -48], ll: [80, -20, 8, 0], lr: [80, 20, 8, 0] }] },
  { id: 'w6-poollie', name: 'Lie along the edge, hand in the water', tags: ['women', 'pool', 'lying', 'style'], on: ['pool', -4, 0, 106], figs: [{ g: 'f', x: 48, y: 102, s: 1.02, yaw: 6, lean: -80, head: [6, -10, 40], al: [128, -86, 60, -20], ar: [40, 10, 6, 0], ll: [90, 86, 92, 88], lr: [104, 70, 60, 110] }] },
  { id: 'c6-pool', name: 'Feet in the water together', tags: ['couples', 'pool', 'sitting', 'style'], on: ['pool', -4, 0, 100], figs: [
    { g: 'm', x: 36, y: 97, s: 1, yaw: 16, bend: -8, head: [26, 0, 4], al: [30, -160, 16, 180], ar: [40, 100, 30, 90], ll: [80, -14, 10, 0], lr: [80, 14, 10, 0] },
    { g: 'f', x: 62, y: 97, s: 1, yaw: -14, bend: 2, lean: -5, head: [-20, -6, -10], al: [30, -20, 50, 20], ar: [30, 150, 16, 180], ll: [78, -10, 20, 0], lr: [82, 12, 12, 0] }] },
  { id: 'w7-reach', name: 'Crouch, hand to the camera', tags: ['women', 'floor', 'sitting', 'style'], figs: [{ g: 'f', x: 46, y: 100, s: 1.2, persp: 1.75, yaw: 8, bend: 14, head: [-6, -4, 8], al: [40, -40, 60, 40], ar: [80, -8, 88, -12], ll: [92, -38, 8, 186], lr: [92, 40, 10, 174] }] },
  { id: 'm7-sole', name: 'Low angle, shoe to the camera', tags: ['men', 'standing', 'fun', 'style'], figs: [{ g: 'm', x: 44, y: 74, s: .92, persp: 1.2, yaw: 8, bend: -12, head: [-4, 14, -4], al: [48, -86, 66, -70], ar: [54, 88, 60, 100], ll: [4, 180, 6, 180], lr: [66, 8, 74, 6] }] },
  { id: 'm7-point', name: 'Point into the lens', tags: ['men', 'half', 'fun', 'style'], frame: 1, figs: [{ g: 'm', x: 46, y: 140, s: 2.2, persp: 1.45, yaw: 0, head: [0, 8, 6], al: [14, -70, 20, 20], ar: [82, 0, 92, -6], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'w7-stop', name: 'Hand half over the lens', tags: ['women', 'half', 'fun', 'style'], frame: 1, figs: [{ g: 'f', x: 54, y: 142, s: 2.4, persp: 1.5, yaw: 6, head: [-10, 0, 8], al: [84, -2, 102, 4], ar: [14, 70, 20, 0], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'w7-stoolwide', name: 'Wide on the stool, hands between', tags: ['women', 'chair', 'sitting', 'style'], on: ['stool', 39, 61, 100], figs: [{ g: 'f', x: 50, y: 97, s: 1.08, yaw: 0, bend: 12, head: [-14, -4, 6], al: [24, -10, 34, 64], ar: [24, 10, 34, -64], ll: [76, -44, 6, -30], lr: [76, 44, 6, 30] }] },
  { id: 'm7-chairtilt', name: 'Tip the chair back, legs long', tags: ['men', 'chair', 'sitting', 'side', 'style'], on: ['chair', 26, 54, 102, 'l'], figs: [{ g: 'm', x: 40, y: 99, s: 1.04, yaw: 74, bend: -26, head: [-20, 20, 0], al: [30, 180, 18, 180], ar: [40, 10, 80, -20], ll: [72, 0, 60, 0], lr: [76, 8, 66, 6] }] },
  { id: 'm7-armsover', name: 'Hold the wrist over the head', tags: ['men', 'standing', 'style'], figs: [{ g: 'm', x: 50, y: 83, s: .96, yaw: 10, hip: 4, sh: -4, head: [14, 6, -6], al: [160, -84, 122, 86], ar: [160, 84, 128, -86], ll: [5, -40, 3, 180], lr: [14, 30, 14, 170] }] },
  { id: 'm7-walthink', name: 'Lean, ankles crossed, hand at the chin', tags: ['men', 'standing', 'side', 'style'], wall: 22, figs: [{ g: 'm', x: 32, y: 82, yaw: 40, lean: -7, head: [10, 10, 0], al: [28, -20, 86, 60], ar: [36, 10, 146, -50], ll: [12, 60, 8, 60], lr: [20, 30, 12, -60] }] },
  { id: 'w7-armframe', name: 'Arms around the head', tags: ['women', 'half', 'style'], frame: 1, figs: [{ g: 'f', x: 50, y: 142, s: 2.5, yaw: -6, head: [4, 2, -10], al: [140, -86, 130, 88], ar: [136, 84, 132, -86], ll: [4, 0, 2, 0], lr: [4, 0, 2, 0] }] },
  { id: 'c7-hair', name: 'Doing her hair', tags: ['couples', 'sitting', 'side', 'fun', 'style'], on: ['stool', 54, 74, 100], figs: [
    { g: 'm', x: 36, y: 81, yaw: 76, bend: 8, head: [0, 20, 0], al: [58, 6, 72, 10], ar: [54, -4, 78, -8], ll: [6, 180, 4, 180], lr: [12, 0, 6, 0] },
    { g: 'f', x: 64, y: 97, s: 1, yaw: 80, bend: 2, head: [-10, 4, 0], al: [30, 0, 60, 20], ar: [34, 10, 62, -10], ll: [80, 0, 8, 0], lr: [84, 6, 18, 0] }] },
  { id: 'c7-chest', name: 'Hand on his chest, lean in', tags: ['couples', 'standing', 'style'], figs: [
    { g: 'm', x: 40, y: 81, yaw: 16, head: [26, 10, 8], al: [22, -96, 40, 50], ar: [40, 104, 56, 70], ll: [8, -60, 4, 0], lr: [8, 50, 4, 0] },
    { g: 'f', x: 58, y: 83, yaw: -44, lean: -7, head: [-10, -8, -8], al: [52, 0, 98, 20], ar: [14, 70, 20, 0], ll: [6, 0, 4, 0], lr: [20, 50, 6, -60] }] },
  { id: 'c7-floor', name: 'Floor, knees up, heads together', tags: ['couples', 'floor', 'sitting', 'fun', 'style'], figs: [
    { g: 'f', x: 37, y: 121, s: 1.05, yaw: 20, lean: 7, head: [4, 0, 16], al: [44, -10, 70, 30], ar: [40, 40, 66, 20], ll: [122, -16, 28, 0], lr: [96, 30, 78, -60] },
    { g: 'm', x: 63, y: 121, s: 1.05, yaw: -18, lean: -7, head: [-8, 4, -14], al: [60, -100, 40, -60], ar: [46, 20, 72, -10], ll: [94, -20, 80, 60], lr: [120, 18, 30, 0] }] },
  { id: 'c7-chinontop', name: 'Chin on her head, look away', tags: ['couples', 'standing', 'view', 'style'], figs: [
    { g: 'm', x: 51, y: 81, z: -12, yaw: -14, head: [-34, 4, 0], al: [40, -50, 78, 62], ar: [40, 56, 80, -62], ll: [8, -60, 4, 0], lr: [8, 60, 4, 0] },
    { g: 'f', x: 47, y: 85, s: .94, z: 4, yaw: -8, bend: -4, head: [-30, 4, -10], al: [30, -20, 88, 60], ar: [30, 24, 92, -56], ll: [5, -30, 3, 180], lr: [12, 30, 14, 170] }] },
  { id: 'c7-liftup', name: 'Lift by the waist', tags: ['couples', 'move', 'side', 'fun', 'view'], figs: [
    { g: 'm', x: 40, y: 86, s: .92, yaw: 82, bend: -4, head: [0, -22, 0], al: [96, 6, 112, 4], ar: [92, -4, 116, -4], ll: [10, 180, 4, 180], lr: [14, 0, 6, 0] },
    { g: 'f', x: 62, y: 53, s: .88, yaw: -80, bend: 16, head: [0, 24, 0], al: [56, 8, 60, 0], ar: [52, -8, 64, 0], ll: [18, 180, 50, 180], lr: [10, 180, 78, 180] }] },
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

const CATS = [['all', 'All'], ['ideas', '✦ Photo ideas'], ['style', '✦ Stylish'], ['half', '✦ Half in frame'], ['fav', '♥ Favourites'], ['mine', 'My poses'], ['women', 'Women'], ['men', 'Men'], ['couples', 'Couples'], ['friends', 'Friends'], ['photo', 'From photos'], ['scene', 'Lean & sit'], ['side', 'From the side'], ['back', 'From behind'], ['view', 'Views'], ['stairs', 'Stairs'], ['door', 'Doorways'], ['bench', 'Benches'], ['cafe', 'Café'], ['sofa', 'Sofa'], ['chair', 'Chairs'], ['lowwall', 'On a wall'], ['window', 'Window'], ['bed', 'Bed'], ['floor', 'Floor'], ['lying', 'Lying down'], ['car', 'Car'], ['mirror', 'Mirror'], ['hold', 'In the hand'], ['bike', 'Bike & scooter'], ['move', 'Dance & jump'], ['pool', 'Pool'], ['sitting', 'Sitting'], ['selfie', 'Selfie'], ['fun', 'Fun']];
// ---------- poses traced from real photos (poses-photo.js): figures come without a position,
// so stand them in the box, feet on the ground, and give seated ones a seat
function boundsOf(figs) {
  const acc = []; figs.forEach(f => figure(f, 'b', acc));
  return { x0: Math.min(...acc.map(p => p[0])), x1: Math.max(...acc.map(p => p[0])), y0: Math.min(...acc.map(p => p[1])), y1: Math.max(...acc.map(p => p[1])) };
}
/** Where the figures of a pose go when its furniture is the one in view. box: the real thing in the picture (H: picture height). Returns { x, y, w, h } around the figures. */
const REAL = { sofa: [47, 92], bench: [47, 94], chair: [55, 32], bed: [42, 112], car: [72, 112], bike: [66, 100], scooter: [70, 100] }; // height above the floor and width of the drawn thing, in pose units
function objectBox(pose, box, H) {
  const [kind, a, b] = pose.on, [uh, uw] = REAL[kind], cut = box.y + box.h > H * 0.97, k = cut ? Math.max(box.h / uh, box.w / uw) : box.h / uh; // cut off by the picture: go by the width too
  const B = poseBounds(pose), cx = box.x + box.w / 2, fl = cut ? box.y + uh * k : box.y + box.h, m = kind === 'car' ? a + 30 : (Math.max(a, -4) + Math.min(b, 104)) / 2;
  const c2 = kind === 'car' ? box.x + box.w * 0.25 : cx;
  return { x: c2 + (B.x0 - m) * k, y: fl + (B.y0 - 130) * k, w: (B.x1 - B.x0) * k, h: (B.y1 - B.y0) * k };
}
/** Fit a pose in the 100 × 133 box: not too big, in the middle, feet on the ground. */
function placeFigs(pose) {
  let b = boundsOf(pose.figs); const k = Math.min(122 / (b.y1 - b.y0), 92 / (b.x1 - b.x0), 1.25);
  pose.figs.forEach(f => { f.s = (f.s ?? 1) * k; f.x *= k; f.y *= k; });
  b = boundsOf(pose.figs); const dx = 50 - (b.x0 + b.x1) / 2, dy = 129.5 - b.y1;
  pose.figs.forEach(f => { f.x = f1(f.x + dx); f.y = f1(f.y + dy); f.s = f1(f.s); });
  if (pose.thing) { // copied from a photo in which somebody sits on something: draw that too
    const t = pose.thing, f = pose.figs[0], n = pose.figs.length, mid = pose.figs.reduce((q, g) => q + g.x, 0) / n, seat = Math.max(...pose.figs.map(q => q.y)) + 3 * f.s, yaw = f.yaw || 0;
    const half = { sofa: 46, bench: 46, bed: 58, chair: 15 * f.s, stool: 11 * f.s, brick: 56, sill: 38 }[t.kind] || 46, floor = { sofa: 24, bench: 25, chair: 27, bed: 19, stool: 42, brick: 26, sill: 27 }[t.kind] * Math.min(1.1, f.s);
    const up = Math.max(0, seat + floor - 131); pose.figs.forEach(q => { q.y = f1(q.y - up); }); // room for the thing under them
    pose.on = [t.kind, f1(mid - half), f1(mid + half), f1(seat - up), t.kind === 'chair' ? (yaw > 30 ? 'l' : yaw < -30 ? 'r' : 'b') : 'l'];
    delete pose.thing;
  }
  if (pose.from) { // copied from a photo: one picture height is K units; remember how the photo was framed, and put the cut-out furniture where it was
    const o = pose.from, K = o.k * k, f = pose.figs[0], X = v => f1(f.x + (v * o.aspect - o.x) * K), Y = v => f1(f.y + (v - o.y) * K);
    pose.shot = { h: f1(133 / K * 100) / 100, x: (o.x + (50 - f.x) / K), y: o.y + (66.5 - f.y) / K, aspect: o.aspect };
    if (pose.cut && pose.cut.w < 2) pose.cut = { href: pose.cut.href, x: X(pose.cut.x), y: Y(pose.cut.y), w: f1(pose.cut.w * o.aspect * K), h: f1(pose.cut.h * K) };
    delete pose.from;
  }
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
// traced ones that came out awkward (seated on nothing, folded into themselves) stay out
for (const id of ['p-m5', 'p-m11', 'p-m12', 'p-m25', 'p-m26', 'p-w5', 'p-w7', 'p-w17', 'p-w24']) { const i = POSES.findIndex(p => p.id === id); if (i >= 0) POSES.splice(i, 1); }
// the same way of sitting works on a park bench
for (const [from, id, name] of [['w4-sofacheek', 'w4-benchcheek', 'Bench, cheek on the hand'], ['w4-wallswing', 'w4-benchswing', 'Bench, ankles crossed'], ['w4-lowwall', 'w4-benchleg', 'Bench, one leg along it'], ['m4-sofawide', 'm4-benchwide', 'Bench, arms along the back'], ['m4-sofaankle', 'm4-benchankle', 'Bench, ankle on the knee'], ['m4-sofaforward', 'm4-benchforward', 'Bench, elbows on the knees'], ['c4-sofacuddle', 'c4-benchcuddle', 'Bench, head on the shoulder'], ['c4-wallapart', 'c4-benchapart', 'Bench, back to back']]) {
  const q = POSES.find(p => p.id === from), dy = 105 - q.on[3];
  POSES.push({ ...q, id, name, tags: q.tags.filter(t => t !== 'sofa' && t !== 'lowwall').concat('bench'), on: ['bench', 3, 97, 105], figs: q.figs.map(f => ({ ...f, y: f.y + dy })) });
}
// what a pose needs from the scene: 'wall', 'ledge' (anything with a seat) or 'rail'
POSES.forEach(p => { if (!p.fit && p.seat) p.fit = 'ledge'; });
window.SightlinePoses = { POSES, CATS, poseSVG, poseURL, poseBounds, poseLimbs, placeFigs, objectBox, castAs };
})();
