import { StateField, type EditorState } from '@codemirror/state';
import { parser, Strikethrough } from '@lezer/markdown';

export type InlineFormat = 'bold' | 'italic' | 'strike';
export interface TextRange { from: number; to: number }
export interface InlineSpan extends TextRange {
  kind: InlineFormat;
  open: TextRange;
  close: TextRange;
}
export interface NoteSyntax {
  inline: InlineSpan[];
  headings: (TextRange & { level: number; prefixEnd: number })[];
  hidden: TextRange[];
  code: TextRange[];
}
const markdown = parser.configure([Strikethrough]);
const kinds: Record<string, InlineFormat> = { StrongEmphasis: 'bold', Emphasis: 'italic', Strikethrough: 'strike' };

export function parseNoteSyntax(text: string): NoteSyntax {
  const result: NoteSyntax = { inline: [], headings: [], hidden: [], code: [] };
  markdown.parse(text).iterate({ enter({node, name, from, to}) {
    if (['FencedCode', 'CodeBlock', 'InlineCode'].includes(name)) { result.code.push({from,to}); return false; }
    const kind = kinds[name];
    if (kind) {
      const open = node.firstChild!, close = node.lastChild!;
      if (open === close) return;
      const span = {kind,from,to,open:{from:open.from,to:open.to},close:{from:close.from,to:close.to}};
      result.inline.push(span); result.hidden.push(span.open,span.close);
    }
    if (/^ATXHeading[1-6]$/.test(name)) {
      const prefix = node.firstChild!;
      let prefixEnd = prefix.to;
      while (prefixEnd < to && /[\t ]/.test(text[prefixEnd])) prefixEnd++;
      result.headings.push({from,to,level:Number(name.slice(-1)),prefixEnd});
      result.hidden.push({from:prefix.from,to:prefixEnd});
      const tail = node.lastChild;
      if (tail?.name === 'HeaderMark' && tail.from > prefix.from) {
        let start = tail.from;
        while (start > prefixEnd && /[\t ]/.test(text[start-1])) start--;
        result.hidden.push({from:start,to:tail.to});
      }
    }
  }});
  result.hidden.sort((a,b)=>a.from-b.from || a.to-b.to);
  return result;
}

export const noteSyntax = StateField.define<NoteSyntax>({
  create: state => parseNoteSyntax(state.doc.toString()),
  update: (value, tr) => tr.docChanged ? parseNoteSyntax(tr.newDoc.toString()) : value,
});
export const syntaxFor = (state: EditorState) => state.field(noteSyntax, false) ?? parseNoteSyntax(state.doc.toString());

export function visibleRange(from: number, to: number, syntax: NoteSyntax): TextRange {
  for (const mark of syntax.hidden) if (mark.from <= from && from < mark.to) from = Math.min(to,mark.to);
  for (const mark of [...syntax.hidden].reverse()) if (mark.from < to && to <= mark.to) to = Math.max(from,mark.from);
  return {from,to};
}

export function plainNoteText(text: string): string {
  const {hidden} = parseNoteSyntax(text);
  let result = '', cursor = 0;
  for (const mark of hidden) { if (mark.from >= cursor) result += text.slice(cursor,mark.from); cursor = Math.max(cursor,mark.to); }
  return result + text.slice(cursor);
}
