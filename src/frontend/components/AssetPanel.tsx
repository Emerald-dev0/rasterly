import { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetMeta, AssetUploadInput } from '../types';

interface Props {
  assets: AssetMeta[];
  uploading: boolean;
  progress: number;
  error: string | null;
  entryPath?: string;
  onUpload: (input: AssetUploadInput) => void;
  onCopy: (text: string) => void;
  onInsert: (text: string) => void;
}

interface DropEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (cb: (entries: DropEntry[]) => void) => void };
}

async function collectDroppedFiles(dt: DataTransfer): Promise<File[]> {
  const items = Array.from(dt.items ?? []);
  const entries = items
    .map((i) =>
      (i as DataTransferItem & { webkitGetAsEntry?: () => DropEntry | null }).webkitGetAsEntry?.(),
    )
    .filter((e): e is NonNullable<typeof e> => e != null) as DropEntry[];
  if (entries.length === 0) return Array.from(dt.files);

  const out: File[] = [];
  const walk = async (entry: DropEntry, prefix: string): Promise<void> => {
    if (entry.isFile && entry.file) {
      const file = await new Promise<File>((resolve, reject) => entry.file!(resolve, reject));
      Object.defineProperty(file, '__rasterlyPath', {
        value: `${prefix}${entry.name}`,
        configurable: true,
      });
      out.push(file);
    } else if (entry.isDirectory && entry.createReader) {
      const reader = entry.createReader();
      let batch: DropEntry[];
      do {
        batch = await new Promise<DropEntry[]>((resolve) => reader.readEntries(resolve));
        for (const child of batch) await walk(child, `${prefix}${entry.name}/`);
      } while (batch.length > 0);
    }
  };
  for (const entry of entries) await walk(entry, '');
  return out;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function Thumbnail({ file }: { file: File | undefined }) {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);
  if (!url) {
    return (
      <div className="grid h-9 w-9 shrink-0 place-items-center rounded border border-ink-700 bg-ink-850 text-ink-500">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M4 5h16v14H4z" stroke="currentColor" strokeWidth="1.6" />
          <path d="m4 16 5-5 4 4 3-3 4 4" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      </div>
    );
  }
  return <img src={url} alt="" className="h-9 w-9 shrink-0 rounded border border-ink-700 object-cover" />;
}

