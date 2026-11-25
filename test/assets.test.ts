import { describe, it, expect } from 'vitest';
import {
  normalizeAssetPath,
  createAssetBundle,
  findAsset,
  contentTypeForPath,
  isAllowedAssetPath,
  MAX_ASSET_BYTES,
} from '../src/engine/assets.js';

describe('normalizeAssetPath', () => {
  it('normalizes nested relative paths and strips ./', () => {
    expect(normalizeAssetPath('./assets/man.png')).toBe('assets/man.png');
    expect(normalizeAssetPath('assets\\fonts\\brand.woff2')).toBe('assets/fonts/brand.woff2');
    expect(normalizeAssetPath('/assets/logo.svg')).toBe('assets/logo.svg');
  });

  it('preserves spaces', () => {
    expect(normalizeAssetPath('assets/my image.png')).toBe('assets/my image.png');
  });

  it('rejects traversal', () => {
    expect(() => normalizeAssetPath('../etc/passwd')).toThrow();
    expect(() => normalizeAssetPath('assets/../../secret.png')).toThrow();
  });

  it('strips drive letters and leading slashes into a relative path', () => {
    expect(normalizeAssetPath('C:/windows/win.ini')).toBe('windows/win.ini');
    expect(normalizeAssetPath('/etc/passwd')).toBe('etc/passwd');
  });
});

describe('content type + allowlist', () => {
  it('maps extensions', () => {
    expect(contentTypeForPath('a.png')).toBe('image/png');
    expect(contentTypeForPath('a.woff2')).toBe('font/woff2');
    expect(contentTypeForPath('a.svg')).toBe('image/svg+xml');
  });
  it('rejects disallowed types', () => {
    expect(isAllowedAssetPath('a.exe')).toBe(false);
    expect(isAllowedAssetPath('a.png')).toBe(true);
  });
});

describe('createAssetBundle', () => {
  it('keeps duplicate filenames in different folders', () => {
    const b = createAssetBundle([
      { path: 'a/x.png', bytes: Uint8Array.from([1]) },
      { path: 'b/x.png', bytes: Uint8Array.from([2]) },
    ]);
    expect(b.files.map((f) => f.path).sort()).toEqual(['a/x.png', 'b/x.png']);
  });

  it('last write wins for identical paths', () => {
    const b = createAssetBundle([
      { path: 'assets/x.png', bytes: Uint8Array.from([1]) },
      { path: 'assets/x.png', bytes: Uint8Array.from([2]) },
    ]);
    expect(b.files).toHaveLength(1);
    expect(b.files[0].bytes[0]).toBe(2);
  });

  it('rejects invalid types', () => {
    expect(() => createAssetBundle([{ path: 'a.exe', bytes: Uint8Array.from([0]) }])).toThrow();
  });

  it('rejects oversized assets', () => {
    const big = new Uint8Array(MAX_ASSET_BYTES + 1);
    expect(() => createAssetBundle([{ path: 'a.png', bytes: big }])).toThrow();
  });

  it('rejects traversal paths', () => {
    expect(() => createAssetBundle([{ path: '../a.png', bytes: Uint8Array.from([0]) }])).toThrow();
  });
});

describe('findAsset', () => {
  it('resolves absolute and relative pathnames', () => {
    const b = createAssetBundle([{ path: 'assets/man.png', bytes: Uint8Array.from([1]) }]);
    expect(findAsset(b, '/assets/man.png')?.path).toBe('assets/man.png');
    expect(findAsset(b, 'assets/man.png')?.path).toBe('assets/man.png');
    expect(findAsset(b, '/assets/missing.png')).toBeUndefined();
  });

  it('falls back to a unique basename when the folder prefix is absent', () => {
    const b = createAssetBundle([{ path: 'logo.svg', bytes: Uint8Array.from([1]) }]);
    expect(findAsset(b, '/assets/logo.svg')?.path).toBe('logo.svg');
  });

  it('prefers an exact match over the basename fallback', () => {
    const b = createAssetBundle([
      { path: 'assets/logo.svg', bytes: Uint8Array.from([1]) },
      { path: 'other/logo.svg', bytes: Uint8Array.from([2]) },
    ]);
    expect(findAsset(b, '/assets/logo.svg')?.path).toBe('assets/logo.svg');
  });

  it('stays unresolved for ambiguous duplicate basenames', () => {
    const b = createAssetBundle([
      { path: 'a/logo.svg', bytes: Uint8Array.from([1]) },
      { path: 'b/logo.svg', bytes: Uint8Array.from([2]) },
    ]);
    expect(findAsset(b, '/assets/logo.svg')).toBeUndefined();
  });
});