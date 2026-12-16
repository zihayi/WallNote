import { chromium, _electron as electron, expect } from '@playwright/test';
import { preview } from 'vite';
import { access, mkdir, mkdtemp, readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { configureEnvironment } from './environment.mjs';
import { pasteNoteImages, replaceNoteBody } from './note-editing.mjs';

const native=process.argv.includes('--native');
await mkdir('test-results',{recursive:true});
let browser,server,app,page,profile;
const errors=[];
const watch=p=>p.on('pageerror',error=>errors.push(error.message));
const state=()=>page.evaluate(()=>window.wallnote?window.wallnote.getState():JSON.parse(localStorage.getItem('wallnote.preview.v1')));
const nav=name=>page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name,exact:true});
try {
  if(native){
    configureEnvironment(); profile=await mkdtemp(path.resolve('test-results','productivity-'));
    app=await electron.launch({args:['.'],env:{...process.env,WALLNOTE_DATA_DIR:profile,WALLNOTE_SHOW_MANAGER:'1',WALLNOTE_CREATE_MANAGER:'1'},timeout:60000});
    app.on('window',watch);await app.firstWindow();
    await expect.poll(()=>{page=app.windows().find(p=>p.url().startsWith('file:')&&!new URL(p.url()).search);return !!page;}).toBe(true);
    await app.evaluate(({BrowserWindow})=>{for(const win of BrowserWindow.getAllWindows())if(!new URL(win.webContents.getURL()).search)win.setSize(1280,960);});
  }else{
    server=await preview({preview:{host:'127.0.0.1',port:4179,strictPort:true}});
    let executablePath;
    for(const candidate of [process.env.WALLNOTE_BROWSER,'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].filter(Boolean)){try{await access(candidate);executablePath=candidate;break;}catch{}}
    browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});
    page=await browser.newPage({viewport:{width:1280,height:960},reducedMotion:'reduce'});watch(page);
    await page.goto('http://127.0.0.1:4179');
  }
  await expect(page.getByRole('heading',{level:1})).toHaveText('桌面工作台');
  await nav('便签').click();
  await page.locator('.page-heading').getByRole('button',{name:'新建便签',exact:true}).click();
  await page.getByRole('textbox',{name:'便签标题'}).fill('功能验收便签');
  const body=page.getByRole('textbox',{name:'便签内容'});
  await replaceNoteBody(body,'- [ ] 蔬菜水果\n- [ ] 日常用品\n- [ ] 其他\n');
  await expect(body.getByRole('checkbox')).toHaveCount(3);
  const first=body.getByRole('checkbox',{name:'便签待办：蔬菜水果',exact:true});
  await first.click();await expect(first).toBeChecked();
  await expect(page.getByLabel('便签待办已完成 1 / 3',{exact:true})).toBeVisible();
  await body.press('Control+z');await expect(first).not.toBeChecked();
  await body.press('Control+y');await expect(first).toBeChecked();
  await body.press('Control+End');await page.keyboard.insertText('- [ ] 新事项');await body.press('Enter');await page.keyboard.insertText('继续事项');
  await expect(body.getByRole('checkbox',{name:'便签待办：继续事项'})).toBeVisible();
  const png=await sharp({create:{width:120,height:36,channels:3,background:'#91ac9a'}}).png().toBuffer();
  await pasteNoteImages(body,png,'清单图片.png');await expect(body.getByRole('img',{name:'清单图片.png'})).toBeVisible();
  await page.getByRole('textbox',{name:'便签标签'}).fill('工作，计划，工作');
  await page.screenshot({path:`test-results/productivity-editor${native?'-native':''}.png`});
  await page.getByRole('button',{name:'保存便签',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  let saved=(await state()).notes.find(n=>n.title==='功能验收便签');
  expect(saved.tags).toEqual(['工作','计划']);expect(saved.content).toContain('- [x] 蔬菜水果');expect(saved.images).toHaveLength(1);
  await page.getByRole('textbox',{name:'搜索便签',exact:true}).fill('继续事项');await expect(page.locator('.note-card')).toHaveCount(1);
  await page.getByRole('textbox',{name:'搜索便签',exact:true}).fill('');
  await page.getByRole('combobox',{name:'按标签筛选便签'}).selectOption('工作');await expect(page.locator('.note-card')).toHaveCount(1);
  await page.getByRole('button',{name:'复制便签：功能验收便签',exact:true}).click();await expect(page.locator('.note-card')).toHaveCount(2);
  await page.getByRole('button',{name:'归档便签：功能验收便签',exact:true}).click();await expect(page.locator('.note-card')).toHaveCount(1);
  await page.getByRole('button',{name:/^已归档/}).click();await expect(page.getByRole('button',{name:'编辑便签：功能验收便签',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'恢复便签：功能验收便签',exact:true}).click();await expect(page.locator('.note-card')).toHaveCount(0);
  await page.getByRole('button',{name:/^全部便签/}).click();await page.getByRole('combobox',{name:'按标签筛选便签'}).selectOption('');

  // Exercise toolbar selection preservation and portable formatting.
  await page.locator('.page-heading').getByRole('button',{name:'新建便签',exact:true}).click();
  await page.getByRole('textbox',{name:'便签标题'}).fill('排版验收');await replaceNoteBody(body,'重点文字');
  await body.press('Control+a');await page.getByRole('button',{name:'粗体（Ctrl + B）',exact:true}).click();
  await expect(body.locator('.note-bold')).toHaveText('重点文字');
  await page.getByRole('button',{name:'撤销',exact:true}).click();await expect(body).toHaveText('重点文字');
  await page.getByRole('button',{name:'重做',exact:true}).click();
  await page.getByRole('button',{name:'斜体（Ctrl + I）',exact:true}).click();
  await expect(body.locator('.note-italic')).toHaveText('重点文字');await expect(body.locator('.note-bold')).toHaveText('重点文字');
  await page.getByRole('button',{name:'粗体（Ctrl + B）',exact:true}).click();await expect(body.locator('.note-bold')).toHaveCount(0);
  await expect(body.locator('.note-italic')).toHaveText('重点文字');
  await page.getByRole('button',{name:'斜体（Ctrl + I）',exact:true}).click();await expect(body.locator('.note-italic')).toHaveCount(0);
  const textSize=await body.locator('.cm-line').evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
  for(const [level,ratio] of [['1',1.65],['2',1.4],['3',1.2],['0',1]]){
    await page.getByRole('combobox',{name:'段落样式'}).selectOption(level);
    await expect(body).toHaveText('重点文字');
    expect(await body.locator('.cm-line').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(textSize*ratio,1);
  }
  await page.getByRole('button',{name:'待办清单（Ctrl + Shift + 9）',exact:true}).click();
  await expect(body.getByRole('checkbox',{name:'便签待办：重点文字'})).toBeVisible();
  await body.press('Control+a');await body.press('Backspace');
  await page.getByRole('button',{name:'粗体（Ctrl + B）',exact:true}).click();await page.getByRole('button',{name:'斜体（Ctrl + I）',exact:true}).click();
  await body.pressSequentially('typed');
  await expect(body).toHaveText('typed');await expect(body.locator('.note-bold')).toHaveText('typed');await expect(body.locator('.note-italic')).toHaveText('typed');
  await page.getByRole('combobox',{name:'段落样式'}).selectOption('1');
  await page.screenshot({path:`test-results/productivity-formatting${native?'-native':''}.png`});
  await body.press('Control+a');await body.press('Backspace');
  await page.getByRole('button',{name:'粗体（Ctrl + B）',exact:true}).click();
  await body.dispatchEvent('compositionstart',{data:''});await page.keyboard.insertText('中文输入');await body.dispatchEvent('compositionend',{data:'中文输入'});
  await expect(body).toHaveText('中文输入');await expect(body.locator('.note-bold')).toHaveText('中文输入');
  await page.getByRole('button',{name:'保存便签',exact:true}).click();

  await nav('待办清单').click();
  const today=await page.evaluate(()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;});
  await page.getByRole('textbox',{name:'新待办事项'}).fill('完整待办验收');
  await page.getByRole('button',{name:'设置新待办截止日期'}).click();await page.getByLabel('新待办截止日期',{exact:true}).fill(today);
  await page.getByRole('button',{name:'添加待办',exact:true}).click();
  const row=page.locator('.full-task-list .task-item').filter({has:page.getByRole('checkbox',{name:'完整待办验收',exact:true})});
  await expect(row.getByText('今天到期',{exact:true})).toBeVisible();
  await row.getByRole('button',{name:'待办详情：完整待办验收'}).click();await row.getByRole('button',{name:'编辑详情',exact:true}).click();
  await row.getByRole('textbox',{name:'待办备注'}).fill('用于验证搜索和持久化的详细背景');
  await row.getByRole('textbox',{name:'新子任务'}).fill('准备材料');await row.getByRole('button',{name:'添加子任务'}).click();
  await row.getByRole('textbox',{name:'新子任务'}).fill('检查结果');await row.getByRole('button',{name:'保存详情',exact:true}).click();
  await expect(row.getByRole('checkbox',{name:'子任务：准备材料'})).toBeVisible();
  await row.getByRole('checkbox',{name:'子任务：准备材料'}).click();await expect(row.getByText('子任务 1 / 2',{exact:true})).toBeVisible();
  await row.getByRole('checkbox',{name:'完整待办验收',exact:true}).click();await expect(row.getByRole('checkbox',{name:'子任务：检查结果'})).toBeChecked();
  await row.getByRole('checkbox',{name:'子任务：准备材料'}).click();await expect(row.getByRole('checkbox',{name:'完整待办验收',exact:true})).not.toBeChecked();
  await page.getByRole('textbox',{name:'搜索待办',exact:true}).fill('详细背景');await expect(page.locator('.full-task-list .task-item')).toHaveCount(1);
  await page.getByRole('textbox',{name:'搜索待办',exact:true}).fill('');
  await page.locator('.tabs').getByRole('button',{name:/^今天/}).click();await expect(page.locator('.full-task-list .task-item')).toHaveCount(1);
  await row.getByRole('button',{name:'编辑详情',exact:true}).click();await row.getByLabel('待办截止日期',{exact:true}).fill('2000-01-01');await row.getByRole('button',{name:'保存详情',exact:true}).click();
  await expect(page.locator('.full-task-list .task-item')).toHaveCount(0);
  await page.locator('.tabs').getByRole('button',{name:/^逾期/}).click();await expect(row).toBeVisible();
  await page.screenshot({path:`test-results/productivity-tasks${native?'-native':''}.png`});
  await page.reload();await nav('待办清单').click();await expect(row.getByText('已逾期 · 2000-01-01',{exact:true})).toBeVisible();
  await row.getByRole('button',{name:'待办详情：完整待办验收'}).click();await expect(row.getByRole('checkbox',{name:'子任务：检查结果'})).toBeChecked();
  await expect(row.getByText('用于验证搜索和持久化的详细背景',{exact:true})).toBeVisible();

  if(native){
    await nav('便签').click();await page.getByRole('button',{name:'贴到桌面：功能验收便签',exact:true}).click();
    let note;await expect.poll(()=>{note=app.windows().find(p=>new URL(p.url()).searchParams.get('note')===saved.id);return !!note;}).toBe(true);
    const check=note.getByRole('checkbox',{name:'便签待办：蔬菜水果',exact:true});await expect(check).toBeChecked();await check.click();
    await expect.poll(async()=>(await state()).notes.find(n=>n.id===saved.id).content).toContain('- [ ] 蔬菜水果');
    const tasks=app.windows().find(p=>new URL(p.url()).searchParams.get('widget')==='tasks');
    await tasks.getByRole('button',{name:/^逾期/}).click();
    await tasks.getByRole('button',{name:'待办详情：完整待办验收'}).click();await tasks.getByRole('checkbox',{name:'子任务：准备材料'}).click();
    await expect.poll(async()=>(await state()).tasks.find(t=>t.text==='完整待办验收').subtasks.every(s=>s.completed)).toBe(true);
    await note.getByRole('button',{name:'归档当前便签'}).click();
    await expect.poll(async()=>(await state()).notes.find(n=>n.id===saved.id)).toMatchObject({archived:true,pinned:false});
    const backup=path.join(profile,'productivity-backup.json');
    await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});},backup);
    await page.evaluate(()=>window.wallnote.exportBackup());
    const snapshot=JSON.parse(await readFile(backup,'utf8'));
    await page.evaluate(id=>window.wallnote.dispatch({type:'note:delete',id}),saved.id);
    await page.evaluate(()=>window.wallnote.restoreBackup());
    const restored=await state();expect(restored.notes).toEqual(snapshot.notes);expect(restored.tasks).toEqual(snapshot.tasks);
    await app.close();app=await electron.launch({args:['.'],env:{...process.env,WALLNOTE_DATA_DIR:profile,WALLNOTE_SHOW_MANAGER:'1'},timeout:60000});await app.firstWindow();
    await expect.poll(()=>{page=app.windows().find(p=>p.url().startsWith('file:')&&!new URL(p.url()).search);return !!page;}).toBe(true);
    await expect.poll(async()=>(await state()).notes.find(n=>n.id===saved.id)).toMatchObject({archived:true,tags:['工作','计划']});
  }else{
    await nav('工作台').click();const panel=page.locator('.floating-note,.empty-notes-panel').first();
    await panel.getByRole('button',{name:'新建便签',exact:true}).click();
    await replaceNoteBody(page.locator('.floating-note').getByRole('textbox',{name:'便签内容'}),'- [ ] 最重要的一件事\n- [ ] 下一步行动\n');
    await expect(page.locator('.floating-note').getByRole('checkbox')).toHaveCount(2);
    await page.locator('.floating-note').getByRole('checkbox').first().click();
    await expect.poll(async()=>(await state()).notes[0].content).toContain('- [x] 最重要的一件事');
    await page.setViewportSize({width:390,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:'test-results/productivity-narrow.png',fullPage:true});
  }
  expect(errors).toEqual([]);
  console.log(`Productivity ${native?'Electron':'browser'} smoke passed: checklist/undo/list continuation/images, formatting, tags/search/copy/archive, deadlines/subtasks/filters/persistence, ${native?'native widget IPC and backup restore/restart':'desktop autosave and narrow layout'}.`);
}catch(error){if(page&&!page.isClosed())await page.screenshot({path:`test-results/productivity-failure${native?'-native':''}.png`,fullPage:true}).catch(()=>{});throw error;}
finally {await app?.close();await browser?.close();if(server)await new Promise(resolve=>server.httpServer.close(resolve));}
