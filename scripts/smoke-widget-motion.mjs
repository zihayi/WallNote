// Isolated desktop profile. --physical also checks pinned windows with real OS
// drags; DesktopInput verifies ownership and restores the cursor after each one.
import { _electron as electron, expect } from '@playwright/test';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { configureEnvironment } from './environment.mjs';

configureEnvironment();
await mkdir('test-results', { recursive: true });
const profile = await mkdtemp(path.resolve('test-results', 'widget-motion-'));
const env = { ...process.env, WALLNOTE_DATA_DIR: profile, WALLNOTE_CREATE_MANAGER: '1', WALLNOTE_SHOW_MANAGER: '0' };
delete env.VITE_DEV_SERVER_URL; delete env.WALLNOTE_ENABLE_WIFI_RECEIVER;
const physical = process.argv.includes('--physical'), native = promisify(execFile);
const input = path.join(profile, 'DesktopInput.exe');
if (physical) await native(path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['/nologo', '/target:exe', '/platform:x64', '/reference:System.Windows.Forms.dll', '/reference:System.Web.Extensions.dll', `/out:${input}`, path.resolve('tests/DesktopInput.cs'), path.resolve('native/DesktopInputBridge.cs')], { windowsHide: true });
let app, widget, manager;
const surface = () => widget.evaluate(() => window.wallnote.getDesktopSurface());
const mockCursor = pt => app.evaluate(({ screen }, pt) => {
  globalThis.motionCursor ??= screen.getCursorScreenPoint;
  screen.getCursorScreenPoint = () => pt;
}, pt);
const root = () => widget.locator('.native-widget-root');
const preview = () => widget.locator('.widget-manipulation-preview');

async function start(locator, dx, dy) {
  const r = (await surface()).bounds, box = await locator.boundingBox();
  const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
  await mockCursor({ x: r.x + x, y: r.y + y });
  await widget.mouse.move(x, y); await widget.mouse.down();
  await mockCursor({ x: r.x + x + dx, y: r.y + y + dy });
  await expect(root()).toHaveClass(/is-manipulating/);
  await expect(widget.locator('.native-panel')).toHaveCSS('content-visibility', 'hidden');
  await expect(preview()).toHaveCSS('opacity', '1');
  await expect.poll(() => preview().locator('img').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  // Hiding the heavy subtree must not break pointer capture on its title/grip.
  await widget.mouse.move(x - 2, y - 2);
  await expect(root()).toHaveClass(/is-manipulating/);
  return r;
}
async function restored() {
  await expect.poll(async () => (await surface()).manipulation).toBeUndefined();
  await expect(root()).not.toHaveClass(/is-manipulating/);
  await expect(preview()).toHaveCSS('visibility', 'hidden');
  await expect(widget.locator('.native-panel')).toHaveCSS('content-visibility', 'visible');
}
async function physicalDrag(locator, dx, dy, mode) {
  const box = await locator.boundingBox(), r = (await surface()).bounds;
  const pt = await app.evaluate(({ screen }, { r, box }) => screen.dipToScreenPoint({ x: Math.round(r.x + box.x + box.width / 2), y: Math.round(r.y + box.y + box.height / 2) }), { r, box });
  const scale = await app.evaluate(({ screen }, r) => screen.getDisplayMatching(r).scaleFactor, r);
  const owner = await app.evaluate(() => process.pid);
  await app.evaluate(() => { globalThis.motionNativeEvents = []; });
  const drag = native(input, ['drag', pt.x, pt.y, Math.round(dx * scale), Math.round(dy * scale), owner].map(String), { windowsHide: true });
  try {
    await expect.poll(async () => (await surface()).manipulation, { intervals: [20], timeout: 3000 }).toBe(mode);
    await expect(root()).toHaveClass(/is-manipulating/);
    await expect(widget.locator('.native-panel')).toHaveCSS('content-visibility', 'hidden');
    await expect.poll(() => preview().locator('.widget-manipulation-brand').evaluate(el => Number(getComputedStyle(el).opacity)), { intervals: [10] }).toBe(1);
    await expect.poll(() => preview().locator('img').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
    await widget.screenshot({ path: `test-results/widget-${mode}-pinned.png` });
  } catch (error) {
    console.error('Physical gesture diagnostic', { mode, before: r, surface: await surface(), native: await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('widget=tasks'));
      return { bounds: win.getBounds(), events: globalThis.motionNativeEvents };
    }) });
    throw error;
  } finally { await drag; }
  await restored();
  const final = (await surface()).bounds;
  if (mode === 'move') {
    expect(final.x !== r.x || final.y !== r.y).toBe(true);
    expect([final.width, final.height]).toEqual([r.width, r.height]);
    if (!dy) expect(final.y).toBe(r.y);
  } else {
    const edges = mode === 'resize' ? 'se' : mode;
    if (edges.includes('e') || edges.includes('w')) expect(final.width).not.toBe(r.width);
    else expect([final.x, final.width]).toEqual([r.x, r.width]);
    if (edges.includes('n') || edges.includes('s')) expect(final.height).not.toBe(r.height);
    else expect([final.y, final.height]).toEqual([r.y, r.height]);
    if (edges.includes('w')) expect(final.x + final.width).toBe(r.x + r.width);
    if (edges.includes('e')) expect(final.x).toBe(r.x);
    if (edges.includes('n')) expect(final.y + final.height).toBe(r.y + r.height);
    if (edges.includes('s')) expect(final.y).toBe(r.y);
  }
  expect(await app.evaluate(() => globalThis.motionNativeEvents)).toEqual([]);
  const display = await app.evaluate(({ screen }, r) => screen.getDisplayMatching(r), final), a = display.workArea;
  await expect.poll(() => manager.evaluate(() => window.wallnote.getState().then(s => s.settings.floatingFrames?.tasks))).toEqual({
    displayId: display.id, x: (final.x - a.x) / a.width, y: (final.y - a.y) / a.height, width: final.width / a.width, height: final.height / a.height,
  });
}

