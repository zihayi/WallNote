import type { Action, AppState, Note, Task } from './types';
import { eventError, validDate } from './calendar';
import { validNoteImages } from './note-images';
import { validSlots, modules, moduleFlags, modulePositions } from './modules';
import { assignedModules, isModule, validFrame, validFrames, validModuleList } from './snap-layout';
import { validShortcuts } from './shortcuts';

import { allWallpapers, builtInWallpapers } from './wallpapers';
import { reducePlaylist, removePlaylistWallpapers, validSlideshow } from './slideshow';
import { editDrawerFolders, validDrawerFolders } from './drawer-folders';
import { validTaskDetails } from './tasks';
import { validNoteDetails } from './notes';
export { allWallpapers, builtInWallpapers };

export const noteColors = ['butter', 'lavender', 'mint', 'rose', 'sky'] as const;
export const noteFontSize = { min: 10, initial: 12, max: 36 } as const;

export function validWidgetKey(value: unknown): value is string {
  return typeof value === 'string' && (Object.hasOwn(modules, value) || value === 'notes-empty' || /^note:[a-zA-Z0-9_-]{1,100}$/.test(value));
}

export function activeDesktopNote(state: AppState): Note | undefined {
  const notes = state.notes.filter(note => note.pinned && !note.archived);
  return notes.find(note => note.id === state.settings.activeDesktopNote) ?? notes[0];
}

export function createNote(): Note {
  return { id: crypto.randomUUID(), title: '', content: '', color: 'butter', pinned: false, updatedAt: new Date().toISOString() };
}

// Desktop membership (note.pinned) and the window's topmost layer are independent.
export function quickNote(state: AppState, action: 'openNote' | 'newNote'): AppState {
  const current = activeDesktopNote(state);
  const target = action === 'openNote' && (current
    ?? state.notes.find(n => n.id === state.settings.activeDesktopNote && !n.archived)
    ?? state.notes.find(n => !n.archived));
  let next = state;
  if (!target) {
    if (state.notes.length >= 500) throw new Error('便签已达 500 张，请删除不需要的便签后重试。');
    next = reduceState(state, { type: 'note:add', note: { ...createNote(), title: '新建便签', pinned: true } });
  } else if (!current) {
    next = reduceState(state, { type: 'note:selectDesktop', id: target.id });
  }
  const assigned = assignedModules(next.settings);
  if (!assigned.includes('notes')) next = { ...next, settings: { ...next.settings, canvasModules: [...assigned, 'notes'] } };
  const settings = next.settings;
  if (settings.desktopEnabled !== false && settings.showDesktopNotes !== false && settings.topmostWidgets?.includes('notes')) return next;
  return reduceState(next, { type: 'widget:topmost', key: 'notes', enabled: true });
}

export function createTask(text: string, priority = false): Task {
  return { id: crypto.randomUUID(), text: text.trim(), completed: false, priority, createdAt: new Date().toISOString() };
}

export function createInitialState(): AppState {
  const now = new Date().toISOString();
  return {
    version: 1,
    events: [],
    wallpapers: [],
    favorites: ['mist', 'coast'],
    selectedWallpaperId: 'mist',
    appliedWallpaperId: null,
    settings: { alwaysOnTop: false, launchAtLogin: false, desktopEnabled: true, showDesktopTasks: true, showDesktopCalendar: true, showDesktopSchedule: true, showDesktopNotes: true, glassEnabled: true, topmostWidgets: [], layoutVersion: 4 },
    notes: [
      { id: 'welcome', title: '使用说明', content: '开始使用\n点击显示按钮，将便签加入桌面。\n拖标题移动卡片，拖边角缩放，图钉用于置顶。\n\n- [ ] 试试工具栏里的待办清单\n- [ ] 给便签添加标签\n\n桌面编辑会自动保存，标题下拉框可切换便签。\nCtrl + V 粘贴图片，Ctrl + 滚轮调整字号。', color: 'butter', pinned: false, updatedAt: now },
      { id: 'inspiration', title: '项目记录', content: '项目：\n负责人：\n截止日期：\n\n备注：', color: 'lavender', pinned: false, updatedAt: now },
      { id: 'little-things', title: '备忘', content: '在这里记录需要保留的信息。', color: 'mint', pinned: false, updatedAt: now },
    ],
    tasks: [
      { id: 'first-wallpaper', text: '选择桌面壁纸', completed: false, priority: true, createdAt: now },
      { id: 'first-note', text: '添加桌面便签', completed: false, priority: false, createdAt: now },
      { id: 'take-break', text: '备份项目文件', completed: false, priority: false, createdAt: now },
      { id: 'welcome-task', text: '安装 WallNote', completed: true, priority: false, createdAt: now },
    ],
  };
}

