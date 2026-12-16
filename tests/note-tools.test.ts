import { describe, expect, it } from 'vitest';
import { EditorState, type TransactionSpec } from '@codemirror/state';
import { history, redo, undo } from '@codemirror/commands';
import { checklistProgress, parseNoteTags } from '../shared/notes';
import { activeDesktopNote, createInitialState, isValidState, reduceState } from '../shared/state';
import { cleanEmptyNoteFormats, continueNoteList, formatNote, noteFormatStatus, removeNoteFormatBoundary, removeNoteListPrefix, typingFormatEdit, typingFormats } from '../src/components/note-format';
import { noteSyntax, parseNoteSyntax, plainNoteText } from '../src/components/note-syntax';
import { keepPictureLines, openRows, pictureRows, rowHistory, saveRows } from '../src/components/note-rows';

const apply = (state: EditorState, change: TransactionSpec | null) => { expect(change).not.toBeNull(); return state.update(change!).state; };
const select = (state: EditorState, from = 0, to = state.doc.length) => state.update({selection:{anchor:from,head:to}}).state;

describe('portable note editing', () => {
  it('renders nested bold/italic/strike without syntax, and toggles each style independently', () => {
    let state=select(EditorState.create({doc:'重点文字',extensions:[noteSyntax,typingFormats]}));
    state=apply(state,formatNote(state,'bold'));state=apply(state,formatNote(state,'italic'));state=apply(state,formatNote(state,'strike'));
    expect(plainNoteText(state.doc.toString())).toBe('重点文字');
    expect(noteFormatStatus(state)).toMatchObject({bold:true,italic:true,strike:true});
    state=apply(state,formatNote(state,'bold'));
    expect(noteFormatStatus(state)).toMatchObject({bold:false,italic:true,strike:true});
    state=apply(state,formatNote(state,'italic'));state=apply(state,formatNote(state,'strike'));
    expect(state.doc.toString()).toBe('重点文字');
    expect(plainNoteText('代码 `**原样**`，正文 **重点**')).toBe('代码 `**原样**`，正文 重点');
  });
  it('sets heading levels and returns to body text without leaving opening/closing hash markers', () => {
    let state=select(EditorState.create({doc:'## 大标题 ##'}));
    for(const [command,level] of [['heading',1],['heading2',2],['heading3',3],['paragraph',0]] as const){
      state=apply(state,formatNote(state,command));
      expect(plainNoteText(state.doc.toString())).toBe('大标题');
      expect(noteFormatStatus(state).heading).toBe(level);
    }
    expect(state.doc.toString()).toBe('大标题');
  });
  it('can enable formatting on an empty line without inserting raw markers or placeholder text', () => {
    let state=EditorState.create({extensions:[typingFormats,noteSyntax,cleanEmptyNoteFormats]});
    state=apply(state,formatNote(state,'bold'));state=apply(state,formatNote(state,'italic'));
    expect(state.doc.toString()).toBe('');expect(noteFormatStatus(state)).toMatchObject({bold:true,italic:true});
    state=apply(state,typingFormatEdit(state,0,0,'字'));
    expect(plainNoteText(state.doc.toString())).toBe('字');expect(parseNoteSyntax(state.doc.toString()).inline).toHaveLength(2);
    const head=state.selection.main.head;
    state=state.update({changes:{from:head-1,to:head},userEvent:'delete.backward'}).state;
    expect(state.doc.toString()).toBe('');
  });
  it('removes a paired format at its boundary and preserves leading/trailing selection whitespace', () => {
    let state=EditorState.create({doc:'**文字**',selection:{anchor:2},extensions:[noteSyntax]});
    state=apply(state,removeNoteFormatBoundary(state,true));expect(state.doc.toString()).toBe('文字');
    state=select(EditorState.create({doc:'  文字  '}));state=apply(state,formatNote(state,'bold'));
    expect(state.doc.toString()).toBe('  **文字**  ');expect(plainNoteText(state.doc.toString())).toBe('  文字  ');
  });
  it('can remove bold from only the selected part while keeping the surrounding text bold', () => {
    let state=select(EditorState.create({doc:'**abcde**',extensions:[noteSyntax]}),3,5);
    state=apply(state,formatNote(state,'bold'));
    expect(state.doc.toString()).toBe('**a**bc**de**');expect(plainNoteText(state.doc.toString())).toBe('abcde');
    expect(noteFormatStatus(state).bold).toBe(false);
  });
  it('formats, toggles and undoes multiple checklist lines without changing text', () => {
    let state = select(EditorState.create({doc:'买菜\n寄快递',extensions:[history()]}));
    state = apply(state,formatNote(state,'checklist'));
    expect(state.doc.toString()).toBe('- [ ] 买菜\n- [ ] 寄快递');
    expect(checklistProgress(state.doc.toString())).toEqual({total:2,completed:0});
    expect(undo({state,dispatch:tr=>{state=tr.state;}})).toBe(true);
    expect(state.doc.toString()).toBe('买菜\n寄快递');
    expect(redo({state,dispatch:tr=>{state=tr.state;}})).toBe(true);
    state=apply(select(state),formatNote(select(state),'checklist'));
    expect(state.doc.toString()).toBe('买菜\n寄快递');
  });
  it('continues completed checkboxes as unchecked, increments lists, exits empty items and preserves indentation', () => {
    for (const [text,expected] of [['- [x] 完成','- [x] 完成\n- [ ] '],['  9. 步骤','  9. 步骤\n  10. '],['- [ ] ',''],['- 内容','- 内容\n- ']]) {
      let state=EditorState.create({doc:text,selection:{anchor:text.length}});
      state=apply(state,continueNoteList(state)); expect(state.doc.toString()).toBe(expected);
    }
    let state=EditorState.create({doc:'- [ ] 内容',selection:{anchor:6}});
    state=apply(state,removeNoteListPrefix(state));expect(state.doc.toString()).toBe('内容');
    expect(continueNoteList(EditorState.create({doc:'普通文本'}))).toBeNull();
  });
  it('converts list types, wraps text, and respects an end selection at the next line boundary', () => {
    const document=EditorState.create({doc:'- [x] 完成\n下一行'});
    let state=select(document,0,document.doc.line(2).from);
    state=apply(state,formatNote(state,'bullet'));
    expect(state.doc.toString()).toBe('- 完成\n下一行');
    state=select(EditorState.create({doc:'重点'}));state=apply(state,formatNote(state,'bold'));
    expect(state.doc.toString()).toBe('**重点**');state=apply(state,formatNote(state,'bold'));expect(state.doc.toString()).toBe('重点');
  });
  it('preserves image rows through bulk formatting, undo and portable round-trip', () => {
    const image={id:'picture',name:'截图',dataUrl:'data:image/png;base64,YQ==',after:2};
    const opened=openRows('前文\n后文',[image]);
    let state=select(EditorState.create({doc:opened.doc,extensions:[pictureRows.init(()=>opened.rows),keepPictureLines,rowHistory,history()]}));
    state=apply(state,formatNote(state,'checklist'));
    const saved=saveRows(state.doc,state.field(pictureRows));
    expect(saved.content).toBe('- [ ] 前文\n- [ ] 后文');expect(saved.images[0]).toMatchObject({id:'picture',after:8});
    expect(openRows(saved.content,saved.images).doc).toBe(state.doc.toString());
    expect(formatNote(select(state),'bold')).toBeNull();
    undo({state,dispatch:tr=>{state=tr.state;}});expect(saveRows(state.doc,state.field(pictureRows)).content).toBe('前文\n后文');
  });
});

