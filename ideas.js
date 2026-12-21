'use strict';
/* Photo ideas: small how-to cards. Each has a drawing, a tip, and camera settings that get you started.
   zoom: 0.5 | 1 | 2 | 4 (0.5 needs an ultra-wide lens), front: selfie camera, ev: exposure, pose + poseH: mannequin and its height in the frame.
   when: scene cues from Live mode that make the idea a good fit (see sceneCues in app.js). */
(() => {
const sky = (id, a, b) => `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="100" height="133" fill="url(#${id})"/>`;
const P = (d, f) => `<path d="${d}" fill="${f}"/>`;
const L = (d, c, w = 2) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const C = (x, y, r, f) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${f}"/>`;
const R = (x, y, w, h, f, rx = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${f}"/>`;
// a small standing person, feet at (x, y), k tall
const man = (x, y, k, f) => C(x, y - k * 0.9, k * 0.1, f) + L(`M${x} ${y - k * 0.76}V${y - k * 0.45}M${x} ${y - k * 0.45}L${x - k * 0.11} ${y}M${x} ${y - k * 0.45}L${x + k * 0.11} ${y}M${x - k * 0.17} ${y - k * 0.45}L${x} ${y - k * 0.72}L${x + k * 0.17} ${y - k * 0.45}`, f, k * 0.11);

const IDEAS = [
  { id: 'i-tiny', name: 'Tiny person, huge sky', tip: 'Stand far back. Keep the person small and low, and give the sky two thirds of the frame.', zoom: 1, pose: 'f-summit', poseH: 0.26, when: ['sky', 'horizon'],
    art: sky('a1', '#5d6fa8', '#f4b183') + P('M0 104Q34 82 62 92T100 112V133H0Z', '#33293f') + man(47, 90, 13, '#1d1626') },
  { id: 'i-sunthird', name: 'Sun on a third', tip: 'Put the sun where two grid lines cross, keep the horizon low, and lower the exposure so shapes turn dark.', zoom: 2, ev: -0.7, when: ['sun', 'sunset'],
    art: sky('a2', '#f08a4b', '#ffd98a') + C(67, 88, 8, '#fff6d8') + R(0, 100, 100, 33, '#5b3550') + L('M24 133V52M24 52l-10 8M24 52l10 8M24 52l-12-3M24 52l12-3', '#2c1a2c', 2.4) },
  { id: 'i-frame', name: 'Frame inside a frame', tip: 'Step back inside. Let a window, door or arch make a dark border around the bright view.', zoom: 1, ev: -0.5, when: ['bright-centre'],
    art: R(0, 0, 100, 133, '#241d26') + `<clipPath id="a3c"><path d="M22 118V50a28 28 0 0 1 56 0V118Z"/></clipPath><g clip-path="url(#a3c)">${sky('a3', '#7fb6dc', '#e9f1ee')}${R(0, 88, 100, 45, '#3f86a5')}${C(62, 60, 6, '#fff')}</g>` },
  { id: 'i-door', name: 'Doorway silhouette', tip: 'Shoot from the dark side toward the light. Tap exposure down until the person is just a shape.', zoom: 1, ev: -1, pose: 'w-doorarm', poseH: 0.72, when: ['bright-centre'],
    art: R(0, 0, 100, 133, '#17141b') + R(30, 26, 40, 92, '#f1d9b8') + man(50, 118, 66, '#17141b') },
  { id: 'i-shadow', name: 'Long shadow', tip: 'Turn your back to a low sun and point down. Let your shadow run through the frame from a corner.', zoom: 0.5, when: ['ground'],
    art: sky('a5', '#d9b98c', '#c59a68') + P('M58 133L40 72l-9-20 6-3 7 13-3-20a6 6 0 0 1 11-3l3 18 12-7 3 5-12 15 24 62Z', '#6b4a38') },
  { id: 'i-feet', name: 'Your feet, this place', tip: 'Use the widest lens, look straight down, and let your shoes come in from the bottom edge.', zoom: 0.5, when: ['ground'],
    art: sky('a6', '#cfd8d6', '#a9b8b6') + L('M0 30L100 12M0 66L100 48M0 102L100 84M36 0L56 133', '#93a4a3', 1.2) + R(33, 92, 13, 30, '#f7f4ee', 6.5) + R(53, 88, 13, 30, '#f7f4ee', 6.5) + R(32, 114, 15, 22, '#3f5673', 4) + R(52, 110, 15, 26, '#3f5673', 4) },
  { id: 'i-onething', name: 'One thing, plain sky', tip: 'Zoom in until only one subject is left. Crouch so the sky is behind it, not a building.', zoom: 4, when: ['sky', 'detail'],
    art: sky('a7', '#3f86d6', '#a9d1f2') + L('M56 133V58', '#5b4636', 3) + P('M40 34h34v26H40Z', '#f0b429') + L('M50 50l7-8 7 8', '#3a2c12', 3) },
  { id: 'i-up', name: 'Look straight up', tip: 'Stand in the middle of trees or towers and point the phone at the sky. Leave a gap in the centre.', zoom: 0.5, when: ['tall'],
    art: sky('a8', '#8fc4ea', '#d5ebf7') + P('M0 0H36L46 48 22 60 0 44Z', '#5c6b7d') + P('M100 0V60L64 54 58 34 70 0Z', '#76879a') + P('M0 133V84L36 78 46 92 40 133Z', '#4a5868') + P('M100 133V82L62 80 58 96 66 133Z', '#64748a') },
  { id: 'i-layers', name: 'Something up close', tip: 'Hold the phone low behind flowers or grass. A close, soft layer in front makes the view look deep.', zoom: 2, when: ['green', 'horizon'],
    art: sky('a9', '#9cc9e4', '#eef4ec') + P('M0 84L30 58 52 78 74 50 100 80V133H0Z', '#6f93a8') + R(0, 92, 100, 41, '#6d9a62') + [[14, 112, 9], [38, 122, 11], [66, 116, 10], [90, 124, 12]].map(([x, y, r]) => C(x, y, r, '#e4574f') + C(x, y, r * 0.35, '#ffd9a0')).join('') },
  { id: 'i-path', name: 'Let a line lead', tip: 'Find a path, rail or wave edge. Start it in a corner and let it end at your subject.', zoom: 1, pose: 'w-walk', poseH: 0.34, when: ['diagonal', 'rail'],
    art: sky('b1', '#a8cfe2', '#f3ead8') + R(0, 62, 100, 71, '#8aa873') + P('M0 133H52Q40 96 66 62H61Q14 92 0 122Z', '#e9d9b9') + man(63, 68, 20, '#38455c') },
  { id: 'i-glitter', name: 'Sun path on water', tip: 'Line up with the bright strip on the water and keep it upright. Wait for a boat, bird or swimmer to cross it.', zoom: 4, ev: -0.7, when: ['glints', 'water'],
    art: sky('b2', '#f6a65a', '#e8794a') + C(50, 34, 9, '#fff3cf') + R(0, 48, 100, 85, '#8a4a4c') + [54, 62, 71, 81, 92, 104, 117].map((y, i) => R(50 - 5 - i * 2.4, y, 10 + i * 4.8, 3, '#ffdca0', 1.5)).join('') + P('M55 80h20l-4 6H59ZM64 78V62l9 16Z', '#3d2130') },
  { id: 'i-layerhills', name: 'Stacked hills', tip: 'Zoom in on hills or roofs behind each other. Haze makes every layer lighter than the one before it.', zoom: 4, when: ['horizon', 'layers'],
    art: sky('b3', '#f7d9c0', '#f3e8e0') + P('M0 62L26 46 50 60 76 42 100 58V133H0Z', '#c9bccb') + P('M0 84L30 66 58 82 84 68 100 78V133H0Z', '#9a8fae') + P('M0 108L22 92 54 106 80 92 100 102V133H0Z', '#5f5a80') },
  { id: 'i-mirror', name: 'Puddle mirror', tip: 'Turn the phone upside down so the lens almost touches the water. Put the waterline in the middle.', zoom: 1, when: ['water', 'reflection'],
    art: sky('b4', '#bcd6ea', '#e9f0f4') + P('M18 66V34H34V66ZM40 66V20H58V66ZM64 66V42H84V66Z', '#4d5f7a') + R(0, 66, 100, 67, '#8fabc0') + P('M18 67V99H34V67ZM40 67V113H58V67ZM64 67V91H84V67Z', '#6a7f98') },
  { id: 'i-stairs', name: 'Couple on the stairs', tip: 'Shoot from the bottom step. Hold hands, walk down slowly, and look at each other, not at the camera.', zoom: 1, pose: 'c-stairdown', poseH: 0.86, when: ['stairs'],
    art: sky('b5', '#efe4d4', '#d8c7b0') + [0, 1, 2, 3, 4, 5].map(i => R(0, 62 + i * 12, 100, 11, i % 2 ? '#bfae96' : '#cbbba4')).join('') + man(38, 104, 46, '#2f3a50') + man(62, 92, 42, '#a8485a') },
  { id: 'i-bench', name: 'Bench from behind', tip: 'Stand behind the bench at sitting height. Lean your heads together and let the view fill the top half.', zoom: 2, pose: 'c-benchback', poseH: 0.7, when: ['bench', 'horizon'],
    art: sky('b6', '#f5cf9f', '#f0e2c4') + R(0, 70, 100, 63, '#7f9b78') + C(43, 72, 6, '#5b4636') + C(55, 74, 6, '#c08a4f') + R(33, 79, 18, 16, '#e8eef4', 5) + R(50, 80, 17, 15, '#b05a5a', 5) + R(14, 92, 72, 5, '#5d4a3a', 1) + R(14, 100, 72, 5, '#5d4a3a', 1) + R(20, 92, 4, 32, '#4b3b2e') + R(76, 92, 4, 32, '#4b3b2e') },
  { id: 'i-laugh', name: 'Caught laughing', tip: 'Hold the phone at arm’s length, cover a laugh with your other hand, and take three quick shots.', zoom: 1, front: true, pose: 's-laugh', poseH: 0.95, when: [],
    art: sky('b7', '#9fb8a0', '#dfe6d2') + C(50, 58, 21, '#e8b896') + P('M27 54a23 23 0 0 1 46 0q-12-9-23-9t-23 9Z', '#4a3428') + C(42, 56, 1.8, '#2c2020') + C(58, 56, 1.8, '#2c2020') + R(37, 64, 26, 13, '#d79f7c', 6.5) + P('M16 133Q18 90 50 86T84 133Z', '#33425c') }
];
const url = {};
const ideaURL = i => url[i.id] || (url[i.id] = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 133" width="600" height="798">${i.art}</svg>`));
window.SightlineIdeas = { IDEAS, ideaURL };
})();