export function reduceState(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'drawer:create': case 'drawer:rename': case 'drawer:remove': case 'drawer:move':
      return { ...state, drawerFolders: editDrawerFolders(state.drawerFolders ?? [], action) };
    case 'playlist:create': case 'playlist:update': case 'playlist:delete':
    case 'playlist:play': case 'playlist:pause': case 'playlist:step': return reducePlaylist(state, action);
    case 'layout:place': {
      if (!isModule(action.id) || !validFrame(action.frame) || action.floating !== undefined && typeof action.floating !== 'boolean') throw new Error('无效的模块位置。');
      const field = action.floating ? 'floatingFrames' : 'dockFrames';
      return {...state,settings:{...state.settings,[field]:{...state.settings[field],[action.id]:action.frame}}};
    }
    case 'layout:apply': {
      if (!validModuleList(action.ids) || !validFrames(action.frames) || action.snap!==undefined && typeof action.snap!=='boolean') throw new Error('无效的桌面布局。');
      const flags=Object.fromEntries(action.ids.map(id=>[modules[id].flag,true]));
      return {...state,settings:{...state.settings,...flags,...(!action.ids.includes('drawer')?{hideIconsWithDrawer:false}:{}),layoutSnap:action.snap??state.settings.layoutSnap,canvasModules:[...action.ids],dockFrames:{...action.frames}}};
    }
    case 'note:add':
      if (state.notes.some(n => n.id === action.note.id)) return state;
      return { ...state, notes: [action.note, ...state.notes], settings: action.note.pinned ? { ...state.settings, activeDesktopNote: action.note.id } : state.settings };
    case 'note:update': {
      const changes = { ...action.changes, ...(action.changes.archived === true ? { pinned: false } : action.changes.pinned === true ? { archived: false } : {}) };
      return { ...state, notes: state.notes.map(note => note.id === action.id ? { ...note, ...changes, updatedAt: Object.keys(changes).every(key => key === 'position') ? note.updatedAt : new Date().toISOString() } : note), settings: changes.pinned === true ? { ...state.settings, activeDesktopNote: action.id } : changes.pinned === false ? { ...state.settings, topmostWidgets: (state.settings.topmostWidgets ?? []).filter(key => key !== `note:${action.id}`) } : state.settings };
    }
    case 'note:delete': {
      const notes = state.notes.filter(note => note.id !== action.id);
      const wasActive = activeDesktopNote(state)?.id === action.id;
      const available = notes.filter(note => !note.archived);
      const next = wasActive ? available.find(note => note.pinned) ?? available[Math.min(state.notes.findIndex(note => note.id === action.id), available.length - 1)] : undefined;
      return { ...state, notes: next ? notes.map(note => note.id === next.id ? { ...note, pinned: true } : note) : notes, settings: { ...state.settings, ...(wasActive || state.settings.activeDesktopNote === action.id ? { activeDesktopNote: next?.id } : {}), topmostWidgets: (state.settings.topmostWidgets ?? []).filter(key => key !== `note:${action.id}`) } };
    }
    case 'note:selectDesktop': {
      if (!state.notes.some(note => note.id === action.id && !note.archived)) throw new Error('该便签已被删除或归档，请先在管理面板恢复。');
      return { ...state, notes: state.notes.map(note => note.id === action.id && !note.pinned ? { ...note, pinned: true } : note), settings: { ...state.settings, activeDesktopNote: action.id, showDesktopNotes: true } };
    }
    case 'task:add':
      if (!action.task.text.trim() || state.tasks.some(t => t.id === action.task.id)) return state;
      return { ...state, tasks: [action.task, ...state.tasks] };
    case 'task:toggle': return { ...state, tasks: state.tasks.map(task => task.id === action.id ? { ...task, completed: !task.completed, ...(!task.completed && task.subtasks ? { subtasks: task.subtasks.map(item => ({ ...item, completed: true })) } : {}) } : task) };
    case 'task:priority': return { ...state, tasks: state.tasks.map(task => task.id === action.id ? { ...task, priority: !task.priority } : task) };
    case 'task:update': return action.text.trim() ? { ...state, tasks: state.tasks.map(task => task.id === action.id ? { ...task, text: action.text.trim() } : task) } : state;
    case 'task:edit': {
      if (!state.tasks.some(task => task.id === action.id)) throw new Error('该待办已被删除。');
      return { ...state, tasks: state.tasks.map(task => {
        if (task.id !== action.id) return task;
        const next = { ...task, ...action.changes };
        if (typeof next.text !== 'string' || !next.text.trim() || next.text.length > 500 || !validTaskDetails(next as unknown as Record<string, unknown>)) throw new Error('请检查待办内容、截止日期和子任务。');
        return { ...next, text: next.text.trim(), ...(next.subtasks?.some(item => !item.completed) ? { completed: false } : {}) };
      }) };
    }
    case 'task:subtaskToggle': return { ...state, tasks: state.tasks.map(task => task.id === action.id ? {
      ...task,
      ...(task.subtasks?.some(item => item.id === action.subtaskId && item.completed) ? { completed: false } : {}),
      subtasks: task.subtasks?.map(item => item.id === action.subtaskId ? { ...item, completed: !item.completed } : item),
    } : task) };
    case 'task:delete': return { ...state, tasks: state.tasks.filter(task => task.id !== action.id) };
    case 'task:clearCompleted': return { ...state, tasks: state.tasks.filter(task => !task.completed) };
    case 'event:add': {
      const message = eventError(action.event);
      if (message) throw new Error(message);
      if ((state.events ?? []).some(event => event.id === action.event.id)) return state;
      return { ...state, events: [...(state.events ?? []), action.event] };
    }
    case 'event:update': {
      if (!(state.events ?? []).some(event => event.id === action.id)) throw new Error('该日程已被删除。');
      return { ...state, events: (state.events ?? []).map(event => {
        if (event.id !== action.id) return event;
        const updated = { ...event, ...action.changes };
        const message = eventError(updated);
        if (message) throw new Error(message);
        return updated;
      }) };
    }
    case 'event:delete': return { ...state, events: (state.events ?? []).filter(event => event.id !== action.id) };
    case 'calendar:select': {
      if (!validDate(action.date)) throw new Error('日期无效。');
      return { ...state, calendarDate: action.date };
    }
    case 'widget:topmost': {
      if (!validWidgetKey(action.key) || typeof action.enabled !== 'boolean') throw new Error('无效的组件置顶设置。');
      const keys = (state.settings.topmostWidgets ?? []).filter(key => key !== action.key);
      const visibility = modules[action.key as keyof typeof modules]?.flag;
      return { ...state, appliedWallpaperId: action.enabled ? state.appliedWallpaperId ?? state.selectedWallpaperId : state.appliedWallpaperId, settings: { ...state.settings, ...(action.enabled ? { desktopEnabled: true, ...(visibility ? { [visibility]: true } : {}) } : {}), topmostWidgets: action.enabled ? [...keys, action.key] : keys } };
    }
    case 'wallpaper:favorite': return { ...state, favorites: state.favorites.includes(action.id) ? state.favorites.filter(id => id !== action.id) : [...state.favorites, action.id] };
    case 'wallpaper:select': return allWallpapers(state).some(w => w.id === action.id) ? { ...state, selectedWallpaperId: action.id } : state;
    case 'wallpaper:restoreBuiltIns': return { ...state, hiddenBuiltinWallpaperIds: undefined };
    case 'wallpaper:delete': case 'wallpaper:deleteMany': {
      const ids = action.type === 'wallpaper:delete' ? [action.id] : action.ids;
      const library = allWallpapers(state), available = new Set(library.map(w => w.id));
      if (!Array.isArray(ids) || !ids.length || ids.length > library.length || ids.some(id => !available.has(id))) throw new Error('所选壁纸已变化，请重新选择。');
      const removed = new Set(ids);
      if (removed.size !== ids.length) throw new Error('壁纸编号重复。');
      const fallback = library.find(w => !removed.has(w.id));
      if (!fallback) throw new Error('壁纸库至少要保留一张壁纸。');
      const next = removePlaylistWallpapers(state, removed);
      const selected = removed.has(state.selectedWallpaperId) ? fallback.id : state.selectedWallpaperId;
      return { ...next, wallpapers: state.wallpapers.filter(w => !removed.has(w.id)), favorites: state.favorites.filter(id => !removed.has(id)),
        hiddenBuiltinWallpaperIds: builtInWallpapers.filter(w => removed.has(w.id) || state.hiddenBuiltinWallpaperIds?.includes(w.id)).map(w => w.id),
        selectedWallpaperId: selected, appliedWallpaperId: next.appliedWallpaperId && removed.has(next.appliedWallpaperId) ? selected : next.appliedWallpaperId,
      };
    }
    case 'settings:update': return { ...state, settings: { ...state.settings, ...action.changes, ...(action.changes.showDesktopDrawer === false ? {hideIconsWithDrawer:false} : {}) } };
    default: throw new Error('不支持的操作');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isText(value: unknown, max: number): value is string { return typeof value === 'string' && value.length <= max; }
function isId(value: unknown): value is string { return isText(value, 100) && /^[a-zA-Z0-9_-]+$/.test(value); }

export function validPosition(value: unknown): boolean {
  return value === undefined || (isRecord(value) && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(value[key])) && Number(value.width) >= 240 && Number(value.width) <= 2000 && Number(value.height) >= 200 && Number(value.height) <= 2000);
}

