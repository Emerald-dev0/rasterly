# Rasterly

**Rasterly** turns source code into crisp images. Write HTML, CSS, React, JSX, TSX or a Next.js component — or point it at a URL — and export a pixel-perfect PNG, JPEG or WebP rendered in a real Chromium browser.

It is a small, self-hostable web app plus a reusable rendering engine and a CLI. No placeholders, no fake previews: every image is produced by an actual headless browser and post-processed with Sharp.

```
┌────────────────────────────┐   ┌────────────────────────────┐
│  Source code (editor)      │   │  Live preview              │
│  HTML · CSS · JSX · TSX · Next │ → │  zoom · fit · checkerboard │
│  or a URL                  │   │  dimensions · metadata     │
└────────────────────────────┘   └────────────────────────────┘
            │                                │
            └──────────►  Render  ◄──────────┘
                     Playwright + Chromium
                              │
                        Sharp (resize/encode)
                              │
                     PNG · JPEG · WebP  →  download
```

## Features

- **Code editor** (CodeMirror 6) with syntax highlighting for HTML, CSS, JSX, TSX and Next.js, sensible starter examples, `⌘/Ctrl+Enter` to render, copy/paste and autocomplete.
- **Real rendering engine** — determines input type, compiles JSX/TSX/Next.js with esbuild, builds a document, renders in isolated Chromium contexts, waits for fonts/images/first paint (no arbitrary fixed delays), captures, and encodes with Sharp.
- **Next.js support** — a dedicated `next` input type that understands `next/image`, `next/link`, `next/head`, `next/script`, `next/router`, `next/navigation`, `next/dynamic`, `next/document`, `next/config`, `next/font/google` and `next/font/local`, the `'use client'` directive, tsconfig path aliases (`@/*`, `~/*`), and CSS / CSS-module imports (injected into the render). `next/font/google` families are loaded at render time via Google Fonts.
- **Asset manager + resolution** — drag-and-drop files, multi-select, whole folders, or a ZIP project; thumbnails, sizes, types, copy/insert reference, remove/replace. Uploaded assets (PNG/JPG/WebP/GIF/SVG, WOFF/WOFF2/TTF/OTF, CSS/JS) are served to Chromium from a controlled local origin, so `./assets/man.png`, `/assets/logo.svg`, CSS `url(...)`, `@font-face` and React `src` all resolve with folder structure, spaces and nested paths preserved. Missing assets are reported, never silently substituted.
- **Live preview** with zoom (fit / 50% / 100% / 200%), checkerboard for transparency, dimension + size + timing metadata, loading and error states.
- **Export controls**: format, width/height, scale (1×/2×/3×), background color, transparent background, quality (lossy), full-page capture.
- **URL-to-image** with SSRF protection (blocks private/internal IPs, non-http(s) protocols, and configurable hosts), navigation timeouts and per-request network guards.
- **Reusable engine** with a clean programmatic API (`renderToImage`) independent of the frontend.
- **CLI** for scripting and CI.
- **Security-minded**: strict Zod validation, request size limits, execution timeouts, per-job browser context isolation, restricted network access, and no server-side file access from submitted code.

## Quick start

```bash
# 1. Install dependencies (also downloads Chromium for Playwright)
npm install

# 2. Copy env defaults (optional)
cp .env.example .env

# 3. Run the web app (server + Vite dev server)
npm run dev
# → open http://localhost:5173
```

The dev server proxies `/api` to the backend on `http://127.0.0.1:8787`.

### Production build

```bash
npm run build      # builds engine/server (tsc) and frontend (vite)
npm start          # serves API + built frontend on http://127.0.0.1:8787
```

## CLI usage

```bash
# Render a file
npx tsx src/cli/index.ts page.html -o out.png -f png -w 1200 --height 800

# Render JSX/TSX from stdin at 2× scale
cat component.tsx | npx tsx src/cli/index.ts --stdin -t tsx -s 2 -o comp.png

# Capture a URL (SSRF-protected)
npx tsx src/cli/index.ts https://example.com --full-page -o site.webp -f webp
```

Run `npx tsx src/cli/index.ts --help` for all options. After `npm run build` the CLI is available as `node dist/cli/index.js` (or `npx rasterly` when installed).

