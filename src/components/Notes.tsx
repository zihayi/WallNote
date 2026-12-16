import { lazy, Suspense, useEffect, useRef, useState, type ComponentProps } from 'react';
import { Archive, ArchiveRestore, Check, ChevronDown, Copy, Eye, EyeOff, Monitor, Plus, StickyNote, Trash2 } from 'lucide-react';
import { createNote, noteColors, noteFontSize } from '../../shared/state';
import { noteLinks } from '../../shared/note-links';
import type { Action, AppState, Note, NoteColor } from '../../shared/types';
import { api, errorMessage } from '../api';
import { Modal } from './Modal';
import { FrostedPanel } from './FrostedPanel';
import { colorLabels, NoteColorPicker, noteStyle } from './NoteAppearance';
import type { BodyPatch } from './note-writing-view';
import { checklistProgress, noteTemplates, parseNoteTags, validNoteDetails } from '../../shared/notes';
import '../notes.css';

const WritingBody=lazy(()=>import('./NoteBody').then(m=>({default:m.NoteBody})));
const NoteBody=(props:ComponentProps<typeof WritingBody>)=><Suspense fallback={<div className="note-body"/>}><WritingBody {...props}/></Suspense>;

export function ColorPicker({ value, onChange, label = '便签颜色', disabled = false }: { value: NoteColor; onChange: (color: NoteColor) => void; label?: string; disabled?: boolean }) {
  return <div className="color-picker" aria-label={label}>{noteColors.map(color => <button type="button" key={color} disabled={disabled} className={`color-dot ${color}`} aria-label={colorLabels[color]} aria-pressed={value === color} onClick={() => onChange(color)}>{value === color && <Check size={13} />}</button>)}</div>;
}

function relativeDate(date: string): string {
  const days = Math.floor((Date.now() - new Date(date).getTime()) / 86400000);
  if (days <= 0) return '今天更新';
  if (days === 1) return '昨天更新';
  return new Date(date).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
}

