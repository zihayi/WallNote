import { _electron as electron, expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { configureEnvironment } from './environment.mjs';
import { replaceNoteBody } from './note-editing.mjs';

configureEnvironment(); await mkdir('test-results', { recursive: true });
const profile = await mkdtemp(path.resolve('test-results', 'native-notes-'));
const env = { ...process.env, WALLNOTE_DATA_DIR: profile, WALLNOTE_SHOW_MANAGER: '0', WALLNOTE_CREATE_MANAGER: '1' };
delete env.VITE_DEV_SERVER_URL;
const binary = process.env.WALLNOTE_TEST_INSTALLED_EXE || (process.argv.includes('--packaged') ? path.resolve('release/win-unpacked/WallNote.exe') : '');
const launchOptions = { ...(binary ? { executablePath: binary, args: [] } : { args: ['.'] }), env, timeout: 60000 };
const execute = promisify(execFile), helper = binary ? path.join(path.dirname(binary), 'resources/native/WallNote.DesktopHost.exe') : path.resolve('dist-native/WallNote.DesktopHost.exe');
let app, manager, clipboardSaved = false;
const notePage = () => app.windows().find(page => new URL(page.url()).searchParams.has('note'));
const state = () => manager.evaluate(() => window.wallnote.getState());
async function native(...args) { const { stdout } = await execute(helper, args.map(String), { windowsHide: true }); return JSON.parse(stdout.replace(/^\uFEFF/, '')); }
async function info(page) {
  const handle = await app.evaluate(({ BrowserWindow }, url) => BrowserWindow.getAllWindows().find(win => win.webContents.getURL() === url).getNativeWindowHandle().readBigUInt64LE().toString(), page.url());
  return { handle, ...(await native('inspect', handle)).window };
}
async function selected(title) { await expect.poll(() => notePage()?.getByRole('textbox', { name: '便签标题' }).inputValue().catch(() => null)).toBe(title); return notePage(); }
async function exerciseNotes() {
  app = await electron.launch(launchOptions); await app.firstWindow();
  await expect.poll(() => {
    manager = app.windows().find(page => page.url().startsWith('file:') && !new URL(page.url()).search);
    return manager?.evaluate(() => window.wallnote?.getDesktopStatus());
  }, { timeout: 30000 }).toMatchObject({ active: true, widgets: 4, error: null });
  const empty = app.windows().find(page => page.url().includes('widget=notes-empty'));
  await expect(empty.getByRole('combobox', { name: '选择便签' }).locator('option')).toHaveCount(4);
  await empty.getByRole('combobox', { name: '选择便签' }).selectOption('welcome');
  let note = await selected('使用说明');
  await note.getByRole('button', { name: '新建便签', exact: true }).click();
  note = await selected('新建便签');
  await note.getByRole('textbox', { name: '便签标题' }).fill('桌面图片');
  if (process.argv.includes('--viewer')) {
    const buffer=await sharp('public/wallpapers/bamboo.jpg').resize({width:1440}).png().toBuffer();
    async function viewPicture(source, name, escape) {
      await source.getByLabel('插入便签图片').setInputFiles({name,mimeType:'image/png',buffer});
      const [viewer]=await Promise.all([app.waitForEvent('window'),source.getByRole('button',{name:`查看大图：${name}`}).click()]);
      const img=viewer.getByRole('img',{name,exact:true}); await expect(img).toBeVisible();
      expect(await viewer.evaluate(()=>typeof window.wallnote)).toBe('undefined');
      await expect.poll(()=>img.evaluate(el=>el.naturalWidth)).toBe(1440);
      const width=async()=>(await img.boundingBox()).width, initial=await width();
      await viewer.getByRole('button',{name:'放大',exact:true}).click(); await expect.poll(width).toBeGreaterThan(initial);
      await viewer.getByRole('button',{name:'缩小',exact:true}).click();
      await viewer.getByRole('button',{name:'适应窗口',exact:true}).click(); await expect.poll(width).toBe(initial);
      if (escape) {
        await viewer.screenshot({path:'test-results/note-image-viewer.png'});
        if (new URL(viewer.url()).searchParams.get('glass')==='acrylic') {
          const {handle}=await info(viewer);
          const probe=`Add-Type -Name Backdrop -Namespace Probe -MemberDefinition '[DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);'; $material=0; $hr=[Probe.Backdrop]::DwmGetWindowAttribute([IntPtr]::new([long]${handle}),38,[ref]$material,4); if ($hr -ne 0) { throw "DWM query failed: $hr" }; $material`;
          const {stdout}=await execute('powershell.exe',['-NoProfile','-NonInteractive','-Command',probe],{windowsHide:true});
          expect(stdout.trim()).toBe('3'); // DWMSBT_TRANSIENTWINDOW (acrylic), not merely transparent CSS.
        }
      }
      await Promise.all([viewer.waitForEvent('close'),escape?viewer.keyboard.down('Escape'):viewer.getByRole('button',{name:'关闭图片查看窗'}).click()]);
      await expect(source.getByRole('img',{name,exact:true})).toBeVisible();
    }
    await viewPicture(note,'桌面截图.png',true);
    await manager.evaluate(()=>window.wallnote.desktopControl('showManager'));
    await manager.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'便签',exact:true}).click();
    await manager.locator('.page-heading').getByRole('button',{name:'新建便签',exact:true}).click();
    const draft=manager.getByRole('dialog'); await draft.getByRole('textbox',{name:'便签标题'}).fill('未保存草稿');
    await viewPicture(draft,'草稿截图.png',false);
    await expect(draft.getByRole('textbox',{name:'便签标题'})).toHaveValue('未保存草稿');
    expect((await state()).notes.some(n=>n.title==='未保存草稿')).toBe(false);
    console.log('Image viewer passed: desktop and unsaved manager images, zoom, fit, both close paths, draft preserved.'); return;
  }
  if(process.argv.includes('--image-rows')) {
    const body=note.getByRole('textbox',{name:'便签内容'}), current=async()=>(await state()).notes.find(n=>n.title==='桌面图片');
    const rows=()=>body.locator(':scope > .cm-line').evaluateAll(lines=>lines.map(l=>l.querySelector('.note-images img')?.alt??l.textContent));
    const picture=name=>body.getByRole('img',{name,exact:true});
    const keys=async(...names)=>{for(const key of names)await note.keyboard.press(key);};
    await replaceNoteBody(body,'段前\n段后');await body.getByText('段前',{exact:true}).click();
    const png=await sharp({create:{width:360,height:22,channels:3,background:'#91ac9a'}}).png().toBuffer();
    await note.getByLabel('插入便签图片').setInputFiles(['甲.png','乙.png'].map(name=>({name,mimeType:'image/png',buffer:png})));
    const original=['段前','甲.png','乙.png','段后'];
    await expect.poll(rows).toEqual(original);await expect(body).toBeFocused();
    // Enter places the caret on the empty line, so the FIRST deletion removes
    // a break, and only the NEXT one can touch the picture itself.
    await keys('Enter');await expect.poll(rows).toEqual(['段前','甲.png','乙.png','','段后']);
    await keys('Backspace');await expect.poll(rows).toEqual(original);
    // The caret is immediately after the last insert. No click on a toolbar button.
    await keys('Backspace');await expect.poll(rows).toEqual(['段前','甲.png','段后']);
    await keys('Control+z');await expect.poll(rows).toEqual(original);
    await picture('甲.png').click();await keys('ArrowLeft','Enter');await expect.poll(rows).toEqual(['段前','','甲.png','乙.png','段后']);
    await keys('Delete');await expect.poll(rows).toEqual(original);
    await keys('Delete');await expect.poll(rows).toEqual(['段前','乙.png','段后']);
    await keys('Control+z');await expect.poll(rows).toEqual(original);
    // Start a drag on the second picture and end between two ordinary characters.
    const last=body.getByText('段后',{exact:true});await last.scrollIntoViewIfNeeded();
    const target=await last.evaluate(el=>{const r=document.createRange();r.setStart(el.firstChild,0);r.setEnd(el.firstChild,1);const b=r.getBoundingClientRect();return [b.right-.5,b.y+b.height/2];});
    const box=await picture('乙.png').boundingBox();await note.mouse.move(box.x+box.width/2,box.y+box.height/2);await note.mouse.down();await note.mouse.move(...target,{steps:8});await note.mouse.up();
    await keys('Delete');await expect.poll(rows).toEqual(['段前','甲.png','后']);await keys('Control+z');await expect.poll(rows).toEqual(original);
    await picture('甲.png').click();await keys('ArrowLeft','Enter');await note.keyboard.insertText('图前新行');
    await expect.poll(rows).toEqual(['段前','图前新行','甲.png','乙.png','段后']);
    await picture('甲.png').click();await keys('ArrowRight','Enter');await note.keyboard.insertText('图间新行');
    const arranged=['段前','图前新行','甲.png','图间新行','乙.png','段后'];await expect.poll(rows).toEqual(arranged);
    await picture('乙.png').click();await keys('Backspace');await expect.poll(rows).toEqual(arranged.filter(v=>v!=='乙.png'));
    await keys('Control+z');await expect.poll(rows).toEqual(arranged);
    await keys('Control+a','Delete');await expect.poll(async()=>(await current()).content).toBe('');
    expect((await current()).images).toEqual([]);await keys('Control+z');await expect.poll(rows).toEqual(arranged);
    await keys('Control+a');
    await body.evaluate(el=>{window.fixtureClip=new DataTransfer();el.dispatchEvent(new ClipboardEvent('cut',{clipboardData:window.fixtureClip,bubbles:true,cancelable:true}));});
    await expect.poll(async()=>(await current()).images?.length).toBe(0);
    await body.evaluate(el=>el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:window.fixtureClip,bubbles:true,cancelable:true})));
    await expect.poll(rows).toEqual(arranged);
    const saved=await current(),backup=path.join(profile,'picture-rows.json');
    await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},backup);
    await manager.evaluate(()=>window.wallnote.exportBackup());expect(JSON.parse(await readFile(backup,'utf8')).notes.find(n=>n.id===saved.id)).toEqual(saved);
    await app.close();app=await electron.launch(launchOptions);await app.firstWindow();note=await selected('桌面图片');
    await expect.poll(()=>note.locator('.cm-line').evaluateAll(ls=>ls.map(l=>l.querySelector('.note-images img')?.alt??l.textContent))).toEqual(arranged);
    // Restore an actual old-format JSON: an offset attachment and a pre-offset
    // bottom attachment. Neither record has the new layout metadata.
    manager=app.windows().find(p=>p.url().startsWith('file:')&&!new URL(p.url()).search);
    const old=JSON.parse(await readFile(backup,'utf8')), legacy=path.join(profile,'legacy-pictures.json');
    const oldNote=old.notes.find(n=>n.id===saved.id);oldNote.content='旧首行\n旧末行';oldNote.images=oldNote.images.map(({id,name,dataUrl},i)=>({id,name,dataUrl,...(i===0?{after:3}:{})}));
    await writeFile(legacy,JSON.stringify(old));
    await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});},legacy);
    await manager.evaluate(()=>window.wallnote.restoreBackup());
    const empty=app.windows().find(p=>p.url().includes('widget=notes-empty'));await empty.getByRole('combobox',{name:'选择便签'}).selectOption(saved.id);
    note=await selected('桌面图片');await expect.poll(()=>note.locator('.cm-line').evaluateAll(ls=>ls.map(l=>l.querySelector('.note-images img')?.alt??l.textContent))).toEqual(['旧首行','甲.png','旧末行','乙.png']);
    console.log('Picture rows passed: direct Backspace/Delete, Enter and type on either side, adjacent pictures, mixed range delete/cut/paste, undo, restart and legacy backup restore.');return;
  }
  if(process.argv.includes('--inline')) {
    const text='参考 https://example.org/docs\n', prose='这是会自动换行的一段文字。'.repeat(18);
    const body=note.getByRole('textbox',{name:'便签内容'}), noteState=async()=>(await state()).notes.find(row=>row.title==='桌面图片');
    await replaceNoteBody(body,text+prose+'\n末行');
    await app.evaluate(({shell})=>{globalThis.noteOpened=[];shell.openExternal=async url=>{globalThis.noteOpened.push(url);};});
    const link=body.locator('.note-web-link');
    for(const pinned of [false,true]) {
      if(pinned){await note.getByRole('button',{name:'置顶便签',exact:true}).click();await expect.poll(()=>info(note)).toMatchObject({topmost:true});}
      const n=await app.evaluate(()=>globalThis.noteOpened.length);
      await link.click();expect(await app.evaluate(()=>globalThis.noteOpened.length)).toBe(n);
      await link.click({modifiers:['Control']});await expect.poll(()=>app.evaluate(()=>globalThis.noteOpened.length)).toBe(n+1);
      expect(await app.evaluate(()=>globalThis.noteOpened.at(-1))).toBe('https://example.org/docs');
    }
    // Click in the first visual row of a long paragraph, not at its final hard newline.
    const line=body.getByText(prose,{exact:true});await line.evaluate(el=>el.scrollIntoView({block:'start'}));
    const pt=await line.evaluate(el=>{const r=document.createRange();r.setStart(el.firstChild,1);r.setEnd(el.firstChild,2);const b=r.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;if(!el.contains(document.elementFromPoint(x,y)))throw Error('Test text is not visible at pointer');return [x,y];});
    await note.mouse.click(...pt);await expect.poll(()=>line.evaluate(el=>el.contains(getSelection().focusNode))).toBe(true);
    const png=await sharp({create:{width:18,height:10,channels:4,background:'#658673'}}).png().toBuffer();
    await note.getByLabel('插入便签图片').setInputFiles(Array.from({length:9},(_,i)=>({name:`行中${i}.png`,mimeType:'image/png',buffer:png})));
    await expect.poll(async()=>(await noteState()).images?.length).toBe(9);
    const saved=await noteState(), at=saved.images[0].after;
    expect(at).toBeGreaterThan(text.length);expect(at).toBeLessThan(text.length+prose.length);expect(saved.images.every(i=>i.after===at)).toBe(true);
    await body.press('Control+z');await expect.poll(async()=>(await noteState()).images?.length??0).toBe(0);
    await body.press('Control+y');await expect.poll(async()=>(await noteState()).images?.length).toBe(9);
    const backup=path.join(profile,'inline-backup.json');await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},backup);
    await manager.evaluate(()=>window.wallnote.exportBackup());expect(JSON.parse(await readFile(backup,'utf8')).notes.find(n=>n.id===saved.id).images).toEqual(saved.images);
    await note.getByRole('combobox',{name:'选择便签'}).selectOption('welcome');note=await selected('使用说明');
    await note.getByRole('combobox',{name:'选择便签'}).selectOption(saved.id);note=await selected('桌面图片');
    await expect(note.locator('.note-images img').first()).toBeVisible();expect((await noteState()).content).toBe(text+prose+'\n末行');
    console.log('Inline notes passed: normal/Ctrl clicks in both window layers, soft-wrapped caret, nine pictures, undo/redo, switch and portable backup.');return;
  }
  if (process.argv.includes('--title-only')) {
    const title = note.getByRole('textbox', { name: '便签标题' }), picker = note.getByRole('combobox', { name: '选择便签' });
    const a = await title.boundingBox(), b = await picker.boundingBox();
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width - 1);
    expect(Math.abs((a.y + a.height/2) - (b.y + b.height/2))).toBeLessThan(2);
    await picker.selectOption('inspiration'); note = await selected('项目记录');
    await note.getByRole('combobox', { name: '选择便签' }).selectOption({label:'桌面图片'}); note = await selected('桌面图片');
    const image = path.join(profile,'note-title.png');await note.screenshot({path:image});
    console.log(`Native note title passed: edit, same-row picker, switch and return. Screenshot: ${image}`); return;
  }
  await note.getByLabel('自定义便签背景色').fill('#14324f');
  await expect.poll(async () => (await state()).notes.find(row => row.title === '桌面图片')?.backgroundColor).toBe('#14324f');
  const png = await sharp({ create: { width: 64, height: 48, channels: 4, background: '#43b992' } }).png().toBuffer();
  await note.getByLabel('插入便签图片').setInputFiles({ name: '原始图片.png', mimeType: 'image/png', buffer: png });
  await expect(note.locator('.note-images img')).toHaveCount(1);

  // Keep the user's clipboard entirely in process memory, restoring it in finally.
  await app.evaluate(async ({ clipboard, ClipboardItem }) => {
    globalThis.__noteTestClipboard = await Promise.all((await clipboard.read()).map(async item => new ClipboardItem(Object.fromEntries(await Promise.all(item.types.map(async type => [type, await item.getType(type)]))))));
  }); clipboardSaved = true;
  await note.getByRole('button', { name: '复制图片：原始图片.png' }).click();
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.has('image/png'))).toBe(true);
  await note.getByRole('textbox', { name: '便签内容' }).focus();
  await note.getByRole('textbox', { name: '便签内容' }).press('Control+v');
  await expect(note.locator('.note-images img')).toHaveCount(2);
  const docked = await info(note), dockFrames = (await state()).settings.dockFrames;
  await note.getByRole('button', { name: '置顶便签', exact: true }).click();
  await expect.poll(() => info(note)).toMatchObject({ child: false, topmost: true });
  await note.getByRole('textbox', { name: '便签内容' }).focus();
  await note.getByRole('textbox', { name: '便签内容' }).press('Control+v');
  await expect(note.locator('.note-images img')).toHaveCount(3);
  await expect.poll(async () => (await state()).notes.find(row => row.title === '桌面图片')?.images?.length).toBe(3);

  const target = await app.evaluate(({ screen }) => {
    const display = screen.getPrimaryDisplay(), a = display.workArea;
    return { rect: screen.dipToScreenRect(null, { x: a.x + 50, y: a.y + 70, width: Math.min(440, a.width), height: Math.min(420, a.height) }), scale: display.scaleFactor, pid: process.pid };
  });
  await native('position', docked.handle, target.pid, target.rect.x, target.rect.y, target.rect.width, target.rect.height, target.scale);
  await expect.poll(async () => (await state()).settings.floatingFrames?.notes).toBeTruthy();
  const floated = (await info(note)).bounds;
  expect((await state()).settings.dockFrames).toEqual(dockFrames);
  await note.getByRole('button', { name: '置顶便签', exact: true }).click();
  await expect.poll(() => info(note)).toMatchObject({ child: true, topmost: false, bounds: docked.bounds });
  await note.getByRole('button', { name: '置顶便签', exact: true }).click();
  await expect.poll(() => info(note)).toMatchObject({ child: false, topmost: true, bounds: floated });
  await note.getByRole('combobox', { name: '选择便签' }).selectOption('inspiration');
  note = await selected('项目记录');
  await expect.poll(() => info(note)).toMatchObject({ topmost: true, bounds: floated });
  await note.getByRole('button', { name: '置顶便签', exact: true }).click();
  await expect.poll(() => info(note)).toMatchObject({ child: true, topmost: false, bounds: docked.bounds });
  await note.getByRole('combobox', { name: '选择便签' }).selectOption({ label: '桌面图片' });
  note = await selected('桌面图片');
  await expect(note.locator('.note-images img')).toHaveCount(3);
  const backup = path.join(profile, 'notes-backup.json');
  await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, backup);
  await manager.evaluate(() => window.wallnote.exportBackup());
  expect(JSON.parse(await readFile(backup, 'utf8')).notes.find(row => row.title === '桌面图片').images).toHaveLength(3);
  await manager.evaluate(() => window.wallnote.dispatch({ type: 'calendar:select', date: '2028-02-29' }));
  await app.evaluate(async ({ clipboard }) => { const items = globalThis.__noteTestClipboard; if (items.length) await clipboard.write(items); else clipboard.clear(); delete globalThis.__noteTestClipboard; }); clipboardSaved = false;
  await app.close(); app = undefined;
  app = await electron.launch(launchOptions); await app.firstWindow();
  await expect.poll(() => {
    manager = app.windows().find(page => page.url().startsWith('file:') && !new URL(page.url()).search);
    return manager?.evaluate(() => window.wallnote?.getDesktopStatus());
  }, { timeout: 30000 }).toMatchObject({ active: true, widgets: 4, error: null });
  note = await selected('桌面图片');
  await expect(note.locator('.note-images img')).toHaveCount(3);
  const today = await manager.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  expect((await state()).calendarDate).toBe(today);
  await expect.poll(() => info(note)).toMatchObject({ child: true, topmost: false, bounds: docked.bounds });
  await note.getByRole('button', { name: '置顶便签', exact: true }).click();
  await expect.poll(() => info(note)).toMatchObject({ topmost: true, bounds: floated });
  await note.getByRole('button', { name: '置顶便签', exact: true }).click();
  await note.getByRole('button', { name: '删除当前便签' }).click();
  await note.getByRole('button', { name: '确认删除便签' }).click();
  await expect.poll(async () => (await state()).notes.some(row => row.title === '桌面图片')).toBe(false);
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }); }, backup);
  await manager.evaluate(() => window.wallnote.restoreBackup());
  expect((await state()).notes.find(row => row.title === '桌面图片')).toMatchObject({ backgroundColor: '#14324f', images: expect.arrayContaining([expect.objectContaining({ name: '原始图片.png' })]) });
  expect((await manager.evaluate(() => window.wallnote.getDesktopStatus())).error).toBeNull();
  console.log('Native notes passed: empty/all-title selection, create/delete, custom color, real clipboard copy/paste in both layers, independent geometry, restart with today selected, and image backup/restore.');
}
try { await exerciseNotes(); } finally {
  if (app && clipboardSaved) await app.evaluate(async ({ clipboard }) => { const items = globalThis.__noteTestClipboard; if (items.length) await clipboard.write(items); else clipboard.clear(); delete globalThis.__noteTestClipboard; }).catch(() => undefined);
  await app?.close();
}