try {
  app = await electron.launch({ args: ['.'], env, timeout: 45000 });
  await app.firstWindow();
  const find = () => app.windows().find(p => p.url().startsWith('file:') && !new URL(p.url()).search);
  await expect.poll(() => find()?.evaluate(() => window.wallnote?.getDesktopStatus()), { timeout: 30000 }).toMatchObject({ active: true, widgets: 4 });
  manager = find(); widget = app.windows().find(p => p.url().includes('widget=tasks'));
  await widget.emulateMedia({ reducedMotion: 'no-preference' });
  const errors = []; widget.on('pageerror', error => errors.push(error.message));
  const draft = widget.getByRole('textbox', { name: '新待办事项' });
  await draft.fill('拖动后仍保留的草稿');
  const draftNode = await draft.elementHandle();
  await widget.locator('.desktop-tasks-list').evaluate(el => { el.scrollTop = el.scrollHeight; });
  const scroll = await widget.locator('.desktop-tasks-list').evaluate(el => el.scrollTop);

  // A simple press below the movement threshold never replaces the content.
  const title = widget.locator('.frost-title'), box = await title.boundingBox(), initial = (await surface()).bounds;
  const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
  await mockCursor({ x: initial.x + x, y: initial.y + y });
  await widget.mouse.move(x, y); await widget.mouse.down();
  await widget.waitForTimeout(100);
  await expect(root()).not.toHaveClass(/is-manipulating/);
  // No preview is shown for a click; wait for the helper's actual final surface
  // notification before starting the next gesture rather than mistaking idle UI
  // for a helper that has already exited.
  await widget.evaluate(() => {
    window.motionClickSettled = new Promise(resolve => {
      const off = window.wallnote.onDesktopSurface(s => { if (!s.manipulation) { off(); resolve(); } });
    });
  });
  await widget.mouse.up(); await widget.evaluate(() => window.motionClickSettled); await restored();

  for (const reason of ['escape', 'blur', 'pointercancel']) {
    const before = await start(widget.locator('.grip-resize'), -32, -24);
    if (reason === 'escape') {
      await widget.screenshot({ path: 'test-results/widget-resize-preview.png' });
      await widget.keyboard.press('Escape');
    } else if (reason === 'blur') await widget.evaluate(() => window.dispatchEvent(new Event('blur')));
    else await widget.locator('.grip-resize').dispatchEvent('pointercancel', { pointerId: 1 });
    await widget.mouse.up(); await restored();
    expect((await surface()).bounds).toEqual(before);
    await expect(draft).toHaveValue('拖动后仍保留的草稿');
    expect(await draftNode.evaluate(el => el.isConnected)).toBe(true);
    expect(await widget.locator('.desktop-tasks-list').evaluate(el => el.scrollTop)).toBe(scroll);
  }

  // Release commits the resized HWND and leaves the existing editor mounted.
  const before = await start(widget.locator('.grip-resize'), -28, -18);
  await widget.mouse.up(); await restored();
  expect((await surface()).bounds.width).toBeLessThan(before.width);
  await expect(draft).toHaveValue('拖动后仍保留的草稿');

  await widget.emulateMedia({ reducedMotion: 'reduce' });
  await start(title, -36, 40);
  await expect(preview()).toHaveCSS('transition-duration', '0s');
  await expect(widget.locator('.widget-manipulation-brand')).toHaveCSS('animation-name', 'none');
  await widget.keyboard.press('Escape'); await widget.mouse.up(); await restored();

  // A native layer change interrupts the gesture and clears its lightweight UI.
  await start(title, -36, 40);
  await manager.evaluate(() => window.wallnote.dispatch({ type: 'widget:topmost', key: 'tasks', enabled: true }));
  await widget.mouse.up(); await restored();
  await expect(root()).toHaveClass(/floating-composite/);
  await expect(draft).toHaveValue('拖动后仍保留的草稿');
  if (physical) {
    await app.evaluate(({ screen, BrowserWindow }) => {
      screen.getCursorScreenPoint = globalThis.motionCursor;
      globalThis.motionNativeEvents = [];
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('widget=tasks'));
      win.on('will-resize', (_e, bounds, details) => globalThis.motionNativeEvents.push({ type: 'will-resize', bounds, details }));
      win.hookWindowMessage(0x231, () => globalThis.motionNativeEvents.push({ type: 'enter-size-move' }));
      win.hookWindowMessage(0x232, () => globalThis.motionNativeEvents.push({ type: 'exit-size-move' }));
    });
    await widget.emulateMedia({ reducedMotion: 'no-preference' });
    await physicalDrag(title, -36, 55, 'move');
    await physicalDrag(widget.locator('.grip-resize'), 36, 30, 'resize');
    await physicalDrag(title, -36, 0, 'move');
    await physicalDrag(widget.locator('.grip-e'), 36, 0, 'e');
    await physicalDrag(widget.locator('.grip-w'), -36, 0, 'w');
    await physicalDrag(widget.locator('.grip-n'), 0, -24, 'n');
    await physicalDrag(widget.locator('.grip-s'), 0, 24, 's');
    await physicalDrag(widget.locator('.grip-nw'), -24, -24, 'nw');
    await physicalDrag(widget.locator('.grip-ne'), 24, -24, 'ne');
    await physicalDrag(widget.locator('.grip-sw'), -24, 24, 'sw');
  }
  await widget.getByRole('button', { name: '置顶待办清单', exact: true }).click();
  await expect(root()).toHaveClass(/desktop-composite/); await restored();
  expect(errors).toEqual([]);
  console.log(`Widget motion passed: click threshold, Logo preview, pointer capture, release/save, Esc/blur/cancel, draft/scroll preservation, reduced motion and pin/unpin${physical ? ', real pinned horizontal move and all eight resize grips with anchored geometry and saved bounds' : ''}.`);
} finally { await app?.close(); }