export function NoteCard({ note, onEdit, onPin, onDelete, onArchive, onDuplicate, onError }: { note: Note; onEdit: () => void; onPin: () => void; onDelete: () => void; onArchive: () => void; onDuplicate: () => void; onError:(message:string)=>void }) {
  const progress = checklistProgress(note.content);
  let pos=0;
  const excerpt=noteLinks(note.content).flatMap(link=>{
    const text=note.content.slice(pos,link.from);pos=link.to;
    return [text,<span key={link.from} className="note-web-link" data-note-url={link.url}>{note.content.slice(link.from,link.to)}</span>];
  });
  excerpt.push(note.content.slice(pos));
  return <article className={`note-card ${note.color} ${note.backgroundColor ? 'custom-note' : ''}`} style={noteStyle(note)}>
    <button className="note-content-button" onClick={event=>{
      const url=event.ctrlKey && event.button===0 && (event.target as Element).closest<HTMLElement>('[data-note-url]')?.dataset.noteUrl;
      if(url)void api.openNoteLink(url).catch(e=>onError(errorMessage(e)));else onEdit();
    }} aria-label={`编辑便签：${note.title || '无标题便签'}`}>
      <div className="note-card-top"><span className="note-fold" /><StickyNote size={17} />{note.pinned && <span className="pinned-label"><Monitor size={11} /> 桌面便签</span>}</div>
      <h3>{note.title || '无标题便签'}</h3>
      <p style={{fontSize: note.fontSize}}>{note.content ? excerpt : note.images?.length ? `${note.images.length} 张图片` : '点击编辑内容'}</p>
      {!!note.images?.length && <img className="note-card-image" src={note.images[0].dataUrl} alt={note.images[0].name} />}
      {(progress.total > 0 || !!note.tags?.length) && <div className="note-badges">{progress.total > 0 && <span>☑ {progress.completed} / {progress.total}</span>}{note.tags?.map(tag=><span key={tag}>#{tag}</span>)}</div>}
    </button>
    <footer><span>{note.archived ? '已归档' : relativeDate(note.updatedAt)}</span><div className="note-actions"><button className="icon-button" onClick={onDuplicate} title="复制便签" aria-label={`复制便签：${note.title}`}><Copy size={15}/></button><button className="icon-button" onClick={onArchive} title={note.archived?'恢复便签':'归档便签'} aria-label={`${note.archived?'恢复':'归档'}便签：${note.title}`}>{note.archived?<ArchiveRestore size={15}/>:<Archive size={15}/>}</button>{!note.archived && <button className={`icon-button ${note.pinned ? 'active' : ''}`} onClick={onPin} aria-label={note.pinned ? `收起便签：${note.title}` : `贴到桌面：${note.title}`} title={note.pinned ? '从桌面收起' : '显示在桌面便签中'}>{note.pinned ? <EyeOff size={15} /> : <Eye size={15} />}</button>}<button className="icon-button danger-hover" onClick={onDelete} aria-label={`删除便签：${note.title}`}><Trash2 size={15} /></button></div></footer>
  </article>;
}

export function NoteEditor({ note, onSave, onClose }: { note: Note | null; onSave: (action: Action) => Promise<boolean>; onClose: () => void }) {
  const [draft, setDraft] = useState<Note>(() => note ? { ...note } : createNote());
  const [saving, setSaving] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [tagText, setTagText] = useState(note?.tags?.join('，') ?? '');
  const busy = saving || importing;
  const empty = !draft.title.trim() && !draft.content.trim() && !draft.images?.length;
  const sizeChanged = (draft.fontSize ?? noteFontSize.initial) !== (note?.fontSize ?? noteFontSize.initial);
  const dirty = draft.title !== (note?.title ?? '') || draft.content !== (note?.content ?? '') || draft.color !== (note?.color ?? 'butter') || (draft.backgroundColor ?? null) !== (note?.backgroundColor ?? null) || draft.images !== note?.images || sizeChanged || tagText !== (note?.tags?.join('，') ?? '');
  const close = () => { if (busy) return; if (dirty) setDiscard(true); else onClose(); };
  const save = async () => {
    if (busy || empty) return;
    const tags = parseNoteTags(tagText);
    if (!validNoteDetails({tags})) { setError('最多 12 个标签，每个标签不超过 30 个字。'); return; }
    setSaving(true);
    const values = { title: draft.title.trim(), content: draft.content, color: draft.color, backgroundColor: draft.backgroundColor, images: draft.images, tags };
    const changes: Partial<Pick<Note, 'title' | 'content' | 'color' | 'backgroundColor' | 'images' | 'fontSize' | 'tags'>> = {};
    if (tags.join('\n') !== (note?.tags ?? []).join('\n')) changes.tags = tags;
    if (values.title !== note?.title) changes.title = values.title;
    if (values.content !== note?.content) changes.content = values.content;
    if (values.color !== note?.color) changes.color = values.color;
    if (values.backgroundColor !== note?.backgroundColor) changes.backgroundColor = values.backgroundColor;
    if (values.images !== note?.images) changes.images = values.images;
    if (sizeChanged) changes.fontSize = draft.fontSize;
    const success = await onSave(note ? { type: 'note:update', id: note.id, changes } : { type: 'note:add', note: { ...draft, ...values } });
    setSaving(false);
    if (success) onClose();
  };
  return <Modal title={note ? '编辑便签' : '新建便签'} onClose={close} className="note-editor-modal">
    {!note && empty && <div className="note-templates"><span>从模板开始</span>{noteTemplates.map(template=><button key={template.id} className="button small" disabled={busy} onClick={()=>setDraft(current=>({...current,title:template.title(),content:template.content,color:template.color}))}>{template.name}</button>)}</div>}
    <div className={`note-editor ${draft.color} ${draft.backgroundColor ? 'custom-note' : ''}`} style={noteStyle(draft)} onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void save(); } }}>
      <input data-autofocus aria-label="便签标题" placeholder="便签标题" maxLength={120} disabled={busy} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} />
      <NoteBody content={draft.content} images={draft.images} fontSize={draft.fontSize} disabled={busy} onChange={patch=>setDraft(current=>({...current,...patch}))} onImportingChange={setImporting} onError={setError} />
      <label className="note-tags-field"><span>标签</span><input aria-label="便签标签" placeholder="用逗号分隔，例如：工作，灵感" maxLength={400} disabled={busy} value={tagText} onChange={event=>setTagText(event.target.value)}/></label>
      <div className="editor-bottom"><NoteColorPicker note={draft} disabled={busy} onChange={changes => setDraft({ ...draft, ...changes })} /><span>{draft.content.length} 字</span></div>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {discard ? <div className="discard-prompt"><span>有尚未保存的内容，确定放弃吗？</span><button className="button small" onClick={() => setDiscard(false)}>继续编辑</button><button className="button danger small" onClick={onClose}>放弃更改</button></div> : <div className="modal-footer"><span className="shortcut-hint">Ctrl + Enter 快速保存</span><button className="button" disabled={busy} onClick={close}>取消</button><button className="button primary" disabled={busy || empty} onClick={() => void save()}><Check size={16} />{saving ? '保存中…' : '保存便签'}</button></div>}
  </Modal>;
}

