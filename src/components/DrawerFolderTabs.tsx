import { useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { FolderClosed, FolderPlus, Pencil, Trash2 } from 'lucide-react';
import { drawerNames, type DrawerItem } from '../../shared/drawer';
import { drawerFolderNameLimit, type DrawerFolder } from '../../shared/drawer-folders';
import { api, errorMessage } from '../api';
import { acceptsDrawerItem } from './use-drawer-drag';

interface Props {
  nav: RefObject<HTMLDivElement | null>; folders: DrawerFolder[]; groups: Map<string, DrawerItem[]>;
  tab: string; pick: (id: string) => void; enabled: boolean; dragging?: DrawerItem; over?: string | null;
}
type Editor = { kind: 'create' } | { kind: 'rename' | 'remove'; id: string };

export function DrawerFolderTabs({ nav, folders, groups, tab, pick, enabled, dragging, over }: Props) {
  const [editor, edit] = useState<Editor | null>(null), [name, setName] = useState('');
  const [busy, wait] = useState(false), [error, fail] = useState('');
  const created = useRef<string | null>(null);
  const current = folders.find(f => f.id === tab);
  useLayoutEffect(() => {
    if (!created.current) return;
    const button = nav.current?.querySelector<HTMLElement>(`[data-drawer-target="${created.current}"]`);
    if (button) { button.scrollIntoView({ block: 'nearest', inline: 'nearest' }); created.current = null; }
  }, [nav, folders]);

  function start(next: Editor) { fail(''); edit(next); setName(next.kind === 'rename' ? current!.name : ''); }
  async function submit(e: FormEvent) {
    e.preventDefault(); if (!editor || busy) return;
    wait(true); fail('');
    try {
      if (editor.kind === 'create') {
        const id = crypto.randomUUID(); created.current = id;
        await api.dispatch({ type: 'drawer:create', id, name });
      } else if (editor.kind === 'rename') await api.dispatch({ type: 'drawer:rename', id: editor.id, name });
      else await api.dispatch({ type: 'drawer:remove', id: editor.id });
      edit(null);
    } catch (err) { created.current = null; fail(errorMessage(err)); } finally { wait(false); }
  }
  const target = (id: string, label: string, custom: boolean) => <button type="button" key={id} data-drawer-target={id}
    aria-pressed={tab === id} title={label} data-drop={dragging && acceptsDrawerItem(dragging, tab, id) ? over === id ? 'over' : 'ready' : undefined}
    onClick={() => { if (!busy) { edit(null); pick(id); } }}>
    {custom && <FolderClosed size={12}/>}<span>{label}</span> <small>{groups.get(id)?.length ?? 0}</small>
  </button>;
  return <div className="drawer-navigation" ref={nav}>
    <div className="drawer-tab-row"><div className="drawer-tabs" role="group" aria-label="文件分类">
      {Object.entries(drawerNames).map(([id, label]) => target(id, label, false))}
    </div><button type="button" className="icon-button" aria-label="新建抽屉文件夹" title="新建抽屉文件夹" disabled={!enabled || busy} onClick={() => start({ kind: 'create' })}><FolderPlus size={16}/></button></div>
    {folders.length > 0 && <div className="drawer-tab-row"><div className="drawer-tabs drawer-folder-tabs" role="group" aria-label="自定义文件夹">
      {folders.map(f => target(f.id, f.name, true))}
    </div>{current && <><button className="icon-button" aria-label="重命名抽屉文件夹" title="重命名文件夹" disabled={!enabled || busy} onClick={() => start({ kind: 'rename', id: current.id })}><Pencil size={13}/></button>
      <button className="icon-button" aria-label="移除抽屉文件夹" title="移除文件夹，文件回到原分类" disabled={!enabled || busy} onClick={() => start({ kind: 'remove', id: current.id })}><Trash2 size={13}/></button></>}</div>}
    {enabled && editor && <form className="drawer-folder-form" onSubmit={e => void submit(e)} onKeyDown={e => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); edit(null); } }}>
      {editor.kind === 'remove' ? <span>移除「{folders.find(f => f.id === editor.id)?.name}」？文件将回到原分类。</span>
        : <input autoFocus aria-label="文件夹名称" placeholder="文件夹名称" maxLength={drawerFolderNameLimit} value={name} onChange={e => setName(e.target.value)}/>}
      <button type="submit" disabled={busy || (editor.kind !== 'remove' && !name.trim())}>{editor.kind === 'create' ? '创建' : editor.kind === 'rename' ? '保存' : '移除'}</button>
      <button type="button" disabled={busy} onClick={() => edit(null)}>取消</button>
      {error && <span className="widget-error" role="alert">{error}</span>}
    </form>}
  </div>;
}
