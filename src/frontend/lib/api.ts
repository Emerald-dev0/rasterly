import type { AssetUploadInput, AssetUploadResult, RenderResponse, RenderSettings } from '../types';

export interface RenderRequest extends RenderSettings {
  code: string;
  assetId?: string | null;
}

export async function renderImage(req: RenderRequest): Promise<RenderResponse> {
  const res = await fetch('/api/render', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });

  if (!res.ok) {
    let message = `Render failed (${res.status})`;
    try {
      const data = await res.json();
      message = data.message || message;
      if (data.issues?.length) {
        message += ': ' + data.issues.map((i: any) => i.message).join(', ');
      }
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }

  const blob = await res.blob();
  const metaHeader = res.headers.get('X-Rasterly-Metadata');
  const metadata = metaHeader
    ? (JSON.parse(metaHeader) as RenderResponse['metadata'])
    : {
        width: 0,
        height: 0,
        format: req.format,
        scale: req.scale,
        bytes: blob.size,
        durationMs: 0,
        fullPage: req.fullPage,
        transparent: req.transparent,
      };
  return { blob, metadata };
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function makeFilename(format: string): string {
  const ext = format === 'jpeg' ? 'jpg' : format;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `rasterly-${stamp}.${ext}`;
}

/** Build the multipart body the UI sends. Field name = relative path. */
export function buildAssetForm(input: AssetUploadInput): FormData {
  const form = new FormData();
  for (const file of input.files) {
    const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    form.append(path, file, path);
  }
  if (input.zip) form.append('archive.zip', input.zip, input.zip.name);
  if (input.remove.length > 0) form.append('remove', JSON.stringify(input.remove));
  return form;
}

/** Upload assets (individual files and/or a single ZIP) with progress. */
export function uploadAssets(
  input: AssetUploadInput,
  onProgress?: (percent: number) => void,
): Promise<AssetUploadResult> {
  return new Promise((resolve, reject) => {
    const form = buildAssetForm(input);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/assets');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as AssetUploadResult);
        } catch {
          reject(new Error('Invalid response from server'));
        }
      } else {
        let message = `Upload failed (${xhr.status})`;
        try {
          const data = JSON.parse(xhr.responseText);
          message = data.message || message;
        } catch {
          /* ignore */
        }
        reject(new Error(message));
      }
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.send(form);
  });
}