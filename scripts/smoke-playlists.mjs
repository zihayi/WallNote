// Disposable profile; CDP drives only the fixture manager. No physical mouse/keyboard input.
import { _electron as electron, expect } from '@playwright/test';
import { access, copyFile, mkdir, mkdtemp, readFile } from 'node:fs/promises';
import path from 'node:path';
import { configureEnvironment } from './environment.mjs';

configureEnvironment(); await mkdir('test-results',{recursive:true});
const profile = await mkdtemp(path.resolve('test-results','playlists-'));
const env = {...process.env,WALLNOTE_DATA_DIR:profile,WALLNOTE_CREATE_MANAGER:'1',WALLNOTE_SHOW_MANAGER:'0'};
delete env.VITE_DEV_SERVER_URL; delete env.WALLNOTE_ENABLE_WIFI_RECEIVER;
const binary = process.env.WALLNOTE_TEST_INSTALLED_EXE;
let app, manager, wallpapers, bw;
const state = () => manager.evaluate(() => window.wallnote.getState());
const button = (name) => manager.getByRole('button',{name,exact:true});
async function launch() {
  app = await electron.launch({...(binary ? {executablePath:binary,args:[]} : {args:['.']}),env,timeout:60000}); await app.firstWindow();
  await expect.poll(() => {
    manager = app.windows().find(p => p.url().startsWith('file:') && !new URL(p.url()).search);
    return manager?.evaluate(() => window.wallnote?.getDesktopStatus());
  },{timeout:35000}).toMatchObject({active:true,error:null});
  wallpapers = app.windows().filter(p => new URL(p.url()).searchParams.has('wallpaper'));
  expect(wallpapers.length).toBeGreaterThan(0);
  bw = await app.browserWindow(manager);
  const right = await app.evaluate(({screen}) => Math.max(...screen.getAllDisplays().map(d=>d.bounds.x+d.bounds.width)));
  await bw.evaluate((w,x) => { w.setBounds({x:x+100,y:50,width:1160,height:790});w.showInactive(); },right);
}
async function create(name) {
  await button('新建播放列表').click(); await manager.getByRole('textbox',{name:'列表名称'}).fill(name); await button('创建').click();
  await expect(manager.getByLabel('编辑的播放列表').locator('option:checked')).toHaveText(name);
}
try {
  await launch();
  await button('偏好设置').click(); await manager.getByRole('switch',{name:'壁纸自动连播'}).click();
  await expect(manager.getByRole('heading',{level:1})).toHaveText('壁纸播放器');
  await create('工作'); await expect(button('播放此列表')).toBeDisabled(); await button('添加壁纸').click();
  for (const name of ['海边散步','日落之前']) await manager.getByRole('checkbox',{name,exact:true}).check();
  const original=path.join(profile,'headland.jpg');await copyFile(path.resolve('public/wallpapers/headland.jpg'),original);
  await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},original);
  await button('导入本地图片').click(); await expect(manager.getByRole('checkbox',{name:'headland',exact:true})).toBeChecked();
  await button('加入播放列表').click(); await button('上移：日落之前').click();
  await expect.poll(async()=>(await state()).slideshow.lists[0].wallpaperIds.slice(0,2)).toEqual(['dusk','coast']);
  const work = (await state()).slideshow.lists[0];
  const photo = work.wallpaperIds[2]; expect(photo).toBeTruthy();
  for (const p of wallpapers) {
    await p.emulateMedia({reducedMotion:'no-preference'});
    await expect(p.locator('img.wallnote-image-layer')).toHaveCount(1);
    await p.evaluate(()=>{window.__fades=[];new MutationObserver(()=>{for(const a of document.getAnimations())if(a.effect.target.matches('img.wallnote-image-layer'))window.__fades.push([document.images.length,a.effect.getTiming().duration]);}).observe(document.body,{subtree:true,childList:true});});
  }
  await button('播放此列表').click(); await expect(button('暂停连播')).toBeEnabled();
  for(const p of wallpapers){await expect.poll(()=>p.evaluate(()=>window.__fades)).toContainEqual([2,800]);await expect(p.locator('img.wallnote-image-layer')).toHaveCount(1);await expect(p.locator('img')).toHaveAttribute('alt','日落之前');}
  await manager.screenshot({path:path.join(profile,'player.png')});
  await create('夜读'); await button('添加壁纸').click();
  for(const name of ['竹间月','headland'])await manager.getByRole('checkbox',{name,exact:true}).check();
  await button('加入播放列表').click(); expect((await state()).slideshow.activeId).toBe(work.id);
  await expect(button('下一张壁纸')).toBeDisabled(); await button('重命名播放列表').click();
  await manager.getByLabel('列表名称').fill('阅读'); await button('保存名称').click();
  await button('播放此列表').click(); await expect.poll(async()=>(await state()).appliedWallpaperId).toBe('bamboo');
  await manager.getByLabel('编辑的播放列表').selectOption(work.id); await button('播放此列表').click();
  await manager.getByLabel('换图间隔').selectOption('10');
  await expect.poll(async()=>(await state()).slideshow.lists[0].intervalSeconds).toBe(10);
  await manager.evaluate(()=>window.wallnote.windowAction('close')); await expect.poll(()=>bw.evaluate(w=>w.isVisible())).toBe(false);
  await expect.poll(async()=>(await state()).appliedWallpaperId,{timeout:16000}).toBe('coast');
  expect(JSON.parse(await readFile(path.join(profile,'state.json'),'utf8')).appliedWallpaperId).toBe('dusk'); // Ticks don't rewrite note images on disk.
  for(const p of wallpapers)await expect(p.locator('img').last()).toHaveAttribute('alt','海边散步');
  await bw.evaluate(w=>w.showInactive()); await button('暂停连播').click();
  await manager.getByLabel('换图间隔').selectOption('300');
  const p=wallpapers[0]; await p.emulateMedia({reducedMotion:'reduce'});
  await button('下一张壁纸').click(); expect((await state()).slideshow.playing).toBe(false);
  await expect(p.locator('img').last()).toHaveAttribute('alt','headland'); await expect(p.locator('img')).toHaveCount(1);
  expect(await p.evaluate(()=>document.getAnimations().length)).toBe(0);
  // A slow decode from an earlier step must not replace a newer selection.
  await p.evaluate(()=>{const original=HTMLImageElement.prototype.decode;HTMLImageElement.prototype.decode=async function(){await original.call(this);if(this.src.endsWith('/dusk.jpg'))await new Promise(r=>{window.__finishDecode=r;});};});
  await button('下一张壁纸').click(); await expect.poll(()=>p.evaluate(()=>!!window.__finishDecode)).toBe(true);
  await button('下一张壁纸').click(); await expect(p.locator('img')).toHaveAttribute('alt','海边散步');
  await p.evaluate(()=>window.__finishDecode()); await expect(p.locator('img')).toHaveAttribute('alt','海边散步');
  await button('播放此列表').click(); await expect(button('暂停连播')).toBeEnabled(); await bw.dispose(); await app.close(); app=undefined;
  await launch(); let saved=await state(); expect(saved.slideshow).toMatchObject({activeId:work.id,playing:true}); expect(saved.appliedWallpaperId).toBe('coast');
  expect(saved.slideshow.lists.map(l=>l.name)).toEqual(['工作','阅读']);
  await manager.evaluate(()=>window.wallnote.applyWallpaper('mist')); expect((await state()).slideshow.playing).toBe(false);
  const libraryButton=()=>manager.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'壁纸库',exact:true});
  await libraryButton().click();await button('管理壁纸').click();
  for(const name of ['山野来信','headland'])await manager.getByRole('checkbox',{name:`选择壁纸：${name}`,exact:true}).click();
  await button('删除（2）').click();await button('取消').click();expect((await state()).wallpapers.some(w=>w.id===photo)).toBe(true);
  await button('删除（2）').click();await button('确认删除').click();await expect(manager.getByRole('dialog')).toHaveCount(0);
  saved=await state();expect(saved.slideshow.lists.every(l=>!l.wallpaperIds.includes(photo))).toBe(true);
  expect(saved.hiddenBuiltinWallpaperIds).toContain('mist');expect(saved.favorites).not.toContain('mist');expect(saved.appliedWallpaperId).toBe('coast');
  expect(saved.wallpapers.some(w=>w.id===photo)).toBe(false);
  expect(await access(path.join(profile,'wallpapers',`${photo}.jpg`)).then(()=>false,e=>e.code==='ENOENT')).toBe(true);
  expect((await readFile(original)).equals(await readFile(path.resolve('public/wallpapers/headland.jpg')))).toBe(true);
  const backup=path.join(profile,'backup.json'); await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},backup);
  await manager.evaluate(()=>window.wallnote.exportBackup());expect(JSON.parse(await readFile(backup,'utf8')).slideshow).toBeUndefined();
  expect(JSON.parse(await readFile(backup,'utf8')).hiddenBuiltinWallpaperIds).toBeUndefined();
  await bw.dispose();await app.close();app=undefined;await launch();await libraryButton().click();
  await expect(button('预览壁纸：山野来信')).toHaveCount(0);await button('管理壁纸').click();await button('恢复内置壁纸').click();await button('完成').click();
  await expect(button('预览壁纸：山野来信')).toBeVisible();await expect(button('预览壁纸：headland')).toHaveCount(0);
  console.log(`Playlists and library passed: mixed batch deletion, cancel, original retained, restored built-ins, playback, crossfade and restart. Screenshot: ${profile}/player.png`);
} finally { await app?.close(); }