function validSchedule(value: unknown, fromPhone: boolean): boolean {
  if (!isRecord(value) || !isId(value.id) || !isText(value.title, 120) || !value.title.trim() || !validDate(value.date) || !isText(value.start, 5) || !isText(value.end, 5) || !isText(value.description, 5000) || !noteColors.includes(value.color as Note['color'])) return false;
  if (eventError(value as unknown as import('./types').ScheduleEvent)) return false;
  if (!fromPhone) return value.phone === undefined && !value.id.startsWith('phone-');
  const phone = value.phone;
  return value.id.startsWith('phone-') && isRecord(phone) && isText(phone.eventId, 18) && /^\d+$/.test(phone.eventId) && isText(phone.clientId, 128) && isText(phone.revision, 64) && /^[0-9a-f]{64}$/.test(phone.revision) && isText(phone.calendarName, 120) && typeof phone.readOnly === 'boolean' && isText(phone.reason, 300) && (phone.location === undefined || isText(phone.location, 1000));
}

function validPhoneSync(value: unknown): boolean {
  if (!isRecord(value) || ['configured', 'connected', 'phoneOnline', 'canWrite'].some(key => typeof value[key] !== 'boolean') || !isText(value.device, 200) || !Number.isInteger(value.pending) || Number(value.pending) < 0 || !Array.isArray(value.calendars) || value.calendars.length > 10000 || !isRecord(value.items)) return false;
  if (value.error !== null && !isText(value.error, 500) || value.lastSync !== null && (!isText(value.lastSync, 100) || !Number.isFinite(Date.parse(value.lastSync)))) return false;
  if (value.calendarId !== null && (!isText(value.calendarId, 18) || !/^\d+$/.test(value.calendarId))) return false;
  if (!value.calendars.every(row => isRecord(row) && isText(row.id, 18) && /^\d+$/.test(row.id) && isText(row.name, 120) && typeof row.writable === 'boolean')) return false;
  return Object.entries(value.items).length <= 20000 && Object.entries(value.items).every(([id, item]) => isId(id) && isRecord(item) && ['queued', 'delivered', 'synced', 'failed', 'uncertain', 'changed', 'conflict'].includes(String(item.state)) && isText(item.message, 500) && typeof item.linked === 'boolean' && (item.revision === undefined || isText(item.revision, 64) && /^[a-f0-9]{64}$/.test(item.revision)));
}

