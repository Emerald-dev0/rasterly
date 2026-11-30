# BRAG / HyperFrames — Architecture Analysis for Rasterly

Status: research only. No implementation. `MOTION_ARCHITECTURE.md` and `AUDIO_ARCHITECTURE.md` are unchanged.

Evidence labels: **[Verified]** = read in the cited source; **[Inference]** = reasoned from verified behaviour; **[Recommendation]** = our design proposal.

## 1. Executive summary

- **BRAG is a story layer, not a renderer.** `latent-spaces/brag` reads a project, writes a plan/storyboard, then hands a brief to **HyperFrames**, which builds and renders. **[Verified: SKILL.md steps 1–4]**
- **HyperFrames is the engine**: HTML + CSS + `data-*` timing + seekable animation (GSAP/WAAPI/Lottie/Three.js), captured frame-by-frame in headless Chrome and encoded with FFmpeg. Deterministic: same input → same frames. **[Verified: README “How It Works”, packages/engine]**
- **BRAG’s real value is creative method**: 15–25s, hook first, show real UI, readable timing, specific copy, audio as one mix, 1–3 beat locks. **[Verified: SKILL.md “Creative laws”, audio.md]**
- **Camera is simulated**, not a camera object: 2D moves are `scale`/`x`/`y` tweens on a wrapper; 3D comes from Three.js/WebGL blocks. **[Verified: motion.md “The right mechanism”]**
- **Audio is pre-analysed, not live**: per-frame RMS/bands extracted at build time; beat cues from presets, `analyze_music_cues.py` (librosa), or `hyperframes beats`. **[Verified: audio.md]**
- **Rasterly already has the hard parts** (deterministic frames, runtime, audio features, asset isolation). It is missing the **creative layer**: scenes, camera, transitions, motion primitives, sound-design timeline, beat analysis, storyboard. **[Recommendation]**

## 2. BRAG architecture breakdown

**Two repos, two responsibilities.**

| Layer | Repo | Owns |
| --- | --- | --- |
| Story/creative | `latent-spaces/brag` | product angle, tone, plan, storyboard, copy, audio selection, delivery |
| Implementation/render | `heygen-com/hyperframes` | composition structure, animation mechanics, runtime, lint, capture, encode |

**BRAG pipeline (verified from `skills/brag/SKILL.md`):**
1. **Inspect** — read code (or URL), answer a 9-question rubric. Gate: all 9 answerable.
2. **Plan** — write `brag-plan.md`: hook, 2–3 highlights, punchline, visual identity, scene-by-scene timings summing to 15–25s, SFX cues. Gate: durations sum.
3. **Hand off** — write `composition-brief.md`; HyperFrames builds `composition/`. Gate: `npx hyperframes check` zero errors.
4. **Deliver** — render `brag.mp4`, pick a settled poster frame, bake it as frame 0, write `share-copy.txt`.

**Two variants:** `/brag` (HyperFrames + bundled assets) and `/brag-slim` (one file, no HyperFrames, model builds with local tools). **[Verified: slim.md]**

**What BRAG deliberately does not do:** long videos, tutorials, app-review recordings, replicating others’ videos, live-action/real footage. **[Verified: SKILL.md scope; slim.md]**

## 3. Motion & animation analysis

From `skills/hyperframes/references/motion.md` **[Verified]**:

- **Object animation**: position/rotation/scale/opacity via GSAP/WAAPI/CSS; entrances use long-tail eases (`expo.out`, `power4.out`), exits 40–50% shorter; overlap 30–50%; stagger letters 1 frame, words 60–120ms, list 40–80ms.
- **Springs** by damping ratio (1.0 rigid, 0.7–0.85 premium, 0.4–0.6 playful); opacity/colour never bounce.
- **Physics-like motion**: closed-form springs and eases; no physics engine.
- **2D/3D**: 2D transforms; 3D via Three.js/WebGL registry blocks.
- **Motion blur**: opt-in `data-motion-blur` (render-time), shutter control.
- **Rhythm**: beat grid `framesPerBeat = fps*60/BPM`, compute from index (avoid drift); cuts on fastest frame; 1.8–3s shots.
- **Anti-patterns**: floating/pulsing loops, titles that keep moving after landing, same entrance every scene.

**Camera (verified):** “Punch-in, zoom, pan, Ken Burns, reframe → tween `scale` and `x`/`y` on a wrapper inside the clip.” No physical camera; parallax/depth are layered transforms; 3D is WebGL. Tracking/following = animating the wrapper to follow a target’s position.

## 4. Sound design & audio analysis

From `references/audio.md` **[Verified]**:

