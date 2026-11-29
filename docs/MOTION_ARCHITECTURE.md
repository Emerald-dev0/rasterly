# Rasterly Motion — Technical Architecture Proposal

Status: proposal for review. No motion code is implemented yet beyond the existing image/video engine.

## 1. Existing architecture (what we build on)

- `engine/page.ts` — one page-prep path: viewport, network guard, asset-origin routing, font registration. Shared by image and video.
- `engine/video.ts` — `renderToVideo` with two modes:
  - `deterministic`: pauses CSS/Web Animations, steps `currentTime`, drives `page.clock`, screenshots frames, encodes with ffmpeg.
  - `realtime`: Playwright `recordVideo` → ffmpeg.
- `engine/assets.ts` + `server/asset-store.ts` — job-scoped, in-memory asset bundles addressed by UUID; served from `http://rasterly-assets.local`.
- `engine/jsx-compiler.ts` — esbuild bundling for JSX/TSX/Next, with `next/*` shims and font registration.
- `server/app.ts` — `/api/render`, `/api/video`, `/api/assets`; Zod validation; static frontend.
- `frontend/` — React + TS + Tailwind + CodeMirror; editor, preview, assets, settings.

The motion system should be a **thin layer over this**, not a new stack.

## 2. Proposed motion architecture

```
project (Zod)  →  preparePage (clock installed)  →  inject motion runtime
      →  precompute audio features (per frame)  →  for each frame:
             set runtime time/frame/audio/lyrics
             set document.getAnimations() currentTime
             page.clock.runFor(1000/fps)
             screenshot JPEG → stream to ffmpeg stdin
      →  ffmpeg (image2pipe + optional audio) → MP4
```

Determinism comes from three controls already proven in `video.ts`: `page.clock`, Web Animations `currentTime`, and a per-frame loop. No screen recording in the default path.

## 3. Composition API

Inject `window.RasterlyMotion` before the composition runs:

```ts
interface RasterlyMotion {
  time: number; frame: number; fps: number;
  width: number; height: number; duration: number;
  audio: { currentTime: number; energy: number; bass: number; mid: number; treble: number; spectrum: Float32Array };
  lyrics: { lines: LyricLine[]; activeIndex: number; activeLine: string | null; progress: number };
  timeline: { duration: number; tracks: MotionTrack[] };
  onFrame(cb: (t: number) => void): () => void;
}
```

React bridge: alias `rasterly-motion` in esbuild to a virtual module exporting `useMotion`, `useAudio`, `useLyrics`, `useFrame`, implemented with `useSyncExternalStore` (no per-frame React state churn). Plain JS uses `RasterlyMotion.onFrame` or `requestAnimationFrame` (driven by the clock).

## 4. Frame evaluation

Per frame `i`, `t = i / fps`:
1. `runtime.time = t`, `runtime.frame = i`, audio/lyrics derived from `t`.
2. Pause all animations once; set `currentTime = t * 1000` each frame.
3. `page.clock.runFor(1000 / fps)` to advance `Date`, `performance.now`, timers and rAF.
4. Screenshot JPEG (quality ~90) and stream.

Non-deterministic sources (`Math.random`, live `AudioContext`) are documented; the runtime provides a seeded RNG and pre-analyzed audio so exports are reproducible.

## 5. Video encoding

- Spawn ffmpeg once:
  - video: `-f image2pipe -vcodec mjpeg -i -`
  - audio (optional): `-i <audio>`
  - `-c:v libx264 -pix_fmt yuv420p -crf 18 -movflags +faststart -c:a aac -shortest`
- Write each JPEG to stdin, respecting `drain` (backpressure). **No frame accumulation on disk or in memory.**
- Progress callback per frame; `AbortSignal` kills ffmpeg and closes the page.
- ffmpeg resolved from `FFMPEG_PATH` or PATH; a clear `RenderError` if absent.

## 6. Audio processing & synchronization

- Audio is an asset (mp3/wav) in the existing `AssetStore`.
- At render start, decode once in the page (`AudioContext.decodeAudioData`), then precompute **per-frame** features with a small in-repo radix-2 FFT (`engine/motion/fft.ts`, no dependency): energy, bass/mid/treble, 32-band spectrum.
- Features are stored as `Float32Array` indexed by frame; the runtime reads `features[frame]`. This makes audio-reactive frames reproducible and avoids live playback.
- Sync: composition `time` is the master clock; audio is sampled at `t + offset`. Lyrics use the same clock.

## 7. Lyrics & timeline data structures (Zod)

```ts
motionProjectSchema = {
  version: 1,
  width, height, fps, duration,
  audio?: { assetPath: string; offset: number; gain: number },
  lyrics: { start: number; end: number; text: string }[],
  timeline: { tracks: { id: string; kind: 'audio'|'lyrics'|'visual'; start: number; duration: number }[] },
  composition: { code: string; inputType: 'html'|'css'|'jsx'|'tsx'|'next' },
}
```

Lyrics are user-provided only; no retrieval of copyrighted text.

## 8. Memory & performance

- Stream frames → ffmpeg stdin; one JPEG in flight.
- Precompute audio features once (tiny: `frames × 36` floats).
- Cap concurrency via existing `BrowserManager`; per-job timeout.
- Long renders: move to a job queue with progress/cancel (phase 2).
- Reuse one browser/context per job; close in `finally`.

## 9. Dependencies

- **None new.** ffmpeg is a system binary (already used). FFT is ~60 lines in-repo. React bridge is a virtual esbuild module. This keeps the engine independent and the bundle small.

## 10. Phased plan

- **M1 Motion foundation** — `engine/motion/{runtime,project,fft}.ts`, Zod project schema, runtime injection, `rasterly-motion` React bridge, preview at a fixed time. *Builds on `page.ts`/`jsx-compiler.ts`.*
- **M2 Frame rendering** — deterministic loop in `video.ts` (replace per-frame disk writes with streaming), resolution/fps config, reliability tests.
- **M3 Encoding** — ffmpeg stdin streaming, progress, cancellation, memory tests.
- **M4 Audio** — asset import, waveform (peak extraction), decode + per-frame features, sync.
- **M5 Lyrics** — editor, timing, active-line resolution, preview.
- **M6 Audio-reactive runtime** — expose features; example scenes.
- **M7 Music-video workflow** — minimal Motion workspace (audio, waveform, lyrics, timeline, preview, render) using the existing design system; end-to-end export.

## Risks & resolutions

| Risk | Resolution |
| --- | --- |
| JS/canvas non-determinism | `page.clock` + seeded RNG; document limits; realtime fallback |
| Live Web Audio differs from export | Pre-analyze PCM offline into per-frame features |
| Memory blow-up on long renders | Stream JPEGs to ffmpeg; never store frames |
| ffmpeg missing | Typed error with install hint; `FFMPEG_PATH` |
| React per-frame re-render cost | `useSyncExternalStore`, read-only snapshots |
| Cancellation/progress over HTTP | Job queue in M3 (MVP: synchronous + abort) |
| Asset isolation/security | Reuse `AssetStore` + fake origin; no new network surface |

## Open questions to confirm before M1

1. Default export profile: 1080×1920 @ 30fps, CRF 18 — acceptable?
2. Job model: synchronous MVP then queue, or queue from the start?
3. React bridge API names (`useMotion`/`useAudio`/`useLyrics`) — keep these?