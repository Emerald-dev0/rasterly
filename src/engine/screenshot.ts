import type { BrowserContext, Page } from 'playwright';
import { RenderError } from './errors.js';
import { isPrivateAddress } from './ssrf.js';
import { isIP } from 'node:net';
import { findAsset, collectMissingImages, type AssetBundle } from './assets.js';

export interface CaptureOptions {
  width: number;
  height: number;
  fullPage: boolean;
  timeoutMs: number;
  /** Capture with a transparent background (PNG/WebP). */
  transparent?: boolean;
  /** When set, navigate to this external URL instead of the local document. */
  url?: string;
  /** HTML to render when no url is given. */
  html?: string;
  /** Uploaded assets served from a controlled local origin. */
  assets?: AssetBundle;
}

export interface CaptureResult {
  buffer: Buffer;
  /** Paths referenced by the page that could not be resolved. */
  missing: string[];
}

const MAX_SUBRESOURCE_HOSTS = 256;
/** Fake origin used to resolve relative asset URLs. Never touches the network. */
export const ASSET_ORIGIN = 'http://rasterly-assets.local';

function isBlockedLiteralHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (isIP(host)) return isPrivateAddress(host);
  return false;
}

async function waitForRenderable(page: Page, timeoutMs: number): Promise<void> {
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))]);
    }
    const images = Array.from(document.images);
    await Promise.race([
      Promise.all(
        images.map((img) =>
          img.decode ? img.decode().catch(() => undefined) : Promise.resolve(),
        ),
      ),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  }).catch(() => undefined);

  await page
    .waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 10_000) })
    .catch(() => undefined);
}

export async function captureScreenshot(
  context: BrowserContext,
  options: CaptureOptions,
): Promise<CaptureResult> {
  const page = await context.newPage();
  await page.setViewportSize({ width: options.width, height: options.height });
  const seenHosts = new Set<string>();
  const missing = new Set<string>();
  const entryPath = options.assets?.entry ?? '/index.html';

  // Network guard: block private/internal targets and cap unique hosts.
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) {
      return route.continue();
    }
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return route.abort();
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return route.abort();
    }
    if (isBlockedLiteralHost(parsed.hostname)) {
      return route.abort();
    }
    if (seenHosts.size >= MAX_SUBRESOURCE_HOSTS && !seenHosts.has(parsed.hostname)) {
      return route.abort();
    }
    seenHosts.add(parsed.hostname);
    return route.continue();
  });

  try {
    if (options.url) {
      await page.goto(options.url, {
        waitUntil: 'domcontentloaded',
        timeout: options.timeoutMs,
      });
    } else {
      // Serve the document + assets from a controlled local origin so relative
      // and absolute asset URLs resolve without any server filesystem access.
      await context.route(`${ASSET_ORIGIN}/**`, async (route) => {
        const request = route.request();
        let pathname: string;
        try {
          pathname = new URL(request.url()).pathname;
        } catch {
          return route.abort();
        }
        if (pathname === entryPath || pathname === `${entryPath}.html`) {
          return route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: options.html ?? '',
          });
        }
        const asset = options.assets ? findAsset(options.assets, pathname) : undefined;
        if (asset) {
          return route.fulfill({
            status: 200,
            contentType: asset.contentType,
            body: Buffer.from(asset.bytes),
          });
        }
        if (!pathname.endsWith('/favicon.ico')) missing.add(pathname);
        return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' });
      });

      await page.goto(`${ASSET_ORIGIN}${entryPath}`, {
        waitUntil: 'domcontentloaded',
        timeout: options.timeoutMs,
      });
    }

    await waitForRenderable(page, options.timeoutMs);

    // Full-page local documents: keep the configured height (so vh-based and
    // fixed layouts do not reflow vertically) but size the width to the actual
    // content box, so a narrower design is not padded and wider artwork is not
    // cut at the viewport edge. captureBeyondViewport/fullPage then captures the
    // full scrollable height.
    if (options.fullPage && !options.url) {
      const m = await page.evaluate(() => {
        let right = 0;
        let bottom = 0;
        for (const el of Array.from(document.body.querySelectorAll('*'))) {
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          if (r.right > right) right = r.right;
          if (r.bottom > bottom) bottom = r.bottom;
        }
        const b = document.body.getBoundingClientRect();
        return { right: right || b.width, bottom: bottom || b.height };
      });
      const targetW = Math.max(16, Math.min(8192, Math.round(m.right) || options.width));
      const current = page.viewportSize();
      if (current && (current.width !== targetW || m.bottom < current.height)) {
        const targetH =
          m.bottom > 0 && m.bottom < current.height
            ? Math.max(16, Math.round(m.bottom))
            : current.height;
        await page.setViewportSize({ width: targetW, height: targetH });
        await page.waitForTimeout(50);
      }
    }

    const brokenImages = await collectMissingImages(page);
    for (const src of brokenImages) {
      if (!src || src.startsWith('data:')) continue;
      try {
        missing.add(new URL(src, ASSET_ORIGIN).pathname);
      } catch {
        missing.add(src);
      }
    }

    const buffer = await page.screenshot({
      fullPage: options.fullPage,
      omitBackground: options.transparent ?? false,
      clip: options.fullPage
        ? undefined
        : { x: 0, y: 0, width: options.width, height: options.height },
      type: 'png',
    });

    return { buffer, missing: Array.from(missing) };
  } catch (error) {
    if (error instanceof RenderError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (/timeout/i.test(message)) {
      throw new RenderError('RENDER_TIMEOUT', 'Rendering timed out', message, error);
    }
    throw new RenderError('NAVIGATION_ERROR', 'Failed to capture page', message, error);
  } finally {
    await page.close().catch(() => undefined);
  }
}