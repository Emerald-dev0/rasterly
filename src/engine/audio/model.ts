import { z } from 'zod';

export const audioEffectSchema = z.object({
  type: z.enum(['gain', 'eq', 'compressor', 'reverb', 'delay']),
  wet: z.number().min(0).max(1).default(1),
  params: z.record(z.number()).default({}),
});

export const automationPointSchema = z.object({
  time: z.number().min(0),
  param: z.enum(['volume', 'pan']),
  value: z.number(),
});

export const audioClipSchema = z.object({
  id: z.string().min(1),
  assetPath: z.string().min(1),
  start: z.number().min(0),
  offset: z.number().min(0).default(0),
  duration: z.number().min(0),
  trimStart: z.number().min(0).default(0),
  trimEnd: z.number().min(0).default(0),
  fadeIn: z.number().min(0).default(0),
  fadeOut: z.number().min(0).default(0),
  gain: z.number().min(0).max(4).default(1),
});

export const audioTrackSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  volume: z.number().min(0).max(2).default(1),
  pan: z.number().min(-1).max(1).default(0),
  muted: z.boolean().default(false),
  solo: z.boolean().default(false),
  clips: z.array(audioClipSchema).max(1000).default([]),
  effects: z.array(audioEffectSchema).max(32).default([]),
  automation: z.array(automationPointSchema).max(1000).default([]),
});

export const audioProjectSchema = z.object({
  version: z.literal(1).default(1),
  sampleRate: z.number().int().min(8000).max(192_000).default(48_000),
  channels: z.number().int().min(1).max(8).default(2),
  master: z.object({ volume: z.number().min(0).max(2).default(1) }).default({ volume: 1 }),
  tracks: z.array(audioTrackSchema).max(64).default([]),
});

export const audioRenderRequestSchema = z.object({
  project: audioProjectSchema,
  format: z.enum(['wav', 'mp3']).default('wav'),
  duration: z.number().min(0.05).max(120).optional(),
  assetId: z.string().regex(/^[0-9a-fA-F-]{36}$/, 'Invalid asset id').optional(),
});

export type AudioProject = z.infer<typeof audioProjectSchema>;
export type AudioTrack = z.infer<typeof audioTrackSchema>;
export type AudioClip = z.infer<typeof audioClipSchema>;
export type AudioEffect = z.infer<typeof audioEffectSchema>;
export type AutomationPoint = z.infer<typeof automationPointSchema>;

export function createAudioProject(overrides: Partial<AudioProject> = {}): AudioProject {
  return audioProjectSchema.parse(overrides);
}