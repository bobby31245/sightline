# Handoff: continuing Sightline on the laptop

This file lets a new Claude session pick up where the previous (cloud) session stopped.
Read it fully before changing anything. The owner speaks Dutch and English; answer in the language they write in.

## What Sightline is

A Home Screen web app (PWA) for iPhone, hosted on GitHub Pages. It was inspired by screen recordings of a
third-party camera app the owner sent. It must stay an original app: don't copy that app's name, branding or look.

- You point the camera. **Live mode** marks good shots, details worth zooming in on, and spots for a solo or couple photo.
- **✦ scan** suggests a composition box; the app guides you to zoom and aim, locks on, and you shoot.
- An **editor** has looks, adjustments, effects, frames (including a white *Caption* frame) and crop ideas.
- A **pose library** shows 3D-looking mannequins (SVG) you can lay over the viewfinder.
- **Scene-aware poses**: Live mode finds walls, ledges and railings and suggests poses that use them (lean on the wall, sit on the ledge, lean on the rail). Tapping a spot shows a row of matching poses.

No build step: plain HTML, CSS and JavaScript. Everything runs on the phone; there is no server and no AI API.

## Files

| File | What's in it |
| --- | --- |
| `index.html` | Screens: start, camera (`#cam`), editor, gallery, poses, plus sheets and toasts |
| `style.css` | Dark UI. Yellow `--y:#ffd60a`, green `--g:#30d158` |
| `app.js` | Everything else (one IIFE, about 2,100 lines): camera, lenses, zoom, tracker, scene analysis, live mode, poses on the viewfinder, capture, editor, gallery |
| `poses.js` | Mannequin renderer (joint angles → shaded SVG) and the hand-made pose library |
| `poses-photo.js` | Generated: 64 poses traced from example photos (category *From photos*). Don't edit by hand; regenerate with `tools/` |
| `sw.js` | Service worker. **Bump `VERSION` on every release** (currently `sightline-v5`) so phones get the update |
| `manifest.webmanifest`, `icons/` | PWA install data |
| `tools/` | Python scripts used to collect examples and trace poses (see below) |

Useful landmarks in `app.js` (search for these names):

- `analyze()`: saliency, edges and integral images of a frame. `shotsFrom()`, `detailsFrom()`, `findSpot()`.
- `describe()`: names a find ("lit diagonal edge", "golden glints") and gives a tip, a leading line and an exposure hint.
- `findProps()`: Hough-line detection of walls, ledges and rails, with texture, sky and steadiness checks, and a horizon from vanishing points. `placeOnProp()` sizes and places a pose on a prop using perspective. `PROP_POSE` holds the default poses.
- `liveAnalyze()`, `renderLive()`, and the live click handler: live markers. `showPoseIdeas()` and `refitPose()`: the row of pose choices.
- `sharpCapture()` and `locate()`: for zoomed shots, try the camera's own zoom or the telephoto lens, then align against the live frame.
- `STYLES`, `applyExposure()`, `styleAdjust()`: exposure and colour styles, carried into the editor as adjustments.
- `window.__sightline`: test hook exposing internals.

Pose format (`poses.js`): angles in degrees on screen, `0` = down, `180` = up. The box is 100 × 133.
Each figure has:

- `g` (`'m'`/`'f'`), `x,y` (pelvis), `t` (torso), `h` (head tilt), `sh`/`hip` (shoulder and hip line tilt), `turn` (−1..1, facing picture-left or picture-right)
- limbs `la, ra, ll, rl` = `[upper, lower, upperLen, lowerLen, behind, handOrFootAngle]`. A length below 1 means the limb points toward the camera.

Pose extras: `seat: [x0, x1, y]`, `wall: x` (wall on the left), `rail: [y, inFront]`, `fit: 'wall' | 'ledge' | 'rail'`, `tags`.

## How it was tested

