import { useRef, useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import type { Task } from '../../shared/types';
import { dateKey, shiftDate } from '../../shared/calendar';
import type { RunAction } from './Tasks';

export function TaskDetails({ task, onAction, onClose }: { task: Task; onAction: RunAction; onClose(): void }) {
  const initial = useRef(task).current;
  const [description, setDescription] = useState(task.description ?? '');
  const [dueDate, setDueDate] = useState(task.dueDate ?? '');
  const [subtasks, setSubtasks] = useState(task.subtasks ?? []);
  const [newItem, setNewItem] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const add = () => {
    if (!newItem.trim() || subtasks.length >= 100) return;
    setSubtasks([...subtasks, { id: crypto.randomUUID(), text: newItem.trim(), completed: false }]); setNewItem('');
  };
  const save = async () => {
    if (busy) return;
    const items = newItem.trim() ? [...subtasks, { id: crypto.randomUUID(), text: newItem.trim(), completed: false }] : subtasks;
    if (items.some(item => !item.text.trim()) || items.length > 100) { setError('子任务不能为空，最多添加 100 条。'); return; }
    const changes: Partial<Pick<Task, 'description' | 'dueDate' | 'subtasks'>> = {};
    if (description !== (initial.description ?? '')) changes.description = description;
    if (dueDate !== (initial.dueDate ?? '')) changes.dueDate = dueDate || null;
    if (JSON.stringify(items) !== JSON.stringify(initial.subtasks ?? [])) {
      // Preserve checkbox changes from another window while editing names/details.
      changes.subtasks = items.map(item => ({ ...item, text: item.text.trim(), completed: task.subtasks?.find(current => current.id === item.id)?.completed ?? item.completed }));
    }
    setBusy(true);
    try { if (await onAction({ type: 'task:edit', id: task.id, changes })) onClose(); }
    finally { setBusy(false); }
  };
  return <form className="task-details-editor" aria-label={`编辑详情：${task.text}`} onSubmit={event=>{event.preventDefault();void save();}} onKeyDown={event=>{if(event.key==='Escape' && !event.nativeEvent.isComposing && !busy){event.stopPropagation();onClose();}}}>
    <fieldset disabled={busy}>
      <label>截止日期<input type="date" aria-label="待办截止日期" min="1900-01-01" max="2100-12-31" value={dueDate} onChange={event=>setDueDate(event.target.value)}/></label>
      <div className="task-date-shortcuts"><button type="button" onClick={()=>setDueDate(dateKey())}>今天</button><button type="button" onClick={()=>setDueDate(shiftDate(dateKey(),1))}>明天</button><button type="button" onClick={()=>setDueDate('')}>无截止日期</button></div>
      <label>备注<textarea aria-label="待办备注" maxLength={5000} placeholder="补充背景、链接或执行要点" value={description} onChange={event=>setDescription(event.target.value)}/></label>
      <div className="subtask-heading">子任务 <span>{subtasks.length} / 100</span></div>
      {subtasks.map((item,index)=><div className="subtask-edit-row" key={item.id}><input aria-label={`子任务 ${index+1}`} maxLength={500} value={item.text} onChange={event=>setSubtasks(subtasks.map(s=>s.id===item.id?{...s,text:event.target.value}:s))}/><button type="button" className="icon-button danger-hover" aria-label={`移除子任务 ${index+1}`} onClick={()=>setSubtasks(subtasks.filter(s=>s.id!==item.id))}><Trash2 size={14}/></button></div>)}
      <div className="subtask-edit-row"><input aria-label="新子任务" placeholder="拆成一个可执行的小步骤" maxLength={500} disabled={subtasks.length>=100} value={newItem} onChange={event=>setNewItem(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();add();}}}/><button type="button" className="icon-button" aria-label="添加子任务" disabled={!newItem.trim()||subtasks.length>=100} onClick={add}><Plus size={16}/></button></div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="task-detail-buttons"><button type="button" className="button small" onClick={onClose}>取消</button><button className="button primary small"><Check size={13}/>{busy?'保存中…':'保存详情'}</button></div>
    </fieldset>
  </form>;
}