export default function AssetPanel({
  assets,
  uploading,
  progress,
  error,
  entryPath,
  onUpload,
  onCopy,
  onInsert,
}: Props) {
  const [files, setFiles] = useState<Map<string, File>>(new Map());
  const [zip, setZip] = useState<File | null>(null);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);

  const emit = (nextFiles: Map<string, File>, nextZip: File | null, nextRemoved: Set<string>) => {
    onUpload({ files: [...nextFiles.values()], zip: nextZip, remove: [...nextRemoved] });
  };

  const addFiles = (list: FileList | File[]) => {
    const nextFiles = new Map(files);
    let nextZip = zip;
    for (const file of Array.from(list)) {
      if (/\.zip$/i.test(file.name)) {
        nextZip = file;
        continue;
      }
      const path =
        (file as File & { webkitRelativePath?: string; __rasterlyPath?: string }).__rasterlyPath ||
        (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
        file.name;
      nextFiles.set(path, file);
      setRemoved((prev) => {
        if (!prev.has(path)) return prev;
        const n = new Set(prev);
        n.delete(path);
        return n;
      });
    }
    setFiles(nextFiles);
    setZip(nextZip);
    emit(nextFiles, nextZip, removed);
  };

  const removeAsset = (path: string) => {
    const nextFiles = new Map(files);
    if (nextFiles.has(path)) {
      nextFiles.delete(path);
      setFiles(nextFiles);
      emit(nextFiles, zip, removed);
    } else {
      const n = new Set(removed);
      n.add(path);
      setRemoved(n);
      emit(files, zip, n);
    }
  };

  const clearAll = () => {
    setFiles(new Map());
    setZip(null);
    setRemoved(new Set());
    onUpload({ files: [], zip: null, remove: [] });
  };

  const grouped = useMemo(() => {
    const groups = new Map<string, AssetMeta[]>();
    for (const asset of assets) {
      const dir = asset.path.includes('/') ? asset.path.slice(0, asset.path.lastIndexOf('/')) : '';
      const key = dir || '(root)';
      const arr = groups.get(key) ?? [];
      arr.push(asset);
      groups.set(key, arr);
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [assets]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-ink-800 px-3">
        <div className="flex items-center gap-2 text-[12px] font-medium text-ink-300">
          Assets
          {assets.length > 0 && (
            <span className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-[11px] text-ink-400">
              {assets.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className="btn-subtle h-6 px-2 text-[11px]" onClick={() => fileInput.current?.click()}>
            Add
          </button>
          <button
            type="button"
            className="btn-subtle h-6 px-2 text-[11px]"
            onClick={() => folderInput.current?.click()}
            title="Upload a folder"
          >
            Folder
          </button>
          <button
            type="button"
            className="btn-subtle h-6 px-2 text-[11px]"
            onClick={() => zipInput.current?.click()}
            title="Upload a ZIP project"
          >
            ZIP
          </button>
        </div>
      </div>

      <input
        ref={fileInput}
        type="file"
        multiple
        accept=".png,.jpg,.jpeg,.webp,.gif,.svg,.woff,.woff2,.ttf,.otf,.css,.js,.json,.html,.txt"
        className="hidden"
        onChange={(e) => e.target.files && addFiles(e.target.files)}
      />
      <input
        ref={folderInput}
        type="file"
        multiple
        // @ts-expect-error non-standard but supported in Chromium
        webkitdirectory=""
        className="hidden"
        onChange={(e) => e.target.files && addFiles(e.target.files)}
      />
      <input
        ref={zipInput}
        type="file"
        accept=".zip"
        className="hidden"
        onChange={(e) => e.target.files && addFiles(e.target.files)}
      />

      <div
        className={`min-h-0 flex-1 overflow-auto p-2 transition-colors ${
          dragging ? 'bg-accent/10' : ''
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={async (e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files.length > 0 || e.dataTransfer.items.length > 0) {
            const dropped = await collectDroppedFiles(e.dataTransfer);
            if (dropped.length > 0) addFiles(dropped);
          }
        }}
      >
        {uploading && (
          <div className="mb-2 px-1">
            <div className="mb-1 flex justify-between text-[11px] text-ink-400">
              <span>Uploading…</span>
              <span>{progress}%</span>
            </div>
            <div className="h-1 overflow-hidden rounded bg-ink-800">
              <div className="h-full bg-accent transition-all" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}

        {error && (
          <div className="mb-2 rounded border border-red-500/30 bg-red-500/5 px-2 py-1.5 text-[11px] text-red-300">
            {error}
          </div>
        )}

        {assets.length === 0 && !uploading && (
          <div
            className="mt-6 cursor-pointer rounded-lg border border-dashed border-ink-700 px-3 py-6 text-center transition-colors hover:border-ink-600 hover:bg-ink-850/50"
            onClick={() => fileInput.current?.click()}
          >
            <p className="text-[12px] text-ink-300">Drop files, a folder or a ZIP</p>
            <p className="mt-1 text-[11px] text-ink-500">PNG · JPG · WebP · GIF · SVG · fonts</p>
          </div>
        )}

        {grouped.map(([dir, items]) => (
          <div key={dir} className="mb-2">
            <div className="px-1 py-1 font-mono text-[10px] uppercase tracking-wide text-ink-500">
              {dir === '(root)' ? '/' : `${dir}/`}
            </div>
            {items.map((asset) => {
              const name = asset.path.split('/').pop() ?? asset.path;
              const file = files.get(asset.path);
              const ref = `./${asset.path}`;
              return (
                <div
                  key={asset.path}
                  className="group flex items-center gap-2 rounded px-1.5 py-1 hover:bg-ink-800"
                >
                  <Thumbnail file={file} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1">
                      <span className="truncate text-[12px] text-ink-200" title={asset.path}>
                        {name}
                      </span>
                      {entryPath === asset.path && (
                        <span className="rounded bg-accent/15 px-1 text-[9px] uppercase text-accent">
                          entry
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-ink-500">
                      {asset.kind} · {formatSize(asset.size)}
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                    <button
                      type="button"
                      className="btn-subtle h-6 w-6 p-0"
                      title="Copy reference"
                      onClick={() => onCopy(ref)}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <rect x="9" y="9" width="11" height="11" rx="2" stroke="currentColor" strokeWidth="1.8" />
                        <path d="M5 15V5a2 2 0 0 1 2-2h8" stroke="currentColor" strokeWidth="1.8" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      className="btn-subtle h-6 w-6 p-0"
                      title="Insert reference"
                      onClick={() => onInsert(ref)}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      className="btn-subtle h-6 w-6 p-0 hover:text-red-300"
                      title="Remove"
                      onClick={() => removeAsset(asset.path)}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                      </svg>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {assets.length > 0 && (
        <div className="flex h-9 shrink-0 items-center justify-between border-t border-ink-800 px-3 text-[11px] text-ink-500">
          <span>References resolve automatically</span>
          <button type="button" className="btn-subtle h-6 px-2 text-[11px]" onClick={clearAll}>
            Clear
          </button>
        </div>
      )}
    </div>
  );
}