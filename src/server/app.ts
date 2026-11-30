import express from 'express';
import cors from 'cors';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserManager } from '../engine/browser.js';
import { renderToImage } from '../engine/render.js';
import { renderToVideo } from '../engine/video.js';
import { parseRenderConfig, videoConfigSchema } from '../engine/validation.js';
import { motionFrameRequestSchema, motionVideoRequestSchema } from '../engine/motion/schema.js';
import { renderMotionFrame } from '../engine/motion/frame.js';
import { renderMotionVideo } from '../engine/motion/video.js';
import { findAsset } from '../engine/assets.js';
import { audioRenderRequestSchema } from '../engine/audio/model.js';
import { renderAudioInPage } from '../engine/audio/render-page.js';
import { encodeMp3 } from '../engine/audio/encode-node.js';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RenderError } from '../engine/errors.js';
import {
  createAssetBundle,
  normalizeAssetPath,
  MAX_TOTAL_ASSET_BYTES,
} from '../engine/assets.js';
import { AssetStore } from './asset-store.js';
import { extractZip } from './zip.js';
import { getBoundary, parseMultipart } from './multipart.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MAX_UPLOAD_BYTES = Math.max(MAX_TOTAL_ASSET_BYTES + 16 * 1024 * 1024, 32 * 1024 * 1024);

function parseBytes(value: string | undefined, fallback: string): string {
  return value && value.trim() ? value.trim() : fallback;
}

function parseEnvInt(
  name: string,
  raw: string | undefined,
  opts: { defaultValue: number; min: number; max?: number },
): number {
  if (raw == null || raw.trim() === '') return opts.defaultValue;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error(`Invalid ${name}: "${raw}" is not an integer`);
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`Invalid ${name}: "${raw}" is not a safe integer`);
  }
  if (value < opts.min) {
    throw new Error(`Invalid ${name}: "${raw}" must be >= ${opts.min}`);
  }
  if (opts.max != null && value > opts.max) {
    throw new Error(`Invalid ${name}: "${raw}" must be <= ${opts.max}`);
  }
  return value;
}

export interface ServerConfig {
  port: number;
  host: string;
  maxRequestBytes: string;
  enableUrlCapture: boolean;
  urlAllowedHosts: string[];
  urlBlockedHosts: string[];
  renderTimeoutMs: number;
  renderConcurrency: number;
}

