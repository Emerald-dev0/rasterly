import { spawn } from 'node:child_process';

export function encodeMp3(wav: Buffer, outputPath: string, bitrate = '192k'): Promise<void> {
  const ffmpeg = process.env.FFMPEG_PATH?.trim() || 'ffmpeg';
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-y', '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', bitrate, outputPath], {
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on('error', (error) => reject(new Error(`ffmpeg is required for MP3 export: ${String(error)}`)));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed: ${stderr.slice(-2000)}`))));
    child.stdin.end(wav);
  });
}
