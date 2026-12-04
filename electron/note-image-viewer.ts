import { BrowserWindow, screen, type IpcMainInvokeEvent, type Rectangle } from 'electron';
import path from 'node:path';
import { release } from 'node:os';
import type { NoteImagePreview } from '../shared/types';

// The viewer can read only the snapshot used to open its own window, including
// one from a still-unsaved note. No image data goes in URLs or temporary files.
const snapshots = new Map<BrowserWindow, NoteImagePreview>();
export const isNoteImageViewer = (win: BrowserWindow) => snapshots.has(win);

export function viewerImage(event: IpcMainInvokeEvent): NoteImagePreview {
  const win = BrowserWindow.fromWebContents(event.sender);
  const image = win && snapshots.get(win);
  if (!image || event.senderFrame !== event.sender.mainFrame) throw new Error('请从图片查看窗读取图片。');
  return image;
}

export async function openImageWindow(image: NoteImagePreview, anchor: Rectangle, icon: string,
  secure: (win: BrowserWindow) => void, load: (win: BrowserWindow, query: Record<string,string>) => Promise<void>) {
  const area = screen.getDisplayMatching(anchor).workArea;
  const width = Math.min(960, area.width), height = Math.min(680, area.height);
  // System acrylic needs a DWM-backed window on Windows 11 22H2 and newer.
  const acrylic = process.platform === 'win32' && Number(release().split('.')[2]) >= 22621;
  const win = new BrowserWindow({width, height, x:area.x+Math.round((area.width-width)/2), y:area.y+Math.round((area.height-height)/2),
    minWidth:Math.min(width,340), minHeight:Math.min(height,220), frame:false, show:false, title:'图片查看', icon, backgroundColor:'#00000000',
    ...(acrylic ? {backgroundMaterial:'acrylic' as const} : {transparent:true}),
    webPreferences:{preload:path.join(__dirname,'image-viewer-preload.cjs'), sandbox:true, contextIsolation:true, nodeIntegration:false}});
  snapshots.set(win,image); secure(win); win.setMenu(null);
  win.once('closed', () => snapshots.delete(win));
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) { win.setAlwaysOnTop(true); win.show(); win.focus(); }
  });
  win.on('blur', () => { if (!win.isDestroyed()) win.setAlwaysOnTop(false); });
  try { await load(win,{viewer:'note-image',glass:acrylic?'acrylic':'tinted'}); }
  catch (error) { if (!win.isDestroyed()) { win.destroy(); throw error; } }
}
