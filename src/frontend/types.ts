export type InputType = 'html' | 'css' | 'jsx' | 'tsx' | 'next' | 'url';
export type OutputFormat = 'png' | 'jpeg' | 'webp';

export interface AssetMeta {
  path: string;
  size: number;
  type: string;
  kind: 'image' | 'font' | 'audio' | 'other';
}

export interface AssetUploadResult {
  assetId: string;
  entry?: { path: string; content: string };
  assets: AssetMeta[];
}

export interface AssetUploadInput {
  files: File[];
  zip: File | null;
  remove: string[];
}

export interface RenderSettings {
  inputType: InputType;
  format: OutputFormat;
  width: number;
  height: number;
  scale: 1 | 2 | 3;
  fullPage: boolean;
  transparent: boolean;
  backgroundColor: string;
  quality: number;
}

export interface RenderMetadata {
  width: number;
  height: number;
  format: OutputFormat;
  scale: number;
  bytes: number;
  durationMs: number;
  fullPage: boolean;
  transparent: boolean;
  missingAssets?: string[];
}

export interface RenderResponse {
  blob: Blob;
  metadata: RenderMetadata;
}