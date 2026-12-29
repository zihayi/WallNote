import { Annotation, Compartment, EditorSelection, EditorState, Transaction, type TransactionSpec } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, keymap, placeholder } from '@codemirror/view';
import { history, historyKeymap, insertNewline, standardKeymap, undo, redo } from '@codemirror/commands';
import type { Note, NoteImage } from '../../shared/types';
import { noteLinks } from '../../shared/note-links';
import { maxNoteImageNameLength, validNoteImages } from '../../shared/note-images';
import { api, errorMessage } from '../api';
import { copyPictureSelection, deletePicture, enterAtPicture, insertPictures, keepPictureLines, openRows, pastePictureSelection, pictureRows, removeRow, renamePicture, rowHistory, sameImages, saveRows, setRows } from './note-rows';
import { cleanEmptyNoteFormats, continueNoteList, formatNote, noteFormatStatus, removeNoteFormatBoundary, removeNoteListPrefix, typingFormatEdit, typingFormats, type NoteFormat } from './note-format';
import { noteMarkup } from './note-markup';
import type { InlineFormat } from './note-syntax';

export type BodyPatch = Partial<Pick<Note,'content'|'images'|'fontSize'>>;
interface Callbacks {
  change(patch: BodyPatch): void; error(message: string): void; paste(files: File[]): void;
  focus(): void; blur(): void;
  formatState(value: ReturnType<typeof noteFormatStatus>): void;
}
const remote = Annotation.define<boolean>();
const pictureMime='application/x-wallnote-picture-rows+json';
const editability = (disabled: boolean) => [EditorState.readOnly.of(disabled),EditorView.editable.of(!disabled)];

class Picture extends WidgetType {
  constructor(readonly image: NoteImage, readonly readOnly: boolean, readonly report: (message:string)=>void) { super(); }
  eq(other: Picture) { return this.image.id===other.image.id && this.image.dataUrl===other.image.dataUrl && this.image.name===other.image.name && this.readOnly===other.readOnly; }
  get estimatedHeight() { return 145; }
  ignoreEvent(e:Event) { return e.type!=='mousedown' || !!(e.target as Element).closest('button,input'); }
  private syncCaption(wrap: HTMLElement) {
    const name = this.image.name, field = wrap.querySelector('input')!;
    field.value = field.defaultValue = name;
    field.disabled = this.readOnly;
    field.setAttribute('aria-label', `图片名称：${name}`);
    wrap.querySelector('img')!.alt = name;
    for (const button of wrap.querySelectorAll('button')) button.setAttribute('aria-label', `${button.title}：${name}`);
  }
  // A blur may commit a rename while a caption button is being clicked. Keep
  // that button (and the decoded image) in the DOM for the rest of the click.
  updateDOM(wrap: HTMLElement, _view: EditorView, from: Picture) {
    if (from.image.id !== this.image.id || from.image.dataUrl !== this.image.dataUrl) return false;
    this.syncCaption(wrap);
    return true;
  }
  toDOM(view: EditorView) {
    const wrap=document.createElement('div'), figure=document.createElement('figure'), img=new Image(), cap=document.createElement('figcaption');
    wrap.className='note-images'; wrap.dataset.pictureId=this.image.id;wrap.contentEditable='false';
    img.draggable=false; img.decoding='async'; img.onload=()=>view.requestMeasure(); img.src=this.image.dataUrl;
    const name = document.createElement('input');
    name.type = 'text'; name.className = 'note-image-name'; name.maxLength = maxNoteImageNameLength;
    name.title = '单击修改图片名称'; name.placeholder = '图片名称'; name.spellcheck = false;
    name.onfocus = () => name.select();
    name.onblur = () => {
      const value = name.value;
      if (value === name.defaultValue) return;
      // Scrolling a focused widget out of view can fire blur inside CodeMirror's redraw.
      queueMicrotask(() => {
        if (!view.dom.isConnected) return;
        const edit = renamePicture(view.state, this.image.id, value);
        if (edit) view.dispatch(edit);
        else name.value = name.defaultValue;
      });
    };
    name.onkeydown = e => {
      if (e.isComposing || e.keyCode === 229 || (e.key !== 'Enter' && e.key !== 'Escape')) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') name.value = name.defaultValue;
      view.focus();
    };
    cap.append(name);
    const command=(label:string,symbol:string,click:()=>void)=>{
      const b=document.createElement('button'); b.type='button'; b.className='icon-button'; b.textContent=symbol; b.title=label;
      b.onclick=click; cap.append(b); return b;
    };
    const row=()=>view.state.field(pictureRows).find(r=>r.image.id===this.image.id);
    const openPreview = () => {
      const image = row()?.image;
      if (image) void api.viewNoteImage({name:image.name, dataUrl:image.dataUrl}).catch(e=>this.report(errorMessage(e)));
    };
    img.title = '双击查看大图';
    img.ondblclick = event => {
      if (event.button !== 0) return;
      event.preventDefault(); event.stopPropagation(); openPreview();
    };
    const magnifier = command('查看大图','',openPreview);
    magnifier.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5M7.5 10.5h6m-3-3v6"/></svg>';
    command('复制图片','⧉',()=>{void api.copyNoteImage(this.image.dataUrl).catch(e=>this.report(errorMessage(e)));});
    command('移除图片','×',()=>{const r=row();if (r && !view.state.readOnly){view.dispatch(removeRow(view.state,r));view.focus();}});
    figure.append(img,cap);wrap.append(figure);this.syncCaption(wrap);return wrap;
  }
}