## Programmatic API

The engine is framework-agnostic and returns a predictable result.

```ts
import { renderToImage, closeSharedBrowser } from 'rasterly'; // or from './src/engine/index.js'

const result = await renderToImage({
  code: '<h1 style="color:#5b8cff">Hello</h1>',
  inputType: 'html',        // 'html' | 'css' | 'jsx' | 'tsx' | 'next' | 'url'
  format: 'png',            // 'png' | 'jpeg' | 'webp'
  width: 1200,
  height: 800,
  scale: 2,
  fullPage: false,
  transparent: false,
  backgroundColor: '#0f0f12',
  quality: 90,
});

result.buffer;     // Node.js Buffer of the encoded image
result.mimeType;   // e.g. 'image/png'
result.extension;  // 'png' | 'jpg' | 'webp'
result.metadata;   // { width, height, format, scale, bytes, durationMs, fullPage, transparent }

await closeSharedBrowser(); // release the shared Chromium process
```

A runnable example lives in [`examples/programmatic.ts`](./examples/programmatic.ts).

### Rendering Next.js components

Use `inputType: 'next'` to render a single Next.js page/component. The compiler resolves `next/*` imports to browser-safe shims, loads `next/font` families, applies tsconfig path aliases, and injects imported CSS.

```ts
const result = await renderToImage({
  inputType: 'next',
  format: 'png',
  width: 1200,
  height: 800,
  scale: 2,
  fullPage: false,
  transparent: false,
  backgroundColor: '#0f0f12',
  quality: 90,
  code: `
    'use client';
    import Image from 'next/image';
    import { Inter } from 'next/font/google';
    export default function Page() {
      const inter = Inter({ subsets: ['latin'] });
      return (
        <main className={inter.className}>
          <h1>Hello from Next</h1>
          <Image src="/logo.png" width={64} height={64} alt="logo" />
        </main>
      );
    }`,
});
```

**Next.js support scope:** it renders a single component/page, not a full Next app. Supported: `next/image`, `next/link`, `next/head`, `next/script`, `next/router`, `next/navigation`, `next/dynamic`, `next/document`, `next/config`, `next/font/google`, `next/font/local`, `'use client'`, tsconfig `paths` aliases, and `import './x.css'` / `*.module.css`. Not supported: server components running on the server, `next/og` `ImageResponse`, route handlers, middleware, and cross-file module graphs beyond relative/aliased imports (the entry is compiled with `resolveDir` = current working directory, so run the CLI from your project root to resolve local imports and `tsconfig.json`).

## HTTP API

### `POST /api/assets` (multipart/form-data)

Upload assets for a render job. Each file part's **field name is its relative path** (e.g. `assets/man.png`); a single `.zip` part named `archive.zip` is extracted safely (path traversal rejected, no scripts run). An optional `remove` field (JSON array of paths) excludes entries (used by the UI for removal/replacement).

```bash
curl -s -F "assets/man.png=@./man.png" http://127.0.0.1:8787/api/assets
# → { "assetId": "…", "entry": { "path": "index.html", "content": "…" }, "assets": [ … ] }
```

Assets live in an in-memory, job-scoped store keyed by an unguessable `assetId` (TTL-expired, never shared between jobs, never written to the server filesystem).

### `POST /api/render`

```jsonc
{
  "code": "<h1>Hi</h1>",
  "inputType": "html",
  "format": "png",
  "width": 1200,
  "height": 800,
  "scale": 1,
  "fullPage": false,
  "transparent": false,
  "backgroundColor": "#ffffff",
  "quality": 90,
  "assetId": "optional-upload-id"
}
```

Returns the image bytes with `Content-Type` set to the image MIME type and an `X-Rasterly-Metadata` header containing JSON metadata (including `missingAssets`). Errors return `{ "error": "<CODE>", "message": "...", "detail": "..." }` with an appropriate status (`400` invalid input, `403` SSRF/disabled, `404` expired asset bundle, `422` compilation, `504` timeout, `500` other).

`GET /api/health` → `{ "status": "ok", "version": "1.0.0" }`

### Example with curl

