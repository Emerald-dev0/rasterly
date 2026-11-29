import type { AudioBufferLike } from './decode.js';

export interface AudioSourceNodeLike {
  buffer: AudioBufferLike | null;
  connect(destination: unknown): void;
  start(when?: number, offset?: number): void;
  stop(when?: number): void;
  onended: unknown;
}

export interface PlaybackContext {
  currentTime: number;
  destination: unknown;
  createBufferSource(): AudioSourceNodeLike;
}

/** Single-source transport with play/pause/seek. Injected context for tests. */
export class Transport {
  private source: AudioSourceNodeLike | null = null;
  private buffer: AudioBufferLike | null = null;
  private startedAt = 0;
  private offset = 0;
  private active = false;

  constructor(private readonly context: PlaybackContext) {}

  load(buffer: AudioBufferLike | null): void {
    this.pause();
    this.buffer = buffer;
    this.offset = 0;
  }

  get duration(): number {
    return this.buffer?.duration ?? 0;
  }

  get playing(): boolean {
    return this.active;
  }

  get position(): number {
    if (!this.active) return this.offset;
    return Math.min(this.duration, this.offset + (this.context.currentTime - this.startedAt));
  }

  play(): void {
    if (this.active || !this.buffer) return;
    if (this.offset >= this.duration) this.offset = 0;
    const source = this.context.createBufferSource();
    source.buffer = this.buffer as unknown as AudioBuffer;
    source.connect(this.context.destination);
    source.onended = (() => {
      if (this.source !== source) return;
      this.offset = this.duration;
      this.active = false;
      this.source = null;
    }) as unknown as AudioSourceNodeLike['onended'];
    source.start(0, this.offset);
    this.startedAt = this.context.currentTime;
    this.active = true;
    this.source = source;
  }

  pause(): void {
    if (!this.active) return;
    this.offset = this.position;
    this.active = false;
    const source = this.source;
    this.source = null;
    if (source) {
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
    }
  }

  seek(time: number): void {
    const wasPlaying = this.active;
    this.pause();
    this.offset = Math.max(0, Math.min(this.duration, time));
    if (wasPlaying) this.play();
  }

  dispose(): void {
    this.pause();
    this.buffer = null;
    this.offset = 0;
  }
}