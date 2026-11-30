import { useState } from 'react';
import { Check, ImagePlus } from 'lucide-react';
import type { AppState } from '../../shared/types';
import type { WallpaperPlaylist } from '../../shared/slideshow';
import { allWallpapers, thumbnailURL } from '../../shared/wallpapers';
import { api, errorMessage, isDesktop } from '../api';
import { Modal } from './Modal';

export function PlaylistPicker({ state, list, onClose }: {state: AppState; list: WallpaperPlaylist; onClose: () => void}) {
  const [added, setAdded] = useState<string[]>([]), [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const library = allWallpapers(state), existing = new Set(list.wallpaperIds);
  const picked = added.filter(id => !existing.has(id) && library.some(w => w.id === id));
  const visible = library.filter(w => filter === 'all' || (filter === 'favorites' ? state.favorites.includes(w.id) : w.category === 'imported'));
  async function importFiles() {
    setBusy(true); setError('');
    try {
      const result = await api.importWallpapers();
      if (result.count) {
        const newIds = result.state.wallpapers.filter(w => !state.wallpapers.some(old => old.id === w.id)).map(w => w.id);
        setAdded(prev => [...new Set([...prev, ...newIds])]); setFilter('imported');
      }
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }
  async function save() {
    setBusy(true); setError('');
    try {
      await api.dispatch({ type: 'playlist:update', id: list.id, changes: { wallpaperIds: [...list.wallpaperIds, ...picked] } }); onClose();
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }
  return <Modal title={`为「${list.name}」添加壁纸`} className="deck-picker" onClose={() => { if (!busy) onClose(); }}>
    <div className="deck-picker-tools"><div className="tabs">{[['all','全部'],['favorites','已收藏'],['imported','本地导入']].map(([id,label]) =>
      <button key={id} aria-pressed={filter === id} className={id === filter ? 'active' : ''} onClick={() => setFilter(id)}>{label}</button>)}</div>
      {isDesktop && <button className="button small" disabled={busy} onClick={() => void importFiles()}><ImagePlus size={15}/>导入本地图片</button>}</div>
    <div className="deck-pick-grid">{visible.map(w => {
      const already = existing.has(w.id), checked = already || picked.includes(w.id);
      return <label key={w.id} className={`deck-pick ${checked ? 'picked' : ''} ${already ? 'already' : ''}`}>
        <img src={thumbnailURL(w)} alt="" loading="lazy" decoding="async"/>
        <input type="checkbox" aria-label={w.name} checked={checked} disabled={already || busy} onChange={e => setAdded(e.target.checked ? [...added, w.id] : added.filter(id => id !== w.id))}/>
        <span className="deck-check" aria-hidden="true">{checked && <Check size={13}/>}</span>
        <span className="deck-pick-name">{w.name}{already && <small>已在列表</small>}</span>
      </label>;
    })}{!visible.length && <p className="deck-empty-line">{filter === 'imported' ? '还没有本地图片，可先导入。' : '还没有收藏的壁纸。'}</p>}</div>
    {error && <p className="deck-error" role="alert">{error}</p>}
    <div className="modal-footer"><span className="deck-count">已选 {picked.length} 张</span><button className="button" disabled={busy} onClick={onClose}>取消</button><button className="button primary" disabled={busy || !picked.length} onClick={() => void save()}>加入播放列表</button></div>
  </Modal>;
}
