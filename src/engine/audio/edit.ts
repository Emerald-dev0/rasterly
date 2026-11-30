import type { AudioClip } from './model.js';

let clipSeq = 0;
export function nextId(prefix = 'clip'): string {
  clipSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${clipSeq}`;
}

export function trimClip(clip: AudioClip, trimStart: number, trimEnd: number): AudioClip {
  return { ...clip, trimStart: Math.max(0, trimStart), trimEnd: Math.max(0, trimEnd) };
}

export function moveClip(clip: AudioClip, start: number): AudioClip {
  return { ...clip, start: Math.max(0, start) };
}

export function duplicateClip(clip: AudioClip, start = clip.start): AudioClip {
  return { ...clip, id: nextId(), start };
}

export function setFades(clip: AudioClip, fadeIn: number, fadeOut: number): AudioClip {
  return { ...clip, fadeIn: Math.max(0, fadeIn), fadeOut: Math.max(0, fadeOut) };
}

/** Split a clip at an absolute timeline position. */
export function splitClip(clip: AudioClip, at: number): [AudioClip, AudioClip] {
  const relative = at - clip.start;
  const total = (clip.trimEnd > 0 ? clip.trimEnd : clip.duration) - clip.trimStart;
  const clamped = Math.max(0.001, Math.min(total - 0.001, relative));
  const left: AudioClip = {
    ...clip,
    id: nextId(),
    trimEnd: clip.trimStart + clamped,
    duration: clamped,
    fadeOut: 0,
  };
  const right: AudioClip = {
    ...clip,
    id: nextId(),
    start: clip.start + clamped,
    trimStart: clip.trimStart + clamped,
    duration: total - clamped,
    fadeIn: 0,
  };
  return [left, right];
}

/** Equal-power-ish crossfade: fade out the first, fade in the second. */
export function crossfade(a: AudioClip, b: AudioClip, duration: number): [AudioClip, AudioClip] {
  return [
    { ...a, fadeOut: duration },
    { ...b, fadeIn: duration },
  ];
}

export function clipEnd(clip: AudioClip): number {
  return clip.start + Math.max(0, clip.duration);
}