describe('note organization compatibility', () => {
  it('archives without deleting content or bringing archived notes back on deletion', () => {
    let state=createInitialState();
    state=reduceState(state,{type:'note:selectDesktop',id:'welcome'});
    state=reduceState(state,{type:'note:update',id:'welcome',changes:{archived:true,tags:['工作']}});
    expect(state.notes[0]).toMatchObject({archived:true,pinned:false,tags:['工作']});expect(activeDesktopNote(state)).toBeUndefined();
    expect(()=>reduceState(state,{type:'note:selectDesktop',id:'welcome'})).toThrow('归档');
    state=reduceState(state,{type:'note:selectDesktop',id:'inspiration'});
    state=reduceState(state,{type:'note:delete',id:'inspiration'});
    expect(activeDesktopNote(state)?.id).toBe('little-things');
    state=reduceState(state,{type:'note:delete',id:'little-things'});expect(activeDesktopNote(state)).toBeUndefined();
    expect(state.notes).toHaveLength(1);expect(isValidState(JSON.parse(JSON.stringify(state)))).toBe(true);
    state=reduceState(state,{type:'note:update',id:'welcome',changes:{archived:false}});expect(state.notes[0].content).toBeTruthy();
  });
  it('normalizes tags and rejects invalid metadata without invalidating legacy data', () => {
    expect(parseNoteTags(' 工作，灵感,工作,  ')).toEqual(['工作','灵感']);
    const state=createInitialState();expect(isValidState(state)).toBe(true);
    for(const changes of [{tags:['重复','重复']},{tags:[' ']},{tags:['字'.repeat(31)]},{archived:'yes'}]) {
      expect(isValidState({...state,notes:[{...state.notes[0],...changes}]})).toBe(false);
    }
    expect(checklistProgress('正文\n- [x] 一\n- [ ] 二\n  * [X] 三\n[x] 不是清单')).toEqual({total:3,completed:2});
  });
});
