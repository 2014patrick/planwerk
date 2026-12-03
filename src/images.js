// Bilder vor dem Speichern verkleinern (Fotos von der Baustelle sind oft 5–10 MB).
// Neu kodierte Bilder verlieren dabei auch Metadaten wie den GPS-Standort.

const TYPES = /^image\/(png|jpeg|gif|webp)$/;

function hasAlpha(ctx, w, h) {
  // Stichprobe auf einem verkleinerten Bild reicht
  const s = Math.max(1, Math.floor(Math.max(w, h) / 64));
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let y = 0; y < h; y += s) {
    for (let x = 0; x < w; x += s) {
      if (data[(y * w + x) * 4 + 3] < 250) return true;
    }
  }
  return false;
}

/**
 * @param {File} file
 * @param {{autoCompress?: boolean, maxPx?: number}} opts
 * @returns {Promise<{data: Uint8Array, mime: string, name: string, compressed: boolean, before: number, after: number}>}
 */
export async function prepareImage(file, { autoCompress = true, maxPx = 2560 } = {}) {
  if (!TYPES.test(file.type)) throw new Error('Nur PNG, JPG, GIF oder WebP.');
  const original = new Uint8Array(await file.arrayBuffer());
  const keep = { data: original, mime: file.type, name: file.name, compressed: false, before: original.length, after: original.length };
  // GIF (Animationen) nie umrechnen
  if (!autoCompress || file.type === 'image/gif') return keep;
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { return keep; }
  const scale = Math.min(1, maxPx / Math.max(bmp.width, bmp.height));
  if (scale === 1 && original.length <= 1.5 * 1024 * 1024) { bmp.close(); return keep; }
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const alpha = file.type !== 'image/jpeg' && hasAlpha(ctx, w, h);
  const mime = alpha ? 'image/webp' : 'image/jpeg';
  const blob = await canvas.convertToBlob({ type: mime, quality: 0.85 });
  const data = new Uint8Array(await blob.arrayBuffer());
  if (scale === 1 && data.length >= original.length) return keep;
  const base = file.name.replace(/\.[^.]+$/, '') || 'Bild';
  return { data, mime, name: `${base}.${alpha ? 'webp' : 'jpg'}`, compressed: true, before: original.length, after: data.length, width: w, height: h };
}

export const isImageFile = (f) => TYPES.test(f.type);