// Let the editor own the drag, including autoscroll, when a selection starts
// on a picture. A stationary click selects the one object; its buttons stay native.
const selectPicture=EditorView.mouseSelectionStyle.of((v,event)=>{
  if(event.button!==0)return null;
  const rowAt=(e:MouseEvent)=>{
    const id=(e.target as Element).closest?.('[data-picture-id]')?.getAttribute('data-picture-id');
    return id?v.state.field(pictureRows).find(r=>r.image.id===id):undefined;
  };
  const first=rowAt(event);if(!first)return null;
  let pos=first.pos, prior=v.state.selection.main.anchor;
  return {
    get(e,extend){
      const hit=rowAt(e), to=hit ? hit.pos : v.posAtCoords({x:e.clientX,y:e.clientY},false);
      const anchor=extend?prior:to<pos?pos+1:pos;
      return EditorSelection.single(anchor,hit && anchor<=to ? to+1 : to);
    },
    update(u){pos=u.changes.mapPos(pos,1);prior=u.changes.mapPos(prior);},
  };
});

export function noteWritingView(parent: HTMLElement, content: string, images: NoteImage[], disabled: boolean, cb: Callbacks) {
  const mode=new Compartment(), initial=openRows(content,images);
  let saved={content,images}, locked=disabled, hasCaret=false, pendingPosition:number|null=null, refocus=false;
  let composingFrom:number|null=null, composingFormats:InlineFormat[]=[];
  const urlAt=(e:MouseEvent)=>e.button===0 && e.ctrlKey && (e.target as Element).closest<HTMLElement>('[data-note-url]')?.dataset.noteUrl;
  const runRow=(v:EditorView,spec:TransactionSpec|null)=>{if(!spec || v.state.readOnly || v.composing)return false;v.dispatch(spec);return true;};
  const copy=(e:ClipboardEvent,v:EditorView,cut:boolean)=>{
    const fragment=copyPictureSelection(v.state);
    if(!fragment || !e.clipboardData || (cut && v.state.readOnly))return false;
    e.clipboardData.setData('text/plain',fragment.plain);e.clipboardData.setData(pictureMime,JSON.stringify(fragment.body));e.preventDefault();
    if(cut)runRow(v,deletePicture(v.state,true));return true;
  };
  const objects=EditorView.decorations.compute([pictureRows,EditorState.readOnly],s=>Decoration.set(s.field(pictureRows).map(r=>Decoration.replace({widget:new Picture(r.image,s.readOnly,cb.error),inclusive:false}).range(r.pos,r.pos+1))));
  const view = new EditorView({parent,state:EditorState.create({doc:initial.doc,extensions:[
    mode.of(editability(disabled)), pictureRows.init(()=>initial.rows), keepPictureLines, history(), rowHistory, EditorView.lineWrapping,typingFormats,cleanEmptyNoteFormats,
    keymap.of([{key:'Backspace',run:v=>runRow(v,deletePicture(v.state,true))||runRow(v,removeNoteListPrefix(v.state))||runRow(v,removeNoteFormatBoundary(v.state,true))},{key:'Delete',run:v=>runRow(v,deletePicture(v.state,false))||runRow(v,removeNoteFormatBoundary(v.state,false))},
      {key:'Enter',run:v=>runRow(v,enterAtPicture(v.state))||runRow(v,continueNoteList(v.state))||insertNewline(v)},
      ...([['Mod-b','bold'],['Mod-i','italic'],['Mod-Shift-x','strike'],['Mod-Shift-9','checklist']] as const).map(([key,format])=>({key,run:(v:EditorView)=>runRow(v,formatNote(v.state,format))})),...historyKeymap,...standardKeymap]),
    EditorView.contentAttributes.of({'aria-label':'便签内容','aria-description':'Ctrl + 滚轮调整字号，Ctrl + V 粘贴文字或图片。','aria-multiline':'true',role:'textbox',spellcheck:'true'}),placeholder('便签内容'),
    objects, selectPicture, noteMarkup,
    EditorView.inputHandler.of((v,from,to,text)=>{
      if(v.composing||composingFrom!==null||v.state.readOnly)return false;
      const spec=typingFormatEdit(v.state,from,to,text);
      if(!spec)return false;
      v.dispatch(spec);return true;
    }),
    EditorView.decorations.compute([pictureRows],s=>Decoration.set(s.field(pictureRows).map(r=>Decoration.line({class:'note-picture-line'}).range(r.pos)))),
    EditorView.decorations.compute([pictureRows,'selection'],s=>{
      const {from,to}=s.selection.main;
      return from===to ? Decoration.none : Decoration.set(s.field(pictureRows).filter(r=>from<=r.pos && r.pos<to).map(r=>Decoration.line({class:'picture-selected'}).range(r.pos)));
    }),
    EditorView.decorations.compute(['doc'],s=>Decoration.set(noteLinks(s.doc.toString()).map(l=>Decoration.mark({class:'note-web-link',attributes:{'data-note-url':l.url}}).range(l.from,l.to)))),
    EditorView.domEventHandlers({
      beforeinput(event,v){
        const e=event as InputEvent, r=v.state.selection.main;
        if(e.cancelable && !e.isComposing && !v.composing && !v.state.readOnly){
          const action=e.inputType==='deleteContentBackward'?deletePicture(v.state,true)??removeNoteListPrefix(v.state)??removeNoteFormatBoundary(v.state,true):e.inputType==='deleteContentForward'?deletePicture(v.state,false)??removeNoteFormatBoundary(v.state,false):e.inputType==='insertParagraph'?enterAtPicture(v.state)??continueNoteList(v.state):e.inputType==='insertLineBreak'?enterAtPicture(v.state):null;
          if(action){e.preventDefault();v.dispatch(action);return true;}
        }
        // Chromium can leave a trailing BR when replacing several editable DIVs
        // at once. Apply that exact plain-text replacement as one undoable edit.
        if (e.inputType!=='insertText' || !e.data || !e.cancelable || e.isComposing || v.composing || v.state.readOnly || r.empty || v.state.doc.lineAt(r.from).number===v.state.doc.lineAt(r.to).number) return false;
        e.preventDefault();v.dispatch(v.state.replaceSelection(e.data),{userEvent:'input.type',scrollIntoView:true});return true;
      },
      copy:(e,v)=>copy(e,v,false),cut:(e,v)=>copy(e,v,true),
      paste(e,v){
        if(v.state.readOnly)return false;
        const data=e.clipboardData?.getData(pictureMime);
        if(data)try{const clip=JSON.parse(data);if(typeof clip?.content==='string' && clip.content.length<=50000 && validNoteImages(clip.images) && clip.images?.length){e.preventDefault();v.dispatch(pastePictureSelection(v.state,clip.content,clip.images));return true;}}catch{/* Otherwise paste the standard clipboard representation. */}
        const files=Array.from(e.clipboardData?.files??[]).filter(f=>f.type.startsWith('image/'));if(files.length){e.preventDefault();cb.paste(files);return true;}return false;
      },
      mousedown(e){if(urlAt(e)){e.preventDefault();return true;}return false;},
      click(e){const url=urlAt(e);if(!url)return false;e.preventDefault();void api.openNoteLink(url).catch(err=>cb.error(errorMessage(err)));return true;},
      keydown(e,v){v.dom.classList.toggle('follow-link',e.ctrlKey);},keyup(e,v){v.dom.classList.toggle('follow-link',e.ctrlKey);},
      mousemove(e,v){v.dom.classList.toggle('follow-link',e.ctrlKey);},
      focus(){hasCaret=true;cb.focus();},blur(_e,v){v.dom.classList.remove('follow-link');cb.blur();},
      compositionstart(_e,v){composingFrom=v.state.selection.main.from;composingFormats=[...v.state.field(typingFormats)];},
      compositionend(_e,v){
        setTimeout(()=>{
          const from=composingFrom,formats=composingFormats;composingFrom=null;composingFormats=[];
          if(from===null||!formats.length||!v.dom.isConnected||v.state.readOnly)return;
          const to=v.state.selection.main.head;
          if(to<from)return;
          const spec=typingFormatEdit(v.state,from,to,v.state.sliceDoc(from,to),formats);
          if(spec)v.dispatch(spec);
        },0);
      },
    }),
    EditorView.updateListener.of(u=>{
      cb.formatState(noteFormatStatus(u.state));
      if(u.docChanged&&composingFrom!==null)composingFrom=u.changes.mapPos(composingFrom,-1);
      if(u.docChanged && pendingPosition!==null)pendingPosition=u.changes.mapPos(pendingPosition,-1);
      if(u.transactions.some(tr=>tr.annotation(remote)))return;
      const rows=u.state.field(pictureRows);
      if(u.docChanged || rows!==u.startState.field(pictureRows)){
        const next=saveRows(u.state.doc,rows), patch:BodyPatch={};
        if(next.content!==saved.content)patch.content=next.content;
        if(!sameImages(next.images,saved.images))patch.images=next.images;
        saved=next;if(Object.keys(patch).length)cb.change(patch);
      }
    }),
  ]})});
  cb.formatState(noteFormatStatus(view.state));
  const rowEnd=()=>{
    if(!hasCaret)return view.state.doc.length;
    // A paste can arrive before Chromium delivers the last
    // selectionchange. Prefer the visible caret while it still belongs to us.
    const dom=view.dom.ownerDocument.getSelection(); let cursor=view.state.selection.main;
    if(dom?.focusNode && view.contentDOM.contains(dom.focusNode)) {
      const head=view.posAtDOM(dom.focusNode,dom.focusOffset);
      if(head!==cursor.head)cursor=EditorSelection.cursor(head);
    }
    const here=view.state.field(pictureRows).find(r=>cursor.head===r.pos || cursor.head===r.pos+1);
    if(here)return here.pos+1;
    return view.moveToLineBoundary(cursor,true,true).head;
  };
  return {
    focus() {
      if (!hasCaret) view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true });
      view.focus();
    },
    command(command: NoteFormat | 'undo' | 'redo') {
      if (view.state.readOnly || view.composing) return;
      if (command === 'undo') undo(view);
      else if (command === 'redo') redo(view);
      else runRow(view, formatNote(view.state, command));
      view.focus();
    },
    measure(){view.requestMeasure();},
    prepare(){pendingPosition=rowEnd();},
    insert(added:NoteImage[]){if(added.length){refocus=true;view.dispatch(insertPictures(view.state,pendingPosition??rowEnd(),added));}},
    forget(){pendingPosition=null;},
    sync(text:string, pictures:NoteImage[], readOnly:boolean){
      const different=saved.content!==text || !sameImages(saved.images,pictures), effects=[];
      if(locked!==readOnly){locked=readOnly;effects.push(mode.reconfigure(editability(locked)));}
      const incoming=different?openRows(text,pictures):null;
      if(incoming){effects.push(setRows.of(incoming.rows));saved={content:text,images:pictures};}
      if(effects.length)view.dispatch({changes:incoming?{from:0,to:view.state.doc.length,insert:incoming.doc}:undefined,effects,annotations:[remote.of(true),Transaction.addToHistory.of(false)]});
      if(refocus && !readOnly){refocus=false;const d=parent.ownerDocument;if(d.activeElement===d.body || parent.parentElement?.contains(d.activeElement))view.focus();}
    },
    destroy(){view.destroy();},
  };
}
