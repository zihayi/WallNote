import { app, BrowserWindow, clipboard, ClipboardItem, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, powerMonitor, protocol, safeStorage, shell, Tray, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { activeDesktopNote, allWallpapers, builtInWallpapers, createNote, isValidState, quickNote, reduceState } from '../shared/state';
import { GlobalShortcuts } from './shortcuts';
import type { Action, AppState, DesktopCommand, Wallpaper } from '../shared/types';
import { StateStore } from './store';
import { DesktopController } from './desktop';
import { upgradeDesktopLayout } from '../shared/layout';
import { PhoneSyncController } from './phone-sync';
import { parsePhoneProfile } from './phone-client';
import { WallpaperCache } from './wallpaper-cache';
import { SlideshowClock } from './slideshow-clock';
import { stateForView, viewInputs } from '../shared/renderer-state';
import { dateKey } from '../shared/calendar';
import { maxNoteImageNameLength, validImageData } from '../shared/note-images';
import { isNoteImageViewer, openImageWindow, viewerImage } from './note-image-viewer';
import { noteWebUrl } from '../shared/note-links';
import { WifiReceiver } from './wifi-receiver';
import { ManagerMotion } from './window-motion';
import { EventEditorWindow } from './event-editor';
import { CommunityAssistant } from './community';
import { itemId, itemURL } from '../shared/community';
import { moduleFlags, modulePositions, modules, validSlots } from '../shared/modules';
import { assignedModules, dragModes, validFrames, validModuleList, type LayoutDisplay } from '../shared/snap-layout';
import { displayName, groupDisplayId } from '../shared/display-switch';
import { layoutDisplays } from './snap-gesture';
import { FileDrawer, type DrawerRoot } from './file-drawer';
import { DrawerIconLease } from './drawer-icon-lease';
import { DrawerArtworkLoader } from './drawer-artwork';
import { DrawerMenu } from './drawer-menu';
import { widgetAllows } from './widget-actions';
import { isDrawerPoint } from '../shared/drawer';

// Isolated user data is used by desktop smoke tests; normal sessions use Electron's userData.
if (process.env.WALLNOTE_DATA_DIR) app.setPath('userData', process.env.WALLNOTE_DATA_DIR);
app.setName('WallNote');
const supportsLaunchAtLogin = process.platform === 'win32' && app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE;
if (process.platform === 'win32') app.setAppUserModelId('com.wallnote.desktop');
// Static wallpapers and pre-blurred widgets do not need a GPU raster cache per window.
// Keep an explicit escape hatch for machines with unusual software-compositor behavior.
if (process.env.WALLNOTE_HARDWARE_RENDERING !== '1') app.disableHardwareAcceleration();
// Explorer's icon view covers the wallpaper HWND; Chromium must not treat it as an occluded app.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
// All renderer pages are bundled, same-site application UI. Reuse a renderer for that site.
app.commandLine.appendSwitch('process-per-site');
protocol.registerSchemesAsPrivileged([{ scheme: 'wallnote', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const hasLock = app.requestSingleInstanceLock();
if (!hasLock) app.quit();

const devURL = process.env.VITE_DEV_SERVER_URL;
const rendererDir = path.join(__dirname, '..', 'dist');
const assetDir = devURL ? path.join(__dirname, '..', 'public') : rendererDir;
const store = new StateStore(app.getPath('userData'));
const imageDir = path.join(store.directory, 'wallpapers');
let mainWindow: BrowserWindow | null = null;
let capturingShortcut = false;
let managerMotion: ManagerMotion | null = null;
let managerLoaded: Promise<void> = Promise.resolve();
let managerIdleTimer: ReturnType<typeof setTimeout> | null = null;
let rendererDayTimer: ReturnType<typeof setInterval> | null = null;
let tray: Tray | null = null;
let quitting = false;
let suspended = false;
let flushed = false;
let queue: Promise<unknown> = Promise.resolve();
const wallpaperCache = new WallpaperCache(path.join(store.directory, 'render-cache'), wallpaperPath);
function persistDesktopAction(action: Action): Promise<void> {
  return serial(async () => {
    if (quitting && action.type !== 'layout:place') return;
    await store.save(reduceState(store.state, action));
    if (!quitting) { await desktop.sync(); broadcast(); }
  });
}
const desktop = new DesktopController(() => store.state, loadWindow, persistDesktopAction, status => {
  if(mainWindow && !mainWindow.isDestroyed())mainWindow.webContents.send('desktop:changed',status);
  syncSlideshow();
  updateTray();
});
const slideshowClock = new SlideshowClock(live => serial(async () => {
  const s = store.state, id = s.slideshow?.activeId;
  if (!live() || !id || !s.slideshow?.playing || s.settings.desktopEnabled === false || quitting || suspended || !desktop.getStatus().active) return;
  // Only the playback cursor moved. The next save (including normal quit) checkpoints
  // it. Don't rewrite and fsync a profile containing note images every ten seconds.
  store.state = reduceState(s, { type: 'playlist:step', id, direction: 1 });
  broadcast(); // Existing wallpaper HWNDs repaint in place; never recreate the widgets on a tick.
}));
function syncSlideshow() { slideshowClock.sync(store.state, !quitting && !suspended && desktop.getStatus().active); }
const phoneSync = new PhoneSyncController(store.directory, () => store.state, transform => serial(async () => {
  const next = transform(store.state);
  if (JSON.stringify(next) !== JSON.stringify(store.state)) { await store.save(next); broadcast(); }
}));
const receiverExecutable = app.isPackaged ? path.join(process.resourcesPath, 'native', 'CalendarBridge.Receiver.exe') : process.env.CALENDAR_PYTHON || 'python';
const receiverArgs = app.isPackaged ? [] : ['-u', path.resolve(process.env.CALENDAR_BRIDGE_ROOT || path.join(__dirname, '..', 'receiver'), 'server.py')];
if (process.env.WALLNOTE_DATA_DIR && process.env.WALLNOTE_WIFI_TEST_LOOPBACK === '1') receiverArgs.push('--host', '127.0.0.1', '--discovery-port', '0');
const wifiReceiver = new WifiReceiver(store.directory, receiverExecutable, receiverArgs, profile => phoneSync.connect(profile));
const plannerEditor = new EventEditorWindow(() => store.state, loadWindow, secureWindow, () => quitting, path.join(assetDir, 'icon.png'));
const community = new CommunityAssistant(path.join(store.directory, 'community'), (url, init) => net.fetch(url, init), {
  async seal(value) {
    if (process.platform !== 'win32' || !await safeStorage.isAsyncEncryptionAvailable()) throw new Error('系统加密存储不可用。');
    return safeStorage.encryptStringAsync(value);
  },
  async unseal(bytes) { return (await safeStorage.decryptStringAsync(bytes)).result; },
}, view => {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed() && (win === mainWindow || desktop.identify(win.webContents)?.kind === 'community')) win.webContents.send('community:changed', view);
});

function serial<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => undefined);
  return result;
}

const isolatedDrawer = !!process.env.WALLNOTE_DATA_DIR;
const drawerArtwork = new DrawerArtworkLoader(desktop.executable);
const drawerMenu = new DrawerMenu(desktop.executable, active => desktop.setMenuTracking(active),pid=>desktop.setMenuProcess(pid));
const drawerLease = new DrawerIconLease(desktop.executable, state => drawer.setIconState(state), isolatedDrawer);
const drawer: FileDrawer = new FileDrawer({
  scan: () => desktop.native<DrawerRoot[]>('drawer-files', ...(isolatedDrawer ? ['user','public'].map(n=>path.join(store.directory,'drawer-fixture',n)) : [])),
  shortcut: file => shell.readShortcutLink(file),
  launch: file => shell.openPath(file), reveal: file => shell.showItemInFolder(file),
  icon: source => drawerArtwork.load(source), clearIcons: () => drawerArtwork.clear(),
  lease: handle => drawerLease.set(handle),
}, view => {
  for(const win of BrowserWindow.getAllWindows()) if(!win.isDestroyed() && (win===mainWindow || desktop.identify(win.webContents)?.kind==='drawer')) win.webContents.send('drawer:changed',view);
});
desktop.onDrawerSurface = handle => {
  if(!handle || quitting)drawerMenu.release();
  drawer.surface(quitting ? null : handle, store.state.settings.hideIconsWithDrawer===true);
};

function wallpaperPath(wallpaper: Wallpaper): string {
  return builtInWallpapers.some(w => w.id === wallpaper.id)
    ? path.join(assetDir, 'wallpapers', wallpaper.file)
    : path.join(imageDir, wallpaper.file);
}

function trusted(event: IpcMainInvokeEvent, mainOnly = false): void {
  const known = mainWindow?.webContents === event.sender || (!mainOnly && desktop.identify(event.sender));
  if (!known || event.senderFrame !== event.sender.mainFrame) throw new Error('无权执行此操作');
}

function secureWindow(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
}

async function loadWindow(win: BrowserWindow, query: Record<string, string> = {}): Promise<void> {
  if (devURL) {
    const url = new URL(devURL);
    Object.entries(query).forEach(([key, value]) => url.searchParams.set(key, value));
    await win.loadURL(url.toString());
  } else await win.loadFile(path.join(rendererDir, 'index.html'), { query });
}

function createMainWindow(show = false): void {
  mainWindow = new BrowserWindow({
    width: 1380, height: 920, minWidth: 1000, minHeight: 720, frame: false,
    backgroundColor: '#f6f7f9', title: 'WallNote', icon: path.join(assetDir, 'icon.png'),
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  secureWindow(mainWindow);
  const window = mainWindow;
  window.on('blur', () => { capturingShortcut = false; });
  window.webContents.on('did-start-loading', () => { capturingShortcut = false; });
  window.on('show', () => { if (!window.isDestroyed()) window.webContents.send('state:changed', store.state); });
  const motion = managerMotion = new ManagerMotion(window, show, () => {
    if (managerIdleTimer) clearTimeout(managerIdleTimer);
    if (quitting) return;
    managerIdleTimer = setTimeout(() => {
      // Keep open forms and unfinished task input; release only an idle management page.
      if (window.isDestroyed() || window.isVisible()) return;
      void window.webContents.executeJavaScript(`Boolean(document.querySelector('[role="dialog"], .task-edit-form') || [...document.querySelectorAll('.task-input input')].some(input => input.value.trim()) || [...document.querySelectorAll('.save-status')].some(item => /保存失败|正在编辑|保存中/.test(item.textContent)))`).then(hasDraft => {
        if (!hasDraft && mainWindow === window && !window.isDestroyed() && !window.isVisible()) window.destroy();
      }).catch(() => undefined);
    }, 30000);
  });
  window.on('close', event => {
    if (flushed) return;
    event.preventDefault(); if (!quitting) void motion.hide();
  });
  window.on('closed', () => { if (mainWindow === window) { mainWindow = null; managerMotion = null; } });
  managerLoaded = loadWindow(window);
}

function showManager() {
  if (managerIdleTimer) clearTimeout(managerIdleTimer);
  if (!mainWindow || mainWindow.isDestroyed()) { createMainWindow(true); return; }
  managerMotion?.show();
}

let lastNewNote = -Infinity;
const shortcuts = new GlobalShortcuts(globalShortcut, (id, key) => {
  if (quitting) return;
  // Windows intercepts our registered keys before the recording button gets keydown.
  if (capturingShortcut && mainWindow?.isFocused()) {
    mainWindow.webContents.send('shortcuts:captured', key);
    return;
  }
  if (id === 'manager') { showManager(); return; }
  if (id === 'newNote') {
    const now = performance.now(), repeated = now - lastNewNote < 1050;
    lastNewNote = now;
    if (repeated) return; // Holding a global key must not fill the profile with blank notes.
  }
  void serial(async () => {
    if (quitting) return;
    const next = quickNote(store.state, id);
    const changed = next !== store.state;
    if (changed) await store.save(next);
    await desktop.sync();
    if (changed) broadcast();
    if (!quitting) await desktop.focusNote(activeDesktopNote(next)!.id);
  }).catch(error => dialog.showErrorBox('无法打开置顶便签', error instanceof Error ? error.message : String(error)));
});

let trayKey='';
let trayDisplays:LayoutDisplay[]=[], trayGroup:number|null=null, trayScreenSettings:AppState['settings']|undefined;
function refreshDisplays() {
  trayDisplays=layoutDisplays();trayScreenSettings=undefined;trayKey='';
  if(mainWindow && !mainWindow.isDestroyed())mainWindow.webContents.send('layout:displays-changed',trayDisplays);
  updateTray();
}
desktop.onDisplaysChanged=refreshDisplays;

async function switchModuleDisplay(displayId:unknown) {
  if(typeof displayId!=='number'||!Number.isSafeInteger(displayId))throw new Error('屏幕编号无效。');
  await serial(async()=>{
    if(quitting)throw new Error('WallNote 正在退出。');
    const before=store.state;
    try {await desktop.switchDisplay(displayId,settings=>store.save({...store.state,settings}));}
    finally {if(store.state!==before)broadcast();}
    const error=desktop.getStatus().error;
    if(error && store.state.settings.desktopEnabled!==false)throw new Error(error);
    if(!layoutDisplays().some(d=>d.id===displayId))throw new Error('屏幕已断开，组件暂时显示在主屏。');
  });
}
function applyTrayModuleAction(action: Action): void {
  void persistDesktopAction(action).catch(error => {
    // Electron toggles the checkbox before calling click. Restore it if saving fails.
    trayKey = '';
    updateTray();
    reportBackgroundError(error);
  });
}
function updateTray() {
  if (!tray || tray.isDestroyed()) return;
  const status = desktop.getStatus();
  const settings = store.state.settings;
  const moduleStates = assignedModules(settings).map(id => ({
    id, visible: settings[modules[id].flag] !== false, topmost: settings.topmostWidgets?.includes(id) ?? false,
  }));
  if(settings!==trayScreenSettings){trayScreenSettings=settings;trayGroup=groupDisplayId(settings,trayDisplays);}
  const key = JSON.stringify([status.enabled, status.active, trayGroup, moduleStates]);
  if(key===trayKey)return;
  trayKey=key;
  tray.setToolTip(status.active ? 'WallNote · 桌面壁纸正在运行' : 'WallNote · 桌面管理');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '管理面板', click: showManager },
    ...(trayDisplays.length>1?[{label:'切换组件屏幕',submenu:[
      ...(trayGroup===null?[{type:'radio' as const,label:'分布在多个屏幕',checked:true,enabled:false}]:[]),
      ...trayDisplays.map((d,i)=>({type:'radio' as const,label:displayName(d,i).replace(/&/g,'&&'),checked:trayGroup===d.id,click:()=>{
        void switchModuleDisplay(d.id).catch(e=>{refreshDisplays();dialog.showErrorBox('切换屏幕失败',e instanceof Error?e.message:'请重新选择屏幕。');});
      }})),
    ]}]:[]),
    { label: '新建桌面便签', click: () => { void serial(async () => {
      const note = { ...createNote(), pinned: true, title: '新建便签' };
      await store.save(reduceState({ ...store.state, settings: { ...store.state.settings, desktopEnabled: true, showDesktopNotes: true } }, { type: 'note:add', note }));
      await desktop.sync(); broadcast();
    }).catch(reportBackgroundError); } },
    { label: '显示', enabled: moduleStates.length > 0, submenu: moduleStates.map(({ id, visible }) => ({
      label: modules[id].name, type: 'checkbox' as const, checked: visible,
      click: ({ checked }: Electron.MenuItem) => applyTrayModuleAction({ type: 'settings:update', changes: { [modules[id].flag]: checked } }),
    })) },
    { label: '置顶', enabled: moduleStates.length > 0, submenu: moduleStates.map(({ id, topmost }) => ({
      label: modules[id].name, type: 'checkbox' as const, checked: topmost,
      click: ({ checked }: Electron.MenuItem) => applyTrayModuleAction({ type: 'widget:topmost', key: id, enabled: checked }),
    })) },
    { type: 'separator' },
    { label: status.enabled ? '暂停桌面壁纸' : '启用桌面壁纸', click: () => { void controlDesktop(status.enabled ? 'disable' : 'enable').catch(reportBackgroundError); } },
    { label: '退出 WallNote', click: () => app.quit() },
  ]));
}

