import { useLayoutEffect, useRef } from 'react';
import { ImagePlus } from 'lucide-react';
import type { NoteImage } from '../../shared/types';
import { maxNoteImageNameLength } from '../../shared/note-images';
import { errorMessage } from '../api';
import { noteWritingView, type BodyPatch } from './note-writing-view';

async function loadImage(file: File): Promise<NoteImage> {
  if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) throw new Error('请选择 PNG、JPEG、WebP、GIF 或 BMP 图片。');
  const image = await createImageBitmap(file).catch(() => { throw new Error('这张图片无法读取，请重新选择。'); });
  try {
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(image.width * scale)); canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    let dataUrl = canvas.toDataURL('image/png');
    // Compression preference, not an admission limit.
    if (dataUrl.length > 2 * 1024 * 1024) dataUrl = canvas.toDataURL('image/webp', .85);
    if (dataUrl === 'data:,') throw new Error('图片编码失败。');
    return { id: crypto.randomUUID(), name: (file.name || '粘贴的图片').slice(0, maxNoteImageNameLength), dataUrl };
  } finally { image.close(); }
}

interface Props {
  content: string; images?: NoteImage[]; disabled?: boolean; onChange(patch: BodyPatch): void;
  onImportingChange(busy: boolean): void; onError(message: string): void; onFocus?():void; onBlur?():void;
}
export function NoteBody(props: Props) {
  const host=useRef<HTMLDivElement>(null), editor=useRef<ReturnType<typeof noteWritingView>|null>(null);
  const importing=useRef(false), latest=useRef(props); latest.current=props;
  const add=async (files:File[])=>{
    const doc=editor.current;
    if (!doc || latest.current.disabled || importing.current || !files.length) return;
    doc.prepare(); importing.current=true; latest.current.onImportingChange(true);
    try {
      const added:NoteImage[]=[];
      for (const f of files) { added.push(await loadImage(f)); if(editor.current!==doc)return; }
      latest.current.onError(''); doc.insert(added);
    } catch(e){if(editor.current===doc)latest.current.onError(errorMessage(e));}
    finally{if(editor.current===doc){doc.forget();importing.current=false;latest.current.onImportingChange(false);}}
  };
  useLayoutEffect(()=>{
    const p=latest.current, view=noteWritingView(host.current!,p.content,p.images??[],!!p.disabled,{
      change:patch=>latest.current.onChange(patch),error:message=>latest.current.onError(message),
      paste:files=>{editor.current?.remember();void add(files);},focus:()=>latest.current.onFocus?.(),blur:()=>latest.current.onBlur?.(),
    });
    editor.current=view;return ()=>{editor.current=null;view.destroy();};
  },[]);
  useLayoutEffect(()=>{editor.current?.sync(props.content,props.images??[],!!props.disabled);},[props.content,props.images,props.disabled]);
  return <div className="note-body"><div ref={host} className="note-writing"/>
    <label className={`note-image-insert${props.disabled?' disabled':''}`}><ImagePlus size={15} aria-hidden="true"/>
      <input type="file" aria-label="插入便签图片" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" multiple disabled={props.disabled}
        onClick={()=>editor.current?.remember()} onChange={event=>{const files=Array.from(event.target.files??[]);event.target.value='';void add(files);}}/>
    </label></div>;
}
