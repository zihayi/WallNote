import { useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, Check, ChevronRight, Images, Layers3, ListMusic, Pause, Pencil, Play, Plus, Repeat2, SkipBack, SkipForward, Trash2, X } from 'lucide-react';
import type { AppState, Wallpaper } from '../../shared/types';
import { emptySlideshow, intervalLabel, intervals, type PlaylistAction } from '../../shared/slideshow';
import { allWallpapers, builtInWallpapers, thumbnailURL, wallpaperURL } from '../../shared/wallpapers';
import { api, errorMessage, isDesktop } from '../api';
import { Modal } from './Modal';
import { PlaylistPicker } from './PlaylistPicker';
import './wallpaper-player.css';

function CoverStack({ covers, empty }: { covers: Wallpaper[]; empty: boolean }) {
  const images = empty ? builtInWallpapers.slice(0,3) : covers;
  return <div className={`deck-stack${empty ? ' empty' : ''}`} aria-hidden="true">{images.slice(0,3).map((w,i) =>
    <div className={`deck-sheet sheet-${i}`} key={w.id}><img alt="" draggable={false} src={i === 0 && !empty ? wallpaperURL(w) : thumbnailURL(w)}/></div>)}</div>;
}

export function SlideshowSettings({state, available, open, run}: {state:AppState; available:boolean; open:()=>void; run:(a:PlaylistAction)=>Promise<boolean>}) {
  const show = state.slideshow ?? emptySlideshow, list = show.lists.find(l => l.id === show.activeId);
  const [busy,setBusy] = useState(false);
  async function toggle() {
    if (!show.playing && !list) { open(); return; }
    setBusy(true);
    try { await run(show.playing ? { type:'playlist:pause' } : { type:'playlist:play',id:list!.id }); } finally { setBusy(false); }
  }
  return <section className="settings-card deck-setting"><div className="deck-setting-emblem" aria-hidden="true"><Layers3 size={23}/></div>
    <div className="deck-setting-copy"><h2>壁纸自动连播</h2><p>{!available ? (isDesktop ? '桌面模式已暂停，可先整理播放列表。' : '可整理列表，桌面播放需要 Windows 版。') : list ? `${show.playing ? '正在播放' : '已暂停'} · ${list.name} · 每 ${intervalLabel(list.intervalSeconds)}切换` : '选择一组壁纸，让桌面按顺序淡入下一张。'}</p></div>
    <button className="button small" onClick={open}>管理播放列表<ChevronRight size={14}/></button>
    <button className={`switch ${show.playing ? 'checked' : ''}`} role="switch" aria-label="壁纸自动连播" aria-checked={show.playing} disabled={busy || (!available && !show.playing)} onClick={() => void toggle()}><span/></button>
  </section>;
}

