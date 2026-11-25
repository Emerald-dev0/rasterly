import { randomUUID } from 'node:crypto';
import type { AssetBundle } from '../engine/assets.js';

interface StoredBundle {
  id: string;
  created: number;
  bundle: AssetBundle;
}

/**
 * Job-scoped, in-memory asset store. Bundles are addressed by an unguessable
 * UUID, expire after a TTL, and are never shared between jobs. Nothing is
 * written to the server filesystem.
 */
export class AssetStore {
  private readonly bundles = new Map<string, StoredBundle>();
  private readonly ttlMs: number;
  private readonly maxBundles: number;

  constructor(options: { ttlMs?: number; maxBundles?: number } = {}) {
    this.ttlMs = options.ttlMs ?? 60 * 60 * 1000; // 1 hour
    this.maxBundles = options.maxBundles ?? 200;
  }

  put(bundle: AssetBundle): string {
    this.sweep();
    const id = randomUUID();
    this.bundles.set(id, { id, created: Date.now(), bundle });
    if (this.bundles.size > this.maxBundles) {
      const oldest = [...this.bundles.values()].sort((a, b) => a.created - b.created)[0];
      if (oldest) this.bundles.delete(oldest.id);
    }
    return id;
  }

  get(id: string): AssetBundle | undefined {
    this.sweep();
    return this.bundles.get(id)?.bundle;
  }

  delete(id: string): void {
    this.bundles.delete(id);
  }

  clear(): void {
    this.bundles.clear();
  }

  get size(): number {
    return this.bundles.size;
  }

  private sweep(): void {
    const now = Date.now();
    for (const [id, entry] of this.bundles) {
      if (now - entry.created > this.ttlMs) this.bundles.delete(id);
    }
  }
}