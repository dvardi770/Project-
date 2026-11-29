/**
 * Reads .zip archives of design files, without a dependency: the central directory says where each
 * entry is, and entries are either stored or deflated (which Node's zlib unpacks). That covers the
 * archives Windows, macOS and Google Drive make. ZIP64 archives (over 4 GB) and encrypted entries
 * are not read.
 */
import { inflateRawSync } from 'node:zlib';

export interface ZipEntry {
  /** Path inside the archive, with forward slashes. */
  path: string;
  bytes: Uint8Array;
}

export class ZipError extends Error {}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export const isZip = (bytes: Uint8Array) => bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

/**
 * The files in an archive that `want` accepts (by path), unpacked. Folders, macOS resource forks
 * ("__MACOSX/", "._name") and other files are left out; `skipped` counts the files left out.
 */
export function unzip(
  data: Uint8Array,
  want: (path: string) => boolean,
  limits = { maxEntryBytes: 200 * 1024 * 1024, maxTotalBytes: 1024 * 1024 * 1024 },
): { entries: ZipEntry[]; skipped: number } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // The end-of-central-directory record is last, before a comment of up to 64 KB.
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('This .zip file is damaged or incomplete.');
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new ZipError('This .zip file is too large (ZIP64) to unpack here.');

  const entries: ZipEntry[] = [];
  let skipped = 0;
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > data.length || view.getUint32(at, true) !== 0x02014b50) throw new ZipError('This .zip file is damaged.');
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const rawName = data.subarray(at + 46, at + 46 + nameLength);
    // Bit 11: the name is UTF-8. Older tools write code page 437; Latin-1 is close enough for names.
    const path = new TextDecoder(flags & 0x800 ? 'utf-8' : 'latin1').decode(rawName).replace(/\\/g, '/');
    at += 46 + nameLength + extraLength + commentLength;

    const base = path.split('/').pop() ?? '';
    if (path.endsWith('/')) continue;
    if (path.startsWith('__MACOSX/') || base.startsWith('._') || !want(path)) { skipped++; continue; }
    if (flags & 1) throw new ZipError(`“${base}” in this .zip is password-protected.`);
    if (packed === 0xffffffff || size === 0xffffffff) throw new ZipError('This .zip file is too large (ZIP64) to unpack here.');
    if (size > limits.maxEntryBytes) throw new ZipError(`“${base}” in this .zip is larger than 200 MB.`);
    total += size;
    if (total > limits.maxTotalBytes) throw new ZipError('This .zip unpacks to more than 1 GB. Split it into smaller archives.');

    if (local + 30 > data.length || view.getUint32(local, true) !== 0x04034b50) throw new ZipError('This .zip file is damaged.');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = data.subarray(start, start + packed);
    let bytes: Uint8Array;
    if (method === 0) bytes = raw;
    else if (method === 8) {
      try {
        bytes = new Uint8Array(inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) }));
      } catch {
        throw new ZipError(`“${base}” in this .zip could not be unpacked.`);
      }
    } else throw new ZipError(`“${base}” in this .zip uses a kind of compression that cannot be read here.`);
    if (bytes.length !== size || crc32(bytes) !== crc) throw new ZipError(`“${base}” in this .zip is damaged.`);
    entries.push({ path, bytes });
  }
  return { entries, skipped };
}
