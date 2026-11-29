export {
  audioProjectSchema,
  audioTrackSchema,
  audioClipSchema,
  audioEffectSchema,
  automationPointSchema,
  createAudioProject,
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