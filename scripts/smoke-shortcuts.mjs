// Windows only. Send only function-key chords verified as owned by this isolated instance.
import { _electron as electron, expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { configureEnvironment } from './environment.mjs';

configureEnvironment();
await mkdir('test-results', { recursive: true });
const profile = await mkdtemp(path.resolve('test-results', 'shortcuts-'));
const env = { ...process.env, WALLNOTE_DATA_DIR: profile, WALLNOTE_SHOW_MANAGER: '1' };
delete env.VITE_DEV_SERVER_URL;
const packaged = process.argv.includes('--packaged');
const native = path.resolve(packaged ? 'release/win-unpacked/resources/native/WallNote.DesktopHost.exe' : 'dist-native/WallNote.DesktopHost.exe');
const execute = promisify(execFile);
let app, manager;
const errors = [];
const state = () => manager.evaluate(() => window.wallnote.getState());
const recorder = label => manager.getByRole('button', { name: `设置${label}快捷键`, exact: true });
const chord = n => `Ctrl+Alt+Shift+F${n}`;
const registered = n => app.evaluate(({ globalShortcut }, key) => globalShortcut.isRegistered(key), chord(n));

async function launch() {
  app = await electron.launch({ env, ...(packaged ? { executablePath: path.resolve('release/win-unpacked/WallNote.exe'), args: [] } : { args: ['.'] }), timeout: 60000 });
  app.on('window', page => page.on('pageerror', error => errors.push(error.message)));
  await app.firstWindow();
  await expect.poll(() => {
    manager = app.windows().find(p => p.url().startsWith('file:') && !new URL(p.url()).search);
    return !!manager;
  }).toBe(true);
  await expect.poll(() => manager.evaluate(() => window.wallnote.getDesktopStatus()), { timeout: 30000 }).toMatchObject({ active: true, error: null });
  await manager.getByRole('button', { name: '偏好设置', exact: true }).click();
  await expect(recorder('打开并置顶便签')).toBeEnabled();
}

async function send(n) {
  expect(await registered(n)).toBe(true);
  await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(New-Object -ComObject WScript.Shell).SendKeys('^%+{F${n}}')`], { windowsHide: true });
}

async function activateManager() {
  const [hwnd, pid] = await app.evaluate(({ BrowserWindow }, url) => {
    const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === url);
    win.focus();
    return [win.getNativeWindowHandle().readBigUInt64LE().toString(), String(process.pid)];
  }, manager.url());
  await execute(native, ['focus', hwnd, pid], { windowsHide: true });
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.webContents.getURL())).toBe(manager.url());
}

async function focusedNote(id) {
  let note;
  await expect.poll(() => {
    note = app.windows().find(p => new URL(p.url()).searchParams.get('note') === id);
    return !!note;
  }, { timeout: 15000 }).toBe(true);
  await expect(note.getByRole('textbox', { name: '便签内容' })).toBeFocused();
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.webContents.getURL())).toBe(note.url());
  const handle = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow().getNativeWindowHandle().readBigUInt64LE().toString());
  const { stdout } = await execute(native, ['inspect', handle], { windowsHide: true });
  expect(JSON.parse(stdout.replace(/^\uFEFF/, '')).window).toMatchObject({ child: false, visible: true, topmost: true });
  return note;
}

try {
  await launch();
  const initial = await manager.evaluate(() => window.wallnote.getShortcuts());
  console.log('Default keys unavailable in this session:', initial.unavailable);
  await activateManager();
  await manager.screenshot({ path: 'test-results/shortcut-settings.png', animations: 'disabled' });
  const open = recorder('打开并置顶便签');
  await open.click(); await open.press('Escape');
  await expect(open).toHaveAttribute('aria-pressed', 'false');
  for (const [label, n] of [['打开并置顶便签', 7], ['新建置顶便签', 8], ['打开管理面板', 9]]) {
    const button = recorder(label);
    await button.click(); await button.press(`Control+Alt+Shift+F${n}`);
    await expect.poll(() => registered(n)).toBe(true);
    await expect(button).toBeEnabled();
  }
  await manager.getByRole('button', { name: '清除打开并置顶便签快捷键' }).click();
  await expect(open).toHaveText('未设置');
  expect(await registered(7)).toBe(false);
  if (!initial.unavailable.includes('openNote')) {
    await manager.getByRole('button', { name: '恢复打开并置顶便签默认快捷键' }).click();
    await expect(open).toHaveText('CtrlAltB');
  }
  await open.click(); await open.press('Control+Alt+Shift+F7');
  await expect(open).toHaveText('CtrlAltShiftF7');
  // A chord already registered to WallNote must be captured, not executed.
  await activateManager();
  await open.click(); await expect(open).toHaveAttribute('aria-pressed', 'true');
  await send(8);
  await expect(manager.locator('.shortcut-settings [role=alert]')).toContainText('新建置顶便签');
  expect((await state()).notes).toHaveLength(3);
  await manager.evaluate(async () => {
    await window.wallnote.dispatch({ type: 'layout:apply', ids: ['tasks'], frames: {} });
    await window.wallnote.desktopControl('disable');
    window.wallnote.windowAction('close');
  });
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(w => w.isVisible()))).toBe(false);
  await send(8);
  await expect.poll(async () => (await state()).notes.length).toBe(4);
  const id = (await state()).notes[0].id;
  const note = await focusedNote(id);
  await note.keyboard.insertText('快捷键输入测试');
  await expect.poll(async () => (await state()).notes[0].content).toBe('快捷键输入测试');
  await manager.evaluate(() => window.wallnote.dispatch({ type: 'widget:topmost', key: 'notes', enabled: false }));
  await send(7); await focusedNote(id);
  expect((await state()).notes).toHaveLength(4);
  await send(9);
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.webContents.getURL())).toBe(manager.url());
  await app.close(); await launch();
  expect(await registered(8)).toBe(true);
  await send(7); await focusedNote(id);
  expect((await state()).notes[0]).toMatchObject({ id, content: '快捷键输入测试' });
  expect(errors).toEqual([]);
  console.log('Shortcut smoke passed: recording, clearing, conflict handling, tray, custom layout, native topmost and focus, typing and restart.');
} finally { await app?.close(); }
