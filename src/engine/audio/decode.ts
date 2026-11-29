export interface AudioBufferLike {
  duration: number;
  sampleRate: number;
  numberOfChannels: number;
  length: number;
  getChannelData(channel: number): Float32Array;
}

export interface DecodeContext {
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike>;
}

interface Entry {
  buffer: AudioBufferLike;
  bytes: number;
  created: number;
}

export class AudioDecodeError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'AudioDecodeError';
  }
}

/**
 * Decodes audio bytes with an injected BaseAudioContext and caches decoded
 * buffers by key. Bounded by total decoded bytes (not encoded size) with
 * oldest-first eviction. Cancellation is cooperative.
 */
export class DecodeCache {
  private readonly entries = new Map<string, Entry>();
  private totalBytes = 0;

  constructor(
    private readonly context: DecodeContext,
    private readonly maxBytes = 256 * 1024 * 1024,
  ) {}

  async load(key: string, bytes: Uint8Array, signal?: AbortSignal): Promise<AudioBufferLike> {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const cached = this.entries.get(key);
    if (cached) {
      cached.created = Date.now();
      return cached.buffer;
    }
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    let buffer: AudioBufferLike;
    try {
      buffer = await this.context.decodeAudioData(copy);
    } catch (error) {
      throw new AudioDecodeError(`Could not decode audio: ${key}`, error);
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    this.store(key, buffer);
    return buffer;
  }

  private store(key: string, buffer: AudioBufferLike): void {
    const bytes = buffer.length * buffer.numberOfChannels * 4;
    this.entries.set(key, { buffer, bytes, created: Date.now() });
    this.totalBytes += bytes;
    while (this.totalBytes > this.maxBytes && this.entries.size > 1) {
      let oldestKey: string | null = null;
      let oldest = Infinity;
      for (const [k, v] of this.entries) {
        if (v.created < oldest) {
          oldest = v.created;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      const removed = this.entries.get(oldestKey)!;
      this.totalBytes -= removed.bytes;
      this.entries.delete(oldestKey);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }
}