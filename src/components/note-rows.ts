import { ChangeSet, EditorSelection, EditorState, MapMode, StateEffect, StateField, type ChangeDesc, type Text, type Transaction, type TransactionSpec } from '@codemirror/state';
import { invertedEffects, isolateHistory } from '@codemirror/commands';
import type { NoteImage } from '../../shared/types';

// Only an explicitly tracked character is an image. Literal/pasted U+FFFC in
// user text is never interpreted as an attachment or stripped on save.
const object = '\uFFFC', lead = 1, trail = 2;
export interface PictureRow { pos: number; image: NoteImage; breaks: number }
const start = (r: PictureRow) => r.pos - (r.breaks & lead);
const end = (r: PictureRow) => r.pos + 1 + ((r.breaks & trail) ? 1 : 0);
export function sameImages(a: NoteImage[] = [], b: NoteImage[] = []) {
  return a === b || (a.length === b.length && a.every((v,i) => v.id === b[i].id && v.after === b[i].after && v.rowBreaks === b[i].rowBreaks && v.dataUrl === b[i].dataUrl && v.name === b[i].name));
}

/** Expand portable text + offsets into real, independently addressable editor lines. */
export function openRows(content: string, images: NoteImage[]) {
  content = content.replace(/\r\n?/g,'\n');
  const entries = images.map(image => ({ image, at: Math.min(content.length,image.after ?? content.length) })).sort((a,b)=>a.at-b.at);
  const rows: PictureRow[] = [], parts: string[] = [];
  let cursor=0, length=0, last='';
  const append=(s:string)=>{if(s){parts.push(s);length+=s.length;last=s.slice(-1);}};
  entries.forEach(({image,at},i)=>{
    append(content.slice(cursor,at)); cursor=at;
    const before=!!((image.rowBreaks??0)&lead) || (length>0 && last!=='\n');
    const after=!!((image.rowBreaks??0)&trail) || (at<content.length && content[at]!=='\n' && entries[i+1]?.at!==at);
    if(before)append('\n');
    rows.push({pos:length,image,breaks:(before?lead:0)|(after?trail:0)});append(object);
    if(after)append('\n');
  });
  append(content.slice(cursor));return {doc:parts.join(''),rows};
}

export function saveRows(doc: Text, rows: readonly PictureRow[]) {
  let cursor=0, written=0;
  const parts:string[]=[], images:NoteImage[]=[];
  for(const row of rows) {
    const text=doc.sliceString(cursor,start(row));parts.push(text);written+=text.length;
    images.push(row.image.after===written && row.image.rowBreaks===row.breaks ? row.image : {...row.image,after:written,rowBreaks:row.breaks});
    cursor=end(row);
  }
  parts.push(doc.sliceString(cursor));return {content:parts.join(''),images};
}

function mapRows(rows: readonly PictureRow[], changes: ChangeDesc): PictureRow[] {
  const result: PictureRow[]=[];
  for(const row of rows) {
    const pos=changes.mapPos(row.pos,1,MapMode.TrackAfter);
    if(pos===null)continue; // A range deletion, cut or replacement consumed the actual object.
    const before=(row.breaks&lead) && changes.mapPos(row.pos-1,1,MapMode.TrackAfter)===pos-1;
    const after=(row.breaks&trail) && changes.mapPos(row.pos+1,1,MapMode.TrackAfter)===pos+1;
    result.push({...row,pos,breaks:(before?lead:0)|(after?trail:0)});
  }
  return result;
}
export const setRows=StateEffect.define<PictureRow[]>({map:mapRows});
function rowsAfter(rows:PictureRow[],tr:Transaction) {
  for(let i=tr.effects.length-1;i>=0;i--) {const e=tr.effects[i];if(e.is(setRows))return e.value;}
  return tr.docChanged && rows.length ? mapRows(rows,tr.changes) : rows;
}
export const pictureRows=StateField.define<PictureRow[]>({create:()=>[],update:rowsAfter});
export const rowHistory=invertedEffects.of(tr=>(tr.docChanged && tr.startState.field(pictureRows).length || tr.effects.some(e=>e.is(setRows))) ? [setRows.of(tr.startState.field(pictureRows))] : []);

// If typing, IME, or a paste puts text against a picture, start a text row on
// that side in the SAME transaction. Only synthetic separators are elided on disk.
export const keepPictureLines=EditorState.transactionFilter.of(tr=>{
  if(!tr.docChanged)return tr;
  const rows=rowsAfter(tr.startState.field(pictureRows),tr), doc=tr.newDoc;
  if(doc.length-rows.reduce((n,r)=>n+end(r)-start(r),0)>50000)return [];
  const gaps=new Set<number>(), flags=rows.map(r=>r.breaks);
  function insert(at:number, i:number, side:number) { if(!gaps.has(at)){gaps.add(at);flags[i]|=side;} }
  rows.forEach(({pos},i)=>{
    if(pos>0 && doc.sliceString(pos-1,pos)!=='\n')insert(pos,i,lead);
    if(pos+1<doc.length && doc.sliceString(pos+1,pos+2)!=='\n')insert(pos+1,i,trail);
  });
  if(!gaps.size)return tr;
  const changes=ChangeSet.of([...gaps].sort((a,b)=>a-b).map(from=>({from,insert:'\n'})),doc.length);
  return [tr,{changes,effects:setRows.of(rows.map((r,i)=>({...r,pos:changes.mapPos(r.pos,1),breaks:flags[i]}))),sequential:true}];
});

