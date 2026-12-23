# Kirtana's art corner

Hi, I'm **Kirtana Bhat**, a computer science engineer and self-taught artist based in Germany. This website is my attempt at
learning to build with AI and upskilling myself. I made it by directing AI coding agents (Anthropic's
Claude, working as a small team of agents that built, reviewed and tested the site) and reviewing
everything they produced, from the true-scale wall to the 3D rooms.

> **My artwork is not in this repository.** My paintings, my signature and every image made from
> them are kept off GitHub on purpose (see [What's not in this repository](#whats-not-in-this-repository)).
> A fresh clone runs, but shows empty frames until those files are added.

## What the site does

**The wall (home page).** Every painting hangs on one plaster wall **at true relative scale**: the
72 × 48 in *Birds* really does hang six times as tall as a 12 × 9 in canvas. Each work is grouped by size
(Large, Medium, Small), ordered by my own ranking, and has a small museum-style label with
title, size, price and availability. A **Wall / List** switch turns the wall into a price list.

**Each painting's page.** Large image, size, price, *Reserve / Buy* (opens an email), a shipping
note, and two ways to picture it at home:

- **Step inside**: a full-screen walk-through of real rooms, captured in 3D as
  [Gaussian splats](https://en.wikipedia.org/wiki/Gaussian_splatting): a reading room, an attic
  bedroom, a gallery and a café terrace in Croatia. The painting hangs at its true size on a real
  wall, the other walls are filled with a curated arrangement of my work, and any painting can be
  swapped onto any wall. A light switch turns the room to evening light. Paintings that are too
  large for a room are offered the rooms they do fit.
- **See it on your wall**: phone AR. A true-size 3D model of the framed painting is placed on the
  visitor's own wall through the camera (Android Scene Viewer / WebXR, iPhone Quick Look). Desktop
  visitors get a QR code.

**Everything else.**

- Black floater frames drawn identically everywhere (wall, painting page, 3D rooms, AR), with the
  photo never cropped or stretched.
- A newsletter pop-up (once, 4 s after the first visit; not again for 14 days) and section.
- A *Get In Touch* contact page, a floating envelope that opens the newsletter, and draft privacy
  and terms pages.
- A paint-brush cursor whose clicks leave a short-lived splash of paint.
- A watercolour swash behind my name on hover, and my signature drawing itself on load.
- Optional quiet sounds, off by default.
- Keyboard navigable, with `prefers-reduced-motion` respected throughout.

## Running it locally

There is no build step and nothing to install: it is plain HTML, CSS and JavaScript modules.
Serve the folder with any static server and open it in a browser:

```sh
python3 -m http.server 4173
# then open http://127.0.0.1:4173
```

(Opening `index.html` straight from the disk does not work, because the pages load JSON with `fetch`.)

Before the first run, copy the settings template and fill it in:

```sh
cp data/site.example.json data/site.json
```

## Adding, removing or re-ranking paintings

The painting data is generated from a folder of photos by a small Node script that uses macOS `sips`
for image resizing.

1. Put each photo in `assets/paintings/Large/`, `Medium/` or `Small/`, named `<rank> <Title>.jpg`,
   e.g. `1 Birds.jpg`. Rank 1 is shown first. Panels of one work share a number: `5.1 …`, `5.2 …`.
2. Put real sizes, prices, titles and status in `data/overrides.json` (inches or centimetres).
3. Run:

   ```sh
   node tools/build-works.mjs
   ```

This writes `data/works.json`, the resized images (`assets/works/<id>/`) and the AR models
(`model.glb`). It strips all camera metadata, including GPS location, from every image. Reruns only
redo what changed. The full field reference is in [`data/README.md`](data/README.md).

Site text (intro line, *Meet the artist*, shipping note, email, social links, newsletter and contact
form settings) lives in `data/site.json`.

## Project structure

```
index.html          the wall, rooms teaser, Meet the artist, newsletter
work.html           a painting's page, the 3D room overlay and phone AR
contact.html        Get In Touch form
privacy.html        draft privacy policy (needs checking, see the notice on the page)
terms.html          draft terms of service

css/                base (tokens, header, footer), landing, work, contact, newsletter, cursor
js/
  data.js           loads works.json / site.json; size and price formatting
  landing.js        the true-scale wall and list view
  work.js, ar.js    painting page and phone AR
  room/             the 3D rooms: engine (Spark + three.js), hanging logic, frames, controls
  newsletter.js, envelope.js, contact.js, forms.js, footer.js
  paint-cursor.js   brush cursor paint drops
  sound.js          optional one-shot sounds (procedural, no audio files)
  vendor/           third-party code kept with its licence
data/
  works.json        generated painting catalogue (do not edit by hand)
  overrides.json    real sizes, prices, titles: edit this
  site.example.json template for site.json
  README.md         data reference and deployment notes
assets/
  splats/           the four 3D room scans, their placement data (rooms.json) and posters
  ui/               cursor graphics
tools/
  build-works.mjs   builds works.json, images and AR models from assets/paintings
  splat-probe.html  developer tool for aligning a 3D room and measuring its walls
```

## What's not in this repository

These are listed in [`.gitignore`](.gitignore) so they can never be published by accident:

| Path | What it is |
|---|---|
| `assets/paintings/` | full-resolution photos of my original paintings |
| `assets/works/` | every image and AR model made from them |
| `assets/brand/` | my signature and drawings derived from my work |
| `assets/splats/**/*teaser*.jpg` | 3D room previews, which show the paintings on the walls |
| `data/site.json` | my contact details (email, social links) |
| `.env`, `*.key`, `*.pem`, `secrets/` … | any keys or credentials |

To deploy, upload the code from this repository **plus** those folders and `data/site.json`
directly to the web host. The site has no server side; any static host works.

## Built with

| | |
|---|---|
| [Spark](https://sparkjs.dev) 2.4.0 + [three.js](https://threejs.org) 0.180.0 | rendering the Gaussian-splat rooms |
| [model-viewer](https://modelviewer.dev) 4.4.0 | phone AR |
| [uqr](https://github.com/unjs/uqr) 0.1.3 | the desktop QR code |
| [Paint Engine](https://github.com/alexandrewillame/paint-engine) 1.0.2 (MIT) | the click paint drops |
| [Phosphor Icons](https://phosphoricons.com) (MIT) | the brush cursor |
| [Gloock](https://fonts.google.com/specimen/Gloock), [Schibsted Grotesk](https://fonts.google.com/specimen/Schibsted+Grotesk) | type |

The 3D libraries load from a CDN only when a visitor opens a room or AR.

## Credits: 3D rooms

All four rooms are scans published on [SuperSplat](https://superspl.at) under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). I cropped, aligned and simplified them
for the web, and painted out the artworks that were already hanging in them. The full list of
changes is in `assets/splats/rooms.json`, and the credit is shown inside each room.

| Room | Scan | Author |
|---|---|---|
| Reading room | [Reading Room (No Lidar, Only Photos)](https://superspl.at/scene/9d370db9) | ethan3111 |
| Attic bedroom | [Modlinek Villa 02-room-green](https://superspl.at/scene/583ccae1) | andriishramko |
| Gallery | [zhouqian_gallery_small](https://superspl.at/scene/abbb0a8c) | moigus193m |
| Café terrace | [Restaurants garden in Trogir, Croatia](https://superspl.at/scene/4cd0937b) | tosolini |

## Copyright

My paintings and my signature are © Kirtana Bhat, all rights reserved, and are not part of this
repository. Third-party code and 3D scans keep their own licences as listed above.
