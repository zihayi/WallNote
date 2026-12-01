import { _electron as electron, expect } from '@playwright/test';
import { mkdir,mkdtemp,writeFile,unlink,readFile,readdir } from 'node:fs/promises';
import path from 'node:path';
import { configureEnvironment } from './environment.mjs';

configureEnvironment();await mkdir('test-results',{recursive:true});const dir=await mkdtemp(path.resolve('test-results','file-drawer-'));
const user=path.join(dir,'drawer-fixture','user'),pub=path.join(dir,'drawer-fixture','public');await Promise.all([mkdir(user,{recursive:true}),mkdir(pub,{recursive:true})]);
await Promise.all([writeFile(path.join(user,'Report.pdf'),'fixture'),writeFile(path.join(pub,'Demo.exe'),'not an executable'),mkdir(path.join(user,'Folder.txt')),writeFile(path.join(user,'Picture.png'),'fixture'),writeFile(path.join(user,'desktop.ini'),'fixture')]);
await writeFile(path.join(dir,'state.json'),JSON.stringify({version:1,notes:[],tasks:[],events:[],wallpapers:[],favorites:[],selectedWallpaperId:'mist',appliedWallpaperId:null,settings:{alwaysOnTop:false,launchAtLogin:false,desktopEnabled:true,layoutVersion:4,canvasModules:['drawer'],drawerMenuMode:'quick'}}));
const env={...process.env,WALLNOTE_DATA_DIR:dir,WALLNOTE_CREATE_MANAGER:'1'};for(const k of ['WALLNOTE_ENABLE_WIFI_RECEIVER','VITE_DEV_SERVER_URL','ELECTRON_RUN_AS_NODE','GITHUB_PERSONAL_ACCESS_TOKEN','DEEPSEEK_API_KEY'])delete env[k];let app,panel,manager;
const binary=process.env.WALLNOTE_TEST_INSTALLED_EXE||(process.argv.includes('--packaged')?path.resolve('release/win-unpacked/WallNote.exe'):'');
async function launch(){
  app=await electron.launch({...(binary?{executablePath:binary,args:[]}:{args:['.']}),env,timeout:45000});await app.firstWindow();
  await expect.poll(()=>app.windows().some(p=>p.url().includes('widget=drawer')),{timeout:30000}).toBe(true);
  panel=app.windows().find(p=>p.url().includes('widget=drawer'));manager=app.windows().find(p=>p.url().startsWith('file:')&&!new URL(p.url()).search);
}
try {
  await launch();
  const state=()=>panel.evaluate(()=>window.wallnote.getDrawer());
  await expect.poll(async()=>(await state()).items.length).toBe(4);
  await expect(panel.getByRole('switch',{name:'隐藏桌面图标'})).not.toBeChecked();
  await expect(panel.getByRole('button',{name:'选择Demo.exe',exact:true})).toBeVisible();
  const tabs=panel.getByRole('group',{name:'文件分类'});await tabs.getByRole('button',{name:/文档/}).evaluate(b=>b.click());
  await expect(panel.getByRole('button',{name:'选择Report.pdf',exact:true})).toBeVisible();
  await writeFile(path.join(user,'New.md'),'fixture');await expect.poll(async()=>(await state()).items.length,{timeout:7000}).toBe(5);
  await unlink(path.join(user,'New.md'));await expect.poll(async()=>(await state()).items.length,{timeout:7000}).toBe(4);
  await tabs.getByRole('button',{name:/文件夹/}).evaluate(b=>b.click());await expect(panel.getByRole('button',{name:'选择Folder.txt'})).toBeVisible();
  await tabs.getByRole('button',{name:/其他/}).evaluate(b=>b.click());await expect(panel.getByRole('button',{name:'选择Picture.png'})).toBeVisible();
  expect(await panel.evaluate(async()=>{try{await window.wallnote.openDrawerItem('arbitrary/path');return false;}catch{return true;}})).toBe(true);
  // Stub the OS action on this test-owned process: nothing is actually launched.
  await app.evaluate(({shell})=>{globalThis.__openedDrawer=[];globalThis.__revealedDrawer=[];shell.openPath=async p=>{globalThis.__openedDrawer.push(p);return '';};shell.showItemInFolder=p=>{globalThis.__revealedDrawer.push(p);};});
  const tile=panel.getByRole('button',{name:'选择Picture.png',exact:true});
  await tile.click();await expect(tile).toHaveAttribute('aria-pressed','true');expect(await app.evaluate(()=>globalThis.__openedDrawer)).toEqual([]);
  await tile.dblclick();await expect.poll(()=>app.evaluate(()=>globalThis.__openedDrawer)).toEqual([path.join(user,'Picture.png')]);
  await tile.focus();await panel.keyboard.press('Enter');await expect.poll(()=>app.evaluate(()=>globalThis.__openedDrawer.length)).toBe(2);
  await panel.keyboard.press('Escape');await expect(tile).toHaveAttribute('aria-pressed','false');
  await tile.click({button:'right'});const quick=panel.getByRole('menu',{name:'文件操作'});
  await quick.getByRole('menuitem',{name:'打开所在位置'}).click();await expect(quick).toHaveCount(0);
  expect(await app.evaluate(()=>globalThis.__revealedDrawer)).toEqual([path.join(user,'Picture.png')]);
  await tile.press('Shift+F10');await quick.getByRole('menuitem',{name:'打开',exact:true}).press('Enter');
  await expect.poll(()=>app.evaluate(()=>globalThis.__openedDrawer.length)).toBe(3);
  expect(await panel.evaluate(async()=>{try{await window.wallnote.showDrawerMenu('arbitrary/path',{x:.5,y:.5},false);return false;}catch{return true;}})).toBe(true);
  await manager.evaluate(()=>window.wallnote.desktopControl('showManager'));
  await manager.getByRole('button',{name:'偏好设置',exact:true}).click();const mode=manager.getByRole('combobox',{name:'文件右键菜单'});
  await expect(mode).toHaveValue('quick');await mode.selectOption('windows');await expect.poll(()=>panel.evaluate(()=>window.wallnote.getState().then(s=>s.settings.drawerMenuMode))).toBe('windows');

  const tab=name=>panel.getByTitle(name,{exact:true});
  const create=async name=>{
    await panel.getByRole('button',{name:'新建抽屉文件夹'}).click();await panel.getByRole('textbox',{name:'文件夹名称'}).fill(name);
    await panel.getByRole('button',{name:'创建',exact:true}).click();await expect(tab(name)).toBeVisible();
  };
  // Deliver actual pointer down/move/up events. In particular, holding over a
  // destination or hitting Escape must not save a move or accidentally open a file.
  const drag=async(from,to,cancel=false)=>{
    await to.scrollIntoViewIfNeeded();
    const a=await from.boundingBox(),b=await to.boundingBox();
    await panel.mouse.move(a.x+a.width/2,a.y+a.height/2);await panel.mouse.down();
    await panel.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:8});await expect(to).toHaveAttribute('data-drop','over');
    if(cancel)await panel.keyboard.press('Escape');await panel.mouse.up();
  };
  await create('工作');
  if(process.argv.includes('--screenshot')) {
    const image=path.join(dir,'drawer-folders.png');await panel.locator('.file-drawer-panel').screenshot({path:image});console.log(`Drawer preview: ${image}`);
  }
  await create('归档');
  const cards=await tabs.locator('[data-drawer-target]').evaluateAll(buttons=>buttons.map(b=>({name:b.title,rect:b.getBoundingClientRect().toJSON()})));
  expect(cards.map(c=>c.name)).toEqual(['应用','文档','文件夹','其他','工作','归档']);
  for (const [i,{rect}] of cards.entries()) {
    expect(Math.abs(rect.width-cards[0].rect.width)).toBeLessThan(1);
    expect([rect.y,rect.height]).toEqual([cards[0].rect.y,cards[0].rect.height]);
    if(i)expect(rect.x).toBeGreaterThanOrEqual(cards[i-1].rect.right-0.5);
  }
  const pin=panel.getByRole('button',{name:'置顶文件抽屉',exact:true});
  for(const pinned of [true,false]) {
    await pin.click();await expect(pin).toHaveAttribute('aria-pressed',String(pinned));await expect(pin).toHaveAttribute('aria-busy','false');
    await expect(tab('其他')).toHaveAttribute('aria-pressed','true');await expect(tile).toBeVisible();
  }
  // Pickup by keyboard uses the same targets; Escape without a drop keeps the item in place.
  await tile.press('Space');await expect(tab('工作')).toBeFocused();await panel.keyboard.press('Tab');await expect(tab('归档')).toBeFocused();
  await panel.keyboard.press('Enter');await expect(tile).toHaveCount(0);await tab('归档').click();
  await tile.press('Space');await expect(tab('其他')).toBeFocused();await panel.keyboard.press('Enter');await tab('其他').click();
  await drag(tile,tab('工作'),true);await expect(tile).toBeVisible();await expect(tab('工作')).toHaveText(/0$/);
  await drag(tile,tab('工作'));await expect(tile).toHaveCount(0);await expect(tab('其他')).toHaveText(/0$/);
  await tab('工作').click();await expect(tile).toBeVisible();await drag(tile,tab('归档'));await expect(tile).toHaveCount(0);
  await tab('归档').click();await drag(tile,tab('其他'));await expect(tile).toHaveCount(0);
  await tab('其他').click();await expect(tile).toBeVisible();await drag(tile,tab('归档'));
  expect(await app.evaluate(()=>globalThis.__openedDrawer.length)).toBe(3);
  await tab('归档').click();await panel.getByRole('button',{name:'重命名抽屉文件夹'}).click();
  await panel.getByRole('textbox',{name:'文件夹名称'}).fill('已归档');await panel.getByRole('button',{name:'保存',exact:true}).click();
  await expect(tab('已归档')).toHaveText(/1$/);
  await tile.dblclick();await expect.poll(()=>app.evaluate(()=>globalThis.__openedDrawer.at(-1))).toBe(path.join(user,'Picture.png'));
  await expect.poll(()=>app.evaluate(()=>globalThis.__openedDrawer.length)).toBe(4);

  await app.close();await launch(); // Same profile, freshly scanned desktop IDs.
  await expect(tab('已归档')).toHaveText(/1$/);await tab('已归档').click();
  await expect(panel.getByRole('button',{name:'选择Picture.png',exact:true})).toBeVisible();
  await panel.getByRole('button',{name:'移除抽屉文件夹'}).click();await panel.getByRole('button',{name:'移除',exact:true}).click();
  await expect(tab('已归档')).toHaveCount(0);await tab('其他').click();await expect(panel.getByRole('button',{name:'选择Picture.png',exact:true})).toBeVisible();
  expect(await readFile(path.join(user,'Picture.png'),'utf8')).toBe('fixture');
  expect((await readdir(user)).sort()).toEqual(['Folder.txt','Picture.png','Report.pdf','desktop.ini'].sort());
  await panel.getByRole('button',{name:'收起文件抽屉'}).evaluate(b=>b.click());await expect.poll(()=>manager.evaluate(()=>window.wallnote.getDrawer().then(v=>v.enabled))).toBe(false);
  expect((await manager.evaluate(()=>window.wallnote.getDrawer())).items).toHaveLength(0);
  console.log('File drawer passed: scan/watch, open/menu, drag between folders and back, cancel, rename/remove, persisted after restart; fixture files stayed in place.');
}finally{await app?.close();}
