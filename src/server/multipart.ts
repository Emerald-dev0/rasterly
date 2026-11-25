export interface MultipartPart {
  name: string;
  filename?: string;
  contentType?: string;
  data: Buffer;
}

/** Extract the boundary parameter from a multipart content-type header. */
export function getBoundary(contentType: string | undefined): string | null {
  if (!contentType) return null;
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  if (!match) return null;
  return (match[1] ?? match[2] ?? '').trim() || null;
}

/**
 * Minimal multipart/form-data parser (dependency-free).
 * Returns file parts with their raw bytes; field name carries the relative path.
 */
export function parseMultipart(body: Buffer, boundary: string): MultipartPart[] {
  const delimiter = Buffer.from(`--${boundary}`);
  const parts: MultipartPart[] = [];
  let cursor = body.indexOf(delimiter);
  if (cursor < 0) return parts;

  while (cursor >= 0) {
    const after = cursor + delimiter.length;
    if (body.slice(after, after + 2).toString('latin1') === '--') break; // closing

    const headerStart = after + 2; // skip CRLF
    const headerEnd = body.indexOf(Buffer.from('\r\n\r\n'), headerStart);
    if (headerEnd < 0) break;
    const headerText = body.slice(headerStart, headerEnd).toString('utf8');

    const dataStart = headerEnd + 4;
    const next = body.indexOf(delimiter, dataStart);
    if (next < 0) break;
    let dataEnd = next;
    if (body.slice(dataEnd - 2, dataEnd).toString('latin1') === '\r\n') dataEnd -= 2;

    const data = body.slice(dataStart, dataEnd);
    const headers = parseHeaders(headerText);
    const disposition = headers['content-disposition'] ?? '';
    const name = param(disposition, 'name') ?? '';
    const filename = param(disposition, 'filename');
    if (name) {
      parts.push({ name, filename, contentType: headers['content-type'], data });
    }
    cursor = next;
  }

  return parts;
}

function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\r\n')) {
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    out[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
  }
  return out;
}

function param(header: string, key: string): string | undefined {
  const re = new RegExp(`${key}="([^"]*)"`, 'i');
  const m = re.exec(header);
  if (m) return m[1];
  const re2 = new RegExp(`${key}=([^;]+)`, 'i');
  const m2 = re2.exec(header);
  return m2 ? m2[1].trim() : undefined;
}