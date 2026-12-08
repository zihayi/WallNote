import { describe, expect, it } from 'vitest';
import { activeDesktopNote, createInitialState, isValidState, reduceState } from '../shared/state';
import { validNoteImages } from '../shared/note-images';
import { noteLinks, noteWebUrl } from '../shared/note-links';

const image = { id: 'test-image', name: '截图.png', dataUrl: 'data:image/png;base64,aGVsbG8=' };

describe('note selection, appearance and images', () => {
  it('opens a hidden note by title/id without dropping its text or images', () => {
    const state = createInitialState();
    const edited = reduceState(state, { type: 'note:update', id: 'welcome', changes: { backgroundColor: '#123456', images: [image], fontSize: 18 } });
    const selected = reduceState(edited, { type: 'note:selectDesktop', id: 'welcome' });
    expect(activeDesktopNote(selected)).toMatchObject({ id: 'welcome', pinned: true, content: state.notes[0].content, backgroundColor: '#123456', images: [image], fontSize: 18 });
    expect(isValidState(selected)).toBe(true);
    expect(isValidState(JSON.parse(JSON.stringify(selected)))).toBe(true);
    expect(isValidState(reduceState(selected, { type: 'note:update', id: 'welcome', changes: { color: 'sky', backgroundColor: null } }))).toBe(true);
  });
  it('selects another note on deletion, then reaches the empty state without stale selection', () => {
    let state = reduceState(createInitialState(), { type: 'note:selectDesktop', id: 'welcome' });
    state = reduceState(state, { type: 'note:delete', id: 'welcome' });
    expect(activeDesktopNote(state)?.id).toBe('inspiration');
    state = reduceState(state, { type: 'note:delete', id: 'inspiration' });
    expect(activeDesktopNote(state)?.id).toBe('little-things');
    state = reduceState(state, { type: 'note:delete', id: 'little-things' });
    expect(state.notes).toEqual([]);
    expect(state.settings.activeDesktopNote).toBeUndefined();
    expect(activeDesktopNote(state)).toBeUndefined();
  });
  it('rejects invalid colors, non-image data, invalid positions and duplicate IDs without image quotas', () => {
    const state = createInitialState();
    expect(isValidState(reduceState(state, { type: 'note:update', id: 'welcome', changes: { backgroundColor: 'url(https://example.com)' } }))).toBe(false);
    for (const fontSize of [0, 100, 12.5]) expect(isValidState(reduceState(state,{type:'note:update',id:'welcome',changes:{fontSize}}))).toBe(false);
    for (const dataUrl of ['https://example.com/a.png', 'data:image/svg+xml;base64,YQ==', 'data:text/html;base64,YQ==', 'data:image/png;base64,??']) expect(validNoteImages([{ ...image, dataUrl }])).toBe(false);
    expect(validNoteImages([image, image])).toBe(false);
    expect(validNoteImages([{...image,after:-1}])).toBe(false);
    expect(validNoteImages([{...image,rowBreaks:4}])).toBe(false);
    const dataUrl='data:image/png;base64,'+'A'.repeat(2*1024*1024);
    const many=Array.from({length:33},(_,i)=>({...image,id:String(i),after:0,dataUrl}));
    expect(isValidState({...state,notes:[{...state.notes[0],images:many}]})).toBe(true);
    expect(validNoteImages(undefined)).toBe(true);
    expect(validNoteImages([])).toBe(true);
  });
  it('locates web links without swallowing Chinese punctuation or an enclosing parenthesis',()=>{
    const text='参考：https://例子.中国/资料，(https://example.com/wiki/A_(B)). 以及 www.example.org。';
    expect(noteLinks(text).map(l=>text.slice(l.from,l.to))).toEqual(['https://例子.中国/资料','https://example.com/wiki/A_(B)','www.example.org']);
    expect(noteWebUrl('www.example.org')).toBe('https://www.example.org/');
    for(const v of ['file:///some/file','javascript:void(0)','https://user:pass@example.com','https://example.com\n'])expect(noteWebUrl(v)).toBeNull();
  });
});
