import { useEffect, useRef, useState } from 'react';
import { createTransport, loadAudioBuffer, waveformPeaks, renderAudioMix } from '../lib/audio';
import { downloadBlob, makeFilename } from '../lib/api';
import type { Transport } from '../../engine/audio/playback.js';

interface Props {
  assetId: string;
  assetPath: string;
}

function fmt(t: number): string {
  const s = Math.max(0, t);
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}

export default function AudioTransport({ assetId, assetPath }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const transport = useRef<Transport | null>(null);
  const raf = useRef<number>(0);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    transport.current?.dispose();
    transport.current = createTransport();
    setLoading(true);
    setError(null);
    loadAudioBuffer(assetId, assetPath)
      .then((buffer) => {
        if (cancelled) return;
        transport.current?.load(buffer);
        setDuration(buffer.duration);
        const canvasEl = canvas.current;
        const ctx = canvasEl?.getContext('2d');
        if (canvasEl && ctx) {
          const peaks = waveformPeaks(buffer, canvasEl.width);
          ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
          ctx.fillStyle = '#5b8cff';
          for (let x = 0; x < canvasEl.width; x++) {
            const y1 = (1 - peaks.max[x]) * (canvasEl.height / 2);
            const y2 = (1 - peaks.min[x]) * (canvasEl.height / 2);
            ctx.fillRect(x, y1, 1, Math.max(1, y2 - y1));
          }
        }
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => !cancelled && setLoading(false));

    const tick = () => {
      const t = transport.current;
      if (t) {
        setPosition(t.position);
        setPlaying(t.playing);
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf.current);
      transport.current?.dispose();
      transport.current = null;
    };
  }, [assetId, assetPath]);

  const toggle = () => {
    const t = transport.current;
    if (!t) return;
    if (t.playing) t.pause();
    else t.play();
  };

  return (
    <div className="mt-2 rounded border border-ink-800 bg-ink-950/60 p-2">
      <div className="mb-1 flex items-center justify-between text-[10px] text-ink-400">
        <span className="truncate font-mono">{assetPath}</span>
        <span className="font-mono">
          {fmt(position)} / {fmt(duration)}
        </span>
      </div>
      <canvas ref={canvas} width={600} height={56} className="h-14 w-full rounded bg-ink-950" />
      <div className="mt-1 flex items-center gap-2">
        <button
          type="button"
          className="btn-ghost h-7 px-2 text-[11px]"
          disabled={exporting || !duration}
          onClick={async () => {
            setExporting(true);
            try {
              const blob = await renderAudioMix(assetId, assetPath, duration, 'wav');
              downloadBlob(blob, makeFilename('wav'));
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
            } finally {
              setExporting(false);
            }
          }}
        >
          {exporting ? 'Rendering…' : 'Export mix'}
        </button>
        <button type="button" className="btn-ghost h-7 w-8 p-0" onClick={toggle} disabled={loading || !duration}>
          {playing ? (
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" /><rect x="14" y="5" width="4" height="14" /></svg>
          ) : (
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4l14 8-14 8z" /></svg>
          )}
        </button>
        <input
          type="range"
          min={0}
          max={Math.max(0.01, duration)}
          step={0.01}
          value={position}
          onChange={(e) => transport.current?.seek(Number(e.target.value))}
          className="h-1 flex-1 accent-accent"
        />
      </div>
      {loading && <p className="mt-1 text-[10px] text-ink-500">Loading audio…</p>}
      {error && <p className="mt-1 text-[10px] text-red-300">{error}</p>}
    </div>
  );
}