- **Assets**: 260+ CC0 SFX (Kenney), 5 CC BY 4.0 music tracks (ende.app); cue presets + `sfx-analysis.json`.
- **One mix**: music bed 0.3–0.4, SFX 0.55–0.85, SFX on separate ascending `data-track-index`, never overlapping indices.
- **Timing**: SFX at animation **start** (entry 0–0.1s before first visible frame; transitions at start; success when fully visible); accent first/last/strongest of a stagger.
- **Beat sync**: three sources — bundled cue preset; `analyze_music_cues.py` (librosa) for any track; `hyperframes beats` (≥0.6.99). Rich schema: `beats[]`, `strongCues[]`, `windowStrongCues[]`, tempo. Rules: 1–3 strong locks per 15–25s, ±0.15s major, ±0.10s small; readability wins.
- **Audio-reactive visuals**: build-time per-frame RMS/frequency extraction (helper ships with `media-use`, not BRAG); modulate glow/card presence/title, never waveform/equalizer visuals.
- **Voiceover**: opt-in Kokoro via `hyperframes tts`; music ducks to 0.12–0.15 under VO, returns after; window stays 15–25s.

**How Rasterly can support this:** our `AudioFeatures` (per-frame energy/bass/mid/treble/spectrum) already matches the “precomputed analysis” model. Add: a sound-design timeline (music/SFX/VO tracks with clips, gain, fades, ducking), cue extraction (extend `analyzePcm` with a beat/onset pass), and an SFX cue sheet API. **[Recommendation]**

## 5. Creative workflow analysis

**[Verified from SKILL.md/slim.md]**
- Plan before implementation; hook first (first 2s).
- Shape: Hook 2–3s → Reveal 2–4s → 2–3 highlights → Punchline 2–4s (adapt, not template).
- Scene durations sum to target; readability floor ~0.3s/word + 0.5s.
- Show real UI/copy; no abstract filler; no generic SaaS language; claims must be grounded in the project.
- Tone presets (default/polished/yc-parody/chaotic/deadpan/cinematic/app-store) change pacing/typography/transitions.
- Poster frame = strongest settled frame, baked as frame 0.
- Self-review stills per scene **and mid-transition**, using timeline times (exit end / entry start), not eyeballed.

**Principles to adopt in Rasterly:** hook-first planning, readability floors, “show the real thing”, grounded claims, mid-transition review, tone as a preset, poster-frame delivery. **[Recommendation]**

## 6. BRAG vs Rasterly architecture

| Capability | BRAG/HyperFrames | Rasterly today | Verdict |
| --- | --- | --- | --- |
| Deterministic frame render | Puppeteer seek + FFmpeg | Playwright clock + WAAPI + FFmpeg | **Already supported** |
| Runtime context | page globals + data-* | `window.RasterlyMotion` (time/frame/fps/audio/lyrics) | **Already supported** |
| Object animation | GSAP/WAAPI/CSS | CSS/WAAPI + React | **Already supported** |
| Camera | wrapper scale/x/y; 3D WebGL | none (manual transforms) | **New API needed (camera abstraction)** |
| Scenes | composition sections + data-* | single composition | **New scene/timeline model** |
| Transitions | registry + causes | manual | **New transition registry** |
| Motion primitives | registry (~450 blocks) | none | **New primitives library** |
| Beat analysis | librosa/presets/`beats` | Goertzel bands only | **Extend audio engine** |
| Sound design | music+SFX+VO tracks, ducking | single audio bed | **New sound-design timeline** |
| Storyboard | `brag-plan.md` | none | **New plan model (data)** |
| Audio-reactive | build-time RMS/bands | per-frame features | **Already supported** |
| 3D | Three.js/WebGL | not configured | **New engine/subsystem (optional)** |
| Long/cinematic | not BRAG’s job | not yet | **Not worth implementing yet** |

**Does our frame approach support sophisticated camera?** Yes — camera is a pure function of time (transform wrapper), so it is deterministic. We need a camera API, not a new renderer. **[Inference]**

**Is the runtime sufficient for complex timelines?** Not yet: it exposes a single time/frame. Scenes need a timeline model that maps global time → scene-local time and camera state. **[Recommendation]**

**Does audio analysis support meaningful sync?** Bands + energy yes; beat/onset no. Add a cue pass. **[Recommendation]**

## 7. Recommended Rasterly architecture improvements

