import { useRef, useState } from 'react';
import { Check, Heart, Image, Layers3, Plus, RotateCcw, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { Action, AppState, Wallpaper } from '../../shared/types';
import { allWallpapers, thumbnailURL } from '../../shared/wallpapers';
import { api, errorMessage } from '../api';
import { Modal } from './Modal';

const filters = [['all','全部'],['nature','风景'],['abstract','抽象'],['favorites','已收藏'],['imported','本地导入']];

export function WallpaperLibrary({state, openPlayer, preview, run, notify}: {
  state: AppState; openPlayer: () => void; preview: (w: Wallpaper) => void;
  run: (a: Action) => Promise<boolean>; notify: (message: string, error?: boolean) => void;
}) {
  const [filter,setFilter] = useState('all'), [managing,manage] = useState(false), [selection,select] = useState<string[]>([]);
  const [confirm,ask] = useState<Wallpaper[] | null>(null), [busy,wait] = useState(false), lock = useRef(false);
  const library = allWallpapers(state);
  const visible = library.filter(w => filter === 'all' || (filter === 'favorites' ? state.favorites.includes(w.id) : w.category === filter));
  const picked = visible.filter(w => selection.includes(w.id));
  function toggle(id: string) { select(prev => prev.includes(id) ? prev.filter(key => key !== id) : [...prev,id]); }
  function confirmRemoval(items: Wallpaper[]) {
    if (items.length === library.length) { notify('壁纸库至少要保留一张壁纸。', true); return; }
    if (items.length) ask(items);
  }
  async function perform(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; wait(true);
    try { await work(); } catch (error) { notify(errorMessage(error), true); }
    finally { lock.current = false; wait(false); }
  }
  return <>
    <div className="page-heading"><h1>壁纸库</h1><div className="workspace-tools">
      {managing ? <>
        {!!state.hiddenBuiltinWallpaperIds?.length && <button className="button" disabled={busy} onClick={() => void perform(async () => {
          if (await run({type:'wallpaper:restoreBuiltIns'})) { setFilter('all'); select([]); }
        })}><RotateCcw size={15}/>恢复内置壁纸</button>}
        <button className="button danger" disabled={!picked.length || busy} onClick={() => confirmRemoval(picked)}><Trash2 size={15}/>删除{picked.length > 0 ? `（${picked.length}）` : ''}</button>
        <button className="button" disabled={busy} onClick={() => { manage(false); select([]); }}>完成</button>
      </> : <>
        <button className="button" disabled={busy} onClick={() => manage(true)} aria-label="管理壁纸"><SlidersHorizontal size={15}/>管理</button>
        <button className="button" onClick={openPlayer}><Layers3 size={16}/>壁纸播放器</button>
        <button className="button primary" disabled={busy} onClick={() => void perform(async () => {
          const {count} = await api.importWallpapers(); if (count) { setFilter('imported'); notify(`已导入 ${count} 张壁纸`); }
        })}><Plus size={17}/>导入壁纸</button>
      </>}
    </div></div>
    <div className="filter-bar"><div className="tabs">{filters.map(([id,label]) => <button key={id} aria-pressed={filter===id} className={filter===id?'active':''} onClick={() => { setFilter(id); select([]); }}>{label}</button>)}</div>
      {managing && !!visible.length && <label className="library-select-all"><input type="checkbox" checked={picked.length===visible.length} onChange={e => select(e.target.checked?visible.map(w=>w.id):[])}/>全选</label>}
    </div>
    {visible.length ? <div className="wallpaper-grid">{visible.map(w => {
      const checked = selection.includes(w.id);
      return <article key={w.id} className="wallpaper-card"><div className="wallpaper-image-wrap">
        <button className="wallpaper-image-button" role={managing?'checkbox':undefined} aria-checked={managing?checked:undefined}
          aria-label={`${managing?'选择':'预览'}壁纸：${w.name}`} onClick={() => managing?toggle(w.id):preview(w)}>
          <img src={thumbnailURL(w)} alt={w.name} loading="lazy" decoding="async"/>
          {managing && <span className="library-check" aria-hidden="true">{checked && <Check size={14}/>}</span>}
        </button>
        {state.appliedWallpaperId===w.id && <span className="wallpaper-status"><Check size={12}/>使用中</span>}
        {!managing && <button className={`wallpaper-heart ${state.favorites.includes(w.id)?'favorited':''}`} aria-label={`收藏壁纸：${w.name}`} aria-pressed={state.favorites.includes(w.id)} onClick={() => void run({type:'wallpaper:favorite',id:w.id})}><Heart size={16} fill={state.favorites.includes(w.id)?'currentColor':'none'}/></button>}
      </div><div className="wallpaper-card-info"><h3>{w.name}</h3><div className="wallpaper-swatches" aria-hidden="true">{w.colors.map(c=><i key={c} style={{background:c}}/>)}</div>
        {!managing && w.category==='imported' && <button className="icon-button danger-hover" aria-label={`删除壁纸：${w.name}`} onClick={() => confirmRemoval([w])}><Trash2 size={16}/></button>}
      </div></article>;
    })}</div> : <div className="empty-state"><div className="empty-icon"><Image size={30}/></div><h3>{filter==='favorites'?'还没有收藏壁纸':'暂无壁纸'}</h3></div>}
    {confirm && <Modal title={confirm.length===1?`删除「${confirm[0].name}」？`:`删除 ${confirm.length} 张壁纸？`} className="confirm-modal" onClose={() => { if (!lock.current) ask(null); }}>
      <div className="confirm-body"><span className="confirm-icon"><Trash2 size={24}/></span><p>同时从收藏和播放列表移除，保留原图。</p></div>
      <div className="modal-footer"><button className="button" disabled={busy} onClick={() => ask(null)}>取消</button><button className="button danger" disabled={busy} onClick={() => void perform(async () => {
        if (await run({type:'wallpaper:deleteMany',ids:confirm.map(w=>w.id)})) { ask(null); select([]); }
      })}>确认删除</button></div>
    </Modal>}
  </>;
}
