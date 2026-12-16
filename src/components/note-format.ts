import { EditorSelection, type EditorState, type TransactionSpec } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import { pictureRows } from './note-rows';
import { dateKey } from '../../shared/calendar';

export type NoteFormat = 'bold' | 'italic' | 'strike' | 'heading' | 'bullet' | 'number' | 'checklist' | 'date';
export const listPrefix = /^(\s*)(?:([-*+] \[[ xX]\] )|([-*+] )|(\d+\. ))/;
const blockPrefix = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+\. |#{1,3} )/;

export function formatNote(state: EditorState, format: NoteFormat): TransactionSpec | null {
  if (state.readOnly) return null;
  const { from, to } = state.selection.main;
  const images = state.field(pictureRows, false) ?? [];
  const base = { annotations: isolateHistory.of('full'), userEvent: 'input.format', scrollIntoView: true };
  if (format === 'date') return { ...state.replaceSelection(dateKey()), ...base };
  if (format === 'bold' || format === 'italic' || format === 'strike') {
    if (images.some(row => row.pos >= from && row.pos < to)) return null;
    const marker = format === 'bold' ? '**' : format === 'italic' ? '*' : '~~';
    const selected = state.sliceDoc(from, to);
    if (selected.startsWith(marker) && selected.endsWith(marker) && selected.length >= marker.length * 2) {
      return { changes: { from, to, insert: selected.slice(marker.length, -marker.length) }, selection: { anchor: from, head: to - marker.length * 2 }, ...base };
    }
    if (from >= marker.length && state.sliceDoc(from - marker.length, from) === marker && state.sliceDoc(to, to + marker.length) === marker) {
      return { changes: [{ from: from - marker.length, to: from }, { from: to, to: to + marker.length }], selection: { anchor: from - marker.length, head: to - marker.length }, ...base };
    }
    return { changes: { from, to, insert: marker + selected + marker }, selection: { anchor: from + marker.length, head: to + marker.length }, ...base };
  }
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(to > from && state.doc.lineAt(to).from === to ? to - 1 : to).number;
  const lines = Array.from({ length: last - first + 1 }, (_, i) => state.doc.line(first + i)).filter(line => !images.some(row => row.pos >= line.from && row.pos <= line.to));
  const prefix = format === 'checklist' ? '- [ ] ' : format === 'bullet' ? '- ' : format === 'heading' ? '# ' : '1. ';
  const same = (text: string) => format === 'number' ? /^\s*\d+\. /.test(text) : format === 'checklist' ? /^\s*[-*+] \[[ xX]\] /.test(text) : format === 'bullet' ? /^\s*[-*+] (?!\[[ xX]\] )/.test(text) : /^\s*#{1,3} /.test(text);
  const remove = lines.length > 0 && lines.every(line => same(line.text));
  const changes = state.changes(lines.map((line, i) => {
    const match = blockPrefix.exec(line.text), indent = /^\s*/.exec(line.text)![0];
    return { from: line.from + indent.length, to: line.from + (match?.[0].length ?? indent.length), insert: remove ? '' : format === 'number' ? `${i + 1}. ` : prefix };
  }));
  return { changes, selection: state.selection.map(changes, 1), ...base };
}

export function continueNoteList(state: EditorState): TransactionSpec | null {
  const { head, empty } = state.selection.main;
  if (state.readOnly || !empty) return null;
  const line = state.doc.lineAt(head), match = listPrefix.exec(line.text);
  if (!match || head < line.from + match[0].length) return null;
  if (!line.text.slice(match[0].length).trim()) return { changes: { from: line.from, to: line.to }, selection: EditorSelection.cursor(line.from), userEvent: 'input' };
  const prefix = match[2] ? '- [ ] ' : match[3] || `${Number.parseInt(match[4], 10) + 1}. `;
  const insert = '\n' + match[1] + prefix;
  return { changes: { from: head, insert }, selection: { anchor: head + insert.length }, userEvent: 'input' };
}

export function removeNoteListPrefix(state: EditorState): TransactionSpec | null {
  const { head, empty } = state.selection.main;
  if (state.readOnly || !empty) return null;
  const line = state.doc.lineAt(head), match = listPrefix.exec(line.text);
  return match && head === line.from + match[0].length ? { changes: { from: line.from, to: head }, selection: { anchor: line.from }, userEvent: 'delete.backward' } : null;
}
