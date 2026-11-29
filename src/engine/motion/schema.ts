import { z } from 'zod';

const inputType = z.enum(['html', 'css', 'jsx', 'tsx', 'next']);

export const lyricLineSchema = z.object({
  start: z.number().min(0),
  end: z.number().min(0),
  text: z.string().max(2000),
});

export const motionTrackSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['audio', 'lyrics', 'visual']),
  start: z.number().min(0),
  duration: z.number().min(0),
});

/** A motion composition project. Audio/lyrics/timeline are accepted now so the
 *  runtime is forward-compatible; M1 only evaluates composition + time. */
export const motionProjectSchema = z.object({
  version: z.literal(1).default(1),
  width: z.number().int().min(16).max(8192).default(1080),
  height: z.number().int().min(16).max(8192).default(1920),
  fps: z.number().int().min(1).max(60).default(30),
  duration: z.number().min(0.1).max(120),
  audio: z
    .object({
      assetPath: z.string().min(1),
      offset: z.number().min(0).default(0),
      gain: z.number().min(0).max(4).default(1),
    })
    .optional(),
  lyrics: z.array(lyricLineSchema).max(5000).default([]),
  timeline: z
    .object({ tracks: z.array(motionTrackSchema).max(200).default([]) })
    .default({ tracks: [] }),
  composition: z.object({
    code: z.string().max(12_000_000),
    inputType: inputType.default('html'),
  }),
  assetId: z.string().regex(/^[0-9a-fA-F-]{36}$/, 'Invalid asset id').optional(),
});

export type MotionProject = z.infer<typeof motionProjectSchema>;

export const motionFrameRequestSchema = motionProjectSchema.extend({
  frame: z.number().int().min(0),
});

export type MotionFrameRequest = z.infer<typeof motionFrameRequestSchema>;

export const motionVideoRequestSchema = motionProjectSchema.extend({
  format: z.enum(['mp4', 'webm']).default('mp4'),
});

export type MotionVideoRequest = z.infer<typeof motionVideoRequestSchema>;