export function NoteSelector({ notes, value = '', disabled = false, onSelect }: { notes: Note[]; value?: string; disabled?: boolean; onSelect: (id: string) => void }) {
  notes = notes.filter(note => !note.archived);
  return <div className={value?'note-selection inline-picker':'note-selection'}><select aria-label="选择便签" title="选择便签" value={value} disabled={disabled || !notes.length} onChange={event => onSelect(event.target.value)}>
    {!value && <option value="" disabled>{notes.length ? '按标题选择便签' : '暂无便签'}</option>}
    {notes.map((note, index) => <option key={note.id} value={note.id}>{note.title.trim() || `无标题便签 ${index + 1}`}{note.title.trim() && notes.some(item => item.id !== note.id && item.title.trim() === note.title.trim()) ? ` (${index + 1})` : ''}</option>)}
  </select>{value?<ChevronDown size={14} aria-hidden="true"/>:<span>{notes.length} 张</span>}</div>;
}

export function NoteTemplatePicker({ disabled, onCreate }: { disabled?: boolean; onCreate: (note: Note) => void }) {
  return <select className="note-template-picker" aria-label="从模板新建便签" title="从模板新建便签" disabled={disabled} value="" onChange={event=>{
    const template=noteTemplates.find(item=>item.id===event.target.value);
    if(template) onCreate({...createNote(),title:template.title(),content:template.content,color:template.color,pinned:true});
  }}><option value="" disabled>模板</option>{noteTemplates.map(template=><option key={template.id} value={template.id}>{template.name}</option>)}</select>;
}

