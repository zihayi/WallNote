export const checklistLine = /^(\s*)[-*+] \[([ xX])\] /;

export function checklistProgress(content: string) {
  let total = 0, completed = 0;
  for (const line of content.split('\n')) {
    const match = checklistLine.exec(line);
    if (match) { total++; if (match[2] !== ' ') completed++; }
  }
  return { total, completed };
}

export function parseNoteTags(text: string): string[] {
  return [...new Set(text.split(/[,，\n]/).map(tag => tag.trim()).filter(Boolean))];
}

export function validNoteDetails(note: Record<string, unknown>): boolean {
  return (note.archived === undefined || typeof note.archived === 'boolean') && !(note.archived && note.pinned) &&
    (note.tags === undefined || Array.isArray(note.tags) && note.tags.length <= 12 && new Set(note.tags).size === note.tags.length && note.tags.every(tag => typeof tag === 'string' && !!tag.trim() && tag === tag.trim() && tag.length <= 30));
}