export function insertPictures(state:EditorState, at:number, images:NoteImage[]):TransactionSpec {
  if(!images.length)return {};
  const doc=state.doc, before=at>0 && doc.sliceString(at-1,at)!=='\n', after=at<doc.length && doc.sliceString(at,at+1)!=='\n';
  const insert=(before?'\n':'')+images.map(()=>object).join('\n')+(after?'\n':'');
  const changes=state.changes({from:at,insert});
  const existing=state.field(pictureRows);
  const ownsBefore=before || existing.some(r=>r.pos===at && (r.breaks&lead));
  const ownsAfter=after || existing.some(r=>r.pos+1===at && (r.breaks&trail));
  const rows=images.map((image,i)=>({pos:at+Number(before)+i*2,image,breaks:((ownsBefore||i>0)?lead:0)|((ownsAfter&&i===images.length-1)?trail:0)}));
  return {changes,effects:setRows.of([...mapRows(existing,changes),...rows].sort((a,b)=>a.pos-b.pos)),
    selection:{anchor:rows[rows.length-1].pos+1},annotations:isolateHistory.of('full'),userEvent:'input.image',scrollIntoView:true};
}

export function removeRow(state:EditorState,row:PictureRow):TransactionSpec {
  const changes=state.changes({from:start(row),to:end(row)});
  return {changes,selection:{anchor:changes.mapPos(state.selection.main.head)},annotations:isolateHistory.of('full'),userEvent:'delete.image',scrollIntoView:true};
}

export function renamePicture(state: EditorState, id: string, value: string): TransactionSpec | null {
  const name = value.trim(), rows = state.field(pictureRows), row = rows.find(r => r.image.id === id);
  if (state.readOnly || !row || !name || name === row.image.name) return null;
  return {
    effects: setRows.of(rows.map(r => r === row ? {...r, image: {...r.image, name}} : r)),
    annotations: isolateHistory.of('full'), userEvent: 'input.image.rename',
  };
}

export function deletePicture(state:EditorState,backward:boolean):TransactionSpec|null {
  const {from,to,empty,head}=state.selection.main, rows=state.field(pictureRows);
  if(!empty) {
    const selected=rows.filter(r=>r.pos>=from && r.pos<to);if(!selected.length)return null;
    const lo=Math.min(from,start(selected[0])), hi=Math.max(to,end(selected[selected.length-1]));
    return {changes:{from:lo,to:hi},selection:{anchor:lo},annotations:isolateHistory.of('full'),userEvent:'delete.selection',scrollIntoView:true};
  }
  const adjacent = backward ? head-1 : head;
  const direct = rows.find(r=>r.pos===adjacent);
  if (direct) return removeRow(state,direct);

  const {doc} = state;
  const isBreak = (pos:number) => pos>=0 && pos<doc.length && doc.sliceString(pos,pos+1)==='\n';
  if (!isBreak(adjacent)) return null;
  const across = rows.find(r=>r.pos===adjacent+(backward?-1:1));
  if (!across) return null;

  // A newline separates the caret from this picture. If both rows have
  // content, they must stay separate: cross to the edge without editing either.
  const edge = backward ? across.pos+1 : across.pos;
  if (doc.lineAt(head).length) return {selection:{anchor:edge},userEvent:'select',scrollIntoView:true};

  // On a blank row, reverse Enter. The layout separator may be on the
  // picture side of the caret; remove the typed newline on the other side
  // in that case so that saving also restores the original plain text.
  const other = backward ? head : head-1;
  const owned = across.breaks & (backward ? trail : lead);
  const lineBreak = owned && isBreak(other) ? other : adjacent;
  const changes = state.changes({from:lineBreak,to:lineBreak+1});
  return {changes,selection:{anchor:changes.mapPos(edge)},userEvent:backward?'delete.backward':'delete.forward',annotations:isolateHistory.of('full'),scrollIntoView:true};
}

export function enterAtPicture(state:EditorState):TransactionSpec|null {
  const s=state.selection.main, row=state.field(pictureRows).find(r=>s.empty ? s.head===r.pos || s.head===r.pos+1 : s.from===r.pos && s.to===r.pos+1);
  if(!row)return null;
  const before=s.empty && s.head===row.pos;
  return {changes:{from:before?start(row):end(row),insert:'\n'},selection:EditorSelection.cursor(before?row.pos:row.pos+2),userEvent:'input',scrollIntoView:true};
}

export function copyPictureSelection(state:EditorState) {
  const {from,to}=state.selection.main, rows=state.field(pictureRows).filter(r=>r.pos>=from && r.pos<to);
  if(!rows.length)return null;
  let at=from;const words:string[]=[];
  const local=rows.map(r=>{
    words.push(state.doc.sliceString(at,r.pos),`[图片：${r.image.name}]`);at=r.pos+1;
    return {...r,pos:r.pos-from,breaks:(start(r)>=from?r.breaks&lead:0)|(end(r)<=to?r.breaks&trail:0)};
  });
  words.push(state.doc.sliceString(at,to));
  return {plain:words.join(''),body:saveRows(state.doc.slice(from,to),local)};
}

export function pastePictureSelection(state:EditorState, content:string, images:NoteImage[]):TransactionSpec {
  const fragment=openRows(content,images.map(i=>({...i,id:crypto.randomUUID()}))), {from,to}=state.selection.main;
  const changes=state.changes({from,to,insert:fragment.doc});
  const rows=[...mapRows(state.field(pictureRows),changes),...fragment.rows.map(r=>({...r,pos:r.pos+from}))].sort((a,b)=>a.pos-b.pos);
  return {changes,effects:setRows.of(rows),selection:{anchor:from+fragment.doc.length},annotations:isolateHistory.of('full'),userEvent:'input.paste',scrollIntoView:true};
}