```bash
curl -s -X POST http://127.0.0.1:8787/api/render \
  -H 'Content-Type: application/json' \
  -d '{"code":"<h1>Hi</h1>","inputType":"html","format":"png","width":600,"height":300,"scale":1,"fullPage":false,"transparent":false,"backgroundColor":"#ffffff","quality":90}' \
  -o out.png
```

### Working with assets

Upload images/fonts (or a ZIP/folder) in the Assets panel, then reference them by their relative paths — Rasterly serves them to the browser automatically:

```html
<img src="./assets/man.png" alt="Business professional" />
```
```css
.hero { background-image: url("./assets/background.jpg"); }
```
```jsx
<img src="/assets/man.png" alt="Business professional" />
```
```css
@font-face { font-family: "BrandFont"; src: url("./assets/fonts/brand.woff2") format("woff2"); }
```

Folder structure, relative paths, nested directories and filenames with spaces are preserved. References resolve by exact relative path first; if an asset was added without its folder prefix (e.g. individual files), a **unique** basename match is used, so `./assets/logo.svg` still resolves to an uploaded `logo.svg`. Ambiguous duplicate basenames stay unresolved. Missing references are listed in the preview footer and in `X-Rasterly-Metadata.missingAssets` — they are never replaced with empty images. Public HTTPS assets keep working as before.

## Fonts

Designs often reference common faces (`font-family: Anton`, `Inter`, …) without embedding them. Headless Chromium has no system fonts, so text would fall back to a wider face and overflow/clip. Rasterly bundles **Anton, Inter and JetBrains Mono** (SIL OFL) and registers them in the render page only when the document does not already declare that family; uploaded font assets are also registered by filename. This keeps headlines and labels faithful without overriding a design’s own `@font-face`.

## Canvas sizing

The engine no longer forces the configured width/height onto `body`/`#root`, so a design’s own dimensions win.

- **Custom size** (full-page off): the output is exactly the configured `width × height`; the design is laid out in that canvas.
- **Full page** (full-page on): the capture is sized to the **visible painted content box** — elements that actually paint (backgrounds, borders, media, text), clipped by ancestor `overflow` — so an illustration that extends past an `overflow:hidden` frame does not add phantom width, while real overflowing artwork (transforms, absolute/fixed, wide SVGs) is preserved. A 1080 × 1440 design inside a 1200-wide config exports as **1080 × 1440** with no white strip; content shorter than the viewport has its height reduced. The toolbar shows height as **Auto** in full-page mode, and the preview metadata always reports the real output dimensions.

## Video export (HTML/CSS animation → MP4)

`renderToVideo({ code, inputType, format, width, height, fps, durationMs, mode })` renders an animation and encodes it with ffmpeg (system `ffmpeg`, or `FFMPEG_PATH`).

- **deterministic** (default): pauses CSS/Web Animations and steps `currentTime` + the page clock one frame at a time, then encodes — exact timing, no dropped frames.
- **realtime**: Playwright records the page, then converts WebM → MP4 (fallback for JS/canvas-heavy pages).
- Formats: `mp4` (H.264, `yuv420p`, fast-start) and `webm` (VP9).

```bash
npx tsx src/cli/index.ts anim.html --video --fps 30 --duration 3000 -o anim.mp4
```

API: `POST /api/video` (same asset model as `/api/render`, plus `fps`, `durationMs`, `mode`). Requires `ffmpeg` on the host.

## Rasterly Motion (code-first video)

Deterministic, frame-based motion rendering for HTML/CSS/JS/React compositions, with audio and lyrics support.

- **Runtime** — compositions get `window.RasterlyMotion` (`time, frame, fps, width, height, duration, audio, lyrics, timeline, onFrame`) and React hooks via `rasterly-motion` (`useMotion`, `useFrame`, `useAudio`, `useLyrics`).
- **Deterministic frames** — `page.clock` + Web Animations `currentTime`; the same frame always yields identical bytes.
- **Audio** — upload mp3/wav; per-frame RMS + 16-band Goertzel features are precomputed and exposed as `audio.energy/bass/mid/treble/spectrum`; audio is muxed into the MP4.
- **Lyrics** — user-provided `start-end text` lines; `lyrics.activeLine` resolved from the timeline.
- **Export** — frames stream into ffmpeg (no frame accumulation); progress + `AbortSignal` cancellation.