export function loadConfig(env = process.env): ServerConfig {
  return {
    port: Number(env.PORT ?? 8787),
    host: env.HOST ?? '127.0.0.1',
    maxRequestBytes: parseBytes(env.MAX_REQUEST_BYTES, '12mb'),
    enableUrlCapture: (env.ENABLE_URL_CAPTURE ?? 'true') !== 'false',
    urlAllowedHosts: (env.URL_ALLOWED_HOSTS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    urlBlockedHosts: (env.URL_BLOCKED_HOSTS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    renderTimeoutMs: parseEnvInt('RENDER_TIMEOUT_MS', env.RENDER_TIMEOUT_MS, {
      defaultValue: 30_000,
      min: 1000,
      max: 120_000,
    }),
    renderConcurrency: parseEnvInt('RENDER_CONCURRENCY', env.RENDER_CONCURRENCY, {
      defaultValue: 4,
      min: 1,
    }),
  };
}

export interface CreateAppDeps {
  browserManager?: BrowserManager;
}

function assetKind(contentType: string): 'image' | 'font' | 'audio' | 'other' {
  if (contentType.startsWith('image/')) return 'image';
  if (contentType.startsWith('font/')) return 'font';
  if (contentType.startsWith('audio/')) return 'audio';
  return 'other';
}

export function createApp(config: ServerConfig, deps: CreateAppDeps = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors());
  app.use(express.json({ limit: config.maxRequestBytes }));

  const store = new AssetStore();

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', version: '1.0.0', assets: store.size });
  });

  // Asset upload: multipart/form-data. Each file part's field name is its
  // relative path (e.g. "assets/man.png"). A single .zip part is extracted.
  app.post(
    '/api/assets',
    express.raw({ type: 'multipart/form-data', limit: MAX_UPLOAD_BYTES }),
    (req, res, next) => {
      try {
        const boundary = getBoundary(req.headers['content-type']);
        if (!boundary) {
          return res.status(400).json({ error: 'INVALID_INPUT', message: 'Missing multipart boundary' });
        }
        const body = req.body as Buffer;
        const parts = parseMultipart(body, boundary);
        if (parts.length === 0) {
          return res.status(400).json({ error: 'INVALID_INPUT', message: 'No files uploaded' });
        }

        const entries: { path: string; bytes: Uint8Array }[] = [];
        let removeSet = new Set<string>();
        for (const part of parts) {
          if (part.name === 'remove' && !part.filename) {
            try {
              const list = JSON.parse(part.data.toString('utf8')) as string[];
              removeSet = new Set(list.map((p) => normalizeAssetPath(p)));
            } catch {
              /* ignore malformed remove list */
            }
            continue;
          }
          const filename = part.filename ?? '';
          if (/\.zip$/i.test(filename)) {
            let zipEntries;
            try {
              zipEntries = extractZip(part.data);
            } catch (error) {
              return res.status(400).json({
                error: 'INVALID_INPUT',
                message: error instanceof Error ? error.message : 'Invalid ZIP',
              });
            }
            for (const z of zipEntries) entries.push({ path: z.path, bytes: z.data });
          } else {
            const path = part.name || filename;
            entries.push({ path, bytes: part.data });
          }
        }

        const filtered = removeSet.size
          ? entries.filter((e) => !removeSet.has(normalizeAssetPath(e.path)))
          : entries;

        let bundle;
        try {
          bundle = createAssetBundle(filtered);
        } catch (error) {
          return next(error);
        }

        // Pick an entry HTML document (prefer index.html, shallowest first).
        const htmlFiles = bundle.files
          .filter((f) => f.contentType === 'text/html')
          .sort((a, b) => {
            const ai = a.path.toLowerCase().endsWith('index.html') ? 0 : 1;
            const bi = b.path.toLowerCase().endsWith('index.html') ? 0 : 1;
            if (ai !== bi) return ai - bi;
            return a.path.split('/').length - b.path.split('/').length;
          });
        const entryFile = htmlFiles[0];
        const entry = entryFile
          ? { path: entryFile.path, content: Buffer.from(entryFile.bytes).toString('utf8') }
          : undefined;

        const assetId = store.put(bundle);
        res.json({
          assetId,
          entry,
          assets: bundle.files.map((f) => ({
            path: f.path,
            size: f.bytes.length,
            type: f.contentType,
            kind: assetKind(f.contentType),
          })),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  app.get('/api/assets/:assetId/file', (req, res) => {
    const bundle = store.get(req.params.assetId);
    if (!bundle) return res.status(404).json({ error: 'INVALID_INPUT', message: 'Asset bundle not found or expired' });
    const requested = String(req.query.path ?? '');
    let asset;
    try {
      asset = findAsset(bundle, requested);
    } catch {
      return res.status(400).json({ error: 'INVALID_INPUT', message: 'Invalid asset path' });
    }
    if (!asset) return res.status(404).json({ error: 'INVALID_INPUT', message: 'Asset not found' });
    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(Buffer.from(asset.bytes));
  });

  app.post('/api/render', async (req, res, next) => {
    const parsed = parseRenderConfig(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'INVALID_INPUT',
        message: 'Request validation failed',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }

    if (parsed.data.inputType === 'url' && !config.enableUrlCapture) {
      return res.status(403).json({
        error: 'UNSUPPORTED_OPERATION',
        message: 'URL capture is disabled on this server',
      });
    }

    let assets;
    if (parsed.data.assetId) {
      assets = store.get(parsed.data.assetId);
      if (!assets) {
        return res.status(404).json({
          error: 'INVALID_INPUT',
          message: 'Asset bundle not found or expired; please re-upload',
        });
      }
    }

    try {
      const result = await renderToImage(parsed.data, {
        allowedHosts: config.urlAllowedHosts,
        blockedHosts: config.urlBlockedHosts,
        browser: deps.browserManager,
        defaultTimeoutMs: config.renderTimeoutMs,
        assets,
      });
      res.setHeader('Content-Type', result.mimeType);
      res.setHeader('X-Rasterly-Metadata', JSON.stringify(result.metadata));
      res.setHeader('Cache-Control', 'no-store');
      res.send(result.buffer);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/video', async (req, res, next) => {
    const parsed = videoConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'INVALID_INPUT',
        message: 'Request validation failed',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    let assets;
    if (parsed.data.assetId) {
      assets = store.get(parsed.data.assetId);
      if (!assets) {
        return res.status(404).json({ error: 'INVALID_INPUT', message: 'Asset bundle not found or expired' });
      }
    }
    try {
      const result = await renderToVideo(parsed.data, { assets });
      res.setHeader('Content-Type', result.mimeType);
      res.setHeader('X-Rasterly-Metadata', JSON.stringify(result.metadata));
      res.setHeader('Cache-Control', 'no-store');
      res.send(result.buffer);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/motion/frame', async (req, res, next) => {
    const parsed = motionFrameRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'INVALID_INPUT',
        message: 'Request validation failed',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const { frame, ...project } = parsed.data;
    try {
      const result = await renderMotionFrame(project, frame);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('X-Rasterly-Metadata', JSON.stringify({ frame: result.frame, time: result.time }));
      res.setHeader('Cache-Control', 'no-store');
      res.send(result.buffer);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/motion/video', async (req, res, next) => {
    const parsed = motionVideoRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'INVALID_INPUT',
        message: 'Request validation failed',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const { format, ...project } = parsed.data;
    let assets;
    if (project.assetId) {
      assets = store.get(project.assetId);
      if (!assets) return res.status(404).json({ error: 'INVALID_INPUT', message: 'Asset bundle not found or expired' });
    }
    try {
      const result = await renderMotionVideo(project, { assets, format });
      res.setHeader('Content-Type', result.mimeType);
      res.setHeader('X-Rasterly-Metadata', JSON.stringify(result.metadata));
      res.setHeader('Cache-Control', 'no-store');
      res.send(result.buffer);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/audio/render', async (req, res, next) => {
    const parsed = audioRenderRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'INVALID_INPUT',
        message: 'Request validation failed',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const { project, format, duration } = parsed.data;
    let assets;
    if (parsed.data.assetId) {
      assets = store.get(parsed.data.assetId);
      if (!assets) return res.status(404).json({ error: 'INVALID_INPUT', message: 'Asset bundle not found or expired' });
    }
    if (!assets || assets.files.length === 0) {
      return res.status(400).json({ error: 'INVALID_INPUT', message: 'No assets supplied' });
    }
    try {
      const wav = await renderAudioInPage(project, assets, duration);
      if (format === 'wav') {
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('Cache-Control', 'no-store');
        return res.send(wav);
      }
      const dir = await mkdtemp(join(tmpdir(), 'rasterly-mp3-'));
      try {
        const out = join(dir, 'out.mp3');
        await encodeMp3(wav, out);
        const buffer = await readFile(out);
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Cache-Control', 'no-store');
        res.send(buffer);
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    } catch (error) {
      next(error);
    }
  });

  // Static frontend (production build).
  const frontendDir = resolve(__dirname, '../frontend');
  if (existsSync(frontendDir)) {
    app.use(express.static(frontendDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(resolve(frontendDir, 'index.html'));
    });
  }

  // Error handler.
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof RenderError) {
      const status =
        error.code === 'INVALID_INPUT'
          ? 400
          : error.code === 'SSRF_BLOCKED'
            ? 403
            : error.code === 'RENDER_TIMEOUT'
              ? 504
              : error.code === 'COMPILATION_ERROR'
                ? 422
                : 500;
      return res.status(status).json({ error: error.code, message: error.message, detail: error.detail });
    }
    if (error && typeof error === 'object' && 'type' in error && (error as { type?: string }).type === 'entity.too.large') {
      return res.status(413).json({
        error: 'INVALID_INPUT',
        message: 'Payload too large (raise MAX_REQUEST_BYTES for larger embedded assets)',
      });
    }
    const message = error instanceof Error ? error.message : 'Internal error';
    res.status(500).json({ error: 'INTERNAL_ERROR', message });
  });

  (app as express.Express & { assetStore?: AssetStore }).assetStore = store;
  return app;
}