1. Serve the folder with `python -m http.server 8765` and open `http://localhost:8765/`.
2. In the cloud, Playwright Chromium was used with a fake camera:
   - Pass `--use-fake-ui-for-media-stream`, `--use-fake-device-for-media-stream`, and `--use-file-for-fake-video-capture=<file>.y4m`.
   - Make the `.y4m` from a photo with ffmpeg.
   - Use a 390 × 844 mobile viewport.
3. Check for console errors in each flow:
   - start → camera → scan → lock → editor (looks, adjust, frames, crop) → save → poses → gallery
   - live mode: tap a spot, then pick from the pose row
4. Nothing has been tested on a real iPhone yet. Safari's support for zoom and lens control in `getUserMedia` is limited and differs by iOS version; all of that code detects what's available and falls back.

## Publishing (still to do by the owner)

The repo `bobby31245/sightline` is **private**, so GitHub Pages isn't on yet. The owner must:

1. Settings → General → Danger Zone → Change visibility → **Public** (free Pages needs it).
2. Settings → Pages → Deploy from a branch → `main` / `(root)` → Save.
3. On the iPhone, open `https://bobby31245.github.io/sightline/` in Safari, then Share → **Add to Home Screen**.

## Why this moved to the laptop

The owner wants a session that can use their **logged-in browser** to look at Instagram, TikTok, Google and Pinterest
for pose and photo ideas. The cloud session couldn't do that:

- Instagram returned HTTP 429.
- TikTok only serves a JavaScript shell.
- Google image search gave nothing usable.
- Pinterest worked without login.

Accounts the owner pointed to: Instagram **@shootframed**. Also a "pubity" carousel, *What I see → What I take*: tight crops of single subjects such as a cactus against the sky, a ship's wheel, a sign against the sea, and an alley gap with the sea.

Be gentle with those sites: look at a handful of pages, don't mass-scrape, and never ask for or type the owner's password.

## Collecting examples and tracing poses (`tools/`)

1. `pinterest_grab.py <outdir>`: downloads 236 px Pinterest search images into `poses_women`, `poses_men`, `poses_couples` and `scenery`. About 25 images per query; edit the query lists to add more.
2. `pose_extract.py <corpus> pose_landmarker_full.task landmarks.json`:
   - Needs `pip install mediapipe`.
   - Get the model from `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task`.
   - On Linux it also needs `libegl1`.
3. `pose_convert.py landmarks.json photo_poses.json`: turns landmarks into mannequin joint angles, with turn, behind and foreshortening. It filters for full-body visibility, names poses from features, and keeps a varied set (30 women, 30 men, up to 20 couples).
4. Write the result as `window.SIGHTLINE_PHOTO_POSES = {...}` into `poses-photo.js` (drop the `src` field), bump `sw.js`, and test.

Last run: about 850 pose photos and 380 scenery photos. About 220 pose photos were usable. Only 6 couple photos showed both bodies clearly, so couples are the weak spot.

## Open ideas and known weak spots

- **More couple poses**, from couple photos where both full bodies are visible.
- **Scene-aware poses on real scenes**: on 320 scenery photos the prop finder placed a pose in about 30%.
  - Some false finds are photo borders and poles.
  - Golden wave stripes can still read as a ledge.
  - The horizon (perspective sizing) was found in only 4 of 320; otherwise a default eye level is used.
- **More poses for stairs, benches and doorways**; a "back against a flat wall" pose (wall behind, not beside).
- **The detail finder misses some small subjects** (it missed a cherry in a box in the pubity examples).
- **Exposure** is applied to the picture, not the sensor, unless Safari exposes `exposureCompensation`.
- **The owner's iPhone model is unknown.** It decides telephoto quality (4× and 8×).

## Working rules the owner expects

- Commit with clear messages and push to `main` so the phone gets updates. Bump `sw.js` `VERSION` each release.
- Keep the app original (no copying of the inspiration app's name, logo or look).
- Test after changes and report honestly what was and wasn't verified.
