/** Looks for a Display P3 colour profile near the start of the file, where HEIC keeps its image details. */
export async function usesDisplayP3(file: Blob): Promise<boolean> {
  const bytes = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  const text = new TextDecoder('latin1').decode(bytes);
  if (text.includes('Display P3') || text.includes([...'Display P3'].join('\0'))) return true; // ASCII or UTF-16
  if (text.includes('colrprof') || text.includes('colrrICC')) return false;
  const at = text.indexOf('colrnclx');
  return at >= 0 && at + 10 <= bytes.length && bytes[at + 8] === 0 && bytes[at + 9] === 12; // 12 = P3 primaries
}

/** The converter drops the colour profile, which makes P3 photos look dull. This converts their colours to sRGB. */
export async function displayP3ToSrgb(bitmap: ImageBitmap): Promise<ImageBitmap> {
  const { width, height } = bitmap;
  const canvas = document.createElement('canvas');
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Could not create a canvas');
    ctx.drawImage(bitmap, 0, 0);
    // Work in strips so large photos don't need a second full-size copy in memory.
    for (let y = 0; y < height; y += 512) {
      const strip = ctx.getImageData(0, y, width, Math.min(512, height - y));
      ctx.putImageData(new ImageData(strip.data, strip.width, strip.height, { colorSpace: 'display-p3' }), 0, y);
    }
    return await createImageBitmap(canvas);
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}
