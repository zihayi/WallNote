import { EditorState, StateField, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { checklistLine } from '../../shared/notes';
import { noteSyntax, syntaxFor } from './note-syntax';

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

function decorate(state: EditorState) {
  const marks: Range<Decoration>[] = [], atomic: Range<Decoration>[] = [];
  const syntax=syntaxFor(state);
  const hidden: {from:number;to:number}[]=[];
  for(const range of syntax.hidden) {
    const previous=hidden.at(-1);
    if(previous && range.from<=previous.to)previous.to=Math.max(previous.to,range.to);
    else hidden.push({...range});
  }
  for(const range of hidden) {
    const decoration=Decoration.replace({inclusive:false}).range(range.from,range.to);
    marks.push(decoration);atomic.push(decoration);
  }
  for(const span of syntax.inline) if(span.open.to<span.close.from)marks.push(Decoration.mark({class:`note-${span.kind}`}).range(span.open.to,span.close.from));
  for(const heading of syntax.headings)marks.push(Decoration.line({class:`note-heading note-heading-${Math.min(3,heading.level)}`}).range(state.doc.lineAt(heading.from).from));
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n), checklist = checklistLine.exec(line.text);
    if (checklist && !syntax.code.some(span=>span.from<=line.from&&span.to>=line.to)) {
      const checked = checklist[2] !== ' ';
      const box=Decoration.replace({ widget: new ChecklistBox(checked, line.text.slice(checklist[0].length), state.readOnly),inclusive:false }).range(line.from + checklist[1].length, line.from + checklist[0].length);
      marks.push(box);atomic.push(box);
      if (checked) marks.push(Decoration.line({ class: 'note-check-done' }).range(line.from));
    }
  }
  return {decorations:Decoration.set(marks,true),atomic:Decoration.set(atomic,true)};
}
const markup=StateField.define<{decorations:DecorationSet;atomic:DecorationSet}>({
  create:decorate,
  update:(value,tr)=>tr.docChanged||tr.startState.readOnly!==tr.state.readOnly?decorate(tr.state):value,
  provide:field=>[EditorView.decorations.from(field,value=>value.decorations),EditorView.atomicRanges.of(view=>view.state.field(field).atomic)],
});
export const noteMarkup=[noteSyntax,markup];