async function controlDesktop(command: DesktopCommand) {
  if (command === 'quit') { setImmediate(() => app.quit()); return desktop.getStatus(); }
  if (command === 'showManager') { showManager(); return desktop.getStatus(); }
  if (command === 'showPhoneSync' || command === 'showCommunity') {
    showManager();
    const window = mainWindow;
    await managerLoaded;
    if (window && !window.isDestroyed()) await window.webContents.executeJavaScript(command === 'showPhoneSync' ? "location.hash = 'phone-sync'; void 0" : "location.hash = 'community'; void 0");
    return desktop.getStatus();
  }
  if (command === 'showDesktop') { if (!managerMotion || await managerMotion.hide()) await desktop.native('show-desktop'); return desktop.getStatus(); }
  return serial(async () => {
    if (command === 'resetLayout') {
      await store.save({ ...store.state, notes: store.state.notes.map(note => { const copy = { ...note }; delete copy.position; return copy; }), settings: { ...store.state.settings, layoutVersion: 4, dockFrames: undefined, floatingFrames: undefined, ...Object.fromEntries(modulePositions.map(k=>[k,undefined])) } });
    } else await store.save(reduceState(store.state, { type: 'settings:update', changes: { desktopEnabled: command === 'enable' } }));
    await desktop.sync(command === 'resetLayout'); broadcast();
    return desktop.getStatus();
  });
}

