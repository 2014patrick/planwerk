// Dateien hochladen (Bilder werden vorher verkleinert, wenn eingeschaltet).
import { prepareImage, isImageFile } from './images.js';

export const MAX_FILE = 100 * 1024 * 1024;

const EXT_MIME = {
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', eml: 'message/rfc822', zip: 'application/zip',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  dwg: 'application/acad', dxf: 'application/dxf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', heic: 'image/heic', mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg',
};

export function guessMime(file) {
  if (file.type) return file.type;
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  return EXT_MIME[ext] || 'application/octet-stream';
}

/**
 * Lädt eine Datei in den aktiven Arbeitsbereich (lokal oder zum Host).
 * @returns {Promise<{blob: string, name: string, size: number, mime: string, compressed: boolean, before: number}>}
 */
export async function uploadFile(api, wsId, file, ui = {}, { imageOnly = false } = {}) {
  if (file.size > MAX_FILE) throw new Error('Dateien dürfen höchstens 100 MB gross sein.');
  let data;
  let mime;
  let name = file.name || 'Datei';
  let compressed = false;
  const before = file.size;
  if (isImageFile(file)) {
    const r = await prepareImage(file, ui.images || {});
    ({ data, mime, name, compressed } = r);
  } else {
    if (imageOnly) throw new Error('Nur Bilder (PNG, JPG, GIF, WebP) können in Notizen eingefügt werden.');
    data = new Uint8Array(await file.arrayBuffer());
    mime = guessMime(file);
  }
  const blob = await api.files.put(wsId, data, mime);
  return { blob, name, size: data.length, mime, compressed, before };
}
