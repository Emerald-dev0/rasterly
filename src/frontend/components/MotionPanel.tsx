import { useMemo, useRef, useState } from 'react';
import type { AssetMeta, AssetUploadInput } from '../types';
import { motionFrame, motionVideo, type MotionProjectPayload } from '../lib/api';
import AudioTransport from './AudioTransport';

interface Props {
  assets: AssetMeta[];
  assetId: string | null;
  uploading: boolean;
  code: string;
  inputType: string;
  onUpload: (input: AssetUploadInput) => void;
  onPreview: (blob: Blob, time: number, width: number, height: number) => void;
  onVideo: (blob: Blob) => void;
}

function parseLyrics(text: string) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const m = /^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s+(.*)$/.exec(line);
      if (!m) return null;
      return { start: Number(m[1]), end: Number(m[2]), text: m[3] };
    })
    .filter((x): x is { start: number; end: number; text: string } => x !== null);
}

export default function MotionPanel({
  assets,
  assetId,
  uploading,
  code,
  inputType,
  onUpload,
  onPreview,
  onVideo,
}: Props) {
  const [width, setWidth] = useState(1080);
  const [height, setHeight] = useState(1920);
  const [fps, setFps] = useState(30);
  const [duration, setDuration] = useState(3);
  const [lyricsText, setLyricsText] = useState('0.0-1.5 FIRST LINE\n1.5-3.0 SECOND LINE');
  const [audioPath, setAudioPath] = useState<string | null>(null);
  const [frame, setFrame] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);

  const audioAssets = useMemo(() => assets.filter((a) => a.kind === 'audio'), [assets]);
  const lyrics = useMemo(() => parseLyrics(lyricsText), [lyricsText]);

  const project = (path: string | null): MotionProjectPayload => ({
    width,
    height,
    fps,
    duration,
    lyrics,
    composition: { code, inputType },
    audio: path ? { assetPath: path, offset: 0, gain: 1 } : undefined,
    assetId,
  });

  const drawWaveform = async (file: File) => {
    const canvasEl = canvas.current;
    if (!canvasEl) return;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;
    try {
      const buf = await file.arrayBuffer();
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audio = new Ctx();
      const decoded = await audio.decodeAudioData(buf);
      const data = decoded.getChannelData(0);
      const width = canvasEl.width;
      const height = canvasEl.height;
      const block = Math.max(1, Math.floor(data.length / width));
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#5b8cff';
      for (let x = 0; x < width; x++) {
        let peak = 0;
        for (let i = 0; i < block; i++) peak = Math.max(peak, Math.abs(data[x * block + i] ?? 0));
        const h = Math.max(1, peak * height);
        ctx.fillRect(x, (height - h) / 2, 1, h);
      }
      await audio.close();
    } catch {
      /* ignore decode errors */
    }
  };

  const addAudio = (file: File) => {
    setAudioPath(file.name);
    onUpload({ files: [file], zip: null, remove: [] });
    void drawWaveform(file);
  };

  const preview = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await motionFrame(project(audioPath), frame);
      onPreview(r.blob, r.time, width, height);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const render = async () => {
    setBusy(true);
    setError(null);
    setProgress(0);
    try {
      const blob = await motionVideo(project(audioPath), 'mp4', setProgress);
      onVideo(blob);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-b border-ink-800 bg-ink-900/60 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-300">Motion</span>
        <button type="button" className="btn-primary h-7 px-2 text-[11px]" onClick={render} disabled={busy || uploading}>
          {busy ? 'Rendering…' : 'Render MP4'}
        </button>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <label className="text-[10px] text-ink-400">W
          <input type="number" className="field mt-0.5" value={width} onChange={(e) => setWidth(Number(e.target.value) || 16)} />
        </label>
        <label className="text-[10px] text-ink-400">H
          <input type="number" className="field mt-0.5" value={height} onChange={(e) => setHeight(Number(e.target.value) || 16)} />
        </label>
        <label className="text-[10px] text-ink-400">FPS
          <input type="number" className="field mt-0.5" value={fps} onChange={(e) => setFps(Number(e.target.value) || 1)} />
        </label>
        <label className="text-[10px] text-ink-400">Sec
          <input type="number" className="field mt-0.5" value={duration} onChange={(e) => setDuration(Number(e.target.value) || 0.1)} />
        </label>
      </div>

      <div className="mt-2 flex items-center gap-2">
        <button type="button" className="btn-ghost h-7 px-2 text-[11px]" onClick={() => audioInput.current?.click()}>
          {audioPath ? 'Replace audio' : 'Add audio'}
        </button>
        <input
          ref={audioInput}
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={(e) => e.target.files?.[0] && addAudio(e.target.files[0])}
        />
        <span className="truncate text-[11px] text-ink-400">{audioPath ?? 'No audio'}</span>
      </div>
      <canvas ref={canvas} width={600} height={48} className="mt-1 h-12 w-full rounded bg-ink-950" />
      {assetId && audioPath && <AudioTransport assetId={assetId} assetPath={audioPath} />}

      <textarea
        className="field mt-2 h-20 resize-none font-mono text-[11px]"
        value={lyricsText}
        onChange={(e) => setLyricsText(e.target.value)}
        placeholder="0.0-1.5 First line"
      />

      <div className="mt-2 flex items-center gap-2">
        <input
          type="range"
          min={0}
          max={Math.max(0, Math.round(duration * fps) - 1)}
          value={frame}
          onChange={(e) => setFrame(Number(e.target.value))}
          className="h-1 flex-1 accent-accent"
        />
        <span className="w-16 text-right font-mono text-[10px] text-ink-400">
          f{frame} · {(frame / fps).toFixed(2)}s
        </span>
        <button type="button" className="btn-ghost h-7 px-2 text-[11px]" onClick={preview} disabled={busy}>
          Preview
        </button>
      </div>

      {busy && progress > 0 && (
        <div className="mt-2 h-1 overflow-hidden rounded bg-ink-800">
          <div className="h-full bg-accent" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
      {error && <p className="mt-2 text-[11px] text-red-300">{error}</p>}
      {audioAssets.length > 0 && !audioPath && (
        <button
          type="button"
          className="btn-subtle mt-1 h-6 px-2 text-[10px]"
          onClick={() => setAudioPath(audioAssets[0].path)}
        >
          Use {audioAssets[0].path}
        </button>
      )}
    </div>
  );
}