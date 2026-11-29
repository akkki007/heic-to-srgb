import { displayP3ToSrgb, usesDisplayP3 } from './color.js';

export { readHeicDate } from './date.js';

const BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);

/** The converter's code couldn't be downloaded, for example because the user is offline. */
export class HeicLoadError extends Error {
  override name = 'HeicLoadError';
}

export interface DecodeOptions {
  /** How long to wait for the converter, in milliseconds. Default 90,000. */
  timeoutMs?: number;
}

export interface JpegOptions extends DecodeOptions {
  /** JPEG quality from 0 to 1. Default 0.92. */
  quality?: number;
  /** Shrinks the photo so its longest side is at most this many pixels. Default: full size. */
  maxEdge?: number;
}

/** Checks the file's contents, because names and types are often missing or wrong. */
export async function isHeic(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const text = (at: number) => String.fromCharCode(...head.subarray(at, at + 4));
  if (head.length < 16 || text(4) !== 'ftyp' || text(8) === 'avif' || text(8) === 'avis') return false;
  const end = Math.min(head.length, new DataView(head.buffer).getUint32(0));
  for (let at = 8; at + 4 <= end; at += 4) if (at !== 12 && BRANDS.has(text(at))) return true; // 12 is a version number.
  return false;
}

/**
 * Opens a HEIC photo the right way up. Uses the browser's own decoder if it can, or the converter if it can't.
 * Call `close()` on the bitmap when you've finished with it.
 */
export function decodeHeic(file: Blob, options: DecodeOptions = {}): Promise<ImageBitmap> {
  return oneAtATime(() => decode(file, options));
}

/** Converts a HEIC photo to an sRGB JPEG. The JPEG has no metadata; use `readHeicDate` to get the date. */
export function heicToJpeg(file: Blob, { quality = 0.92, maxEdge = Infinity, ...options }: JpegOptions = {}): Promise<Blob> {
  return oneAtATime(async () => {
    const bitmap = await decode(file, options);
    const canvas = document.createElement('canvas');
    try {
      const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not create a canvas');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (!jpeg) throw new Error('Could not create the JPEG');
      return jpeg;
    } finally {
      bitmap.close();
      canvas.width = canvas.height = 0;
    }
  });
}

// Converting needs a lot of memory, so photos wait their turn.
let queue: Promise<unknown> = Promise.resolve();

function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

async function decode(file: Blob, { timeoutMs = 90_000 }: DecodeOptions): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // This browser can't open the photo, so use the converter.
  }
  const { heicTo } = await import('heic-to/csp').catch(() => {
    throw new HeicLoadError('Could not load the HEIC converter');
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('HEIC conversion timed out')), timeoutMs);
  });
  let bitmap: ImageBitmap;
  try {
    bitmap = await Promise.race([heicTo({ blob: file, type: 'bitmap' }), timeout]);
  } catch (e) {
    // heic-to rejects with text, or with nothing if its worker was blocked or crashed.
    throw e instanceof Error ? e : new Error(`HEIC conversion failed: ${e ? String(e) : 'the converter could not run'}`);
  } finally {
    clearTimeout(timer);
  }
  return (await usesDisplayP3(file)) ? displayP3ToSrgb(bitmap) : bitmap;
}
