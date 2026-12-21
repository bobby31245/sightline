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
function figure(f, uid, acc) {
  const B0 = BODY[f.g || 'm'], s = (f.s ?? 1) * B0.s, col = COLORS[f.c || f.g || 'm'];
  // turn: -1..1, the body rotated toward picture-left (-) or picture-right (+). Seen at an angle the body
  // gets narrower, the face moves to that side, and the far arm and leg go behind and into shadow.
  const tn = clamp(f.turn || 0, -1, 1), kw = 0.42 + 0.58 * Math.cos(tn * Math.PI * 0.42);
  const B = tn ? { ...B0, shW: B0.shW * kw, chest: B0.chest * (0.55 + 0.45 * kw), waist: B0.waist * (0.6 + 0.4 * kw), hipW: B0.hipW * (0.55 + 0.45 * kw), hipJ: B0.hipJ * kw } : B0;
  const T = f.t ?? 180;
  const pelvis = [f.x, f.y];
  const up = dir(T), perp = [-up[1], up[0]];
  const hipDir = rot(perp, f.hip || 0), shDir = rot(perp, f.sh || 0), wDir = rot(perp, ((f.hip || 0) + (f.sh || 0)) / 2);
  const neck = add(pelvis, up, B.torso * s);
  const waistC = add(pelvis, up, B.torso * s * 0.4);
  const P = (base, d, k, u = 0) => add(add(base, d, k * s), up, u * s);
  const shL = P(neck, shDir, -B.shW, -2.6), shR = P(neck, shDir, B.shW, -2.6);
  const hipL = P(pelvis, hipDir, -B.hipJ, -2.5), hipR = P(pelvis, hipDir, B.hipJ, -2.5);
  const torso = smooth([
    P(neck, shDir, -B.neckR * 1.05, 0.6), P(neck, shDir, -B.shW * 0.72, -0.4), P(neck, shDir, -B.shW * 1.08, -2.6),
    P(neck, shDir, -B.chest, -8.5), P(waistC, wDir, -B.waist, 0), P(pelvis, hipDir, -B.hipW, 1.2),
    P(pelvis, hipDir, -B.hipW * 0.82, -3.4), P(pelvis, hipDir, 0, -5.2),
    P(pelvis, hipDir, B.hipW * 0.82, -3.4), P(pelvis, hipDir, B.hipW, 1.2), P(waistC, wDir, B.waist, 0),
    P(neck, shDir, B.chest, -8.5), P(neck, shDir, B.shW * 1.08, -2.6), P(neck, shDir, B.shW * 0.72, -0.4),
    P(neck, shDir, B.neckR * 1.05, 0.6)
  ]);
  const headDir = dir(T + (f.h || 0));
  const neckTop = add(add(neck, headDir, 3.2 * s), perp, tn * 1.1 * s);
  const headC = add(add(neckTop, headDir, B.head[1] * s * 0.86), perp, tn * 0.9 * s);
  const limb = (root, L, l1, l2) => {
    const a = add(root, dir(L[0]), l1 * s * (L[2] ?? 1));
    const b = add(a, dir(L[1]), l2 * s * (L[3] ?? 1));
    return { root, a, b, L, behind: !!L[4] };
  };
  const far = i => tn > 0.3 ? i === 1 : tn < -0.3 ? i === 0 : false; // 0 = picture-left limb
  const arms = [limb(shL, f.la, B.upper, B.fore), limb(shR, f.ra, B.upper, B.fore)];
  const legs = [limb(hipL, f.ll, B.thigh, B.shin), limb(hipR, f.rl, B.thigh, B.shin)];
  arms.forEach((A, i) => { A.i = i; if (Math.abs(tn) > 0.55 && far(i) && A.L[4] == null) A.behind = true; });
  legs.forEach((A, i) => { A.i = i; });
  const R = v => v * s;
  // rounded shading: each limb gets a light-to-shadow gradient across its width (light from upper left),
  // and parts further from the camera are a little darker
  const defs = [];
  const shade = (hex, k) => '#' + [1, 3, 5].map(i => Math.round(clamp01(parseInt(hex.slice(i, i + 2), 16) / 255 * k) * 255).toString(16).padStart(2, '0')).join('');
  const grad = (a, b, r, depth) => {
    const id = uid + 'g' + (gN++), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    let n = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
    if (n[0] * -0.6 + n[1] * -0.8 < 0) n = [-n[0], -n[1]]; // n points toward the light
    const p0 = add(m, n, r * 1.1), p1 = add(m, n, -r * 1.1);
    defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f1(p0[0])}" y1="${f1(p0[1])}" x2="${f1(p1[0])}" y2="${f1(p1[1])}">` +
      `<stop offset="0" stop-color="${shade(col.fill, 0.86 * depth)}"/><stop offset=".28" stop-color="${shade(col.fill, 1.1 * depth)}"/>` +
      `<stop offset=".62" stop-color="${shade(col.fill, 0.92 * depth)}"/><stop offset="1" stop-color="${shade(col.fill, 0.6 * depth)}"/></linearGradient>`);
    return `url(#${id})`;
  };
  const partG = (d, a, b, r, depth = 1) => `<path d="${d}" fill="${grad(a, b, r, depth)}" stroke="${shade(col.line, depth)}" stroke-width="${f1(0.42 * s)}" filter="url(#${uid}L)"/>`;
  const part = (d, depth = 1) => `<path d="${d}" fill="${shade(col.fill, depth)}" stroke="${shade(col.line, depth)}" stroke-width="${f1(0.42 * s)}" filter="url(#${uid}L)"/>`;
  // depth: limbs behind the body are darker; limbs reaching toward the camera (shorter on screen) a touch brighter and thicker
  const depthOf = (L, i) => (L[4] ? 0.78 : 1) * (far(i) ? 0.86 : 1) * (((L[2] ?? 1) < 0.9 || (L[3] ?? 1) < 0.9) ? 1.06 : 1);
  const armSVG = A => {
    const hDir = A.L[5] ?? A.L[1], dp = depthOf(A.L, A.i), th = (A.L[3] ?? 1) < 0.9 ? 1.08 : 1;
    const hEnd = add(A.b, dir(hDir), R(5.2));
    const hand = limbPath(A.b, hEnd, R(B.hand), R(B.hand * 1.12), R(B.hand * 0.8), 0.5);
    return partG(limbPath(A.root, A.a, R(B.ua[0]), R(B.ua[1]), R(B.ua[2]), 0.3), A.root, A.a, R(B.ua[1]), dp) +
           partG(limbPath(A.a, A.b, R(B.fa[0] * th), R(B.fa[1] * th), R(B.fa[2] * th), 0.3), A.a, A.b, R(B.fa[1]), dp) + partG(hand, A.b, hEnd, R(B.hand), dp);
  };
  const legSVG = (Lg, side, farLeg) => {
    const fd = Lg.L[5] ?? (Lg.L[1] + side * 28), dp = depthOf(Lg.L, Lg.i) * (farLeg ? 0.9 : 1);
    const toe = add(Lg.b, dir(fd), R(5.2 * ((Lg.L[3] ?? 1) < .5 ? 0.6 : 1)));
    return partG(limbPath(Lg.root, Lg.a, R(B.th[0]), R(B.th[1]), R(B.th[2]), 0.25), Lg.root, Lg.a, R(B.th[1]), dp) +
           partG(limbPath(Lg.a, Lg.b, R(B.sn[0]), R(B.sn[1]), R(B.sn[2]), 0.3), Lg.a, Lg.b, R(B.sn[1]), dp) +
           part(limbPath(add(Lg.b, dir(fd), R(-0.5)), toe, R(B.foot * 0.95), R(B.foot), R(B.foot * 0.85), 0.5), dp * 0.95);
  };
  if (acc) {
    const r = B.head[1] * s;
    acc.push([headC[0] - r, headC[1] - r], [headC[0] + r, headC[1] + r], shL, shR, hipL, hipR);
    for (const A of arms.concat(legs)) acc.push(A.a, A.b);
    for (const [Lg, sd] of [[legs[0], -1], [legs[1], 1]]) acc.push(add(Lg.b, dir(Lg.L[5] ?? (Lg.L[1] + sd * 28)), R(5.2)), [Lg.b[0], Lg.b[1] + R(3)]);
    return '';
  }
  const back = arms.filter(a => a.behind).map(armSVG).join('');
  const front = arms.filter(a => !a.behind).map(armSVG).join('');
  const backLegs = legs.map((l, i) => [l, i ? 1 : -1]).filter(([l]) => l.behind);
  let frontLegs = legs.map((l, i) => [l, i ? 1 : -1]).filter(([l]) => !l.behind);
  if (f.legFront === 'l') frontLegs = frontLegs.reverse();
  // torso and head: radial light from the upper left
  const tg = uid + 'g' + (gN++), hg = uid + 'g' + (gN++);
  const tc = add(add(neck, up, -B.torso * s * 0.35), perp, -B.shW * s * 0.35), hc = [headC[0] - R(B.head[0]) * 0.4, headC[1] - R(B.head[1]) * 0.45];
  const radial = (id, c, r) => `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${f1(c[0])}" cy="${f1(c[1])}" r="${f1(r)}">` +
    `<stop offset="0" stop-color="${shade(col.fill, 1.12)}"/><stop offset=".55" stop-color="${col.fill}"/><stop offset="1" stop-color="${shade(col.fill, 0.66)}"/></radialGradient>`;
  defs.push(radial(tg, tc, B.torso * s * 0.95), radial(hg, hc, R(B.head[1]) * 1.9));
  // what's in front casts a soft shadow on what's behind it
  const lay = body => `<g filter="url(#${uid}S)">${body}</g>`;
  const legsSVG = frontLegs.map(([l, sd], i) => legSVG(l, sd, frontLegs.length > 1 && i === 0 && !!f.legFront)).join('');
  const backLegsSVG = backLegs.map(([l, sd]) => legSVG(l, sd, true)).join('');
  return `<defs>${defs.join('')}</defs>` + back + backLegsSVG + legsSVG +
    lay(part(limbPath(add(neck, up, -2 * s), neckTop, R(B.neckR), R(B.neckR * 0.95), R(B.neckR * 0.9), 0.5), 0.9) +
    `<path d="${torso}" fill="url(#${tg})" stroke="${col.line}" stroke-width="${f1(0.42 * s)}" filter="url(#${uid}L)"/>` +
    `<path d="${egg(headC, R(B.head[0]), R(B.head[1]), T + (f.h || 0) - 180)}" fill="url(#${hg})" stroke="${col.line}" stroke-width="${f1(0.42 * s)}" filter="url(#${uid}L)"/>` +
    (Math.abs(tn) > 0.22 ? (() => { // a nose shows which way the face points
      const hp = [-headDir[1], headDir[0]], nc = add(add(headC, hp, tn * R(B.head[0]) * 0.92), headDir, -R(B.head[1]) * 0.08);
      return `<ellipse cx="${f1(nc[0])}" cy="${f1(nc[1])}" rx="${f1(R(1.05))}" ry="${f1(R(1.6))}" transform="rotate(${f1(-(T + (f.h || 0) - 180))} ${f1(nc[0])} ${f1(nc[1])})" fill="${shade(col.fill, 1.02)}" stroke="${col.line}" stroke-width="${f1(0.36 * s)}" filter="url(#${uid}L)"/>`;
    })() : '')) +
    (front ? lay(front) : '');
}
let gN = 0;
const clamp01 = v => Math.max(0, Math.min(1, v));

