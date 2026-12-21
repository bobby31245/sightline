'use strict';
/* Beautiful spots nearby. Asks Wikimedia Commons (free photos that know where they were taken) and Wikipedia (names of landmarks) what is around you, and lets the
   view meter judge the photos. Runs only after a tap: your position goes to Wikimedia, nothing else does, and no camera picture ever leaves the phone. */
(() => {
const R = 6371000, rad = a => a * Math.PI / 180;
/** Metres and compass direction (0 = north) from a to b, both { lat, lon }. */
function way(a, b) {
  const p = rad(b.lat - a.lat), q = rad(b.lon - a.lon), s = Math.sin(p / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(q / 2) ** 2;
  return { m: 2 * R * Math.asin(Math.sqrt(s)), dir: (Math.atan2(Math.sin(q) * Math.cos(rad(b.lat)), Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(q)) * 180 / Math.PI + 360) % 360 };
}
const api = (host, q) => fetch(`https://${host}/w/api.php?` + new URLSearchParams({ action: 'query', format: 'json', origin: '*', ...q })).then(r => { if (!r.ok) throw new Error(r.status === 429 ? 'busy' : 'net'); return r.json(); });
/** A place by name: { lat, lon, name } or null. Dutch Wikipedia first, then English. */
async function find(name) {
  for (const host of ['nl.wikipedia.org', 'en.wikipedia.org']) {
    const d = await api(host, { generator: 'search', gsrsearch: name, gsrlimit: 5, prop: 'coordinates' }), g = Object.values(d.query?.pages || {}).sort((a, b) => a.index - b.index).find(p => p.coordinates);
    if (g) return { lat: g.coordinates[0].lat, lon: g.coordinates[0].lon, name: g.title };
  }
  return null;
}
/** Rounded to about 100 metres before it's sent. */
const coarse = p => `${p.lat.toFixed(3)}|${p.lon.toFixed(3)}`;
/** Photos taken around p: [{ title, thumb, page, lat, lon, heading, m, dir }], and landmarks: [{ name, lat, lon, m, dir }]. */
async function around(p, radius = 1500) {
  const [a, b] = await Promise.all([
    api('commons.wikimedia.org', { list: 'geosearch', gscoord: coarse(p), gsradius: radius, gslimit: 500, gsnamespace: 6 }),
    api('en.wikipedia.org', { list: 'geosearch', gscoord: coarse(p), gsradius: Math.min(5000, radius * 2), gslimit: 60 }).catch(() => null)]);
  const all = (a.query?.geosearch || []).map(g => ({ id: g.pageid, lat: g.lat, lon: g.lon, ...way(p, g) })).sort((q, r) => q.m - r.m);
  // spread over the area: a few photos for each patch of about 110 metres, patch by patch
  const cell = new Map(); for (const g of all) { const k = Math.round(g.lat * 1000) + ',' + Math.round(g.lon * 620); (cell.get(k) || cell.set(k, []).get(k)).push(g); }
  const pick = []; for (let n = 0; n < 4 && pick.length < 48; n++) for (const L of cell.values()) if (L.length > n && pick.length < 48) pick.push(L[Math.floor(n * L.length / 4)]);
  if (!pick.length) return { photos: [], marks: [] };
  const d = await api('commons.wikimedia.org', { pageids: [...new Set(pick.map(g => g.id))].join('|'), prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiextmetadatafilter: 'Artist|LicenseShortName|GPSImgDirection', iiurlwidth: 330 });
  const photos = pick.map(g => { const q = d.query?.pages?.[g.id], i = q?.imageinfo?.[0]; if (!i || i.mime !== 'image/jpeg' || Math.min(i.width, i.height) < 700 || /luchtfoto|aerial|drone|satellite|\bmap\b|plattegrond|interieur|interior/i.test(q.title)) return null; const x = i.extmetadata || {}, h = parseFloat(x.GPSImgDirection?.value); return { ...g, title: q.title.replace(/^File:|\.\w+$/g, '').replace(/_/g, ' '), thumb: i.thumburl, page: i.descriptionurl, by: (x.Artist?.value || '').replace(/<[^>]*>/g, '').trim().slice(0, 40), licence: x.LicenseShortName?.value || '', heading: Number.isFinite(h) ? h : null }; }).filter(Boolean);
  return { photos, marks: (b?.query?.geosearch || []).map(g => ({ name: g.title, lat: g.lat, lon: g.lon, ...way(p, g) })) };
}
/** The most beautiful ones, spread over places. judge: picture → 0..1. step: called with the share done. */
async function best(photos, judge, step = () => {}, n = 8) {
  const near = photos.slice(0, 40); let k = 0;
  const load = async q => { try { const im = new Image(); im.crossOrigin = 'anonymous'; im.src = q.thumb; await im.decode(); q.score = await judge(im); } catch { q.score = 0; } step(++k / near.length); };
  for (let i = 0; i < near.length; i += 4) await Promise.all(near.slice(i, i + 4).map(load)); // a few at a time
  const out = []; for (const q of near.sort((a, b) => b.score - a.score - (b.m - a.m) / 20000)) if (q.score > 0.3 && !out.some(o => way(o, q).m < 40)) { out.push(q); if (out.length >= n) break; }
  return out;
}
/** A landmark in the direction you look: within 20 degrees, near ones first. */
const ahead = (marks, heading) => marks.filter(k => k.m > 25 && Math.abs((k.dir - heading + 540) % 360 - 180) < 20).sort((a, b) => a.m - b.m)[0] || null;
/** What stands behind you in that photo: the landmark its camera looked at, seen from where it was taken. */
const behind = (marks, q) => q.heading == null ? null : ahead(marks.map(k => ({ ...k, ...way(q, k) })).filter(k => k.m < 600), q.heading);
const walk = q => `https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${q.lat.toFixed(6)},${q.lon.toFixed(6)}`;
const metres = m => m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`;
const towards = h => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(h / 45) % 8];
window.SightlineSpots = { find, towards, way, around, best, ahead, behind, walk, metres };
})();
