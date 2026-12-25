import { imageFormatOf, PICTURE_BYTES_MAX } from '@majarra/core';
import type { MakeThumbnail } from './attachment-dialog.js';

/** Long side of a picture as a model gets it, in pixels: more is not seen, only paid for. */
const SENT_SIDE = 1_568;
const THUMB_WIDTH = 128;
const JPEG_QUALITY = 85;

/** The slice of Electron's NativeImage this uses. */
export interface OpenedImage {
  isEmpty(): boolean;
  getSize(): { width: number; height: number };
  resize(options: { width?: number; height?: number; quality?: 'good' | 'best' }): OpenedImage;
  toDataURL(): string;
  toPNG(): Uint8Array;
  toJPEG(quality: number): Uint8Array;
}

/**
 * An attached picture's thumbnail, and the copy a model gets: no larger than it can see, and
 * written anew, which leaves out where and with what it was taken.
 */
export function createThumbnail(open: (bytes: Uint8Array) => OpenedImage): MakeThumbnail {
  return (bytes) => {
    const image = open(bytes);
    if (image.isEmpty()) return null;
    const { width, height } = image.getSize();
    const small = width > THUMB_WIDTH ? image.resize({ width: THUMB_WIDTH, quality: 'good' }) : image;
    const fitted = Math.max(width, height) <= SENT_SIDE ? image : image.resize({ ...(width >= height ? { width: SENT_SIDE } : { height: SENT_SIDE }), quality: 'best' });
    const png = imageFormatOf(bytes) === 'JPEG' ? null : fitted.toPNG();
    const sent = png !== null && png.byteLength <= PICTURE_BYTES_MAX ? png : fitted.toJPEG(JPEG_QUALITY);
    return { dataUrl: small.toDataURL(), width, height, sent };
  };
}
