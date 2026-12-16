import { EditorState, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { checklistLine } from '../../shared/notes';

class ChecklistBox extends WidgetType {
  constructor(readonly checked: boolean, readonly label: string, readonly disabled: boolean) { super(); }
  eq(other: ChecklistBox) { return other.checked === this.checked && other.label === this.label && other.disabled === this.disabled; }
  toDOM(view: EditorView) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'note-check'; button.contentEditable = 'false';
    button.setAttribute('role', 'checkbox'); button.setAttribute('aria-checked', String(this.checked));
    button.setAttribute('aria-label', `便签待办：${this.label || '未命名事项'}`);
    button.disabled = this.disabled; button.textContent = this.checked ? '✓' : '';
    button.onmousedown = event => event.preventDefault();
    button.onclick = event => {
      event.preventDefault(); event.stopPropagation();
      if (view.state.readOnly) return;
      const line = view.state.doc.lineAt(view.posAtDOM(button)), match = checklistLine.exec(line.text);
      if (!match) return;
      const at = line.from + match[0].indexOf('[') + 1;
      view.dispatch({ changes: { from: at, to: at + 1, insert: match[2] === ' ' ? 'x' : ' ' }, userEvent: 'input.checklist' });
      view.focus();
    };
    return button;
  }
}

export const noteMarkup = EditorView.decorations.compute(['doc', EditorState.readOnly], state => {
  const marks: Range<Decoration>[] = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n), checklist = checklistLine.exec(line.text);
    if (checklist) {
      const checked = checklist[2] !== ' ';
      marks.push(Decoration.replace({ widget: new ChecklistBox(checked, line.text.slice(checklist[0].length), state.readOnly) }).range(line.from + checklist[1].length, line.from + checklist[0].length));
      if (checked) marks.push(Decoration.line({ class: 'note-check-done' }).range(line.from));
    }
    if (/^#{1,3} /.test(line.text)) marks.push(Decoration.line({ class: 'note-heading' }).range(line.from));
    for (const [pattern, className] of [[/\*\*([^*\n]+)\*\*/g, 'note-bold'], [/(?<!\*)\*([^*\n]+)\*(?!\*)/g, 'note-italic'], [/~~([^~\n]+)~~/g, 'note-strike']] as const) {
      for (const match of line.text.matchAll(pattern)) marks.push(Decoration.mark({ class: className }).range(line.from + match.index!, line.from + match.index! + match[0].length));
    }
  }
  return Decoration.set(marks, true);
});
