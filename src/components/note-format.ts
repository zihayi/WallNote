import { EditorSelection, EditorState, StateEffect, StateField, type TransactionSpec } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import { pictureRows } from './note-rows';
import { dateKey } from '../../shared/calendar';
import { syntaxFor, visibleRange, type InlineFormat } from './note-syntax';

export type NoteFormat = InlineFormat | 'heading' | 'heading2' | 'heading3' | 'paragraph' | 'bullet' | 'number' | 'checklist' | 'date';
export const listPrefix = /^(\s*)(?:([-*+] \[[ xX]\] )|([-*+] )|(\d+\. ))/;
const blockPrefix = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+\. |#{1,6} )/;

export const setTypingFormats = StateEffect.define<InlineFormat[]>();
export const typingFormats = StateField.define<InlineFormat[]>({
  create: () => [],
  update(value,tr) {
    for (const effect of tr.effects) if (effect.is(setTypingFormats)) return effect.value;
    // Composition is formatted after IME commits, never during candidate entry.
    return tr.docChanged && !tr.isUserEvent('input.type.compose') || tr.selection && !tr.docChanged ? [] : value;
  },
});
const markerFor = (kind: InlineFormat) => kind === 'bold' ? '**' : kind === 'italic' ? '*' : '~~';

export function typingFormatEdit(state: EditorState, from: number, to: number, text: string, formats = state.field(typingFormats, false) ?? []): TransactionSpec | null {
  if (!formats.length || !text || text.includes('\n')) return null;
  const order = (['strike','italic','bold'] as const).filter(kind=>formats.includes(kind));
  const open = order.map(markerFor).join(''), close = [...order].reverse().map(markerFor).join('');
  return {changes:{from,to,insert:open+text+close},selection:{anchor:from+open.length+text.length},effects:setTypingFormats.of([]),userEvent:'input.type'};
}

export function noteFormatStatus(state: EditorState) {
  const syntax=syntaxFor(state), {from,to}=visibleRange(state.selection.main.from,state.selection.main.to,syntax);
  const pending=state.field(typingFormats,false)??[];
  const active=(kind:InlineFormat)=>pending.includes(kind)||syntax.inline.some(span=>span.kind===kind&&span.open.to<=from&&span.close.from>=to);
  const heading=syntax.headings.find(item=>item.from<=state.selection.main.head&&item.to>=state.selection.main.head);
  return {heading:heading?Math.min(3,heading.level):0,bold:active('bold'),italic:active('italic'),strike:active('strike')};
}

// Removing the last visible character must not expose orphaned ** / * / ~~.
export const cleanEmptyNoteFormats = EditorState.transactionFilter.of(tr=>{
  if (!tr.docChanged || !(tr.isUserEvent('delete') || tr.isUserEvent('input.type'))) return tr;
  const syntax=syntaxFor(tr.startState), remove=new Map<string,{from:number;to:number}>();
  for (const span of syntax.inline) {
    const from=tr.changes.mapPos(span.open.to,1),to=tr.changes.mapPos(span.close.from,-1);
    if (from>to) continue;
    const nested=syntax.hidden.filter(mark=>mark.from>=span.open.to&&mark.to<=span.close.from);
    let remaining=tr.newDoc.sliceString(from,to);
    for (const mark of [...nested].reverse()) {
      const a=tr.changes.mapPos(mark.from,1),b=tr.changes.mapPos(mark.to,-1);
      if(a>=from&&b<=to&&a<=b)remaining=remaining.slice(0,a-from)+remaining.slice(b-from);
    }
    if (remaining.length) continue;
    for (const mark of [span.open,...nested,span.close]) {
      const a=tr.changes.mapPos(mark.from,1),b=tr.changes.mapPos(mark.to,-1);
      if(a<b&&tr.newDoc.sliceString(a,b)===tr.startState.sliceDoc(mark.from,mark.to))remove.set(`${a}:${b}`,{from:a,to:b});
    }
  }
  return remove.size ? [tr,{changes:[...remove.values()].sort((a,b)=>a.from-b.from),sequential:true}] : tr;
});

