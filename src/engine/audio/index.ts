export {
  audioProjectSchema,
  audioTrackSchema,
  audioClipSchema,
  audioEffectSchema,
  automationPointSchema,
  createAudioProject,
  audioRenderRequestSchema,
} from './model.js';
export type {
  AudioProject,
  AudioTrack,
  AudioClip,
  AudioEffect,
  AutomationPoint,
} from './model.js';
export { computePeaks, channelPeaks } from './waveform.js';
export type { PeakData } from './waveform.js';
export { DecodeCache, AudioDecodeError } from './decode.js';
export type { AudioBufferLike, DecodeContext } from './decode.js';
export { Transport } from './playback.js';
export type { PlaybackContext, AudioSourceNodeLike } from './playback.js';
export { trimClip, moveClip, duplicateClip, setFades, splitClip, crossfade, clipEnd, nextId } from './edit.js';
export { buildGraph, applyEffect, projectDuration } from './graph.js';
export type { AssetResolver, GraphHandle } from './graph.js';
export { renderProject } from './render.js';
export type { RenderAudioOptions, RenderedAudioBuffer } from './render.js';
export { encodeWav, encodeWavBytes } from './encode.js';
export type { PcmSource } from './encode.js';
export { analyzePcm } from './analysis.js';
export type { AudioFeatures } from './analysis.js';
export { parseMidi, scheduleMidi } from './midi.js';
export type { MidiNote, MidiData } from './midi.js';