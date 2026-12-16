import { useLayoutEffect, useRef, useState } from 'react';
import type { NoteImage } from '../../shared/types';
import { maxNoteImageNameLength } from '../../shared/note-images';
import { noteFontSize } from '../../shared/state';
import { errorMessage } from '../api';
import { noteWritingView, type BodyPatch } from './note-writing-view';
import { Bold, CalendarDays, CheckSquare, Italic, List, ListOrdered, Redo2, Strikethrough, Undo2 } from 'lucide-react';
import { checklistProgress } from '../../shared/notes';
import type { NoteFormat } from './note-format';

const tools: { command: NoteFormat | 'undo' | 'redo'; label: string; icon: typeof Bold }[] = [
  { command: 'checklist', label: '待办清单（Ctrl + Shift + 9）', icon: CheckSquare },
  { command: 'bold', label: '粗体（Ctrl + B）', icon: Bold },
  { command: 'italic', label: '斜体（Ctrl + I）', icon: Italic },
  { command: 'strike', label: '删除线', icon: Strikethrough },
  { command: 'bullet', label: '无序列表', icon: List },
  { command: 'number', label: '有序列表', icon: ListOrdered },
  { command: 'date', label: '插入今天日期', icon: CalendarDays },
  { command: 'undo', label: '撤销', icon: Undo2 },
  { command: 'redo', label: '重做', icon: Redo2 },
];

async function loadImage(file: File): Promise<NoteImage> {
  if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) throw new Error('请粘贴 PNG、JPEG、WebP、GIF 或 BMP 图片。');
  const image = await createImageBitmap(file).catch(() => { throw new Error('这张图片无法读取，请重新复制后粘贴。'); });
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
  content: string; images?: NoteImage[]; fontSize?: number; disabled?: boolean; onChange(patch: BodyPatch): void;
  onImportingChange(busy: boolean): void; onError(message: string): void; onFocus?():void; onBlur?():void;
}
export function NoteBody(props: Props) {
  const host=useRef<HTMLDivElement>(null), editor=useRef<ReturnType<typeof noteWritingView>|null>(null);
  const [formatState,setFormatState]=useState({heading:0,bold:false,italic:false,strike:false});
  const importing=useRef(false), latest=useRef(props); latest.current=props;
  const size = props.fontSize ?? noteFontSize.initial, currentSize = useRef(size);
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
      paste:files=>{void add(files);},focus:()=>latest.current.onFocus?.(),blur:()=>latest.current.onBlur?.(),
      formatState:value=>setFormatState(previous=>Object.keys(value).every(key=>value[key as keyof typeof value]===previous[key as keyof typeof previous])?previous:value),
    });
    editor.current=view;return ()=>{editor.current=null;view.destroy();};
  },[]);
  useLayoutEffect(()=>{editor.current?.sync(props.content,props.images??[],!!props.disabled);},[props.content,props.images,props.disabled]);
  useLayoutEffect(()=>{currentSize.current = size; editor.current?.measure();},[size]);
  useLayoutEffect(()=>{
    const element = host.current!;
    let lastStep = -Infinity, lastDirection = 0;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey || !event.deltaY) return;
      event.preventDefault(); event.stopPropagation();
      if (latest.current.disabled) return;
      const direction = event.deltaY < 0 ? 1 : -1;
      // A precision touchpad can emit many tiny deltas for a single wheel step.
      if (event.deltaMode === 0 && Math.abs(event.deltaY) < 20 && direction === lastDirection && event.timeStamp - lastStep < 70) return;
      const next = Math.max(noteFontSize.min, Math.min(noteFontSize.max, currentSize.current + direction));
      if (next === currentSize.current) return;
      lastStep = event.timeStamp; lastDirection = direction; currentSize.current = next;
      latest.current.onChange({fontSize: next});
    };
    // React delegates wheel passively; this listener can cancel browser zoom even over a picture widget.
    element.addEventListener('wheel', wheel, {passive: false, capture: true});
    return () => element.removeEventListener('wheel', wheel, true);
  },[]);
  const progress = checklistProgress(props.content);
  return <div className="note-body">
    <div className="note-toolbar" role="group" aria-label="便签编辑工具"><select aria-label="段落样式" title="标题大小" disabled={props.disabled} value={formatState.heading} onChange={event=>editor.current?.command((['paragraph','heading','heading2','heading3'] as const)[Number(event.target.value)])}><option value="0">正文</option><option value="1">大标题</option><option value="2">中标题</option><option value="3">小标题</option></select>{tools.map(({command,label,icon:Icon})=><button key={command} type="button" className="icon-button" disabled={props.disabled} title={label} aria-label={label} aria-pressed={command==='bold'||command==='italic'||command==='strike'?formatState[command]:undefined} onMouseDown={event=>event.preventDefault()} onClick={()=>editor.current?.command(command)}><Icon size={14}/></button>)}</div>
    {progress.total > 0 && <div className="note-check-progress" aria-label={`便签待办已完成 ${progress.completed} / ${progress.total}`}><span>待办 {progress.completed} / {progress.total}</span><progress max={progress.total} value={progress.completed}/></div>}
    <div ref={host} className="note-writing" style={{fontSize:size}}/>
  </div>;
}
