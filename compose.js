'use strict';
/* Rules of composition: what each one asks for, and where its lines run in the picture. Which rule a picture follows comes from compose-model.js.
   Pure functions. M: the small analysed picture (see analyze() in app.js) { w, h, Lb, I (saliency) }. */
(() => {
const RULES = {
  lines: { name: 'Leading lines', tip: 'Let the lines run from a corner to your subject', person: 'where the lines meet' },
  symmetry: { name: 'Symmetry', tip: 'Stand exactly in the middle and keep it level', person: 'in the middle' },
  frame: { name: 'Frame in a frame', tip: 'Keep the dark edges in, they frame the view', person: 'in the opening' },
  thirds: { name: 'Rule of thirds', tip: 'Subject on a crossing of the grid, not in the middle', person: 'on a third' },
  reflection: { name: 'Reflection', tip: 'Go low and put the waterline halfway', person: 'at the waterline' },
  layers: { name: 'Layers', tip: 'Something close, something further, something far', person: 'small, in the lowest layer' },
  space: { name: 'Empty space', tip: 'One small subject, let the rest be empty', person: 'small, on a third' }
};
const SHORT = { lines: 'lines', symmetry: 'centre', frame: 'frame', thirds: 'thirds', reflection: 'water', layers: 'layers', space: 'space' };
/** Where lines in the lower part meet: { x, y, q } in shares of the picture, q: how much of them agrees (0..1). */
function meetingPoint(M) {
  const { w, h, Lb } = M, P = [];
  for (let y = Math.round(h * 0.3); y < h - 2; y += 2) for (let x = 2; x < w - 2; x += 2) { const i = y * w + x, gx = Lb[i + 1] - Lb[i - 1], gy = Lb[i + w] - Lb[i - w], m = Math.hypot(gx, gy); if (m < 9) continue; const dx = -gy / m, dy = gx / m, sl = Math.abs(dy); if (sl > 0.2 && sl < 0.97) P.push([x, y, dx, dy, Math.min(m, 60)]); }
  const tot = P.reduce((t, p) => t + p[4], 0); let best = { x: 0.5, y: 0.45, q: 0 }; if (P.length < 40) return best;
  for (let vy = 0.12; vy < 0.62; vy += 0.05) for (let vx = 0.15; vx < 0.86; vx += 0.05) {
    let l = 0, r = 0; for (const [x, y, dx, dy, m] of P) { const ax = vx * w - x, ay = vy * h - y, n = Math.hypot(ax, ay); if (n < w * 0.12 || ay > 0) continue; if (Math.abs(ax * dx + ay * dy) / n > 0.985) { if (ax > 0) l += m; else r += m; } }
    const q = (l + r) / tot * (0.55 + 0.72 * Math.min(l, r) / (Math.max(l, r) + 1e-6)); if (q > best.q) best = { x: vx, y: vy, q };
  }
  return best;
}
/**
 * Left and right alike? Tries every upright axis near the middle and compares light, edges and the slant of the edges on both sides.
 * Returns { q: 0..1, x: the axis as a share of the width }. M needs Lb only.
 */
function mirrorAxis(M) {
  const { w, h, Lb } = M, n = 40, m = 48, L = new Float32Array(n * m), U = new Float32Array(n * m), V = new Float32Array(n * m);
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { // small maps: light, upright edges with their sign, level edges
    let l = 0, u = 0, v = 0, c = 0; const x0 = Math.floor(i * w / n), x1 = Math.max(x0 + 1, Math.floor((i + 1) * w / n)), y0 = Math.floor(j * h / m), y1 = Math.max(y0 + 1, Math.floor((j + 1) * h / m));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const k = y * w + x; l += Lb[k]; if (x > 0 && x < w - 1) u += Lb[k + 1] - Lb[k - 1]; if (y > 0 && y < h - 1) v += Lb[k + w] - Lb[k - w]; c++; }
    L[j * n + i] = l / c; U[j * n + i] = u / c; V[j * n + i] = v / c;
  }
  const tone = v => Math.sign(v) * Math.sqrt(Math.abs(v)); let best = { q: -1, x: 0.5 };
  for (let a = 32; a <= 48; a++) { // axis in half cells: a / 2
    let sl = 0, ll = 0, su = 0, uu = 0, sv = 0, vv = 0, ml = 0, c = 0; const R = Math.min(a, 2 * n - a) >> 1;
    for (let j = 0; j < m; j++) for (let d = 0; d < R; d++) { const p = (a >> 1) - 1 - d + (a & 1), q = (a >> 1) + d + (a & 1); if (p < 0 || q >= n || p === q) continue; ml += L[j * n + p] + L[j * n + q]; c += 2; }
    ml /= c;
    for (let j = 0; j < m; j++) for (let d = 0; d < R; d++) { const p = (a >> 1) - 1 - d + (a & 1), q = (a >> 1) + d + (a & 1); if (p < 0 || q >= n || p === q) continue; const e = 1 + (1 - d / R), A = L[j * n + p] - ml, B = L[j * n + q] - ml, u1 = tone(U[j * n + p]), u2 = -tone(U[j * n + q]), v1 = tone(V[j * n + p]), v2 = tone(V[j * n + q]); sl += e * A * B; ll += e * (A * A + B * B) / 2; su += e * u1 * u2; uu += e * (u1 * u1 + u2 * u2) / 2; sv += e * v1 * v2; vv += e * (v1 * v1 + v2 * v2) / 2; }
    const q = 0.25 * sl / (ll + 1) + 0.45 * su / (uu + 1) + 0.3 * sv / (vv + 1); if (q > best.q) best = { q, x: a / 2 / n };
  }
  return { q: Math.max(0, best.q), x: best.x };
}
/** The clearest level edge (waterline, horizon) between 25% and 80% of the height, as a share. */
function levelLine(M) {
  const { w, h, Lb } = M; let by = 0.5, bv = 0;
  for (let y = Math.round(h * 0.25); y < h * 0.8; y++) { let s = 0; for (let x = 2; x < w - 2; x += 2) s += Lb[(y + 2) * w + x] - Lb[(y - 2) * w + x]; s = Math.abs(s); if (s > bv) { bv = s; by = y / h; } }
  return by;
}
/** Chance that a picture counts as symmetrical. On 45 fresh photos the limit (0.34) found 10 of 12, with 2 false ones of 33. */
const symmetryP = q => 1 / (1 + Math.exp(-(q - 0.34) / 0.045));
/** A part of a canvas as the small picture the functions here need. */
const tiny = document.createElement('canvas'); tiny.width = 120; tiny.height = 160;
function lightOf(cv, x, y, w, h) { const g = tiny.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(cv, x, y, w, h, 0, 0, 120, 160); const d = g.getImageData(0, 0, 120, 160).data, Lb = new Float32Array(120 * 160); for (let i = 0; i < Lb.length; i++) Lb[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11; return { w: 120, h: 160, Lb }; }
/** Where a person belongs under this rule: { x: share of the width or null for either third, size: factor, why }. */
function personSpot(rule, M) {
  if (rule === 'symmetry') return { x: mirrorAxis(M).x, size: 1 };
  if (rule === 'frame') return { x: 0.5, size: 1 };
  if (rule === 'lines') { const p = meetingPoint(M); return p.q > 0.07 ? { x: Math.max(0.25, Math.min(0.75, p.x)), size: 0.9 } : { x: null, size: 1 }; }
  if (rule === 'space' || rule === 'layers') return { x: null, size: 0.62 };
  return { x: null, size: 1 };
}
/** A faint guide for the whole viewfinder, as SVG in a 100 x 100 box. */
function guide(rule, M) {
  const l = (a, b, c2, d) => `<path d="M${a} ${b}L${c2} ${d}"/>`, dot = (x, y) => `<circle cx="${x}" cy="${y}" r="1.6"/>`;
  if (rule === 'lines') { const p = meetingPoint(M); if (p.q < 0.11) return ''; const x = Math.round(p.x * 100), y = Math.round(p.y * 100); return l(0, 100, x, y) + l(100, 100, x, y) + dot(x, y); }
  if (rule === 'symmetry') { const x = Math.round(mirrorAxis(M).x * 100); return l(x, 0, x, 100); }
  if (rule === 'reflection') { const y = Math.round(levelLine(M) * 100); return l(0, y, 100, y); }
  if (rule === 'thirds' || rule === 'space') return dot(33.3, 33.3) + dot(66.7, 33.3) + dot(33.3, 66.7) + dot(66.7, 66.7);
  if (rule === 'frame') return '<rect x="22" y="16" width="56" height="72" rx="3"/>';
  return '';
}
window.SightlineCompose = { RULES, SHORT, ORDER: Object.keys(RULES), meetingPoint, mirrorAxis, symmetryP, lightOf, levelLine, personSpot, guide };
})();
