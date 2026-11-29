export interface MotionAudioState {
  currentTime: number;
  energy: number;
  bass: number;
  mid: number;
  treble: number;
  spectrum: Float32Array;
}

export interface MotionLyricsState {
  lines: { start: number; end: number; text: string }[];
  activeIndex: number;
  activeLine: string | null;
  progress: number;
}

export interface MotionSnapshot {
  time: number;
  frame: number;
  fps: number;
  width: number;
  height: number;
  duration: number;
  audio: MotionAudioState;
  lyrics: MotionLyricsState;
  timeline: { tracks: unknown[] };
}

declare global {
  interface Window {
    RasterlyMotion: {
      readonly snapshot: MotionSnapshot;
      onFrame(cb: (snapshot: MotionSnapshot) => void): () => void;
      setFrame(frame: number, fps: number, time: number): void;
    };
    __rasterlySetFrame?: (
      frame: number,
      fps: number,
      time: number,
      audio?: { energy: number; bass: number; mid: number; treble: number; spectrum: ArrayLike<number> },
    ) => void;
  }
}