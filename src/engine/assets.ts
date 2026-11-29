import { RenderError } from './errors.js';

/** A single in-memory asset available to a render job. */
export interface AssetFile {
  /** Normalized relative path using forward slashes, e.g. "assets/man.png". */
  path: string;
  bytes: Uint8Array;
  contentType: string;
}

/** A job-scoped collection of assets. Never shared between jobs. */
export interface AssetBundle {
  files: AssetFile[];
  /** Entry document path within the bundle, defaults to "/index.html". */
  entry?: string;
}

const CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.txt': 'text/plain',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
};

/** Extensions accepted by the asset manager. */
const ALLOWED_EXTENSIONS = new Set(Object.keys(CONTENT_TYPES));

export const MAX_ASSET_BYTES = 25 * 1024 * 1024; // per asset
export const MAX_TOTAL_ASSET_BYTES = 60 * 1024 * 1024; // per bundle
export const MAX_ASSET_COUNT = 500;

export function contentTypeForPath(path: string): string {
  const dot = path.lastIndexOf('.');
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : '';
  return CONTENT_TYPES[ext] ?? 'application/octet-stream';
}

export function isAllowedAssetPath(path: string): boolean {
  const dot = path.lastIndexOf('.');
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : '';
  return ALLOWED_EXTENSIONS.has(ext);
}

/**
 * Normalize an asset path to a safe, forward-slashed, relative form.
 * Rejects traversal, absolute paths, drive letters and null bytes.
 */
export function normalizeAssetPath(input: string): string {
  if (typeof input !== 'string' || input.length === 0) {
    throw new RenderError('INVALID_INPUT', 'Empty asset path');
  }
  if (input.includes('\0')) {
    throw new RenderError('INVALID_INPUT', 'Asset path contains a null byte');
  }
  let path = input.replace(/\\/g, '/').trim();
  path = path.split('#')[0].split('?')[0];
  // Strip a leading drive letter (C:) and leading slashes.
  path = path.replace(/^[A-Za-z]:/, '');
  path = path.replace(/^\/+/, '');
  const segments = path.split('/');
  const out: string[] = [];
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      throw new RenderError('INVALID_INPUT', `Path traversal blocked: ${input}`);
    }
    out.push(segment);
  }
  const normalized = out.join('/');
  if (!normalized) {
    throw new RenderError('INVALID_INPUT', `Invalid asset path: ${input}`);
  }
  return normalized;
}

/** Build a bundle from raw uploads, validating paths, types and sizes. */
export function createAssetBundle(
  entries: { path: string; bytes: Uint8Array }[],
  options: { entry?: string } = {},
): AssetBundle {
  const files: AssetFile[] = [];
  const seen = new Set<string>();
  let total = 0;

  for (const entry of entries) {
    const path = normalizeAssetPath(entry.path);
    if (!isAllowedAssetPath(path)) {
      throw new RenderError(
        'INVALID_INPUT',
        `Unsupported asset type: ${path}`,
        'Allowed: png, jpg, jpeg, webp, gif, svg, woff, woff2, ttf, otf, css, js, json, html, txt',
      );
    }
    if (entry.bytes.length > MAX_ASSET_BYTES) {
      throw new RenderError('INVALID_INPUT', `Asset too large: ${path}`);
    }
    total += entry.bytes.length;
    if (total > MAX_TOTAL_ASSET_BYTES) {
      throw new RenderError('INVALID_INPUT', 'Total asset size exceeds limit');
    }
    if (seen.has(path)) {
      // Last write wins for identical relative paths (e.g. folder + zip merge).
      const idx = files.findIndex((f) => f.path === path);
      if (idx >= 0) files[idx] = { path, bytes: entry.bytes, contentType: contentTypeForPath(path) };
      continue;
    }
    seen.add(path);
    files.push({ path, bytes: entry.bytes, contentType: contentTypeForPath(path) });
    if (files.length > MAX_ASSET_COUNT) {
      throw new RenderError('INVALID_INPUT', 'Too many assets');
    }
  }

  return { files, entry: options.entry };
}

/** Look up an asset by request pathname ("/assets/x.png" -> "assets/x.png"). */
export function findAsset(bundle: AssetBundle, pathname: string): AssetFile | undefined {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    /* keep raw */
  }
  let normalized: string;
  try {
    normalized = normalizeAssetPath(decoded);
  } catch {
    return undefined;
  }

  // 1. Exact relative-path match (preserves folder structure).
  const exact = bundle.files.find((f) => f.path === normalized);
  if (exact) return exact;

  // 2. Deterministic fallback: a unique asset with the same basename.
  //    This reconciles uploads that lost their folder prefix (e.g. files added
  //    individually) with references that include one ("./assets/logo.svg").
  //    Ambiguous basenames stay unresolved so genuinely missing assets are
  //    still reported rather than silently substituted.
  const base = normalized.split('/').pop();
  if (!base) return undefined;
  const matches = bundle.files.filter((f) => f.path.split('/').pop() === base);
  return matches.length === 1 ? matches[0] : undefined;
}

export interface MissingAssetReport {
  missing: string[];
}

/** Collect <img> elements that failed to load in the page. */
export async function collectMissingImages(page: {
  evaluate: <T>(fn: () => T) => Promise<T>;
}): Promise<string[]> {
  try {
    return await page.evaluate(() => {
      const broken: string[] = [];
      for (const img of Array.from(document.images)) {
        if (!img.complete || img.naturalWidth === 0) {
          broken.push(img.currentSrc || img.src || '(inline)');
        }
      }
      return broken;
    });
  } catch {
    return [];
  }
}