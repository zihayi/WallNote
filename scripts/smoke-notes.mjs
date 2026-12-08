import { chromium, expect } from '@playwright/test';
import { preview } from 'vite';
import { access, mkdir } from 'node:fs/promises';
import sharp from 'sharp';
import { pasteNoteImages, replaceNoteBody } from './note-editing.mjs';

await mkdir('test-results', { recursive: true });
const server = await preview({ preview: { host: '127.0.0.1', port: 4175, strictPort: true } });
const candidates = [process.env.WALLNOTE_BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].filter(Boolean);
let executablePath, browser;
for (const candidate of candidates) { try { await access(candidate); executablePath = candidate; break; } catch {} }
const png = await sharp({ create: { width: 40, height: 30, channels: 4, background: '#628ae1' } }).png().toBuffer();
try {
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const nav = name => page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name, exact: true });
  const panel = () => page.locator('.floating-note');
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('wallnote.preview.v1')));
  await page.goto('http://127.0.0.1:4175');
  await expect(page.getByRole('combobox', { name: '选择便签' }).locator('option')).toHaveCount(4);
  await page.getByRole('combobox', { name: '选择便签' }).selectOption({ label: '使用说明' });
  await expect(panel().getByRole('textbox', { name: '便签标题' })).toHaveValue('使用说明');
  await replaceNoteBody(panel().getByRole('textbox', { name: '便签内容' }), '切换前的编辑内容');
  await expect.poll(async()=>(await state()).notes.find(n=>n.id==='welcome').content).toBe('切换前的编辑内容');
  await panel().getByRole('button', { name: '新建便签', exact: true }).click();
  await panel().getByRole('textbox', { name: '便签标题' }).fill('图片与颜色');
  await panel().getByLabel('自定义便签背景色').fill('#24374b');
  await expect.poll(async () => (await state()).notes.find(note => note.title === '图片与颜色')?.backgroundColor).toBe('#24374b');
  await expect(panel().getByRole('textbox', { name: '便签标题' })).toHaveCSS('color', 'rgb(255, 255, 255)');
  const body=panel().getByRole('textbox',{name:'便签内容'}), text='第一行 https://example.org/a\n这里插图\n下一行';
  await replaceNoteBody(body,text);
  await page.evaluate(()=>{window.__noteUrls=[];window.open=url=>{window.__noteUrls.push(String(url));return null;};});
  const link=body.locator('.note-web-link'); await link.click(); expect(await page.evaluate(()=>window.__noteUrls)).toEqual([]);
  await link.click({modifiers:['Control']});expect(await page.evaluate(()=>window.__noteUrls)).toEqual(['https://example.org/a']);
  await body.getByText('这里插图',{exact:true}).click();
  await pasteNoteImages(body, png, '插入.png');
  await expect(panel().getByRole('img', { name: '插入.png' })).toBeVisible();
  await expect.poll(async()=>(await state()).notes.find(n=>n.title==='图片与颜色').images[0].after).toBe(text.indexOf('\n下一行'));
  expect(await body.evaluate(el=>{const img=el.querySelector('figure'),lines=[...el.querySelectorAll('.cm-line:not(.note-picture-line)')];return lines[1].getBoundingClientRect().bottom<=img.getBoundingClientRect().top+1 && img.getBoundingClientRect().bottom<=lines[2].getBoundingClientRect().top+1;})).toBe(true);
  await pasteNoteImages(body, png, '粘贴.png');
  await expect(panel().getByRole('img', { name: '粘贴.png' })).toBeVisible();
  await expect.poll(async () => (await state()).notes.find(note => note.title === '图片与颜色')?.images?.length).toBe(2);
  const currentNote = async () => (await state()).notes.find(note => note.title === '图片与颜色');
  const original = await currentNote(), caption = name => panel().getByRole('textbox', { name: `图片名称：${name}`, exact: true });
  await caption('插入.png').click();
  await expect(caption('插入.png')).toBeFocused();
  await page.keyboard.press('Control+a'); await page.keyboard.insertText('流程图'); await page.keyboard.press('Enter');
  const renamed = original.images.map(image => image.name === '插入.png' ? { ...image, name: '流程图' } : image);
  await expect.poll(currentNote).toMatchObject({ content: text, images: renamed });
  await body.press('Control+z'); await expect(caption('插入.png')).toHaveValue('插入.png');
  await caption('插入.png').fill('临时名称'); await caption('插入.png').press('Escape');
  await expect(caption('插入.png')).toHaveValue('插入.png');
  await caption('插入.png').fill('流程图'); await panel().getByRole('textbox', { name: '便签标题' }).click();
  await expect.poll(currentNote).toMatchObject({ content: text, images: renamed });
  const rail = panel().locator('.cm-scroller');
  await rail.evaluate(el=>{el.scrollTop=0;}); await rail.hover();
  await page.keyboard.down('Control'); try { await page.mouse.wheel(0,-100); } finally { await page.keyboard.up('Control'); }
  await expect(body).toHaveCSS('font-size','13px');
  await expect.poll(currentNote).toMatchObject({fontSize:13, content:text, images:renamed});
  await page.mouse.wheel(0,120); await expect.poll(()=>rail.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await expect(body).toHaveCSS('font-size','13px');
  await panel().getByRole('combobox', { name: '选择便签' }).selectOption('welcome');
  await expect(body).toHaveText('切换前的编辑内容');
  await expect(body).toHaveCSS('font-size','12px');
  await panel().getByRole('combobox', { name: '选择便签' }).selectOption({ label: '图片与颜色' });
  await page.reload();
  await expect(panel().getByRole('textbox', { name: '便签标题' })).toHaveValue('图片与颜色');
  await expect(panel().locator('.note-images img')).toHaveCount(2);
  await expect(body).toHaveCSS('font-size','13px');
  await expect(caption('流程图')).toHaveValue('流程图');
  const [popup] = await Promise.all([page.waitForEvent('popup'), panel().getByRole('button', {name:'查看大图：流程图'}).click()]);
  const preview = popup.getByRole('img', {name:'流程图'});
  await expect(preview).toBeVisible(); const initialWidth = (await preview.boundingBox()).width;
  await popup.getByRole('button', {name:'放大',exact:true}).click();
  await expect.poll(async () => (await preview.boundingBox()).width).toBeGreaterThan(initialWidth);
  await Promise.all([popup.waitForEvent('close'), popup.keyboard.down('Escape')]);
  await panel().getByRole('button', { name: '移除图片：流程图' }).click();
  await expect(panel().locator('.note-images img')).toHaveCount(1);
  await page.getByRole('button', { name: '偏好设置', exact: true }).click();
  await page.getByRole('switch', { name: '毛玻璃背景' }).click();
  await nav('工作台').click();
  await expect(panel().locator('.frost-tint')).toHaveCSS('background-color', 'rgb(36, 55, 75)');
  await panel().getByRole('button', { name: '薄荷绿', exact: true }).click();
  await expect(panel().locator('.frost-tint')).toHaveCSS('background-color', 'rgb(234, 242, 231)');

  // A failed autosave must block navigation until the latest edit can be saved.
  await page.evaluate(() => { window.__setItem = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new Error('测试保存失败'); }; });
  await replaceNoteBody(body,'失败后仍需保留的最新内容');
  await expect(panel().getByRole('alert')).toContainText('测试保存失败');
  await panel().getByRole('combobox', { name: '选择便签' }).selectOption('welcome');
  await expect(panel().getByRole('textbox', { name: '便签标题' })).toHaveValue('图片与颜色');
  await page.evaluate(() => { Storage.prototype.setItem = window.__setItem; delete window.__setItem; });
  await panel().getByRole('combobox', { name: '选择便签' }).selectOption('welcome');
  await expect(panel().getByRole('textbox', { name: '便签标题' })).toHaveValue('使用说明');
  await panel().getByRole('combobox', { name: '选择便签' }).selectOption({ label: '图片与颜色' });
  await expect(body.locator('.cm-line')).toContainText(['失败后仍需保留的最新内容']);
  // Replacing the entire document replaces its picture rows too; a failed
  // autosave above must not resurrect the old photo when the retry succeeds.
  await expect.poll(async()=>(await state()).notes.find(n=>n.title==='图片与颜色').images).toEqual([]);

  await panel().getByRole('button', { name: '删除当前便签' }).click();
  await panel().getByRole('button', { name: '取消', exact: true }).click();
  await expect(panel().locator('.note-images img')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/note-controls.png', fullPage: true });
  while ((await state()).notes.length) {
    await panel().getByRole('button', { name: '删除当前便签' }).click();
    await panel().getByRole('button', { name: '确认删除便签' }).click();
  }
  await expect(page.locator('.empty-notes-panel').getByRole('button', { name: '新建便签' })).toBeVisible();
  await page.locator('.empty-notes-panel').getByRole('button', { name: '新建便签' }).click();
  await expect(panel().getByRole('textbox', { name: '便签标题' })).toHaveValue('新建便签');
  // Scrolling a long note can unmount the focused caption before the user presses Enter.
  await replaceNoteBody(body, '长便签\n'.repeat(300)); await body.press('Control+Home');
  await pasteNoteImages(body, png, 'image.png');
  await expect.poll(async()=>(await state()).notes[0].images?.[0]?.after).toBe('长便签'.length);
  await expect(caption('image.png')).toBeEnabled(); await body.press('Control+End');
  const scroller = panel().locator('.cm-scroller');
  await expect.poll(()=>scroller.evaluate(el=>el.scrollTop > (el.scrollHeight-el.clientHeight)*0.9)).toBe(true);
  await scroller.evaluate(el => { el.scrollTop = 0; }); await caption('image.png').fill('首图');
  await scroller.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect.poll(async () => (await state()).notes[0].images[0].name).toBe('首图');
  expect(errors).toEqual([]);
  console.log('Note UI passed: note selection, colors, image paste/view/rename, Ctrl+wheel font size, normal scrolling, reload and save-failure recovery.');
} finally { await browser?.close(); await new Promise(resolve => server.httpServer.close(resolve)); }