export function WallpaperPlayer({state,available,onBack}: {state:AppState;available:boolean;onBack:()=>void}) {
  const show = state.slideshow ?? emptySlideshow;
  const [selected,setSelected] = useState<string | null>(show.activeId);
  const active = show.lists.find(l => l.id === show.activeId), list = show.lists.find(l => l.id === selected) ?? active ?? show.lists[0];
  const library = new Map(allWallpapers(state).map(w => [w.id,w]));
  const rows = list?.wallpaperIds.flatMap(id => library.get(id) ?? []) ?? [];
  const isActive = !!list && list.id === active?.id, playing = isActive && show.playing;
  const at = isActive ? rows.findIndex(w => w.id === state.appliedWallpaperId) : -1;
  const index = Math.max(0, at), current = rows[index];
  const cards = [...rows.slice(index), ...rows.slice(0,index)];
  const [dialog,setDialog] = useState<'new'|'rename'|'delete'|'pick'|null>(null);
  const [name,setName] = useState(''), [busy,setBusy] = useState(false), [error,setError] = useState('');
  const lock = useRef(false);
  async function command(a:PlaylistAction) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError('');
    try { await api.dispatch(a); return true; }
    catch (cause) { setError(errorMessage(cause)); return false; }
    finally { lock.current = false; setBusy(false); }
  }
  const open = (d:typeof dialog) => { setError(''); setName(d === 'rename' ? list?.name ?? '' : ''); setDialog(d); };
  const close = () => { if (!lock.current) { setError(''); setDialog(null); } };
  async function saveName() {
    if (!name.trim()) return;
    const id = dialog === 'new' ? crypto.randomUUID() : list.id;
    if (await command(dialog === 'new' ? { type:'playlist:create',id,name } : { type:'playlist:update',id,changes:{name} })) { setSelected(id); close(); }
  }
  function reorder(i:number, delta:-1|1) {
    const ids = [...list.wallpaperIds]; [ids[i],ids[i+delta]] = [ids[i+delta],ids[i]];
    void command({ type:'playlist:update', id:list.id, changes:{wallpaperIds:ids} });
  }
  const message = !available ? (isDesktop ? '桌面模式已暂停，启用后可播放。' : '在 Windows 桌面版中播放') : active ? `桌面${show.playing ? '正在播放' : '已暂停'} · ${active.name}` : '桌面连播未开启';
  return <section className="wallpaper-player" aria-label="壁纸播放器">
    <button className="deck-back" onClick={onBack}><ArrowLeft size={14}/> 返回壁纸库</button>
    <div className="page-heading deck-heading"><div><div className="deck-kicker">WALLNOTE <span/> WALLPAPER PLAYER</div><h1>壁纸播放器</h1></div><button className="button" disabled={busy} onClick={() => open('new')}><Plus size={15}/>新建播放列表</button></div>
    <div className="deck-layout">
      <div className="deck-stage"><div className="deck-stage-label"><Layers3 size={15}/> 叠页预览 <span>{String(rows.length ? index + 1 : 0).padStart(2,'0')} / {String(rows.length).padStart(2,'0')}</span></div>
        <CoverStack covers={cards} empty={!current}/>
        <div className="deck-caption"><span>{playing && available ? '正在播放' : '列表预览'}</span><h2 title={current?.name}>{current?.name ?? '等待第一张壁纸'}</h2><p>{cards.length > 1 ? `下一张 · ${cards[1].name}` : current ? '单张壁纸 · 持续显示' : '把喜欢的画面放进一份列表'}</p></div>
        <div className="deck-transport"><button aria-label="上一张壁纸" title="上一张" disabled={!available || !isActive || rows.length < 2 || busy} onClick={() => void command({type:'playlist:step',id:list.id,direction:-1})}><SkipBack size={18}/></button>
          <button className="deck-play" disabled={busy || !current || (!playing && !available)} onClick={() => void command(playing ? {type:'playlist:pause'} : {type:'playlist:play',id:list.id})}>{playing ? <Pause size={17}/> : <Play size={17}/>} {playing ? '暂停连播' : '播放此列表'}</button>
          <button aria-label="下一张壁纸" title="下一张" disabled={!available || !isActive || rows.length < 2 || busy} onClick={() => void command({type:'playlist:step',id:list.id,direction:1})}><SkipForward size={18}/></button></div>
        <div className="deck-live" role="status"><i className={show.playing && available ? 'live' : ''}/>{message}</div>
      </div>
      <div className="deck-queue"><div className="deck-kicker"><ListMusic size={14}/> 播放列表 <span/> {String(show.lists.length).padStart(2,'0')}</div>
        {list ? <><div className="deck-list-head"><select aria-label="编辑的播放列表" value={list.id} disabled={busy} onChange={e => { setSelected(e.target.value); setError(''); }}>{show.lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
          <button className="icon-button" aria-label="重命名播放列表" title="重命名" disabled={busy} onClick={() => open('rename')}><Pencil size={15}/></button><button className="icon-button danger-hover" aria-label="删除播放列表" title="删除列表" disabled={busy} onClick={() => open('delete')}><Trash2 size={15}/></button></div>
          <div className="deck-queue-tools"><label><Repeat2 size={15}/>每 <select aria-label="换图间隔" value={list.intervalSeconds} disabled={busy} onChange={e => void command({type:'playlist:update',id:list.id,changes:{intervalSeconds:Number(e.target.value)}})}>{intervals.map(s => <option value={s} key={s}>{intervalLabel(s)}</option>)}</select> 切换</label><button className="button small" disabled={busy} onClick={() => open('pick')}><Plus size={14}/>添加壁纸</button></div>
          {rows.length ? <ol className="deck-rows" aria-label="壁纸播放顺序">{rows.map((w,i) => <li key={w.id} aria-current={at === i ? 'true' : undefined}><span className="deck-track-no">{at === i ? <Check size={14}/> : String(i+1).padStart(2,'0')}</span><img src={thumbnailURL(w)} loading="lazy" alt=""/>
            <div className="deck-track-title"><strong>{w.name}</strong><small>{at === i ? '当前桌面' : w.category === 'imported' ? '本地导入' : '内置壁纸'}</small></div>
            <div className="deck-row-actions"><button className="icon-button" aria-label={`上移：${w.name}`} title="上移" disabled={busy || !i} onClick={() => reorder(i,-1)}><ArrowUp size={14}/></button><button className="icon-button" aria-label={`下移：${w.name}`} title="下移" disabled={busy || i === rows.length - 1} onClick={() => reorder(i,1)}><ArrowDown size={14}/></button><button className="icon-button danger-hover" aria-label={`移出列表：${w.name}`} title="移出列表" disabled={busy} onClick={() => void command({type:'playlist:update',id:list.id,changes:{wallpaperIds:list.wallpaperIds.filter(id => id !== w.id)}})}><X size={14}/></button></div></li>)}</ol> : <div className="deck-empty"><Images/><h3>这份列表还是空的</h3><p>点「添加壁纸」，选好图片后即可播放。</p></div>}
          <div className="deck-queue-foot"><span>{rows.length} 张壁纸</span><span>顺序循环 · 淡入淡出</span></div></> : <div className="deck-empty"><Layers3/><h3>创建第一份播放列表</h3><p>为工作或休息各选一组壁纸，随时切换。</p><button className="button primary" onClick={() => open('new')}><Plus size={15}/>创建列表</button></div>}
      </div>
    </div>
    {!dialog && error && <p className="deck-error" role="alert">{error}</p>}
    {dialog === 'pick' && list && <PlaylistPicker state={state} list={list} onClose={close}/>}
    {(dialog === 'new' || dialog === 'rename') && <Modal title={dialog === 'new' ? '新建播放列表' : '重命名播放列表'} onClose={close} className="deck-form"><form onSubmit={e => { e.preventDefault(); void saveName(); }}><label>列表名称<input data-autofocus value={name} maxLength={48} disabled={busy} placeholder="例如：工作时光" onChange={e => setName(e.target.value)}/></label>{error && <p className="deck-error" role="alert">{error}</p>}<div className="modal-footer"><button type="button" className="button" disabled={busy} onClick={close}>取消</button><button className="button primary" disabled={busy || !name.trim()}>{dialog === 'new' ? '创建' : '保存名称'}</button></div></form></Modal>}
    {dialog === 'delete' && list && <Modal title="删除播放列表？" className="deck-form" onClose={close}><p>将移除「{list.name}」。其中的壁纸仍保留在壁纸库。</p>{error && <p className="deck-error" role="alert">{error}</p>}<div className="modal-footer"><button className="button" disabled={busy} onClick={close}>取消</button><button className="button danger" disabled={busy} onClick={async () => { if (await command({type:'playlist:delete',id:list.id})) close(); }}>确认删除列表</button></div></Modal>}
  </section>;
}
