# Painting data

`works.json` is **generated** — do not edit it by hand. Edit the photos and `overrides.json`, then run (from the project root):

```sh
node tools/build-works.mjs          # fast: only changed photos are re-encoded
node tools/build-works.mjs --force  # re-encode all images
```

## Add a painting
Drop the photo into `assets/paintings/Large/`, `Medium/` or `Small/`, named `<rank> <Title>.jpg` (e.g. `7 Harbour.jpg`). Rank 1 is shown first in its group. Rerun the script.

A multi-panel work uses one integer rank with a decimal per panel: `5.1 Abstract Part 1.jpg`, `5.2 Abstract part 2.jpg` → one work titled "Abstract" with two panels ("Part N" is stripped from the title).

## Delete a painting
Delete its photo and rerun. Its `assets/works/<id>/` folder is removed automatically; also delete its entry in `overrides.json`.

## Re-rank
Rename the number in the filename and rerun. Ids are `<group>-<rank>` (e.g. `medium-3`), so when a rank changes, move its `overrides.json` entry to the new id.

## Real details (size, price, medium, year, status, description)
Add an entry to `overrides.json` keyed by id:

```json
"large-1": {
  "medium": "Acrylic on canvas",
  "year": 2024,
  "price": 600,
  "status": "available",
  "heightIn": 72,
  "widthIn": 48,
  "description": "A sentence or two about the painting."
}
```

- `status`: `available`, `reserved` or `sold`. `price: null` shows "Price on request".
- Sizes go in **inches** (`heightIn`, `widthIn`) or **cm** (`heightCm`, `widthCm`). The site shows the unit you used, with the other unit as a secondary line: inches as "72 × 48 in" (cm alongside: "183 × 122 cm"), cm as "90 × 60 cm". Inches are converted exactly (× 2.54); in `works.json` the work gets `sizeUnit: "in"`, `widthIn`/`heightIn` and exact `widthCm`/`heightCm` (e.g. 182.88), which drive the wall scale, the 3D rooms and the AR model.
- Until a size is given, sizes are estimates from the photo (Large 90 cm, Medium 56 cm, Small 30 cm on the long side) and shown with "≈". Giving a size marks it confirmed (add `"sizeConfirmed": false` to keep the ≈).
- Diptychs: give per-panel sizes, `"panels": [{ "heightIn": 24, "widthIn": 18 }, { "heightIn": 24, "widthIn": 18 }]` (or `widthCm`/`heightCm`), and optionally `"gapCm"`; the overall size is computed and each panel keeps its own `heightIn`/`widthIn`. The price is for the whole set.
- `panels[].imageCm: [w, h]` is the size the photo is shown at: fitted inside the stated canvas size at its own proportions (never cropped or stretched), so it can be slightly smaller than the stated size if the photo is a little narrower or wider than the real canvas.
- `framedCm: [w, h]` is the outer size with the black frame. The frame **hugs the photo** with even faces on all four sides: each panel's `imageCm` + 4.8 cm per axis (0.6 cm shadow gap + 1.8 cm face per side); multi-panel works add `gapCm` between the frames. Labels keep her stated size (`widthCm`/`heightCm`, `widthIn`/`heightIn`).

## Generated images
Per panel, in `assets/works/<id>/` (multi-panel works prefix `p1-`, `p2-` …), all with camera/GPS metadata removed. The table shows each file's field in `panels[].image` and its long edge:

| file | field | long edge | pixel size field |
|---|---|---|---|
| `full.jpg` | `full` | 2400 px | `px` |
| `wall.jpg` | `wall` | 1200 px | `wallPx` |
| `wall-sm.jpg` | `wallSm` | 700 px | `wallSmPx` |
| `thumb.jpg` | `thumb` | 480 px | — |

Images are never enlarged, so a small source photo gives smaller files.

Each work also gets `assets/works/<id>/model.glb` (work-level field `model` in `works.json`) for "See it on your wall" phone AR (Android Scene Viewer / model-viewer `ar-placement="wall"`). It is a glTF 2.0 binary in metres: each panel at the work's size (estimated or from `overrides.json`), front textured with that panel's whole `wall.jpg` (never cropped), in a satin-black floater frame — 0.6 cm dark shadow gap, 1.8 cm frame face, 4 cm deep, painting surface 0.8 cm behind the frame front. The back of the frame is at z = 0 and the model is centred on x/y; multi-panel works are framed separately with `gapCm` between the frames' outer edges. `framedCm: [w, h]` in `works.json` is the outer frame size (painting + 4.8 cm per axis; use it for wall-fit checks), while `widthCm`/`heightCm` stay the painting's own size. Models are rebuilt automatically when a `wall.jpg`, `overrides.json` or the script changes, so after entering a real size just rerun the script.

## Site text
`site.json` holds the artist name, email, intro line, the "Meet the artist" paragraphs (`about`), the shipping note, the newsletter settings and the social links. It contains personal contact details, so it is git-ignored; `site.example.json` is the template to copy from. Replace every `TODO:`.
- `newsletter.formAction`: the sign-up form URL from your newsletter provider (Brevo, Mailchimp, Buttondown, MailerLite …). While it is empty, "Sign Up" opens an email to `email` instead.
- `socials`: full URLs for `instagram`, `youtube`, `facebook`. An icon appears in the footer only once its URL is filled in.

## Deploying
These are listed in the project's `.gitignore` on purpose, so they never end up in a code repository:
- `assets/paintings/` (full-resolution originals), `assets/works/` (the images and 3D models made from them) and `assets/brand/` (signature and drawings)
- `assets/splats/**/*teaser*.jpg` (3D room previews that show the paintings hanging)
- `data/site.json` (email and social links)
- keys and secrets (`.env`, `*.key`, `secrets/` …), which must never be committed

Upload these to the web host directly (or keep them in a private place); without them the site has no images, previews or contact details. Room previews can be re-rendered from the 3D rooms at any time.

## Credits
Brush cursor (`assets/ui/brush-cursor*.svg`): [Phosphor Icons](https://phosphoricons.com) "paint-brush", MIT, © 2023 Phosphor Icons; click paint drops: [Paint Engine](https://github.com/alexandrewillame/paint-engine) by Alexandre Willame, MIT (`js/vendor/paint-engine.js`, licence in `js/vendor/paint-engine.LICENSE`). 3D rooms: Gaussian-splat captures from [SuperSplat](https://superspl.at), CC BY 4.0; titles, authors and changes for each room are in `assets/splats/rooms.json` and shown in the room overlay.
