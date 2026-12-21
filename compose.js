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
/** The clearest level edge (waterline, horizon) between 25% and 80% of the height, as a share. */
function levelLine(M) {
  const { w, h, Lb } = M; let by = 0.5, bv = 0;
  for (let y = Math.round(h * 0.25); y < h * 0.8; y++) { let s = 0; for (let x = 2; x < w - 2; x += 2) s += Lb[(y + 2) * w + x] - Lb[(y - 2) * w + x]; s = Math.abs(s); if (s > bv) { bv = s; by = y / h; } }
  return by;
}
/** Where a person belongs under this rule: { x: share of the width or null for either third, size: factor, why }. */
function personSpot(rule, M) {
  if (rule === 'symmetry' || rule === 'frame') return { x: 0.5, size: 1 };
  if (rule === 'lines') { const p = meetingPoint(M); return p.q > 0.07 ? { x: Math.max(0.25, Math.min(0.75, p.x)), size: 0.9 } : { x: null, size: 1 }; }
  if (rule === 'space' || rule === 'layers') return { x: null, size: 0.62 };
  return { x: null, size: 1 };
}
/** A faint guide for the whole viewfinder, as SVG in a 100 x 100 box. */
function guide(rule, M) {
  const l = (a, b, c2, d) => `<path d="M${a} ${b}L${c2} ${d}"/>`, dot = (x, y) => `<circle cx="${x}" cy="${y}" r="1.6"/>`;
  if (rule === 'lines') { const p = meetingPoint(M); if (p.q < 0.11) return ''; const x = Math.round(p.x * 100), y = Math.round(p.y * 100); return l(0, 100, x, y) + l(100, 100, x, y) + dot(x, y); }
  if (rule === 'symmetry') return l(50, 0, 50, 100);
  if (rule === 'reflection') { const y = Math.round(levelLine(M) * 100); return l(0, y, 100, y); }
  if (rule === 'thirds' || rule === 'space') return dot(33.3, 33.3) + dot(66.7, 33.3) + dot(33.3, 66.7) + dot(66.7, 66.7);
  if (rule === 'frame') return '<rect x="22" y="16" width="56" height="72" rx="3"/>';
  return '';
}
window.SightlineCompose = { RULES, SHORT, ORDER: Object.keys(RULES), meetingPoint, levelLine, personSpot, guide };
})();