function reportBackgroundError(error: unknown): void {
  console.error(error);
  dialog.showErrorBox('WallNote 保存失败', error instanceof Error ? error.message : '无法保存数据，请检查磁盘空间和目录权限。');
}

const lastInputs=new WeakMap<WebContents,unknown[]>();
function broadcast(forceDay=false): void {
  syncSlideshow();
  for (const win of BrowserWindow.getAllWindows()) {
    if(win.isDestroyed() || isNoteImageViewer(win) || (win===mainWindow && !win.isVisible()))continue;
    const contents=win.webContents,view=desktop.identify(contents)?.kind;
    if(view){
      const next=viewInputs(store.state,view),previous=lastInputs.get(contents);
      if(!(forceDay && (view==='schedule'||view==='calendar')) && previous && next.every((v,i)=>v===previous[i]))continue;
      lastInputs.set(contents,next);
    }
    contents.send('state:changed',rendererState(contents));
  }
  updateTray();
}

function rendererState(contents: WebContents): AppState {
  if (mainWindow?.webContents === contents) return store.state;
  if (plannerEditor.owns(contents)) return { ...stateForView(store.state, 'wallpaper'), phoneSync: plannerEditor.phone(store.state.phoneSync) };
  const entry = desktop.identify(contents);
  return stateForView(store.state, entry?.kind ?? 'wallpaper', entry?.kind === 'note' ? entry.key.slice(5) : undefined);
}

