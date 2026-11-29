import { useCallback, useMemo, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import Header from './components/Header';
import SettingsBar from './components/SettingsBar';
import CodeEditor from './components/CodeEditor';
import PreviewPanel from './components/PreviewPanel';
import AssetPanel from './components/AssetPanel';
import MotionPanel from './components/MotionPanel';
import { STARTER_EXAMPLES } from './lib/examples';
import { renderImage, downloadBlob, makeFilename, uploadAssets } from './lib/api';
import type {
  AssetMeta,
  AssetUploadInput,
  InputType,
  RenderResponse,
  RenderSettings,
} from './types';

const DEFAULT_SETTINGS: RenderSettings = {
  inputType: 'html',
  format: 'png',
  width: 1200,
  height: 800,
  scale: 1,
  fullPage: false,
  transparent: false,
  backgroundColor: '#0f0f12',
  quality: 90,
};

export default function App() {
  const [settings, setSettings] = useState<RenderSettings>(DEFAULT_SETTINGS);
  const [codes, setCodes] = useState<Record<InputType, string>>(STARTER_EXAMPLES);
  const [result, setResult] = useState<RenderResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastKey, setLastKey] = useState<string | null>(null);

  const [assetId, setAssetId] = useState<string | null>(null);
  const [assets, setAssets] = useState<AssetMeta[]>([]);
  const [entryPath, setEntryPath] = useState<string | undefined>(undefined);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [assetError, setAssetError] = useState<string | null>(null);
  const [assetsOpen, setAssetsOpen] = useState(false);
  const [showMotion, setShowMotion] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const editorRef = useRef<EditorView | null>(null);
  const code = codes[settings.inputType];

  const currentKey = useMemo(
    () => JSON.stringify({ settings, code, assetId }),
    [settings, code, assetId],
  );
  const dirty = result != null && currentKey !== lastKey;

  const patchSettings = useCallback((patch: Partial<RenderSettings>) => {
    setSettings((s) => ({ ...s, ...patch }));
  }, []);

  const setCode = useCallback(
    (value: string) => setCodes((prev) => ({ ...prev, [settings.inputType]: value })),
    [settings.inputType],
  );

  const runRender = useCallback(async (): Promise<RenderResponse | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await renderImage({ ...settings, code, assetId });
      setResult(res);
      setLastKey(JSON.stringify({ settings, code, assetId }));
      return res;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setLoading(false);
    }
  }, [settings, code, assetId]);

  const handleRender = useCallback(() => {
    void runRender();
  }, [runRender]);

  const handleExport = useCallback(async () => {
    const res = await runRender();
    if (res) downloadBlob(res.blob, makeFilename(res.metadata.format));
  }, [runRender]);

  const handleUpload = useCallback(
    async (input: AssetUploadInput) => {
      setUploading(true);
      setProgress(0);
      setAssetError(null);
      try {
        const res = await uploadAssets(input, setProgress);
        setAssetId(res.assetId);
        setAssets(res.assets);
        setEntryPath(res.entry?.path);
        if (res.entry && settings.inputType === 'html') {
          setCodes((prev) => ({ ...prev, html: res.entry!.content }));
        }
      } catch (e) {
        setAssetError(e instanceof Error ? e.message : String(e));
      } finally {
        setUploading(false);
      }
    },
    [settings.inputType],
  );

  const copyRef = useCallback((text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopied(text);
    setTimeout(() => setCopied(null), 1200);
  }, []);

  const insertRef = useCallback(
    (text: string) => {
      const view = editorRef.current;
      if (view) {
        const { from, to } = view.state.selection.main;
        view.dispatch({ changes: { from, to, insert: text } });
      } else {
        setCode(code + text);
      }
    },
    [code, setCode],
  );

  const missing = result?.metadata.missingAssets;

  const handleMotionPreview = useCallback((blob: Blob, time: number, w: number, h: number) => {
    setResult({
      blob,
      metadata: {
        width: w,
        height: h,
        format: 'png',
        scale: 1,
        bytes: blob.size,
        durationMs: Math.round(time * 1000),
        fullPage: false,
        transparent: false,
      },
    });
    setError(null);
  }, []);

  const handleMotionVideo = useCallback((blob: Blob) => {
    downloadBlob(blob, makeFilename('mp4'));
  }, []);

  return (
    <div className="flex h-full flex-col">
      <Header />
      <SettingsBar
        settings={settings}
        onChange={patchSettings}
        onRender={handleRender}
        onExport={handleExport}
        rendering={loading || uploading}
        dirty={dirty}
      />
      <main className="relative grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_300px_minmax(0,1fr)]">
        <section className="flex min-h-0 flex-col border-b border-ink-800 lg:border-b-0 lg:border-r">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-ink-800 px-3">
            <span className="text-[12px] font-medium text-ink-300">
              {settings.inputType === 'url' ? 'Source URL' : 'Source code'}
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] text-ink-500">
                {settings.inputType.toUpperCase()}
              </span>
              <button
                type="button"
                className="btn-subtle h-6 px-2 text-[11px] xl:hidden"
                onClick={() => setAssetsOpen(true)}
              >
                Assets{assets.length > 0 ? ` (${assets.length})` : ''}
              </button>
              <button
                type="button"
                className={`h-6 px-2 text-[11px] ${showMotion ? 'rounded bg-ink-700 text-ink-100' : 'btn-subtle'}`}
                onClick={() => setShowMotion((v) => !v)}
              >
                Motion
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1">
            {showMotion && settings.inputType !== 'url' && (
              <div className="max-h-[45%] overflow-auto">
                <MotionPanel
                  assets={assets}
                  assetId={assetId}
                  uploading={uploading}
                  code={code}
                  inputType={settings.inputType}
                  onUpload={handleUpload}
                  onPreview={handleMotionPreview}
                  onVideo={handleMotionVideo}
                />
              </div>
            )}
            {settings.inputType === 'url' ? (
              <div className="p-4">
                <label className="label" htmlFor="url-input">
                  Page URL
                </label>
                <input
                  id="url-input"
                  type="url"
                  className="field font-mono"
                  placeholder="https://example.com"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  spellCheck={false}
                />
                <p className="mt-3 max-w-md text-[12px] leading-relaxed text-ink-500">
                  URL capture runs in an isolated browser with SSRF protection. Private and
                  internal network addresses are blocked.
                </p>
              </div>
            ) : (
              <CodeEditor
                value={code}
                inputType={settings.inputType}
                onChange={setCode}
                onRender={handleRender}
                onReady={(view) => {
                  editorRef.current = view;
                }}
              />
            )}
          </div>
        </section>

        <aside className="hidden min-h-0 flex-col border-r border-ink-800 bg-ink-900/40 xl:flex">
          <AssetPanel
            assets={assets}
            uploading={uploading}
            progress={progress}
            error={assetError}
            entryPath={entryPath}
            onUpload={handleUpload}
            onCopy={copyRef}
            onInsert={insertRef}
          />
        </aside>

        <section className="flex min-h-0 flex-col">
          <PreviewPanel
            result={result}
            loading={loading}
            error={error}
            missing={missing}
            onRender={handleRender}
          />
        </section>
      </main>

      {assetsOpen && (
        <div className="fixed inset-0 z-40 flex justify-end xl:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setAssetsOpen(false)} />
          <div className="relative flex h-full w-[320px] max-w-[85vw] flex-col border-l border-ink-700 bg-ink-900 shadow-panel">
            <div className="flex h-10 items-center justify-end border-b border-ink-800 px-2">
              <button
                type="button"
                className="btn-subtle h-6 px-2 text-[11px]"
                onClick={() => setAssetsOpen(false)}
              >
                Close
              </button>
            </div>
            <AssetPanel
              assets={assets}
              uploading={uploading}
              progress={progress}
              error={assetError}
              entryPath={entryPath}
              onUpload={handleUpload}
              onCopy={copyRef}
              onInsert={insertRef}
            />
          </div>
        </div>
      )}

      {copied && (
        <div className="pointer-events-none fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-md border border-ink-700 bg-ink-850 px-3 py-1.5 text-[12px] text-ink-200 shadow-panel animate-fade-in">
          Copied {copied}
        </div>
      )}
    </div>
  );
}