API:
- `POST /api/motion/frame` — `{ project, frame }` → PNG preview.
- `POST /api/motion/video` — `{ project, format, assetId? }` → MP4/WebM.

The Motion panel in the UI exposes audio, waveform, lyrics, frame preview and MP4 render.

## Audio Engine

Independent subsystem in `src/engine/audio/` (model, edit, graph/effects, render, encode, analysis, MIDI, decode, transport). 48 kHz stereo default; non-destructive project model; multitrack graph with volume/pan/mute/solo, EQ/compressor/delay/reverb, automation and a master limiter; offline render via `OfflineAudioContext` (same graph as preview); WAV (in-repo) and MP3 (ffmpeg) export; MIDI parse + synth/drum scheduling; per-frame analysis matching the Motion `AudioFeatures` contract. Assets are served from the existing job-scoped store via `GET /api/assets/:assetId/file`; `POST /api/audio/render` renders a mix (WAV/MP3). The Motion panel includes a compact transport, waveform and “Export mix”. Motion is untouched.

## Architecture

The rendering engine is fully decoupled from the frontend and lives in `src/engine`.

```
src/
  engine/                 # reusable, frontend-independent rendering engine
    types.ts              # public types + MIME/extension maps
    validation.ts         # Zod schemas for untrusted input
    input-parser.ts       # input-type detection + source analysis
    jsx-compiler.ts       # esbuild JSX/TSX/Next → IIFE bundle (React + next/* shims, CSS)
    document-builder.ts   # HTML document construction (fragments, CSS, React mount)
    browser.ts            # Chromium lifecycle + isolated context pool
    screenshot.ts         # navigation, network guard, wait strategy, capture
    image-processor.ts    # Sharp resize / flatten / encode
    ssrf.ts               # URL + DNS validation against private/internal ranges
    assets.ts             # asset bundle, path normalization, content types, missing detection
    errors.ts             # typed RenderError hierarchy
    render.ts             # renderToImage orchestrator (public API)
    index.ts              # public exports
  server/                 # Express API (Zod validation, static frontend, error mapping)
    app.ts                # routes: /api/assets (multipart), /api/render
    asset-store.ts        # job-scoped in-memory asset store (TTL, no disk)
    multipart.ts          # dependency-free multipart/form-data parser
    zip.ts                # safe in-memory ZIP extractor (no traversal, no exec)
  frontend/               # React + TS + Tailwind + CodeMirror SPA
    components/           # Header, SettingsBar, CodeEditor, PreviewPanel, AssetPanel
    lib/                  # api client + starter examples
  cli/                    # rasterly CLI
test/                     # unit + integration tests (Vitest)
examples/                 # programmatic usage
```

**Rendering pipeline:** `renderToImage` → normalize/validate config → (compile JSX | build document | validate URL) → isolated browser context → navigate/`setContent` → wait for `document.fonts.ready`, image decode and two animation frames + bounded network idle → `page.screenshot` → Sharp (flatten/resize/encode) → `RenderResult`.

The browser is a shared, lazily-launched Chromium process that hands out isolated contexts (bounded by `RENDER_CONCURRENCY`); every context is closed in a `finally` block.

## Configuration

Copy `.env.example` to `.env` and adjust. All variables are optional.

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `8787` | Backend port |
| `HOST` | `127.0.0.1` | Bind address |
| `CHROMIUM_EXECUTABLE_PATH` | _(bundled)_ | Use an existing Chromium/Chrome binary instead of Playwright's |
| `CHROMIUM_NO_SANDBOX` | `false` | Pass `--no-sandbox` (needed in some rootless/container environments) |
| `RENDER_CONCURRENCY` | `4` | Max concurrent render browser contexts. Requests above the limit are rejected. Valid positive integer. |
| `RENDER_TIMEOUT_MS` | `30000` | Default per-render timeout in milliseconds when request omits `timeoutMs`. Per-request `timeoutMs` overrides this value. Valid integer: 1000-120000. |
| `MAX_REQUEST_BYTES` | `12mb` | Max JSON body size |
| `ENABLE_URL_CAPTURE` | `true` | Allow the URL-to-image feature |
| `URL_ALLOWED_HOSTS` | _(empty)_ | Extra comma-separated hosts allowed for URL capture |
| `URL_BLOCKED_HOSTS` | _(empty)_ | Comma-separated hosts always blocked |

