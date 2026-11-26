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
  const drag = native(input, ['drag', pt.x, pt.y, Math.round(dx * scale), Math.round(dy * scale), owner].map(String), { windowsHide: true });
  try {
    await expect.poll(async () => (await surface()).manipulation, { intervals: [20], timeout: 3000 }).toBe(mode);
    await expect(root()).toHaveClass(/is-manipulating/);
    await expect(widget.locator('.native-panel')).toHaveCSS('content-visibility', 'hidden');
    await widget.screenshot({ path: `test-results/widget-${mode}-pinned.png` });
  } finally { await drag; }
  await restored();
  const final = (await surface()).bounds;
  expect(mode === 'move' ? final.y !== r.y : final.width !== r.width).toBe(true);
  await expect.poll(() => manager.evaluate(() => window.wallnote.getState().then(s => s.settings.floatingFrames?.tasks))).toBeTruthy();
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
  await widget.mouse.up(); await restored();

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
    await app.evaluate(({ screen }) => { screen.getCursorScreenPoint = globalThis.motionCursor; });
    await widget.emulateMedia({ reducedMotion: 'no-preference' });
    await physicalDrag(title, -36, 55, 'move');
    await physicalDrag(widget.locator('.grip-resize'), 36, 30, 'resize');
  }
  await widget.getByRole('button', { name: '置顶待办清单', exact: true }).click();
  await expect(root()).toHaveClass(/desktop-composite/); await restored();
  expect(errors).toEqual([]);
  console.log(`Widget motion passed: click threshold, Logo preview, pointer capture, release/save, Esc/blur/cancel, draft/scroll preservation, reduced motion and pin/unpin${physical ? ', real pinned move/resize' : ''}.`);
} finally { await app?.close(); }