function validateAction(value: unknown): asserts value is Action {
  if (!value || typeof value !== 'object' || !('type' in value) || typeof value.type !== 'string') throw new Error('无效的操作');
  const action = value as Record<string, unknown>;
  const allowed: Record<string, string[]> = {
    'note:add': ['type', 'note'], 'note:update': ['type', 'id', 'changes'], 'note:delete': ['type', 'id'], 'note:selectDesktop': ['type', 'id'],
    'task:add': ['type', 'task'], 'task:toggle': ['type', 'id'], 'task:priority': ['type', 'id'], 'task:update': ['type', 'id', 'text'], 'task:delete': ['type', 'id'], 'task:clearCompleted': ['type'],
    'task:edit': ['type', 'id', 'changes'], 'task:subtaskToggle': ['type', 'id', 'subtaskId'],
    'event:add': ['type', 'event'], 'event:update': ['type', 'id', 'changes'], 'event:delete': ['type', 'id'], 'calendar:select': ['type', 'date'],
    'widget:topmost': ['type', 'key', 'enabled'],
    'drawer:create': ['type','id','name'], 'drawer:rename': ['type','id','name'], 'drawer:remove': ['type','id'], 'drawer:move': ['type','id','folderId'],
    'layout:apply': ['type', 'ids', 'frames'],
    'playlist:create': ['type','id','name'], 'playlist:update': ['type','id','changes'], 'playlist:delete': ['type','id'],
    'playlist:play': ['type','id'], 'playlist:step': ['type','id','direction'], 'playlist:pause': ['type'],
    'wallpaper:favorite': ['type', 'id'], 'wallpaper:select': ['type', 'id'], 'wallpaper:delete': ['type', 'id'], 'settings:update': ['type', 'changes'],
    'wallpaper:deleteMany': ['type','ids'], 'wallpaper:restoreBuiltIns': ['type'],
  };
  const keys = allowed[value.type];
  if (value.type === 'layout:apply' && (!validModuleList(action.ids) || !validFrames(action.frames))) throw new Error('无效的模块布局。');
  const optional = value.type === 'event:update' ? ['expectedRevision'] : value.type==='layout:apply'?['snap']:[];
  if (!keys || Object.keys(action).some(k => !keys.includes(k) && !optional.includes(k)) || keys.some(k => !(k in action))) throw new Error('无效的操作参数');
  if (action.expectedRevision !== undefined && (typeof action.expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(action.expectedRevision))) throw new Error('无效的日程版本。');
  if ('id' in action && (typeof action.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(action.id))) throw new Error('无效的项目编号');
  if (value.type === 'note:update' || value.type === 'settings:update' || value.type === 'event:update' || value.type === 'task:edit') {
    const fields = value.type === 'task:edit' ? ['text', 'dueDate', 'description', 'subtasks'] : value.type === 'note:update' ? ['title', 'content', 'color', 'backgroundColor', 'fontSize', 'images', 'pinned', 'position', 'tags', 'archived'] : value.type === 'event:update' ? ['title', 'date', 'start', 'end', 'description', 'color'] : ['alwaysOnTop', 'launchAtLogin', 'desktopEnabled', ...moduleFlags, 'moduleSlots', 'glassEnabled', 'drawerMenuMode', ...modulePositions];
    if (!action.changes || typeof action.changes !== 'object' || Array.isArray(action.changes) || Object.keys(action.changes).some(k => !fields.includes(k))) throw new Error('无效的修改参数');
  }
  if (value.type === 'task:update' && typeof action.text !== 'string') throw new Error('无效的任务内容');
  if (value.type === 'task:subtaskToggle' && (typeof action.subtaskId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(action.subtaskId))) throw new Error('无效的子任务编号');
  if (value.type.startsWith('wallpaper:') && 'id' in action && !allWallpapers(store.state).some(w => w.id === action.id)) throw new Error('找不到这张壁纸');
}

