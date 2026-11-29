# Rasterly Audio Engine — Technical Architecture Proposal

Status: proposal for review. No Audio Engine code is written yet. Motion (M1–M7) is implemented and must not be disrupted.

## 1. Existing architecture & reuse

- `engine/assets.ts` — `AssetBundle`/`AssetFile`, path normalization, content types (now includes mp3/wav/m4a/ogg/flac), size caps.
- `server/asset-store.ts` — job-scoped in-memory bundles by UUID, TTL.
- `engine/motion/audio.ts` — `AudioFeatures` (per-frame RMS + 16-band Goertzel) and `frameAudio()`; already the stable Motion-facing analysis interface.
- `engine/motion/{runtime,evaluate,frame,video}.ts` — deterministic clock/frame loop; `renderMotionVideo` muxes an audio asset.
- `engine/page.ts` — asset-origin routing (`http://rasterly-assets.local`) used to load media in Chromium.
- `server/app.ts` — `/api/assets`, `/api/render`, `/api/video`, `/api/motion/*`; Zod; static frontend.
- `frontend/` — React/TS/Tailwind/CodeMirror; AssetPanel, MotionPanel.

The Audio Engine is a **new independent subsystem** under `src/engine/audio/`, consumed by the editor, Motion, and future APIs. It reuses assets/store/validation and the Motion analysis interface; it does not modify Motion internals.

## 2. Engine placement & independence

```
src/engine/audio/
  model.ts        # Zod project/track/clip/effect/automation (serializable)
  graph.ts        # buildGraph(ctx, project, resolveAsset) → AudioNode graph
  effects.ts      # effect factories (gain, pan, eq, comp, reverb, delay, fades)
  render.ts       # OfflineAudioContext render → AudioBuffer
  encode.ts       # WAV encoder (in-repo) + optional ffmpeg MP3/AAC
  analysis.ts     # peaks + band features (reuses motion AudioFeatures shape)
  index.ts        # public API
```

Rules:
- **Model/graph/render are pure TS** and take an injected `BaseAudioContext` + asset resolver, so they run in Node tests (with a mock/OfflineAudioContext) and in the browser.
- No imports from `motion/` except the `AudioFeatures` type (type-only) to avoid coupling.
- Real-time playback (`AudioContext`) and offline rendering (`OfflineAudioContext`) call the **same `buildGraph`**, so preview and export match.

## 3. Technology choices

| Need | Choice | Why |
| --- | --- | --- |
| Real-time playback | Web Audio `AudioContext` | Built-in, low latency, seekable via scheduling |
| Offline render | `OfflineAudioContext` | Deterministic, faster than real time, sample-accurate |
| Custom effects | `AudioWorklet` (optional) | Only if a built-in node can’t express an effect; loaded from a local module |
| MP3/AAC encode | ffmpeg | Only for encoding; **not** for processing/mixing |
| WAV encode | in-repo encoder | No dependency, exact PCM |
| MIDI | small in-repo parser (A5) | Avoid a heavy MIDI framework |
| Analysis | in-repo Goertzel/FFT (reuse Motion) | Reproducible, no deps |

**No new npm dependencies** in A1–A4. ffmpeg is already required for video.

## 4. Processing strategy

- `buildGraph(ctx, project, resolveAsset)` creates: `source → clip gain/fades → track chain (eq → comp → pan → gain) → master chain → destination`.
- Clips are scheduled with `start(when, offset, duration)`; `when = clip.start - playhead`.
- Fades are `GainNode` ramps; crossfades are overlapping clips with complementary ramps.
- Track mute/solo/volume/pan are `AudioParam` values; automation is a list of `{time, value}` points applied with `setValueAtTime`/`linearRampToValueAtTime`.
- Effects are **factories** `(ctx, params) => AudioNode` registered in a map, so new effects don’t rewrite the engine.
- Non-destructive: source assets are never modified; edits are project instructions.

## 5. Data structures (Zod, serializable)

