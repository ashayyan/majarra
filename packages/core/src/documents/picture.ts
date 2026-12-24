/** PNG and JPEG pictures inside documents: checked by their own bytes, never by their name. */

export interface Picture {
  readonly type: 'png' | 'jpeg';
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
}
/** The pictures of a document, by the path its words name them with. */
export type Pictures = ReadonlyMap<string, Picture>;

export const PICTURE_BYTES_MAX = 8 * 1024 * 1024;
const SIDE_MAX = 20_000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const mark = bytes[at + 1] ?? 0;
    // A fill byte, and the marks that have no length.
    if (mark === 0xff) {
      at++;
      continue;
    }
    if (mark === 0x01 || (mark >= 0xd0 && mark <= 0xd8)) {
      at += 2;
      continue;
    }
    if (mark === 0xd9 || mark === 0xda) return null;
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

/** The picture in these bytes, or null when they are not a whole PNG or JPEG. */
export function readPicture(of: Uint8Array): Picture | null {
  const bytes = Buffer.from(of.buffer, of.byteOffset, of.byteLength);
  const png = bytes.length > 45 && bytes.subarray(0, 8).equals(PNG) && bytes.toString('latin1', 12, 16) === 'IHDR' && bytes.subarray(-12).includes('IEND');
  const jpeg = !png && bytes.length > 20 && bytes.readUInt16BE(0) === 0xffd8;
  const size = png ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) } : jpeg ? jpegSize(bytes) : null;
  if (!size || size.width < 1 || size.height < 1 || Math.max(size.width, size.height) > SIDE_MAX) return null;
  return { type: png ? 'png' : 'jpeg', bytes, ...size };
}

/** The largest size within a box that keeps the shape. A small picture is not made larger. */
export function fitted({ width, height }: Pick<Picture, 'width' | 'height'>, maxWidth: number, maxHeight: number): { readonly width: number; readonly height: number } {
  const by = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) };
}
