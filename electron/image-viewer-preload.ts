import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('getViewedImage', () => ipcRenderer.invoke('note:viewer-image'));