export function formatNote(state: EditorState, format: NoteFormat): TransactionSpec | null {
  if (state.readOnly) return null;
  let { from, to } = state.selection.main;
  const images = state.field(pictureRows, false) ?? [];
  const base = { annotations: isolateHistory.of('full'), userEvent: 'input.format', scrollIntoView: true };
  if (format === 'date') return { ...state.replaceSelection(dateKey()), ...base };
  if (format === 'bold' || format === 'italic' || format === 'strike') {
    if (images.some(row => row.pos >= from && row.pos < to)) return null;
    const syntax=syntaxFor(state);
    ({from,to}=visibleRange(from,to,syntax));
    if(from<to) {
      const selected=state.sliceDoc(from,to);
      from+=/^\s*/.exec(selected)![0].length;
      to=Math.max(from,to-/\s*$/.exec(selected)![0].length);
    }
    if (syntax.code.some(span=>span.from<=from&&span.to>=to)) return null;
    const enclosing=syntax.inline.filter(span=>span.kind===format&&span.open.to<=from&&span.close.from>=to).sort((a,b)=>(a.to-a.from)-(b.to-b.from))[0];
    if (enclosing) {
      const contents=visibleRange(enclosing.open.to,enclosing.close.from,syntax);
      const cutsNested=syntax.inline.some(span=>span!==enclosing&&span.from>enclosing.from&&span.to<enclosing.to&&(span.open.to<from&&span.close.from>from||span.open.to<to&&span.close.from>to));
      if(from<to&&!cutsNested&&(from>contents.from||to<contents.to)) {
        const marker=state.sliceDoc(enclosing.open.from,enclosing.open.to);
        const wrap=(text:string)=>text.trim()?text.replace(/^(\s*)([\s\S]*?)(\s*)$/,(_all,before,body,after)=>before+marker+body+marker+after):text;
        const before=wrap(state.sliceDoc(enclosing.open.to,from)),selected=state.sliceDoc(from,to),after=wrap(state.sliceDoc(to,enclosing.close.from));
        return {changes:{from:enclosing.from,to:enclosing.to,insert:before+selected+after},selection:{anchor:enclosing.from+before.length,head:enclosing.from+before.length+selected.length},effects:setTypingFormats.of([]),...base};
      }
      const changes=state.changes([enclosing.open,enclosing.close]);
      return {changes,selection:EditorSelection.range(changes.mapPos(from),changes.mapPos(to)),effects:setTypingFormats.of([]),...base};
    }
    if(from===to) {
      const pending=state.field(typingFormats,false)??[];
      return {effects:setTypingFormats.of(pending.includes(format)?pending.filter(kind=>kind!==format):[...pending,format])};
    }
    const marker=markerFor(format), contained=syntax.inline.filter(span=>span.kind===format&&span.from>=from&&span.to<=to);
    let selected=state.sliceDoc(from,to);
    for(const mark of contained.flatMap(span=>[span.open,span.close]).sort((a,b)=>b.from-a.from))selected=selected.slice(0,mark.from-from)+selected.slice(mark.to-from);
    return {changes:{from,to,insert:marker+selected+marker},selection:{anchor:from+marker.length,head:from+marker.length+selected.length},effects:setTypingFormats.of([]),...base};
  }
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(to > from && state.doc.lineAt(to).from === to ? to - 1 : to).number;
  const lines = Array.from({ length: last - first + 1 }, (_, i) => state.doc.line(first + i)).filter(line => !images.some(row => row.pos >= line.from && row.pos <= line.to));
  const headingLevel=format==='heading'?1:format==='heading2'?2:format==='heading3'?3:0;
  const prefix = format === 'checklist' ? '- [ ] ' : format === 'bullet' ? '- ' : headingLevel ? '#'.repeat(headingLevel)+' ' : format==='paragraph'?'':'1. ';
  const same = (text: string) => format === 'number' ? /^\s*\d+\. /.test(text) : format === 'checklist' ? /^\s*[-*+] \[[ xX]\] /.test(text) : /^\s*[-*+] (?!\[[ xX]\] )/.test(text);
  const remove = !headingLevel && format!=='paragraph' && lines.length > 0 && lines.every(line => same(line.text));
  const edits = lines.map((line, i) => {
    const match = blockPrefix.exec(line.text), indent = /^\s*/.exec(line.text)![0];
    return { from: line.from + indent.length, to: line.from + (match?.[0].length ?? indent.length), insert: remove ? '' : format === 'number' ? `${i + 1}. ` : prefix };
  });
  for(const line of lines) {
    const tail=/[\t ]+#+[\t ]*$/.exec(line.text);
    if(tail&&/^\s*#{1,6} /.test(line.text)&&line.from+tail.index>=edits.find(edit=>edit.from>=line.from&&edit.from<=line.to)!.to)edits.push({from:line.from+tail.index,to:line.to,insert:''});
  }
  const changes = state.changes(edits.sort((a,b)=>a.from-b.from));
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
  const line = state.doc.lineAt(head), match = listPrefix.exec(line.text) ?? /^\s*#{1,6} /.exec(line.text);
  return match && head === line.from + match[0].length ? { changes: { from: line.from, to: head }, selection: { anchor: line.from }, userEvent: 'delete.backward' } : null;
}

export function removeNoteFormatBoundary(state: EditorState, backward: boolean): TransactionSpec | null {
  const {head,empty}=state.selection.main;
  if(state.readOnly||!empty)return null;
  const span=syntaxFor(state).inline.find(item=>backward?item.open.to===head:item.close.from===head);
  if(!span)return null;
  const changes=state.changes([span.open,span.close]);
  return {changes,selection:{anchor:changes.mapPos(head)},userEvent:'delete.format',annotations:isolateHistory.of('full')};
}
