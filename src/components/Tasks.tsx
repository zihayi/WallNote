import { useState } from 'react';
import { CalendarDays, Check, ChevronDown, Flag, Pencil, Plus, Trash2 } from 'lucide-react';
import { createTask } from '../../shared/state';
import type { Action, Task } from '../../shared/types';
import { dateKey } from '../../shared/calendar';
import { taskDueLabel } from '../../shared/tasks';
import { TaskDetails } from './TaskDetails';
import './tasks.css';

export type RunAction = (action: Action) => Promise<boolean>;

export function TaskInput({ onAction, compact = false }: { onAction: RunAction; compact?: boolean }) {
  const [text, setText] = useState('');
  const [priority, setPriority] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dueDate, setDueDate] = useState('');
  const [dateOpen, setDateOpen] = useState(false);
  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await onAction({ type: 'task:add', task: {...createTask(text, priority),dueDate:dueDate||null} })) { setText(''); setPriority(false); setDueDate(''); setDateOpen(false); }
    setBusy(false);
  };
  return <form className={`task-compose ${compact ? 'compact' : ''}`} onSubmit={event => { event.preventDefault(); void submit(); }}><div className={`task-input ${compact ? 'compact' : ''}`}>
    <Plus size={18} /><input aria-label="新待办事项" disabled={busy} placeholder="添加待办事项" maxLength={500} value={text} onChange={event => setText(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&event.nativeEvent.isComposing)event.preventDefault();}}/>
    <button type="button" className={`icon-button ${dueDate?'active':''}`} disabled={busy} aria-label="设置新待办截止日期" title="截止日期" aria-expanded={dateOpen} onClick={()=>setDateOpen(!dateOpen)}><CalendarDays size={15}/></button>
    <button type="button" className={`icon-button priority-button ${priority ? 'is-priority' : ''}`} disabled={busy} aria-label="标记新任务为重要" title="重要任务" aria-pressed={priority} onClick={() => setPriority(!priority)}><Flag size={15} /></button>
    <button className={compact ? 'task-add-mini' : 'button primary'} disabled={!text.trim() || busy} aria-label="添加待办">{compact ? <span>添加</span> : '添加任务'}</button>
  </div>{dateOpen && <label className="task-compose-date">截止日期<input type="date" aria-label="新待办截止日期" min="1900-01-01" max="2100-12-31" disabled={busy} value={dueDate} onChange={event=>setDueDate(event.target.value)}/><button type="button" disabled={busy} onClick={()=>setDueDate('')}>清除</button></label>}</form>;
}

export function TaskRow({ task, onAction, compact = false, today = dateKey() }: { task: Task; onAction: RunAction; compact?: boolean; today?: string }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(task.text);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [detailsEditing, setDetailsEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const action = async (value: Action) => {
    if (busy) return false;
    setBusy(true);
    try { return await onAction(value); } finally { setBusy(false); }
  };
  const save = async () => {
    if (busy) return;
    if (!text.trim()) { setText(task.text); setEditing(false); return; }
    setBusy(true);
    if (await onAction({ type: 'task:update', id: task.id, text })) setEditing(false);
    setBusy(false);
  };
  return <div className={`task-item ${compact?'compact':''}`}><div className={`task-row ${task.completed ? 'completed' : ''} ${compact ? 'compact' : ''}`}>
    <button role="checkbox" disabled={busy} aria-checked={task.completed} aria-label={task.text} className="task-checkbox" onClick={() => void action({ type: 'task:toggle', id: task.id })}>{task.completed && <Check size={13} strokeWidth={3} />}</button>
    {editing ? <form className="task-edit-form" onSubmit={event => { event.preventDefault(); void save(); }}><input autoFocus aria-label="编辑待办内容" maxLength={500} value={text} onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { setText(task.text); setEditing(false); } }} /><button className="icon-button" disabled={busy} aria-label="保存待办"><Check size={16} /></button></form> : <span className="task-text" onDoubleClick={() => { setText(task.text); setEditing(true); }}>{task.text}</span>}
    {!editing && <div className="task-row-actions"><button disabled={busy} className={`icon-button priority-button ${task.priority ? 'is-priority' : ''}`} aria-label={`标记重要：${task.text}`} aria-pressed={task.priority} onClick={() => void action({ type: 'task:priority', id: task.id })}><Flag size={14} /></button>{!compact && <><button className="icon-button" aria-label={`编辑待办：${task.text}`} onClick={() => { setText(task.text); setEditing(true); }}><Pencil size={15} /></button><button className="icon-button danger-hover" aria-label={`删除待办：${task.text}`} onClick={() => setDeleting(true)}><Trash2 size={15} /></button></>}<button className={`icon-button task-expand ${expanded?'expanded':''}`} aria-label={`待办详情：${task.text}`} aria-expanded={expanded} onClick={()=>{setExpanded(!expanded);}}><ChevronDown size={15}/></button></div>}
  </div>
    {(task.dueDate || task.subtasks?.length) && <div className="task-metadata">{task.dueDate && <span className={!task.completed && task.dueDate<today?'overdue':task.dueDate===today&&!task.completed?'due-today':''}><CalendarDays size={11}/>{taskDueLabel(task,today)}</span>}{!!task.subtasks?.length && <span>子任务 {task.subtasks.filter(s=>s.completed).length} / {task.subtasks.length}</span>}</div>}
    {expanded && <div className="task-details">
      {detailsEditing ? <TaskDetails task={task} onAction={onAction} onClose={()=>setDetailsEditing(false)}/> : <>
        {task.description && <p className="task-description">{task.description}</p>}
        {task.subtasks?.map(item=><label className="task-subtask" key={item.id}><input type="checkbox" disabled={busy} checked={item.completed} aria-label={`子任务：${item.text}`} onChange={()=>void action({type:'task:subtaskToggle',id:task.id,subtaskId:item.id})}/><span className={item.completed?'done':''}>{item.text}</span></label>)}
        {!task.description && !task.subtasks?.length && <p className="task-detail-hint">添加备注和子任务，把下一步写清楚。</p>}
        <div className="task-detail-buttons"><button className="button small" onClick={()=>setDetailsEditing(true)}><Pencil size={13}/>编辑详情</button>{compact && <><button className="button small" onClick={()=>{setText(task.text);setEditing(true);}}>改名</button><button className="icon-button danger-hover" aria-label={`删除待办：${task.text}`} onClick={()=>setDeleting(true)}><Trash2 size={14}/></button></>}</div>
      </>}
    </div>}
    {deleting && <div className="task-delete-confirm" role="alertdialog" aria-label="删除待办"><span>删除这条待办及子任务？</span><button className="button small" disabled={busy} onClick={()=>setDeleting(false)}>取消</button><button className="button danger small" disabled={busy} onClick={()=>void action({type:'task:delete',id:task.id})}>确认删除待办</button></div>}
  </div>;
}
