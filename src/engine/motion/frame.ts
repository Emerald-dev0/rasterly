import { RenderError } from '../errors.js';
import { getBrowserManager } from '../browser.js';
import { preparePage } from '../page.js';
import { compileJsx } from '../jsx-compiler.js';
import { buildDocument } from '../document-builder.js';
import { normalizeConfig } from '../render.js';
import { buildRuntimeScript } from './runtime.js';
import { evaluateFrame } from './evaluate.js';
import type { MotionProject } from './schema.js';
import type { AssetBundle } from '../assets.js';

export interface MotionFrameResult {
  buffer: Buffer;
  frame: number;
  time: number;
}

export interface MotionFrameOptions {
  browser?: ReturnType<typeof getBrowserManager>;
  assets?: AssetBundle;
}

async function buildHtml(project: MotionProject): Promise<string> {
  const { composition } = project;
  let compiled;
  if (composition.inputType === 'jsx' || composition.inputType === 'tsx' || composition.inputType === 'next') {
    compiled = await compileJsx(composition.code, {
      loader: composition.inputType === 'tsx' || composition.inputType === 'next' ? 'tsx' : 'jsx',
      next: composition.inputType === 'next',
    });
  }
  const config = normalizeConfig({
    code: composition.code,
    inputType: composition.inputType,
    format: 'png',
    width: project.width,
    height: project.height,
    scale: 1,
    fullPage: false,
    transparent: false,
    backgroundColor: '#000000',
    quality: 90,
  });
  return buildDocument(config, compiled).html;
}

/** Render one deterministic frame of a motion composition (shared by preview
 *  and export). The same frame always produces the same PNG. */
export async function renderMotionFrame(
  project: MotionProject,
  frame: number,
  options: MotionFrameOptions = {},
): Promise<MotionFrameResult> {
  const manager = options.browser ?? getBrowserManager();
  const context = await manager.createContext();
  try {
    const page = await preparePage(context, {
      width: project.width,
      height: project.height,
      timeoutMs: 30_000,
      html: await buildHtml(project),
      assets: options.assets,
      installClock: true,
      initScript: buildRuntimeScript(project),
    });
    await evaluateFrame(page, frame, project.fps, project.duration, 'seek');
    const buffer = await page.screenshot({ type: 'png' });
    if (!buffer || buffer.length === 0) {
      throw new RenderError('INTERNAL_ERROR', 'Empty frame capture');
    }
    return { buffer, frame, time: frame / project.fps };
  } finally {
    manager.releaseContext();
    await context.close().catch(() => undefined);
  }
}