// a mirrored pose built from mirrored joints, so the lighting still comes from the upper left
const negL = L => L && [-L[0], -L[1], ...L.slice(2, 5)].concat(L.length > 5 ? [-L[5]] : []);
function mirrorPose(pose) {
  return { ...pose, wallR: pose.wall, wall: undefined,
    steps: pose.steps && pose.steps.map(([a, b, y]) => [100 - b, 100 - a, y]),
    door: pose.door && [100 - pose.door[1], 100 - pose.door[0], pose.door[2]],
    bench: pose.bench && [100 - pose.bench[1], 100 - pose.bench[0], pose.bench[2]],
    seat: pose.seat && [100 - pose.seat[1], 100 - pose.seat[0], pose.seat[2]],
    figs: pose.figs.map(f => ({ ...f, x: 100 - f.x, t: -(f.t ?? 180), h: -(f.h || 0), sh: -(f.sh || 0), hip: -(f.hip || 0), turn: -(f.turn || 0),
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
  const figs = pose.figs.map(f => figure(f, uid)).join('');
  // a soft shadow where the feet meet the ground (or under the seat)
  const bd = boundsOf(pose.figs), gy = pose.seat ? pose.seat[2] + 0.5 : bd.y1 - 0.6;
  const ground = `<ellipse cx="${f1((bd.x0 + bd.x1) / 2)}" cy="${f1(Math.min(131, gy))}" rx="${f1((bd.x1 - bd.x0) * 0.62 + 4)}" ry="3.2" fill="url(#${uid}G)"/>`;
  const flip = opts.flip ? ' transform="translate(100 0) scale(-1 1)"' : '';
  return `<svg viewBox="0 0 100 133" xmlns="http://www.w3.org/2000/svg"${opts.size ? ` width="${opts.size[0]}" height="${opts.size[1]}"` : ''}><defs>${filt}</defs><g${flip}>${seat}${wall}${steps}${door}${pose.seat || pose.steps ? '' : ground}${pose.rail && !pose.rail[1] ? rail : ''}${figs}${pose.rail && pose.rail[1] ? rail : ''}${bench}</g></svg>`;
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
    M(40, 97, { s: .98, h: 10, la: [-14, 6], ra: [60, 86, .7, .5], ll: [-8, -2, .3, .9], rl: [8, 2, .3, .9] }),
    W(59, 98, { s: .95, t: 186, h: -24, la: [-8, 10], ra: [12, -6], ll: [-6, 2, .3, .9], rl: [8, -2, .3, .9] })] },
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
  { id: 'w-view', name: 'Gaze at the view', tags: ['women', 'view'], figs: [W(50, 81, { hip: 5, h: 10, la: [-16, 6], ra: [148, -138, 1, .8], ll: [-2, 1], rl: [10, -6] })] },
  { id: 'm-view', name: 'Take in the view', tags: ['men', 'view'], figs: [M(50, 81, { h: 8, la: [-34, 34, 1, .9], ra: [12, 4], ll: [-8, -3], rl: [9, 3] })] },
  { id: 'f-summit', name: 'Made it to the top', tags: ['men', 'view', 'fun'], figs: [M(50, 81, { la: [-142, -156], ra: [142, 156], ll: [-13, -8], rl: [13, 8] })] },
  { id: 'c-view', name: 'Watch the view together', tags: ['couples', 'view'], figs: [
    M(40, 81, { s: .96, h: 8, la: [-12, -4], ra: [46, 82, .75, .55] }),
    W(59, 83, { s: .93, t: 185, h: -22, la: [-14, 26, 1, .8], ra: [12, 2], ll: [-4, 0], rl: [7, -4] })] },
  { id: 'c-follow', name: 'Follow me', tags: ['couples', 'view', 'fun'], figs: [
    M(20, 79, { s: .86, h: 12, la: [-16, -8], ra: [36, 50], ll: [-12, -4], rl: [10, 22, 1, .9] }),
    W(75, 82, { s: .96, t: 183, h: -24, la: [-28, -46], ra: [22, 30], ll: [-10, -22, 1, .9], rl: [12, 4] })] },
  { id: 'c-lift', name: 'Lift her up', tags: ['couples', 'fun'], figs: [
    M(48, 82, { s: .98, h: 6, la: [-52, 125, .8, .75], ra: [52, -125, .8, .75], ll: [-9, -3], rl: [9, 3] }),
    W(52, 57, { s: .86, t: 186, h: 20, la: [-32, 6, .9, .9], ra: [32, -6, .9, .9], ll: [-10, -4, .9, .9, 1], rl: [14, -60, .85, .8, 1] })] },
  { id: 's-laugh', name: 'Caught laughing', tags: ['selfie', 'men'], figs: [M(50, 86, { h: 8, la: [-132, -160, .6, .45], ra: [36, -145, .75, 1] })] },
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

const CATS = [['all', 'All'], ['ideas', '✦ Photo ideas'], ['fav', '♥ Favourites'], ['women', 'Women'], ['men', 'Men'], ['couples', 'Couples'], ['friends', 'Friends'], ['photo', 'From photos'], ['scene', 'Lean & sit'], ['view', 'Views'], ['stairs', 'Stairs'], ['door', 'Doorways'], ['bench', 'Benches'], ['sitting', 'Sitting'], ['selfie', 'Selfie'], ['fun', 'Fun']];
// ---------- poses traced from real photos (poses-photo.js): figures come without a position,
// so stand them in the box, feet on the ground, and give seated ones a seat
function boundsOf(figs) {
  const acc = []; figs.forEach(f => figure(f, 'b', acc));
  return { x0: Math.min(...acc.map(p => p[0])), x1: Math.max(...acc.map(p => p[0])), y0: Math.min(...acc.map(p => p[1])), y1: Math.max(...acc.map(p => p[1])) };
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
window.SightlinePoses = { POSES, CATS, poseSVG, poseURL, poseBounds };
})();