function installIPC(): void {
  ipcMain.handle('shortcuts:get', event => { trusted(event, true); return shortcuts.status(); });
  ipcMain.handle('shortcuts:set', (event, id, key) => {
    trusted(event, true);
    return serial(async () => {
      if (quitting) throw new Error('WallNote 正在退出。');
      const status = await shortcuts.set(id, key, bindings => store.save(reduceState(store.state, { type: 'settings:update', changes: { shortcuts: bindings } })));
      broadcast();
      return status;
    });
  });
  ipcMain.on('shortcuts:capture', (event, enabled) => {
    if (event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame) capturingShortcut = enabled === true;
  });
  ipcMain.handle('note:view-image', (event, image) => {
    trusted(event);
    const source = desktop.identify(event.sender), win = BrowserWindow.fromWebContents(event.sender);
    if (quitting || !win || (win !== mainWindow && source?.kind !== 'note')) throw new Error('请从便签中查看图片。');
    if (!image || typeof image.name !== 'string' || image.name.length > maxNoteImageNameLength || !validImageData(image.dataUrl)) throw new Error('图片格式无效。');
    return openImageWindow({name:image.name,dataUrl:image.dataUrl}, source?.bounds ?? win.getBounds(), path.join(assetDir,'icon.png'), secureWindow, loadWindow);
  });
  ipcMain.handle('note:viewer-image', viewerImage);
  ipcMain.handle('note:open-link', (event, raw: unknown) => {
    trusted(event);
    if (event.sender !== mainWindow?.webContents && desktop.identify(event.sender)?.kind !== 'note') throw new Error('请从便签中打开网址。');
    const url = noteWebUrl(raw); if (!url) throw new Error('网址无效。');
    return shell.openExternal(url);
  });
  ipcMain.handle('note:copy-image', (event, dataUrl: unknown) => {
    trusted(event);
    if (event.sender !== mainWindow?.webContents && desktop.identify(event.sender)?.kind !== 'note') throw new Error('请从便签中复制图片。');
    if (!validImageData(dataUrl)) throw new Error('图片格式无效。');
    const image = nativeImage.createFromDataURL(dataUrl);
    if (image.isEmpty()) throw new Error('图片无法读取。');
    return clipboard.write([new ClipboardItem({ 'image/png': new Blob([Uint8Array.from(image.toPNG())], { type: 'image/png' }) })]);
  });
  const fromDrawer=(e:IpcMainInvokeEvent)=>{trusted(e);if(e.sender!==mainWindow?.webContents&&desktop.identify(e.sender)?.kind!=='drawer')throw new Error('请在文件抽屉中操作。');};
  ipcMain.handle('drawer:get',e=>{fromDrawer(e);return drawer.status();});
  ipcMain.handle('drawer:refresh',e=>{fromDrawer(e);return drawer.refresh(true);});
  ipcMain.handle('drawer:icon',(e,id)=>{fromDrawer(e);return drawer.icon(id);});
  ipcMain.handle('drawer:open',(e,id,reveal)=>{fromDrawer(e);return drawer.open(id,reveal===true);});
  const validTicket=(v:unknown)=>typeof v==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
  const menuRequests=new WeakMap<WebContents,string|symbol>();
  ipcMain.handle('drawer:menu-prepare',(e,id,ticket)=>{
    fromDrawer(e);const win=BrowserWindow.fromWebContents(e.sender);
    if(win && !quitting && desktop.drawerHandle() && validTicket(ticket))return drawerMenu.prepare(win,ticket,()=>drawer.menuItem(id));
  });
  ipcMain.handle('drawer:menu-discard',(e,ticket)=>{
    fromDrawer(e);const win=BrowserWindow.fromWebContents(e.sender);if(win && validTicket(ticket)){
      if(menuRequests.get(e.sender)===ticket)menuRequests.delete(e.sender);
      drawerMenu.discard(win,ticket);
    }
  });
  ipcMain.handle('drawer:menu',async(e,id,anchor,extended,ticket)=>{
    fromDrawer(e);
    if(quitting || !isDrawerPoint(anchor) || typeof extended!=='boolean' || (ticket!==undefined&&!validTicket(ticket)))throw new Error('无效的菜单位置。');
    const win=BrowserWindow.fromWebContents(e.sender);
    if(!win || win.isDestroyed())throw new Error('抽屉窗口已关闭。');
    const request=ticket??Symbol();menuRequests.set(e.sender,request);
    try {
      const item=await drawer.menuItem(id);
      if(!quitting && !win.isDestroyed() && menuRequests.get(e.sender)===request)await drawerMenu.show(win,desktop.surfaceFor(e.sender),item,anchor,extended,ticket);
    }finally{if(menuRequests.get(e.sender)===request)menuRequests.delete(e.sender);}
  });
  ipcMain.handle('drawer:icons',(e,hide)=>{
    fromDrawer(e);if(typeof hide!=='boolean')throw new Error('设置无效。');
    return serial(async()=>{
      if(quitting || hide && (!desktop.drawerHandle() || !drawer.canHide()))throw new Error('请先开启可用的桌面文件抽屉。');
      await store.save(reduceState(store.state,{type:'settings:update',changes:{hideIconsWithDrawer:hide}}));
      drawer.surface(desktop.drawerHandle(),hide);broadcast();
    });
  });
  const fromCommunity = (event: IpcMainInvokeEvent) => {
    trusted(event); if (event.sender !== mainWindow?.webContents && desktop.identify(event.sender)?.kind !== 'community') throw new Error('请从社区日报操作。');
  };
  ipcMain.handle('community:get', e => { fromCommunity(e); return community.status(); });
  ipcMain.handle('community:configure', (e, value) => { trusted(e, true); return community.configure(value); });
  ipcMain.handle('community:key', (e, value) => { trusted(e, true); return community.key(value); });
  ipcMain.handle('community:run', e => { fromCommunity(e); return community.run(); });
  ipcMain.handle('community:item', async (e, action, day, id) => {
    fromCommunity(e); const item = community.item(day, id), url = itemURL(item);
    if (action === 'open') return shell.openExternal(url);
    if (action !== 'task') throw new Error('无效的日报操作。');
    const taskId = `git-${createHash('sha256').update(itemId(item)).digest('hex').slice(0, 32)}`;
    await serial(async () => {
      const next = reduceState(store.state, { type: 'task:add', task: { id: taskId, text: `${item.title}\n${url}`, completed: false, priority: false, createdAt: new Date().toISOString() } });
      if (next !== store.state) { await store.save(next); broadcast(); }
    });
  });
  const fromEditor = (event: Electron.IpcMainEvent | IpcMainInvokeEvent) => plannerEditor.owns(event.sender) && event.senderFrame === event.sender.mainFrame;
  ipcMain.handle('event-editor:open', async (event, request) => {
    trusted(event);
    const source = desktop.identify(event.sender);
    if (!source || (source.kind !== 'calendar' && source.kind !== 'schedule') || quitting) throw new Error('请从桌面日历或时间安排打开日程。');
    if (source.topmost) return false; // A pinned widget already owns a normal keyboard-capable window.
    await plannerEditor.open(request, source.bounds); return true;
  });
  ipcMain.handle('event-editor:get', event => { if (!fromEditor(event)) throw new Error('无权读取此日程。'); return plannerEditor.data(); });
  ipcMain.on('event-editor:finish', event => { if (fromEditor(event)) plannerEditor.finish(); });
  ipcMain.handle('state:get', event => { trusted(event); return rendererState(event.sender); });
  ipcMain.handle('state:dispatch', (event, input: unknown) => {
    const editor = fromEditor(event);
    if (!editor) trusted(event);
    validateAction(input);
    if (editor && !plannerEditor.allows(input)) throw new Error('编辑窗口只能操作当前日程。');
    if (quitting) throw new Error('正在退出，请稍后重新打开。');
    const widget = desktop.identify(event.sender);
    if (input.type === 'layout:apply' || input.type.startsWith('playlist:') || input.type.startsWith('wallpaper:')) trusted(event, true);
    if(widget && !widgetAllows(widget.kind,widget.key,input))throw new Error('此操作不属于当前桌面模块。');
    if (input.type === 'event:update' && phoneSync.isPhoneEvent(input.id)) return phoneSync.updatePhone(input.id, input.changes, input.expectedRevision).then(() => rendererState(event.sender));
    if (input.type === 'event:delete' && (phoneSync.isPhoneEvent(input.id) || phoneSync.isLinked(input.id))) throw new Error('此日程来自手机或已关联手机，当前版本不支持删除手机日程。');
    return serial(async () => {
      // Resolve the current scanned ID just as for open/reveal; only the profile is edited.
      if (input.type === 'drawer:move') await drawer.menuItem(input.id);
      const before=store.state;
      let next = reduceState(before, input);
      if ((input.type === 'note:add' && input.note.pinned) || (input.type === 'note:update' && input.changes.pinned === true)) next = { ...next, settings: { ...next.settings, showDesktopNotes: true } };
      if (input.type === 'settings:update' && input.changes.launchAtLogin !== undefined) {
        if(!isValidState(next))throw new Error('无效的设置。');
        if (!supportsLaunchAtLogin) throw new Error('请在 Windows 安装版中设置登录时启动。');
        app.setLoginItemSettings({ openAtLogin: input.changes.launchAtLogin, name: 'WallNote', path: process.execPath });
      }
      const slotsChanged = input.type === 'settings:update' && input.changes.moduleSlots !== undefined;
      const rearrange = slotsChanged || input.type === 'layout:apply';
      if (slotsChanged && !validSlots(next.settings.moduleSlots)) throw new Error('模块布局无效。');
      await store.save(next);
      if (input.type === 'wallpaper:delete' || input.type === 'wallpaper:deleteMany') {
        // Only committed, app-owned imports are unlinked. Built-in assets stay in the bundle.
        const removed = new Set(input.type === 'wallpaper:delete' ? [input.id] : input.ids);
        const retained = new Set(next.wallpapers.map(w => w.file.toLowerCase()));
        for (const w of before.wallpapers.filter(w => removed.has(w.id))) {
          if (!retained.has(w.file.toLowerCase())) await fs.unlink(path.join(imageDir, w.file)).catch(() => undefined);
          await wallpaperCache.remove(w.id);
        }
      }
      if(next.settings!==before.settings || (next.notes!==before.notes && activeDesktopNote(next)?.id!==activeDesktopNote(before)?.id))await desktop.sync(false,rearrange);
      broadcast();
      return rendererState(event.sender);
    });
  });
  ipcMain.handle('wallpaper:import', async event => {
    trusted(event, true);
    const result = await dialog.showOpenDialog(mainWindow!, { title: '选择喜欢的壁纸', filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }], properties: ['openFile', 'multiSelections'] });
    if (result.canceled) return { state: store.state, count: 0 };
    if (result.filePaths.length > 30) throw new Error('一次最多导入 30 张图片。');
    return serial(async () => {
      if (store.state.wallpapers.length + result.filePaths.length > 500) throw new Error('最多可保存 500 张自选壁纸。');
      const imported: Wallpaper[] = [];
      const written: string[] = [];
      try {
        for (const file of result.filePaths) {
          if (!/\.(jpe?g|png|webp|bmp)$/i.test(file) || (await fs.stat(file)).size > 40 * 1024 * 1024) throw new Error('请选择 40 MB 以内的 JPG、PNG、WebP 或 BMP 图片。');
          let image = nativeImage.createFromPath(file);
          if (image.isEmpty()) throw new Error(`无法读取图片：${path.basename(file)}`);
          const size = image.getSize();
          if (size.width * size.height > 80_000_000) throw new Error('图片尺寸过大，请选择小于 8000 万像素的图片。');
          if (size.width > 3840 || size.height > 3840) image = image.resize(size.width >= size.height ? { width: 3840, quality: 'best' } : { height: 3840, quality: 'best' });
          const id = randomUUID();
          const filename = `${id}.jpg`;
          await fs.writeFile(path.join(imageDir, filename), image.toJPEG(92));
          written.push(path.join(imageDir, filename));
          imported.push({ id, name: path.parse(file).name.slice(0, 120), description: '来自你的本地收藏', category: 'imported', file: filename, colors: [] });
        }
        await store.save({ ...store.state, wallpapers: [...store.state.wallpapers, ...imported] });
      } catch (error) {
        await Promise.all(written.map(file => fs.unlink(file).catch(() => undefined)));
        throw error;
      }
      broadcast(); return { state: store.state, count: imported.length };
    });
  });
  ipcMain.handle('wallpaper:apply', (event, id: string) => {
    trusted(event, true);
    return serial(async () => {
      if (process.platform !== 'win32') throw new Error('系统壁纸切换目前支持 Windows。');
      const wallpaper = allWallpapers(store.state).find(w => w.id === id);
      if (!wallpaper) throw new Error('找不到这张壁纸');
      await store.save({ ...store.state, slideshow: store.state.slideshow && { ...store.state.slideshow, activeId: null, playing: false }, selectedWallpaperId: id, appliedWallpaperId: id, settings: { ...store.state.settings, desktopEnabled: true } });
      await desktop.sync(); broadcast();
      if (!desktop.getStatus().active) throw new Error(desktop.getStatus().error || '无法开启桌面壁纸');
      return store.state;
    });
  });
  ipcMain.handle('app:info', event => { trusted(event); return { version: app.getVersion(), platform: process.platform, dataPath: store.directory, desktop: true, supportsLaunchAtLogin }; });
  ipcMain.handle('phone:control', async (event, command: string, calendarId?: string) => {
    trusted(event, true);
    if (command === 'connect') {
      const selected = await dialog.showOpenDialog(mainWindow!, { title: '选择 CalendarBridge 的电脑连接配置', filters: [{ name: '电脑连接配置', extensions: ['json'] }], properties: ['openFile'] });
      if (selected.canceled) return phoneSync.getStatus();
      if ((await fs.stat(selected.filePaths[0])).size > 32768) throw new Error('连接配置文件过大。');
      const profile = parsePhoneProfile(await fs.readFile(selected.filePaths[0], 'utf8'));
      const result = await phoneSync.connect(profile);
      if (!wifiReceiver.owns(profile)) await wifiReceiver.stop(true);
      return result;
    }
    if (command === 'refresh') return phoneSync.refresh();
    if (command === 'disconnect') { const result = await phoneSync.disconnect(); await wifiReceiver.stop(true); return result; }
    if (command === 'calendar' && typeof calendarId === 'string') return phoneSync.chooseCalendar(calendarId);
    throw new Error('未知手机同步操作。');
  });
  ipcMain.handle('wifi:control', async (event, command: string, id?: string) => {
    trusted(event, true);
    if (!['status', 'pair', 'approve', 'reject'].includes(command)) throw new Error('未知 Wi-Fi 配对操作。');
    return wifiReceiver.control(command as 'status' | 'pair' | 'approve' | 'reject', id);
  });
  ipcMain.handle('phone:send', (event, id: string, expectedRevision?: string) => {
    const editor = fromEditor(event);
    if (editor) { if (!plannerEditor.canSend(id)) throw new Error('编辑窗口只能发送当前本地日程。'); }
    else trusted(event);
    const widget = desktop.identify(event.sender);
    if (widget && widget.kind !== 'calendar' && widget.kind !== 'schedule') throw new Error('请通过日历或时间安排发送日程。');
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(id) || expectedRevision !== undefined && !/^[a-f0-9]{64}$/.test(expectedRevision)) throw new Error('日程参数无效。');
    return phoneSync.sendLocal(id, expectedRevision).then(view => editor ? plannerEditor.phone(view) : view);
  });
  ipcMain.handle('desktop:status', event => { trusted(event); return desktop.getStatus(); });
  ipcMain.handle('desktop:surface', event => { trusted(event); return desktop.surfaceFor(event.sender); });
  ipcMain.handle('layout:displays', event => { trusted(event,true); return layoutDisplays(); });
  ipcMain.handle('layout:switch-display',(event,id)=>{trusted(event,true);return switchModuleDisplay(id);});
  ipcMain.on('desktop:manipulate', (event, mode, anchor, bypass) => {
    const entry = desktop.identify(event.sender);
    if (!entry || entry.kind === 'wallpaper' || event.senderFrame !== event.sender.mainFrame || !dragModes.includes(mode) || !Number.isFinite(anchor?.x) || !Number.isFinite(anchor?.y) || typeof bypass!=='boolean' || quitting) return;
    desktop.manipulate(event.sender, mode, anchor, bypass);
  });
  ipcMain.on('desktop:manipulate-stop', (event,cancel) => { if (event.senderFrame === event.sender.mainFrame) desktop.finishManipulation(event.sender,cancel===true); });
  ipcMain.handle('desktop:control', (event, command: DesktopCommand) => {
    trusted(event);
    if (!['enable', 'disable', 'showManager', 'showPhoneSync', 'showCommunity', 'showDesktop', 'resetLayout', 'quit'].includes(command)) throw new Error('未知桌面操作');
    if (mainWindow?.webContents !== event.sender && command !== 'showManager' && !(command === 'showCommunity' && desktop.identify(event.sender)?.kind === 'community') && !(command === 'showPhoneSync' && desktop.identify(event.sender)?.kind === 'calendar')) throw new Error('请通过管理面板执行此操作。');
    return controlDesktop(command);
  });
  ipcMain.handle('app:dataFolder', async event => { trusted(event, true); const error = await shell.openPath(store.directory); if (error) throw new Error(error); });
  ipcMain.handle('backup:export', async event => {
    trusted(event, true);
    const result = await dialog.showSaveDialog(mainWindow!, { title: '导出数据备份', defaultPath: `WallNote-backup-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'JSON 备份', extensions: ['json'] }] });
    if (result.canceled || !result.filePath) return false;
    await serial(async () => {
      // Wallpaper files are excluded; note images travel with the portable snapshot.
      const snapshot: AppState = { ...store.state, hiddenBuiltinWallpaperIds: undefined, drawerFolders: undefined, slideshow: undefined, wallpapers: [], favorites: store.state.favorites.filter(id => builtInWallpapers.some(w => w.id === id)), selectedWallpaperId: 'mist', appliedWallpaperId: null };
      await fs.writeFile(result.filePath!, JSON.stringify(snapshot, null, 2), 'utf8');
    });
    return true;
  });
  ipcMain.handle('backup:restore', async event => {
    trusted(event, true);
    const result = await dialog.showOpenDialog(mainWindow!, { title: '恢复便签与待办备份', filters: [{ name: 'JSON 备份', extensions: ['json'] }], properties: ['openFile'] });
    if (result.canceled) return null;
    const file = result.filePaths[0];
    const parsed: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!isValidState(parsed)) throw new Error('这不是有效的 WallNote 备份文件。');
    const confirmation = await dialog.showMessageBox(mainWindow!, { type: 'question', buttons: ['取消', '恢复备份'], defaultId: 0, cancelId: 0, title: '恢复备份', message: '将恢复便签、待办和备份中包含的日程，继续吗？', detail: '恢复前会自动备份现有数据。旧版备份不包含日程时，当前日程会保留。' });
    if (confirmation.response !== 1) return null;
    return serial(async () => {
      await fs.copyFile(store.file, path.join(store.directory, `before-restore-${Date.now()}.json`));
      await store.save({ ...store.state, notes: parsed.notes.map(n => ({ ...n, pinned: false })), tasks: parsed.tasks, events: parsed.events ?? store.state.events ?? [], calendarDate: parsed.calendarDate ?? store.state.calendarDate });
      await desktop.sync(); broadcast(); return store.state;
    });
  });
  ipcMain.on('window:action', (event, action: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win !== mainWindow) return;
    if (action === 'minimize') win?.minimize();
    if (action === 'maximize') { if (win?.isMaximized()) win.unmaximize(); else win?.maximize(); }
    if (action === 'close') win?.close();
  });
}

if (hasLock) {
  app.on('second-instance', showManager);
  app.whenReady().then(async () => {
    await fs.mkdir(imageDir, { recursive: true });
    const recovery = await store.load();
    const updatedLayout = upgradeDesktopLayout(store.state);
    if (updatedLayout !== store.state) {
      await fs.copyFile(store.file, path.join(store.directory, `before-layout-v4-${Date.now()}.json`));
      await store.save(updatedLayout);
    }
    await store.save(reduceState(store.state, { type: 'calendar:select', date: dateKey() }));
    if (store.state.settings.desktopEnabled !== false && !store.state.appliedWallpaperId) await store.save({ ...store.state, appliedWallpaperId: store.state.selectedWallpaperId });
    protocol.handle('wallnote', async request => {
      const url = new URL(request.url);
      const wallpaper = allWallpapers(store.state).find(w => w.id === url.pathname.slice(1));
      if (!['image', 'blur'].includes(url.hostname) || !wallpaper || request.method !== 'GET') return new Response('Not found', { status: 404 });
      try {
        const file=url.hostname!=='blur'?wallpaperPath(wallpaper):wallpaper.category==='imported'?await wallpaperCache.blur(wallpaper):path.join(assetDir,'wallpapers',`${wallpaper.id}-blur.jpg`);
        return await net.fetch(pathToFileURL(file).toString());
      }
      catch { return new Response('Image unavailable', { status: 404 }); }
    });
    await phoneSync.start();
    await community.start();
    if (process.platform==='win32' && !isolatedDrawer) await desktop.native('drawer-recover').catch(()=>undefined);
    installIPC();
    shortcuts.start(store.state.settings.shortcuts);
    if (!process.env.WALLNOTE_DATA_DIR || process.env.WALLNOTE_ENABLE_WIFI_RECEIVER === '1') void wifiReceiver.autoStart(phoneSync.getStatus().configured);
    let renderedDay = dateKey();
    rendererDayTimer = setInterval(() => { const day = dateKey(); if (day !== renderedDay) { renderedDay = day; broadcast(true); } }, 30000);
    rendererDayTimer.unref();
    const showOnStart = process.argv.includes('--manage') || process.env.WALLNOTE_SHOW_MANAGER === '1';
    if (showOnStart || process.env.WALLNOTE_CREATE_MANAGER === '1') createMainWindow(showOnStart);
    tray = new Tray(nativeImage.createFromPath(path.join(assetDir, 'icon.png')).resize({ width: 20, height: 20 }));
    tray.on('double-click', showManager);
    refreshDisplays();
    desktop.start();
    powerMonitor.on('suspend', () => { suspended = true; slideshowClock.stop(); });
    powerMonitor.on('resume', () => { suspended = false; syncSlideshow(); });
    await desktop.sync();
    if (!desktop.getStatus().active) showManager();
    if (recovery) dialog.showErrorBox('数据已恢复', `原有数据无法读取，已保留原文件：\n${recovery}\n\nWallNote 已恢复到初始状态。`);
  }).catch(error => { dialog.showErrorBox('WallNote 无法启动', String(error)); app.quit(); });
  app.on('before-quit', event => {
    if (flushed) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    slideshowClock.stop();
    drawerMenu.stop();
    globalShortcut.unregisterAll();
    if (managerIdleTimer) clearTimeout(managerIdleTimer);
    if (rendererDayTimer) clearInterval(rendererDayTimer);
    void (async () => {
      try {
        drawer.surface(null,false);await drawerLease.stop();
        await community.stop();
        await wifiReceiver.stop();
        await phoneSync.stop();
        const positions = await desktop.positions();
        await serial(async () => {
          let next = store.state;
          for (const action of positions) next = reduceState(next, action);
          await store.save(next);
        });
      } finally { await desktop.stop(); tray?.destroy(); }
    })().catch(reportBackgroundError).finally(() => { flushed = true; app.quit(); });
  });
  app.on('window-all-closed', () => { if (quitting) app.quit(); });
}