```ts
audioProjectSchema = {
  version: 1,
  sampleRate: 48000,
  master: { volume: 1, effects: Effect[] },
  tracks: Track[],
}
Track = {
  id, name, volume: 0..2, pan: -1..1, muted, solo,
  clips: Clip[], effects: Effect[], automation: AutomationPoint[],
}
Clip = {
  id, assetPath, start, offset, duration,
  trimStart, trimEnd, fadeIn, fadeOut, gain,
}
Effect = { type: 'eq'|'compressor'|'reverb'|'delay'|'gain', wet, params: Record<string, number> }
AutomationPoint = { time, param: 'volume'|'pan', value }
```

Asset references are **paths into an AssetBundle** (existing system), not embedded bytes.

## 6. Rendering & export

1. Resolve asset paths → bytes (AssetBundle) → decode via `AudioContext.decodeAudioData` (cache by path+hash).
2. `new OfflineAudioContext(2, ceil(duration*sampleRate), sampleRate)`.
3. `buildGraph` → schedule → `startRendering()`.
4. Encode:
   - WAV: in-repo 16/24-bit PCM writer.
   - MP3: ffmpeg from WAV (or PCM stdin).
5. Progress: offline render is one call; report decode/stage progress; for long projects, render in segments and concatenate (A6).
6. Cancellation: `AbortSignal`; stop scheduling, discard buffers.
7. Return `{ buffer, mimeType, extension, metadata { duration, sampleRate, channels, peak, clipped } }`.

Clipping is prevented by a master limiter (DynamicsCompressor) and a post-render peak check; export fails or warns if `peak > 1`.

## 7. Motion integration (stable interface)

The Audio Engine exposes:

```ts
interface RenderedAudio {
  assetPath: string;        // WAV in the bundle
  duration: number;
  sampleRate: number;
  analysis: AudioFeatures;  // same shape Motion already consumes
}
```

Motion consumes `project.audio.assetPath` + `computeAudioFeatures`/`AudioFeatures` as today. It never imports graph/effect internals. This keeps M1–M7 untouched and makes “edit soundtrack → render MP4” a composition of two independent engines.

## 8. Performance & reliability

- Decode cache keyed by asset path; decoded buffers reused across tracks.
- Waveform peaks precomputed at 256/1024/4096 px and cached (no per-frame scans).
- Memory: decoded audio is the dominant cost; cap total decoded bytes, allow `preferAudioBuffer=false` to decode on demand; segment long renders.
- Codec support: WAV/MP3/AAC decode via Chromium; FLAC support varies — detect and return a typed error; ffmpeg can transcode FLAC→WAV as fallback.
- Offline render can be CPU-heavy; run per job with the existing concurrency cap; cancellation stops work.

## 9. Risks & dependencies

| Risk | Resolution |
| --- | --- |
| Codec/format support varies | Feature-detect; ffmpeg fallback for decode/encode |
| Memory on long/multitrack projects | Decode cache + caps + segmented render |
| Preview vs export mismatch | One `buildGraph` for both contexts |
| AudioWorklet module loading | Local module served from the bundle; fallback to built-in nodes |
| MIDI/virtual instruments scope | A5 only; no full DAW |
| ffmpeg dependency | Already required; typed error + `FFMPEG_PATH` |

## 10. Phased plan

- **A1 Foundation** — `model.ts`, asset decode cache, `AudioContext` playback/seek, waveform peaks, `/api/audio/*` read endpoints. *Acceptance: load, play, seek, waveform.*
- **A2 Editing** — clip model, trim/split/move/duplicate, fades/crossfades (project ops).
- **A3 Multitrack** — multiple tracks, volume/pan/mute/solo, scheduling.
- **A4 Mixing/effects** — effect factories (gain/pan/EQ/comp/reverb/delay), automation, master limiter.
- **A5 Music production** — MIDI parse, synth/DrumMachine nodes, sample instruments.
- **A6 Render/export** — OfflineAudioContext, WAV, MP3 via ffmpeg, progress/cancel, peak check.
- **A7 Motion integration** — `RenderedAudio` + analysis bridge; synchronized MP4.
- **A8 Full workflow** — audio editor + lyrics + Motion in one project.

## 11. Open questions

1. Default sample rate 48 kHz stereo — acceptable?
2. A1 UI: reuse AssetPanel + a compact transport/waveform, or a dedicated Audio workspace?
3. Should MP3 export require ffmpeg at runtime (yes) or ship a JS encoder (larger, lower quality)?
4. MIDI in A5: single-instrument MVP (one synth + drums) acceptable?