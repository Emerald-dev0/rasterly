import type { Page } from 'playwright';

export type FrameMode = 'step' | 'seek';

/**
 * Deterministic frame evaluation. Sets the motion runtime time/frame, pauses all
 * CSS/Web Animations and pins their currentTime, then advances the page clock.
 * The same frame always evaluates to the same state.
 */
export interface FrameAudio {
  energy: number;
  bass: number;
  mid: number;
  treble: number;
  spectrum: ArrayLike<number>;
}

export async function evaluateFrame(
  page: Page,
  frame: number,
  fps: number,
  duration: number,
  mode: FrameMode = 'step',
  audio?: FrameAudio,
): Promise<void> {
  const step = 1000 / fps;
  const time = frame / fps;
  await page.evaluate(
    ({ time, frame, fps, audio }) => {
      if (typeof window.__rasterlySetFrame === 'function') {
        window.__rasterlySetFrame(frame, fps, time, audio ?? undefined);
      }
      for (const animation of document.getAnimations()) {
        try {
          animation.pause();
          animation.currentTime = time * 1000;
        } catch {
          /* ignore non-seekable animations */
        }
      }
    },
    { time, frame, fps, audio: audio ? { ...audio, spectrum: Array.from(audio.spectrum) } : undefined },
  );
  await page.clock.runFor(mode === 'seek' ? Math.round(time * 1000) : step);
  void duration;
}