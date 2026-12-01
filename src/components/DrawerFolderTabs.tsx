import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { FolderPlus, Pencil, Trash2 } from 'lucide-react';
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
  const strip = useRef<HTMLDivElement>(null), created = useRef<string | null>(null), previousTab = useRef(tab);
  const current = folders.find(f => f.id === tab);
  useLayoutEffect(() => {
    const reveal = created.current ?? (tab !== previousTab.current ? tab : null);
    previousTab.current = tab;
    if (!reveal) return;
    const button = strip.current?.querySelector<HTMLElement>(`[data-drawer-target="${reveal}"]`);
    if (button) { button.scrollIntoView({ block: 'nearest', inline: 'nearest' }); created.current = null; }
  }, [tab, folders]);
  useEffect(() => {
    const el = strip.current!;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.shiftKey || e.deltaX || !e.deltaY || el.scrollWidth <= el.clientWidth) return;
      const before = el.scrollLeft;
      el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1);
      if (before !== el.scrollLeft) e.preventDefault();
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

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
  const target = (id: string, label: string) => <button type="button" key={id} className="drawer-folder-tab" data-drawer-target={id}
    aria-pressed={tab === id} title={label} data-drop={dragging && acceptsDrawerItem(dragging, tab, id) ? over === id ? 'over' : 'ready' : undefined}
    onClick={() => { if (!busy) { edit(null); pick(id); } }}>
    <span>{label}</span> <small>{groups.get(id)?.length ?? 0}</small>
  </button>;
  return <div className="drawer-navigation" ref={nav}>
    <div className="drawer-tab-row"><div ref={strip} className="drawer-tabs" role="group" aria-label="文件分类">
      {Object.entries(drawerNames).map(([id, label]) => target(id, label))}
      {folders.map(f => target(f.id, f.name))}
    </div><button type="button" className="icon-button" aria-label="新建抽屉文件夹" title="新建抽屉文件夹" disabled={!enabled || busy} onClick={() => start({ kind: 'create' })}><FolderPlus size={16}/></button>
    {current && <><button className="icon-button" aria-label="重命名抽屉文件夹" title="重命名文件夹" disabled={!enabled || busy} onClick={() => start({ kind: 'rename', id: current.id })}><Pencil size={13}/></button>
      <button className="icon-button" aria-label="移除抽屉文件夹" title="移除文件夹" disabled={!enabled || busy} onClick={() => start({ kind: 'remove', id: current.id })}><Trash2 size={13}/></button></>}</div>
    {enabled && editor && <form className="drawer-folder-form" onSubmit={e => void submit(e)} onKeyDown={e => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); edit(null); } }}>
      {editor.kind === 'remove' ? <span>移除「{folders.find(f => f.id === editor.id)?.name}」？</span>
        : <input autoFocus aria-label="文件夹名称" placeholder="文件夹名称" maxLength={drawerFolderNameLimit} value={name} onChange={e => setName(e.target.value)}/>}
      <button type="submit" disabled={busy || (editor.kind !== 'remove' && !name.trim())}>{editor.kind === 'create' ? '创建' : editor.kind === 'rename' ? '保存' : '移除'}</button>
      <button type="button" disabled={busy} onClick={() => edit(null)}>取消</button>
      {error && <span className="widget-error" role="alert">{error}</span>}
    </form>}
  </div>;
}