> The engine reads `CHROMIUM_EXECUTABLE_PATH` and `CHROMIUM_NO_SANDBOX` directly; the server reads the rest.

## Security considerations

Rasterly renders **untrusted** code and URLs, so it is built to contain that risk:

- **Isolation** — submitted code never runs in the backend process. It runs only inside a headless Chromium page, one isolated context per job, always closed afterward.
- **SSRF protection** — URL capture rejects non-`http(s)` protocols, literal and DNS-resolved private/loopback/link-local/multicast addresses, `localhost`, and configured blocked hosts. Redirects and subresources pass a network guard that aborts private/literal-internal targets and caps unique hosts.
- **Validation** — every request is validated with Zod (types, ranges, hex colors, size). Body size is capped.
- **Resource limits** — per-job execution timeouts, bounded context concurrency, and bounded waits (no unbounded `networkidle`).
- **No server file access** — submitted code cannot read the server filesystem; only the CLI reads local files, and only from its own arguments.
- **Asset isolation** — uploads are stored in memory under an unguessable `assetId` with a TTL, never on disk, and are only reachable by the job that created them. Assets are served to Chromium from a fake local origin (`http://rasterly-assets.local`) via request interception — no server filesystem is exposed. Paths are normalized (traversal, absolute and drive paths neutralized), types allow-listed, and sizes capped. ZIP extraction is in-memory and rejects path traversal; uploaded build scripts are never executed.
- **Safe rendering** — the document builder escapes `</script>` in injected CSS to prevent premature script termination.

**Limitations you must understand before exposing this publicly:**

- A browser is a powerful sandbox but not a security boundary against a determined attacker. Malicious pages can still consume CPU/memory, attempt to exploit Chromium, or exfiltrate data to allowed external hosts. Run Rasterly behind authentication, rate limiting, and OS/container sandboxing (e.g. a locked-down `--no-sandbox` container, seccomp, read-only FS) if it is internet-facing.
- URL capture can reach any **public** host; combined with open redirects this can be abused for traffic amplification. Keep `ENABLE_URL_CAPTURE=false` if you do not need it.
- DNS-rebinding between the initial validation and subresource fetches is mitigated but not eliminated; the network guard re-checks literal private targets on every request.

## Testing

```bash
npm test          # unit + integration (Vitest)
npm run typecheck # tsc --noEmit
npm run lint      # eslint
```

The suite (93 tests) covers HTML/CSS/JSX/TSX/Next.js rendering; PNG/JPEG/WebP export; custom dimensions, scale, transparency, full-page; asset rendering (nested paths, spaces, CSS backgrounds, SVG, local fonts, JSX refs, missing-asset reporting, duplicate names, cross-job isolation, cleanup); the `/api/assets` upload API (files, ZIP extraction, invalid types, path traversal, unknown asset id); SSRF blocking; and browser-context cleanup. Integration tests drive the real Playwright + Sharp pipeline and the real Express upload/render endpoints.

## Project status / known limitations

- Full-page capture uses the viewport width; very wide pages may need a larger `width`.
- External fonts/images load only when the network guard permits the host; offline renders fall back to system fonts.
- `scale` enlarges the captured bitmap (it does not re-render at a higher device pixel ratio), which is ideal for crisp exports but is a resize rather than a true HiDPI re-raster.
- URL capture is best-effort for dynamic pages; pages requiring interaction will not be scripted.
- Uploaded fonts are served and awaited via `document.fonts.ready`; a corrupt/unsupported font file will fall back to system fonts (the file is still served, not reported as missing). GIF assets render their first frame. ZIP extraction supports stored/deflate entries and rejects ZIP64 and encrypted archives.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md). Good first issues: more starter examples, additional wait strategies, Docker packaging, and a Playwright trace viewer.

## License

[MIT](./LICENSE) © Rasterly contributors.