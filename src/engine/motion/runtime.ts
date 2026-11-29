import type { MotionProject } from './schema.js';

/** JS injected before any page script. Exposes window.RasterlyMotion with a
 *  cached snapshot (safe for useSyncExternalStore) and a frame setter. */
export function buildRuntimeScript(project: MotionProject): string {
  const config = {
    fps: project.fps,
    width: project.width,
    height: project.height,
    duration: project.duration,
    lyrics: project.lyrics,
    timeline: project.timeline,
  };
  return `(function () {
  var cfg = ${JSON.stringify(config)};
  var state = {
    time: 0, frame: 0, fps: cfg.fps, width: cfg.width, height: cfg.height, duration: cfg.duration,
    audio: { currentTime: 0, energy: 0, bass: 0, mid: 0, treble: 0, spectrum: new Float32Array(32) },
    lyrics: { lines: cfg.lyrics, activeIndex: -1, activeLine: null, progress: 0 },
    timeline: cfg.timeline
  };
  var listeners = new Set();
  function build() {
    return {
      time: state.time, frame: state.frame, fps: state.fps,
      width: state.width, height: state.height, duration: state.duration,
      audio: state.audio, lyrics: state.lyrics, timeline: state.timeline
    };
  }
  function updateLyrics() {
    var t = state.time, lines = state.lyrics.lines, idx = -1;
    for (var i = 0; i < lines.length; i++) {
      if (t >= lines[i].start && t < lines[i].end) { idx = i; break; }
    }
    state.lyrics.activeIndex = idx;
    state.lyrics.activeLine = idx >= 0 ? lines[idx].text : null;
    state.lyrics.progress = state.duration > 0 ? Math.max(0, Math.min(1, t / state.duration)) : 0;
  }
  var snap = build();
  window.RasterlyMotion = {
    get snapshot() { return snap; },
    onFrame: function (cb) { listeners.add(cb); return function () { listeners.delete(cb); }; },
    setFrame: function (frame, fps, time, audio) {
      state.frame = frame; state.fps = fps; state.time = time;
      if (audio) {
        state.audio.currentTime = time;
        state.audio.energy = audio.energy || 0;
        state.audio.bass = audio.bass || 0;
        state.audio.mid = audio.mid || 0;
        state.audio.treble = audio.treble || 0;
        if (audio.spectrum) state.audio.spectrum = audio.spectrum;
      }
      updateLyrics();
      snap = build();
      listeners.forEach(function (cb) { try { cb(snap); } catch (e) {} });
    }
  };
  window.__rasterlySetFrame = function (frame, fps, time, audio) { window.RasterlyMotion.setFrame(frame, fps, time, audio); };
})();`;
}