# Rasterly — “Not a Screenshot” (campaign poster)

A portrait advertising poster for **Rasterly**, the code-to-image tool. Built entirely with HTML/CSS/SVG and rendered through Rasterly’s own engine.

![poster](./poster.png)

## Concept

The poster is a **print proof that is secretly a browser export**. Crop marks, registration targets, a colour bar and production annotations frame a single halftone disc — the “graphic” pulled straight out of code. The headline states the claim, the annotations prove the medium:

> **NOT A SCREENSHOT.**
> Designs written in code, rendered in a real browser and exported as true graphics. No cropping. No redrawing.

The visual argument is the object itself: it looks printed, but it was rendered by Chromium at 2× and exported as a PNG. The halftone disc is original artwork generated as SVG (a grid of dots with a light falloff), standing in for the “image” that code produces.

## Design system

- **Palette** — paper `#F2EFE6`, ink `#101010`, ultramarine `#1F3BFF`, vermilion `#FF3B00` (used only for the headline period and the colour bar). CMYK process chips in the footer.
- **Typography** — a disciplined three-role pairing, all served locally:
  - Display: **Anton** (headline, 160px, tight leading).
  - Text: **Archivo** (subcopy, labels, 400–700).
  - Annotation: **JetBrains Mono** (kickers, metadata, vertical label).
- **Grid** — 1080 × 1350 artboard, 72px margins, 12-column discipline, hairline rules, corner crop marks.
- **Texture** — subtle SVG `feTurbulence` grain at 7% multiply; no stock photography.
- **Image treatment** — the halftone disc bleeds off the right edge and is cropped by the footer band, so it reads as a printed plate rather than a floating shape.

## Assets & licences

- `assets/halftone-disc.svg` — original, generated for this poster (no third-party rights).
- `assets/fonts/*.woff2` — Anton, Archivo, JetBrains Mono, all **SIL Open Font License 1.1**, sourced from Google Fonts and stored locally so the render is self-contained.
- No third-party photography is used. This is deliberate: it keeps the piece licence-clean and guarantees the render is identical everywhere.

## Files

```
rasterly-campaign/
  index.html            # the poster (fixed 1080×1350 artboard)
  render.mjs            # renders 1× and 2× via the Rasterly engine
  poster.png            # 2160 × 2700 (2×) export
  poster-1x.png         # 1080 × 1350 (1×) export
  assets/
    halftone-disc.svg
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

## Inspection note

The render was verified programmatically (no missing assets, fonts loaded, no text overflow, palette/texture coverage) rather than by eye, because the authoring model does not accept image input. Geometry checks confirmed: headline 749px wide inside the 936px measure, subcopy clear of the disc, footer band 200px, and `missingAssets: []` on both exports.