import { useState } from 'react';
import { CheckCheck } from 'lucide-react';
import type { Action } from '../../shared/types';
import type { PanelProps } from '../module-views';
import { api, errorMessage } from '../api';
import { TaskInput, TaskRow } from './Tasks';
import { FrostedPanel } from './FrostedPanel';
import { sortTasks, taskMatches, type TaskFilter } from '../../shared/tasks';
import { useToday } from '../use-today';

export function DesktopTasks({ state, desktop = false }: PanelProps) {
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<TaskFilter>('active');
  const today = useToday();
  const completed = state.tasks.filter(t => t.completed).length;
  const tasks = sortTasks(state.tasks.filter(task=>taskMatches(task,filter,today)), 'due');
  async function run(action: Action) {
    try { await api.dispatch(action); setError(''); return true; }
    catch (cause) { setError(errorMessage(cause)); return false; }
  }
  return <FrostedPanel state={state} title="待办清单" widgetKey="tasks" icon={<CheckCheck size={18} />} desktop={desktop} className="desktop-tasks" onClose={desktop ? () => void run({ type: 'settings:update', changes: { showDesktopTasks: false } }) : undefined} actions={<span className="widget-count" title="已完成 / 全部">{completed} / {state.tasks.length}</span>}>
    <div className="progress-track"><div style={{ width: `${state.tasks.length ? completed / state.tasks.length * 100 : 0}%` }} /></div>
    <div className="desktop-task-filters" role="group" aria-label="筛选桌面待办">{([['active','待办'],['today','今天'],['overdue','逾期'],['completed','完成'],['all','全部']] as const).map(([id,label])=><button key={id} className={filter===id?'active':''} aria-pressed={filter===id} onClick={()=>setFilter(id)}>{label}{id==='overdue' && state.tasks.some(task=>taskMatches(task,id,today))?` ${state.tasks.filter(task=>taskMatches(task,id,today)).length}`:''}</button>)}</div>
    <div className="desktop-tasks-list">{tasks.length ? tasks.map(task => <TaskRow key={task.id} task={task} onAction={run} today={today} compact />) : <div className="planner-empty"><p>{filter==='active'?'待办已全部完成':filter==='today'?'今天没有到期待办':filter==='overdue'?'没有逾期待办':'暂无待办事项'}</p></div>}</div>
    <TaskInput onAction={run} compact />
    {error && <p className="widget-error" role="alert">{error}</p>}
  </FrostedPanel>;
}