export function isValidState(value: unknown): value is AppState {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.notes) || !Array.isArray(value.tasks) || !Array.isArray(value.wallpapers) || !Array.isArray(value.favorites)) return false;
  if (value.notes.length > 500 || value.tasks.length > 5000 || value.wallpapers.length > 500) return false;
  if (value.drawerFolders !== undefined && !validDrawerFolders(value.drawerFolders)) return false;
  if (!isRecord(value.settings) || (value.settings.desktopEnabled !== undefined && typeof value.settings.desktopEnabled !== 'boolean')) return false;
  if (value.settings.moduleSlots !== undefined && !validSlots(value.settings.moduleSlots)) return false;
  if (value.settings.shortcuts !== undefined && !validShortcuts(value.settings.shortcuts)) return false;
  if (value.settings.moduleDisplayId!==undefined && !Number.isSafeInteger(value.settings.moduleDisplayId))return false;
  if (value.settings.drawerMenuMode!==undefined && value.settings.drawerMenuMode!=='windows' && value.settings.drawerMenuMode!=='quick')return false;
  if (value.settings.canvasModules !== undefined && !validModuleList(value.settings.canvasModules) || value.settings.dockFrames !== undefined && !validFrames(value.settings.dockFrames)) return false;
  if (value.settings.floatingFrames !== undefined && !validFrames(value.settings.floatingFrames)) return false;
  if ([...moduleFlags, 'hideIconsWithDrawer', 'glassEnabled','layoutSnap'].some(key => isRecord(value.settings) && value.settings[key] !== undefined && typeof value.settings[key] !== 'boolean')) return false;
  if (modulePositions.some(key => !validPosition((value.settings as Record<string, unknown>)[key]))) return false;
  if (value.calendarDate !== undefined && !validDate(value.calendarDate)) return false;
  if (value.settings.layoutVersion !== undefined && (!Number.isInteger(value.settings.layoutVersion) || Number(value.settings.layoutVersion) < 1)) return false;
  if (value.settings.activeDesktopNote !== undefined && !isId(value.settings.activeDesktopNote)) return false;
  if (value.settings.topmostWidgets !== undefined && (!Array.isArray(value.settings.topmostWidgets) || value.settings.topmostWidgets.length > 510 || !value.settings.topmostWidgets.every(validWidgetKey) || new Set(value.settings.topmostWidgets).size !== value.settings.topmostWidgets.length)) return false;
  if (value.events !== undefined && (!Array.isArray(value.events) || value.events.length > 10000 || !value.events.every(event => validSchedule(event, false)) || new Set(value.events.map(event => event.id)).size !== value.events.length)) return false;
  if (value.phoneEvents !== undefined && (!Array.isArray(value.phoneEvents) || value.phoneEvents.length > 10000 || !value.phoneEvents.every(event => validSchedule(event, true)) || new Set(value.phoneEvents.map(event => event.id)).size !== value.phoneEvents.length)) return false;
  if (value.phoneSync !== undefined && !validPhoneSync(value.phoneSync)) return false;
  if (value.notes.some(note => !isRecord(note) || note.backgroundColor != null && (typeof note.backgroundColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(note.backgroundColor)))) return false;
  if (value.notes.some(note => !isRecord(note) || !validNoteImages(note.images))) return false;
  if (value.notes.some(note => !isRecord(note) || !validNoteDetails(note))) return false;
  if (value.tasks.some(task => !isRecord(task) || !validTaskDetails(task))) return false;
  if (value.notes.some(n => n.fontSize !== undefined && (!Number.isInteger(n.fontSize) || n.fontSize < noteFontSize.min || n.fontSize > noteFontSize.max))) return false;
  const notesValid = value.notes.every(n => isRecord(n) && isId(n.id) && isText(n.title, 120) && isText(n.content, 50000) && noteColors.includes(n.color as Note['color']) && typeof n.pinned === 'boolean' && isText(n.updatedAt, 50) && Number.isFinite(Date.parse(n.updatedAt)) && (n.position === undefined || (isRecord(n.position) && ['x', 'y', 'width', 'height'].every(k => typeof n.position === 'object' && Number.isFinite((n.position as Record<string, unknown>)[k])) && Number(n.position.width) >= 240 && Number(n.position.width) <= 2000 && Number(n.position.height) >= 200 && Number(n.position.height) <= 2000)));
  const tasksValid = value.tasks.every(t => isRecord(t) && isId(t.id) && isText(t.text, 500) && t.text.trim().length > 0 && typeof t.completed === 'boolean' && typeof t.priority === 'boolean' && isText(t.createdAt, 50) && Number.isFinite(Date.parse(t.createdAt)));
  const wallpapersValid = value.wallpapers.every(w => isRecord(w) && isId(w.id) && isText(w.name, 120) && isText(w.description, 500) && w.category === 'imported' && typeof w.file === 'string' && /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|bmp)$/i.test(w.file) && Array.isArray(w.colors) && w.colors.every(c => typeof c === 'string' && /^#[\da-fA-F]{6}$/.test(c)));
  const unique = (items: unknown[]) => new Set(items).size === items.length;
  const builtinIds = builtInWallpapers.map(w => w.id), hidden = value.hiddenBuiltinWallpaperIds ?? [];
  if (value.hiddenBuiltinWallpaperIds === null || !Array.isArray(hidden) || hidden.length > builtinIds.length || !hidden.every(id => builtinIds.includes(id)) || !unique(hidden)) return false;
  const importedIds = value.wallpapers.map(w => isRecord(w) ? w.id : '');
  if (importedIds.some(id => builtinIds.includes(id as string))) return false;
  const ids = [...builtinIds.filter(id => !hidden.includes(id)), ...importedIds];
  if (value.slideshow !== undefined && (!wallpapersValid || !validSlideshow(value.slideshow, new Set(ids as string[]), value.appliedWallpaperId))) return false;
  return notesValid && tasksValid && wallpapersValid && unique(value.notes.map(n => n.id)) && unique(value.tasks.map(t => t.id)) && unique(ids) && value.favorites.every(id => typeof id === 'string' && ids.includes(id)) && unique(value.favorites) && typeof value.selectedWallpaperId === 'string' && ids.includes(value.selectedWallpaperId) && (value.appliedWallpaperId === null || (typeof value.appliedWallpaperId === 'string' && ids.includes(value.appliedWallpaperId))) && isRecord(value.settings) && typeof value.settings.alwaysOnTop === 'boolean' && typeof value.settings.launchAtLogin === 'boolean';
}