1. **Scene + timeline model** (serializable): `Scene { id, start, duration, camera, transitions, composition }`; global time → scene-local.
2. **Camera abstraction** (data, not a class): `{ x, y, zoom, rotation, parallax[] }` applied to a scene wrapper; keyframes/eases; optional 3D later.
3. **Motion primitives library**: `fadeIn`, `slide`, `stagger`, `spring`, `typewriter`, `countUp`, `reveal`, `float` (used sparingly), `matchCut`.
4. **Transition registry**: `cut`, `fade`, `wipe`, `zoomThrough`, `morph`, `whip`, `dip`, `blurSwap`, each with duration/ease and audio cue.
5. **Sound-design API**: tracks (music/SFX/VO), clips with start/duration/gain/fade, ducking automation, cue sheet; reuse `AudioEngine`.
6. **Beat/cue analysis**: extend `analyzePcm` → `{ beats, strongCues, tempo }`; expose to compositions.
7. **Storyboard/plan model**: `Storyboard { hook, scenes[], tone, claims[] }` that the UI/agent can generate and the renderer consumes.
8. **React ergonomics**: `<Scene>`, `<Camera>`, `<Motion>`, `<Sound>` components + `useSceneTime()`; compile to the same runtime.
9. **Editor**: scene list, timeline, camera gizmo, cue lane; programmatic API remains primary.

## 8. Proposed TypeScript API (conceptual)

```ts
const project = createMotionProject({ width: 1920, height: 1080, fps: 30, duration: 20 });

const hook = project.scene('hook', { duration: 3 });
hook.camera({ from: { zoom: 1.15, x: 0 }, to: { zoom: 1, x: 0 }, ease: 'power2.out' });
hook.add(typography('BUILT IN CODE', { x: 120, y: 200, font: 'Anton', size: 140 }));
hook.add(stagger(hook.children, { by: 0.08, from: 'y:40', opacity: 0 }));

const demo = project.scene('demo', { duration: 6 });
demo.camera.follow('#cursor', { zoom: 1.4, ease: 'power2.inOut' });
demo.add(productUI('<App />'));
demo.transition('zoomThrough', { target: '#cta', duration: 0.35 });

project.sound.music('assets/music/bed.mp3', { volume: 0.35, duck: { to: 0.12, at: 12 } });
project.sound.sfx('assets/sfx/drop_001.ogg', { at: 3.0, volume: 0.7 });
project.sound.beatSync({ source: 'auto' }); // analyse → strongCues

project.render({ format: 'mp4', onProgress: console.log });
```

React:
```tsx
<MotionProject fps={30} duration={20}>
  <Scene id="hook" duration={3}>
    <Camera zoom={[1.15, 1]} ease="power2.out" />
    <Title>BUILT IN CODE</Title>
    <Stagger by={0.08}>…</Stagger>
  </Scene>
  <Scene id="demo" duration={6}>
    <Camera follow="#cursor" zoom={1.4} />
    <ProductUI />
    <Transition type="zoomThrough" target="#cta" />
  </Scene>
  <Sound music="bed.mp3" volume={0.35} duck={{ to: 0.12, at: 12 }} beatSync />
</MotionProject>
```

## 9. Implementation priorities

- **P0 (enables cinematic work):** scene/timeline model; camera abstraction; transition registry; motion primitives.
- **P1 (music-video parity):** beat/cue analysis; sound-design timeline with SFX/ducking; audio-reactive bindings.
- **P2 (storytelling):** storyboard/plan model + tone presets; poster-frame delivery; mid-transition review.
- **P3 (optional):** 3D/WebGL camera path; motion blur; distributed rendering.

## 10. Risks, limitations, trade-offs

- **Determinism**: no `Math.random`/wall-clock in compositions; springs must be closed-form; audio analysis precomputed. **[Verified BRAG relies on this]**
- **Camera performance**: 2D transforms are cheap; 3D/WebGL in headless is heavier and can vary by GPU. Start 2.5D (parallax layers). **[Inference]**
- **Audio sync**: beat detection is heuristic; never claim exact BPM without a detector; readability overrides beat snapping. **[Verified BRAG rule]**
- **Memory**: long 1080p/4K renders; stream frames to FFmpeg (we already do); cap scene count/length.
- **Scope**: BRAG is 15–25s; Rasterly should not copy that limit — our timeline is general.
- **Headless fonts**: name every family in the document (BRAG/HyperFrames note). **[Verified]**

## 11. What Rasterly is missing / build next

Missing: scenes, camera, transitions, primitives, beat cues, sound-design timeline, storyboard. Build order: **camera + scene/timeline → transitions/primitives → beat analysis + sound design → storyboard/tone**. No significant change to the deterministic frame/audio core; it is additive.

## 12. References inspected

- `https://raw.githubusercontent.com/latent-spaces/brag/main/skills/brag/SKILL.md`
- `.../skills/brag/slim.md`
- `.../skills/brag/references/audio.md`
- `.../skills/brag/references/step-3-compose.md`
- `https://raw.githubusercontent.com/heygen-com/hyperframes/main/README.md`
- `.../skills/hyperframes/references/motion.md`
- Local: `docs/MOTION_ARCHITECTURE.md`, `docs/AUDIO_ARCHITECTURE.md`, `src/engine/motion/*`, `src/engine/audio/*`.

**Verified facts** are cited above; **inferences** and **recommendations** are labelled. No BRAG source code or skill instructions were copied into Rasterly.