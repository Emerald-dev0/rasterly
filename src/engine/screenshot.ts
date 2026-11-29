import type { BrowserContext } from 'playwright';
import { RenderError } from './errors.js';
import { collectMissingImages, type AssetBundle } from './assets.js';
import { preparePage } from './page.js';

export interface CaptureOptions {
  width: number;
  height: number;
  fullPage: boolean;
  timeoutMs: number;
  transparent?: boolean;
  url?: string;
  html?: string;
  assets?: AssetBundle;
}

export interface CaptureResult {
  buffer: Buffer;
  missing: string[];
}

async function waitForRenderable(page: import('playwright').Page, timeoutMs: number): Promise<void> {
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))]);
    }
    const images = Array.from(document.images);
    await Promise.race([
      Promise.all(images.map((img) => (img.decode ? img.decode().catch(() => undefined) : Promise.resolve()))),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }).catch(() => undefined);

  await page
    .waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 10_000) })
    .catch(() => undefined);
}

export async function captureScreenshot(context: BrowserContext, options: CaptureOptions): Promise<CaptureResult> {
  const page = await preparePage(context, {
    width: options.width,
    height: options.height,
    timeoutMs: options.timeoutMs,
    url: options.url,
    html: options.html,
    assets: options.assets,
  });
  const missing = new Set<string>();

  try {
    await waitForRenderable(page, options.timeoutMs);

    let localClip: { x: number; y: number; width: number; height: number } | undefined;
    if (options.fullPage && !options.url) {
      const m = await page.evaluate(() => {
        let right = 0;
        let bottom = 0;
        const els = Array.from(document.body.querySelectorAll('*'));
        for (const el of els) {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') continue;
          const op = parseFloat(cs.opacity);
          if (!Number.isNaN(op) && op <= 0.05) continue;
          const bg = cs.backgroundColor;
          const hasBg = bg && bg !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(bg);
          const hasBgImage = cs.backgroundImage && cs.backgroundImage !== 'none';
          const hasBorder =
            cs.borderTopWidth !== '0px' ||
            cs.borderRightWidth !== '0px' ||
            cs.borderBottomWidth !== '0px' ||
            cs.borderLeftWidth !== '0px';
          const tag = el.tagName;
          const isMedia = tag === 'IMG' || tag === 'SVG' || tag === 'CANVAS' || tag === 'VIDEO';
          let hasText = false;
          for (const n of Array.from(el.childNodes)) {
            if (n.nodeType === 3 && n.textContent && n.textContent.trim()) {
              hasText = true;
              break;
            }
          }
          if (!hasBg && !hasBgImage && !hasBorder && !isMedia && !hasText) continue;
          let r: { left: number; right: number; top: number; bottom: number } = el.getBoundingClientRect();
          if (r.right - r.left <= 0 || r.bottom - r.top <= 0) continue;
          if (cs.position !== 'fixed') {
            let p = el.parentElement;
            let hidden = false;
            while (p) {
              const pcs = getComputedStyle(p);
              if (pcs.overflowX !== 'visible' || pcs.overflowY !== 'visible') {
                const pr = p.getBoundingClientRect();
                const left = Math.max(r.left, pr.left);
                const right = Math.min(r.right, pr.right);
                const top = Math.max(r.top, pr.top);
                const bottom = Math.min(r.bottom, pr.bottom);
                if (right <= left || bottom <= top) {
                  hidden = true;
                  break;
                }
                r = { left, right, top, bottom };
              }
              p = p.parentElement;
            }
            if (hidden) continue;
          }
          if (r.right > right) right = r.right;
          if (r.bottom > bottom) bottom = r.bottom;
        }
        const b = document.body.getBoundingClientRect();
        return { right: right || b.width, bottom: bottom || b.height };
      });
      const clamp = (n: number, fallback: number) => Math.max(16, Math.min(8192, Math.round(n) || fallback));
      const w = clamp(m.right, options.width);
      const h = clamp(m.bottom, options.height);
      const current = page.viewportSize();
      if (!current || current.width !== w || current.height !== h) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(50);
      }
      localClip = { x: 0, y: 0, width: w, height: h };
    }

    for (const src of await collectMissingImages(page)) {
      if (!src || src.startsWith('data:')) continue;
      try {
        missing.add(new URL(src, 'http://rasterly-assets.local').pathname);
      } catch {
        missing.add(src);
      }
    }

    const buffer = await page.screenshot({
      fullPage: options.fullPage && !localClip,
      omitBackground: options.transparent ?? false,
      clip: localClip ?? (options.fullPage ? undefined : { x: 0, y: 0, width: options.width, height: options.height }),
      type: 'png',
    });

    return { buffer, missing: Array.from(missing) };
  } catch (error) {
    if (error instanceof RenderError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (/timeout/i.test(message)) throw new RenderError('RENDER_TIMEOUT', 'Rendering timed out', message, error);
    throw new RenderError('NAVIGATION_ERROR', 'Failed to capture page', message, error);
  } finally {
    await page.close().catch(() => undefined);
  }
}