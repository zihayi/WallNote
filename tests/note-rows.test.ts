import { expect, it } from 'vitest';
import { EditorState, type TransactionSpec } from '@codemirror/state';
import { history, undo, redo } from '@codemirror/commands';
import { openRows, saveRows, pictureRows, keepPictureLines, rowHistory, insertPictures, enterAtPicture, deletePicture, copyPictureSelection, pastePictureSelection } from '../src/components/note-rows';
import type { NoteImage } from '../shared/types';

const image=(id:string,after?:number):NoteImage=>({id,name:id+'.png',dataUrl:'data:image/png;base64,YQ==',after});
const packed=(s:EditorState)=>saveRows(s.doc,s.field(pictureRows));
function open(content:string,images:NoteImage[]=[]) {
  const {doc,rows}=openRows(content,images);
  return EditorState.create({doc,extensions:[pictureRows.init(()=>rows),keepPictureLines,rowHistory,history()]});
}
const apply=(s:EditorState,spec:TransactionSpec|null)=>{expect(spec).not.toBeNull();return s.update(spec!).state;};
function checkRows(s:EditorState,expected:string[]) {
  const names=new Map(s.field(pictureRows).map(r=>[r.pos,r.image.id]));
  const lines=Array.from({length:s.doc.lines},(_,i)=>{const l=s.doc.line(i+1);return names.has(l.from)&&l.text==='\uFFFC'?'@'+names.get(l.from):l.text;});
  expect(lines).toEqual(expected);
  const wire=packed(s),reopened=open(wire.content,JSON.parse(JSON.stringify(wire.images)));
  expect(reopened.doc.toString()).toBe(s.doc.toString());expect(packed(reopened)).toEqual(wire);
}

it('opens old bottom and soft-wrap anchors as separate rows without rewriting plain text or literal U+FFFC',()=>{
  const text='a\uFFFCbc\nend',s=open(text,[image('last'),image('first',2),image('second',2)]);
  checkRows(s,['a\uFFFC','@first','@second','bc','end','@last']);expect(packed(s).content).toBe(text);
  const next=s.update({changes:{from:0,insert:'前言\n'}}).state;
  checkRows(next,['前言','a\uFFFC','@first','@second','bc','end','@last']);expect(packed(next).images[0].after).toBe(5);
});
it('inserts a batch and appends another picture without adding characters to the soft-wrapped text',()=>{
  let s=open('上下');s=apply(s,insertPictures(s,1,[image('a'),image('b')]));s=apply(s,insertPictures(s,s.selection.main.head,[image('c')]));
  checkRows(s,['上','@a','@b','@c','下']);expect(packed(s).content).toBe('上下');
  s=apply(s,deletePicture(s,true));checkRows(s,['上','@a','@b','下']);expect(packed(s).content).toBe('上下');
});
it('Enter above/below a picture makes a writable line on that side; the picture stays intact',()=>{
  for(const before of [true,false]) {
    let s=open('上\n下',[image('a',1)]);const r=s.field(pictureRows)[0];
    s=s.update({selection:{anchor:r.pos+(before?0:1)}}).state;s=apply(s,enterAtPicture(s));
    s=s.update(s.replaceSelection('新行')).state;
    checkRows(s,before?['上','新行','@a','下']:['上','@a','新行','下']);
  }
});
it('deletes a directly adjacent picture with one Backspace or Delete',()=>{
  for(const [backward,offset] of [[true,1],[false,0]] as const) {
    let s=open('上\n下',[image('a',1)]);const r=s.field(pictureRows)[0];
    s=s.update({selection:{anchor:r.pos+offset}}).state;s=apply(s,deletePicture(s,backward));checkRows(s,['上','下']);
    expect(undo({state:s,dispatch:tr=>{s=tr.state;}})).toBe(true);checkRows(s,['上','@a','下']);
    expect(redo({state:s,dispatch:tr=>{s=tr.state;}})).toBe(true);checkRows(s,['上','下']);
  }
});
it('Enter then Backspace below a picture (or Delete above) removes only the new line and restores its original layout metadata',()=>{
  for(const initial of [open('',[image('a')]),open('上\n下',[image('a',1)]),open('上下',[image('a',1)]),open('上下',[image('a',1),image('b',1)])]) {
    for(const row of initial.field(pictureRows))for(const before of [false,true]) {
      const edge=row.pos+(before?0:1);
      let s=initial.update({selection:{anchor:edge}}).state;
      s=apply(s,enterAtPicture(s));
      const blank=s.selection.main.head, entered=packed(s);
      expect(s.doc.lineAt(blank).length).toBe(0);
      s=apply(s,deletePicture(s,!before) ?? {changes:{from:before?blank:blank-1,to:before?blank+1:blank}});
      expect(s.doc.toString()).toBe(initial.doc.toString());expect(packed(s)).toEqual(packed(initial));
      expect(s.selection.main.head).toBe(edge);expect(s.selection.main.empty).toBe(true);
      expect(undo({state:s,dispatch:tr=>{s=tr.state;}})).toBe(true);expect(packed(s)).toEqual(entered);
      expect(redo({state:s,dispatch:tr=>{s=tr.state;}})).toBe(true);expect(packed(s)).toEqual(packed(initial));
    }
  }
});
it('crosses a required separator without erasing the picture, neighbouring text or an adjacent picture',()=>{
  const initial=open('前\n后',[image('a',1),image('b',1)]),[a,b]=initial.field(pictureRows);
  for(const [backward,head,edge] of [[false,a.pos-1,a.pos],[true,b.pos+2,b.pos+1],[true,b.pos,a.pos+1],[false,a.pos+1,b.pos]] as const) {
    const s=initial.update({selection:{anchor:head}}).state;
    const next=apply(s,deletePicture(s,backward));
    expect(packed(next)).toEqual(packed(initial));expect(next.doc.toString()).toBe(initial.doc.toString());
    expect(next.selection.main.head).toBe(edge);
  }
});
it('editing immediately next to an object creates text on its own side; range replacement consumes the object',()=>{
  let s=open('上\n下',[image('a',1)]);const at=s.field(pictureRows)[0].pos;
  s=s.update({changes:{from:at,insert:'左'}}).state;checkRows(s,['上','左','@a','下']);
  const pos=s.field(pictureRows)[0].pos+1;s=s.update({changes:{from:pos,insert:'右'}}).state;checkRows(s,['上','左','@a','右','下']);
  s=s.update({changes:{from:0,to:s.doc.length,insert:'替换'}}).state;checkRows(s,['替换']);expect(packed(s).images).toEqual([]);
});
it('copies and pastes a mixed selection as independent, undoable image rows',()=>{
  let s=open('上\n下',[image('a',1)]);s=s.update({selection:{anchor:0,head:s.doc.length}}).state;
  const clip=copyPictureSelection(s)!;expect(clip.plain).toBe('上\n[图片：a.png]\n下');
  s=apply(s,deletePicture(s,false));checkRows(s,['']);s=apply(s,pastePictureSelection(s,clip.body.content,clip.body.images));
  const id=packed(s).images[0].id;expect(id).not.toBe('a');checkRows(s,['上','@'+id,'下']);expect(packed(s).content).toBe('上\n下');
});
it('does not charge picture rows or their separators against the plain-text limit',()=>{
  const text='字'.repeat(50000); let s=open(text);
  s=apply(s,insertPictures(s,25000,[image('a'),image('b')]));
  expect(packed(s).content).toBe(text);expect(packed(s).images).toHaveLength(2);
  expect(s.update({changes:{from:0,insert:'多'}}).state.doc.eq(s.doc)).toBe(true);
});