export function FloatingNote({ note, state, desktop = true }: { note: Note; state: AppState; desktop?: boolean }) {
  const [draft, setDraft] = useState({ title: note.title, content: note.content, images:note.images, fontSize:note.fontSize });
  const draftRef = useRef(draft);
  const dirty = useRef<Partial<typeof draft>>({});
  const pending = useRef(new Set<Promise<boolean>>());
  const changing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [focusedField, setFocusedField] = useState<'title' | 'content' | null>(null);
  const [status, setStatus] = useState('已保存到本地');
  const [error, setError] = useState('');

  useEffect(() => {
    if (pending.current.size || Object.keys(dirty.current).length) return;
    // Ignore delayed save acknowledgements for the actively edited field. Replacing its value
    // with an earlier acknowledgement moves the native textarea caret to the end.
    const editing = focusedField === 'content' && draftRef.current.content !== note.content;
    const next = { title: focusedField === 'title' ? draftRef.current.title : note.title, content: editing ? draftRef.current.content : note.content, images:editing ? draftRef.current.images : note.images, fontSize:note.fontSize };
    if (next.title === draftRef.current.title && next.content === draftRef.current.content && next.images === draftRef.current.images && next.fontSize === draftRef.current.fontSize) return;
    draftRef.current = next;
    setDraft(next);
  }, [note.title, note.content, note.images, note.fontSize, focusedField]);

  useEffect(() => {
    const blur = () => setFocusedField(null);
    window.addEventListener('blur', blur);
    return () => window.removeEventListener('blur', blur);
  }, []);

  function flush(): Promise<boolean> {
    const changes = { ...dirty.current };
    if (!Object.keys(changes).length) return Promise.resolve(true);
    dirty.current = {};
    setStatus('保存中…');
    const save = api.dispatch({ type: 'note:update', id: note.id, changes }).then(() => {
      setError('');
      return true;
    }, cause => {
      // Retry the latest text, never an older failed keystroke acknowledgement.
      Object.assign(dirty.current,Object.fromEntries((Object.keys(changes) as (keyof typeof changes)[]).map(field=>[field,draftRef.current[field]])));
      setError(errorMessage(cause)); setStatus('保存失败，点击重试');
      return false;
    }).finally(() => {
      pending.current.delete(save);
      if (!pending.current.size && !Object.keys(dirty.current).length) setStatus('已保存到本地');
    });
    pending.current.add(save);
    return save;
  }

  // Flush on each blur (including clicking close); use beforeunload for pending edits on app quit.
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    const unload = () => { void flushRef.current(); };
    window.addEventListener('beforeunload', unload);
    return () => window.removeEventListener('beforeunload', unload);
  }, []);
  function change(patch: BodyPatch | {title:string}) {
    draftRef.current = { ...draftRef.current, ...patch };
    setDraft(draftRef.current);
    Object.assign(dirty.current,patch);
    setStatus('正在编辑…');
    // Queue each edit immediately in the main process so quitting cannot lose a debounce buffer.
    void flush();
  }
  async function run(action: Action): Promise<boolean> {
    if (changing.current) return false;
    changing.current = true; setBusy(true);
    try {
      await Promise.all([...pending.current]);
      if (!await flush()) return false;
      await api.dispatch(action); setError(''); return true;
    } catch (cause) { setError(errorMessage(cause)); return false; }
    finally { changing.current = false; setBusy(false); }
  }
  const disabled = busy || importing;
  return <FrostedPanel state={state} title="便签" widgetKey="notes" icon={<StickyNote size={17} />} desktop={desktop} className={`floating-note ${note.color} ${note.backgroundColor ? 'custom-note' : ''}`} style={noteStyle(note)} onClose={() => { if (!disabled) void run({ type: 'note:update', id: note.id, changes: { pinned: false } }); }} actions={<>
    <button className="icon-button" aria-label="新建便签" title="新建便签" disabled={disabled} onClick={() => void run({ type: 'note:add', note: { ...createNote(), title: '新建便签', pinned: true } })}><Plus size={15} /></button>
    <button className="icon-button danger-hover" aria-label="删除当前便签" title="删除当前便签" disabled={disabled} onClick={() => setConfirmDelete(true)}><Trash2 size={14} /></button>
  </>}>
    <div className="note-title-row"><input aria-label="便签标题" placeholder="无标题便签" value={draft.title} maxLength={120} disabled={disabled} onFocus={() => setFocusedField('title')} onPointerDown={() => setFocusedField('title')} onChange={event => change({title:event.target.value})} onBlur={() => { setFocusedField(null); void flush(); }} />
      <NoteSelector notes={state.notes} value={note.id} disabled={disabled || confirmDelete} onSelect={id => void run({ type: 'note:selectDesktop', id })} /></div>
    <div className="note-desktop-tools"><NoteTemplatePicker disabled={disabled} onCreate={note=>void run({type:'note:add',note})}/>{note.tags?.length ? <span className="note-tag-summary" title={note.tags.join(' · ')}>{note.tags.map(tag=>`#${tag}`).join(' ')}</span> : <span/>}<button className="icon-button" title="归档后可在管理面板恢复" aria-label="归档当前便签" disabled={disabled} onClick={()=>void run({type:'note:update',id:note.id,changes:{archived:true}})}><Archive size={14}/></button></div>
    <NoteBody content={draft.content} images={draft.images} fontSize={draft.fontSize} disabled={disabled} onChange={change} onImportingChange={setImporting} onError={setError} onFocus={()=>setFocusedField('content')} onBlur={()=>{setFocusedField(null);void flush();}} />
    {confirmDelete && <div className="note-delete-confirm" role="alertdialog" aria-label="删除便签"><p>删除「{draft.title || '无标题便签'}」及其中的图片？</p><div><button className="button small" disabled={disabled} onClick={() => setConfirmDelete(false)}>取消</button><button className="button danger small" disabled={disabled} onClick={() => void run({ type: 'note:delete', id: note.id })}>确认删除便签</button></div></div>}
    {error && <div className="floating-error" role="alert">{error}</div>}
    <footer><NoteColorPicker note={note} disabled={disabled} onChange={changes => void run({ type: 'note:update', id: note.id, changes })} /><button className="save-status" disabled={disabled} onClick={() => void flush()}>{status}</button></footer>
  </FrostedPanel>;
}
