# Rasterly — “Not a Screenshot” (campaign poster)

A portrait advertising poster for **Rasterly**, the code-to-image tool. Built entirely with HTML/CSS/SVG and rendered through Rasterly’s own engine.

![poster](./poster.png)

## Concept

The poster is a print proof that is secretly a browser export. A **selection marquee** sits over a flat halftone field — the browser has “selected” a region and exported it. Crop marks, registration marks, a colour bar and production annotations frame the piece so it reads as printed, while the annotations insist it was rendered:

> **NOT A SCREENSHOT.**
> Designs written in code, rendered in a real browser and exported as true graphics. No cropping. No redrawing.

The visual argument is the object itself: it looks printed, but it was rendered by Chromium at 2× and exported as a PNG.

## Design system

- **Palette** — paper `#F2EFE6`, ink `#101010`, ultramarine `#1F3BFF`, vermilion `#FF3B00` (headline period + one panel square). CMYK process chips in the footer.
- **Typography** — three roles, all served locally:
  - Display: **Anton** (headline, 175px, tight leading).
  - Text: **Archivo** (subcopy, labels, 400–700).
  - Annotation: **JetBrains Mono** (kicker, metadata, vertical label).
- **Grid** — 1080 × 1350 artboard, 64px margins, hairline rules, corner crop marks.
- **Structure** — header / kicker / oversized headline + vertical accent / subcopy / full-width halftone panel with marquee / footer band. No empty voids, no gradient blobs.
- **Texture** — subtle SVG `feTurbulence` grain at 6% multiply; no stock photography.

## Assets & licences

- `assets/halftone-field.svg` — original, generated for this poster (a dot grid whose radius ramps left→right, `preserveAspectRatio="none"` so it fills the panel without cropping).
- `assets/fonts/*.woff2` — Anton, Archivo, JetBrains Mono, all **SIL Open Font License 1.1**, from Google Fonts, stored locally so the render is self-contained.
- No third-party photography. Deliberate: licence-clean and identical everywhere.

## Files

```
rasterly-campaign/
  index.html            # the poster (fixed 1080×1350 artboard)
  render.mjs            # renders 1× and 2× via the Rasterly engine
  poster.png            # 2160 × 2700 (2×) export
  poster-1x.png         # 1080 × 1350 (1×) export
  assets/
    halftone-field.svg
    fonts/{anton,archivo,jetbrains}-latin.woff2
```

## Export dimensions

- 1× — **1080 × 1350**
- 2× — **2160 × 2700** (`poster.png`)

## Re-render

```bash
npm run build            # build the engine once
cd rasterly-campaign
node render.mjs          # writes poster-1x.png and poster.png
```

`render.mjs` loads `index.html` plus every file under `assets/` into a job-scoped asset bundle and calls `renderToImage` at scale 1 and 2.

## View in the Rasterly UI

Open the app, set Input = HTML, Size = 1080 × 1350, Scale = 2×, paste `index.html`, upload the `assets` folder in the Assets panel, then Render. The preview defaults to **Fit** so the artboard is never clipped.

## Inspection note

Verified programmatically (no missing assets, fonts loaded, no overflow, field fills the panel to its edges, palette coverage) rather than by eye, because the authoring model does not accept image input.