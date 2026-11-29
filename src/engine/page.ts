import type { BrowserContext, Page } from 'playwright';
import { isIP } from 'node:net';
import { isPrivateAddress } from './ssrf.js';
import { findAsset, type AssetBundle } from './assets.js';
import { installFonts } from './fonts.js';

export const ASSET_ORIGIN = 'http://rasterly-assets.local';
const MAX_SUBRESOURCE_HOSTS = 256;

export interface PrepareOptions {
  width: number;
  height: number;
  timeoutMs: number;
  url?: string;
  html?: string;
  assets?: AssetBundle;
  /** Install a deterministic clock before navigation (video frame stepping). */
  installClock?: boolean;
  /** Script to run before any page script (motion runtime). */
  initScript?: string;
}

function isBlockedLiteralHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (isIP(host)) return isPrivateAddress(host);
  return false;
}

/** Create a page, set the viewport, install network/asset routing, navigate. */
export async function preparePage(context: BrowserContext, options: PrepareOptions): Promise<Page> {
  const page = await context.newPage();
  if (options.installClock) {
    await page.clock.install();
  }
  if (options.initScript) {
    await page.addInitScript({ content: options.initScript });
  }
  await page.setViewportSize({ width: options.width, height: options.height });
  const seenHosts = new Set<string>();
  const entryPath = options.assets?.entry ?? '/index.html';
  const missing = new Set<string>();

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
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return route.abort();
    if (isBlockedLiteralHost(parsed.hostname)) return route.abort();
    if (seenHosts.size >= MAX_SUBRESOURCE_HOSTS && !seenHosts.has(parsed.hostname)) return route.abort();
    seenHosts.add(parsed.hostname);
    return route.continue();
  });

  if (options.url) {
    await page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: options.timeoutMs });
  } else {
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
        return route.fulfill({ status: 200, contentType: asset.contentType, body: Buffer.from(asset.bytes) });
      }
      if (!pathname.endsWith('/favicon.ico')) missing.add(pathname);
      return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' });
    });
    await page.goto(`${ASSET_ORIGIN}${entryPath}`, {
      waitUntil: 'domcontentloaded',
      timeout: options.timeoutMs,
    });
  }

  await installFonts(page, options.assets, options.url ? undefined : ASSET_ORIGIN);
  return page;
}

export { ASSET_ORIGIN as ASSET_ORIGIN_URL };