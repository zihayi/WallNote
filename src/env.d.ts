import type { NoteImagePreview, WallNoteAPI } from '../shared/types';

declare global {
  interface Window { wallnote?: WallNoteAPI; getViewedImage?: () => Promise<NoteImagePreview> }
}
