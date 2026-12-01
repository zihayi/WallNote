import type { AppState } from './types';
import { allWallpapers } from './wallpapers';

export interface WallpaperPlaylist { id: string; name: string; wallpaperIds: string[]; intervalSeconds: number }
export interface Slideshow { lists: WallpaperPlaylist[]; activeId: string | null; playing: boolean }
type ListChanges = Partial<Omit<WallpaperPlaylist, 'id'>>;
export type PlaylistAction =
  | { type: 'playlist:create'; id: string; name: string }
  | { type: 'playlist:update'; id: string; changes: ListChanges }
  | { type: 'playlist:delete' | 'playlist:play'; id: string }
  | { type: 'playlist:pause' }
  | { type: 'playlist:step'; id: string; direction: 1 | -1 };

export const intervals = [10, 30, 60, 300, 900, 1800];
export const intervalLabel = (seconds: number) => seconds < 60 ? `${seconds} 秒` : `${seconds / 60} 分钟`;
export const emptySlideshow: Slideshow = { lists: [], activeId: null, playing: false };
const maxLists = 32;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const validId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,100}$/.test(v);
const validName = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.trim() === v && v.length <= 48;

function validList(v: unknown, library: Set<string>): v is WallpaperPlaylist {
  return record(v) && validId(v.id) && validName(v.name) && typeof v.intervalSeconds === 'number' && intervals.includes(v.intervalSeconds) &&
    Array.isArray(v.wallpaperIds) && v.wallpaperIds.length <= library.size && new Set(v.wallpaperIds).size === v.wallpaperIds.length &&
    v.wallpaperIds.every(id => typeof id === 'string' && library.has(id));
}

export function validSlideshow(v: unknown, library: Set<string>, applied: unknown): boolean {
  if (!record(v) || !Array.isArray(v.lists) || v.lists.length > maxLists || typeof v.playing !== 'boolean') return false;
  const lists = v.lists;
  if (!lists.every(l => validList(l, library)) || new Set(lists.map(l => l.id)).size !== lists.length || new Set(lists.map(l => l.name.toLowerCase())).size !== lists.length) return false;
  if (v.activeId === null) return !v.playing;
  const active = lists.find(l => l.id === v.activeId);
  return !!active?.wallpaperIds.length && (!v.playing || (typeof applied === 'string' && active.wallpaperIds.includes(applied)));
}

// Keep edits to an inactive list completely separate from the desktop cursor.
function replaceLists(s: AppState, lists: WallpaperPlaylist[]): AppState {
  const old = s.slideshow ?? emptySlideshow, active = lists.find(l => l.id === old.activeId);
  let current = s.appliedWallpaperId;
  if (old.playing && active?.wallpaperIds.length && !active.wallpaperIds.includes(current!)) {
    const previous = old.lists.find(l => l.id === active.id)!.wallpaperIds, at = previous.indexOf(current!);
    const successors = [...previous.slice(at + 1), ...previous.slice(0, at)];
    current = successors.find(id => active.wallpaperIds.includes(id)) ?? active.wallpaperIds[0];
  }
  return { ...s, appliedWallpaperId: current, slideshow: { lists, activeId: active?.wallpaperIds.length ? active.id : null, playing: !!active?.wallpaperIds.length && old.playing } };
}

export function removePlaylistWallpapers(s: AppState, removed: ReadonlySet<string>): AppState {
  const affected = (l: WallpaperPlaylist) => l.wallpaperIds.some(id => removed.has(id));
  if (!s.slideshow?.lists.some(affected)) return s;
  return replaceLists(s, s.slideshow.lists.map(l => affected(l) ? { ...l, wallpaperIds: l.wallpaperIds.filter(id => !removed.has(id)) } : l));
}

export function reducePlaylist(s: AppState, a: PlaylistAction): AppState {
  const show = s.slideshow ?? emptySlideshow;
  if (a.type === 'playlist:pause') return show.playing ? { ...s, slideshow: { ...show, playing: false } } : s;
  const list = show.lists.find(l => l.id === a.id);
  if (a.type === 'playlist:create' || a.type === 'playlist:update') {
    let next: WallpaperPlaylist;
    if (a.type === 'playlist:create') {
      if (!validId(a.id) || list || show.lists.length >= maxLists) throw new Error('无法新建列表，最多可保存 32 份。');
      next = { id: a.id, name: a.name, intervalSeconds: 300, wallpaperIds: [] };
    } else {
      if (!list || !record(a.changes) || Object.keys(a.changes).some(k => !['name','intervalSeconds','wallpaperIds'].includes(k))) throw new Error('无效的播放列表修改。');
      next = { ...list, ...a.changes };
    }
    if (typeof next.name === 'string') next.name = next.name.trim();
    if (!validName(next.name)) throw new Error('请输入 1 至 48 字的列表名称。');
    if (show.lists.some(l => l.id !== a.id && l.name.toLowerCase() === next.name.toLowerCase())) throw new Error('这个列表名称已被使用。');
    if (!validList(next, new Set(allWallpapers(s).map(w => w.id)))) throw new Error('壁纸已移除、重复或间隔无效，请重新选择。');
    return replaceLists(s, list ? show.lists.map(l => l === list ? next : l) : [...show.lists, next]);
  }
  if (!list) throw new Error('找不到这份播放列表。');
  if (a.type === 'playlist:delete') return replaceLists(s, show.lists.filter(l => l !== list));
  if (s.settings.desktopEnabled === false) throw new Error('请先在偏好设置中启用桌面模式。');
  const ids = list.wallpaperIds;
  if (!ids.length) throw new Error('先向列表添加至少一张壁纸。');
  const at = ids.indexOf(s.appliedWallpaperId!);
  if (a.type === 'playlist:play') return { ...s, slideshow: { ...show, activeId: list.id, playing: true }, appliedWallpaperId: show.activeId === list.id && at >= 0 ? ids[at] : ids[0] };
  if (a.type !== 'playlist:step' || show.activeId !== list.id || (a.direction !== 1 && a.direction !== -1)) throw new Error('请先播放这份列表。');
  const index = at < 0 ? (a.direction === 1 ? 0 : ids.length - 1) : (at + a.direction + ids.length) % ids.length;
  return { ...s, appliedWallpaperId: ids[index] };
}
