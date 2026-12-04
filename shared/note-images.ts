import type { NoteImage } from './types';

export const maxNoteImageNameLength = 200;

export function validImageData(value: unknown): value is string {
  return typeof value === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

export function validNoteImages(value: unknown): value is NoteImage[] | undefined {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  return value.every(image => {
    if (!image || typeof image !== 'object' || typeof image.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(image.id) || ids.has(image.id) || typeof image.name !== 'string' || image.name.length > maxNoteImageNameLength || !validImageData(image.dataUrl)) return false;
    ids.add(image.id);
    return (image.after === undefined || (Number.isSafeInteger(image.after) && image.after >= 0)) &&
      (image.rowBreaks === undefined || (Number.isInteger(image.rowBreaks) && image.rowBreaks >= 0 && image.rowBreaks <= 3));
  });
}
