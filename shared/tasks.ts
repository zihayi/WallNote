import { dateKey, validDate } from './calendar';
import type { Task } from './types';

export const taskFilters = [
  ['all', '全部'], ['active', '未完成'], ['today', '今天'], ['overdue', '逾期'],
  ['priority', '重要'], ['completed', '已完成'],
] as const;
export type TaskFilter = typeof taskFilters[number][0];
export type TaskSort = 'priority' | 'newest' | 'due';

export function taskMatches(task: Task, filter: TaskFilter, today = dateKey()) {
  switch (filter) {
    case 'active': return !task.completed;
    case 'completed': return task.completed;
    case 'priority': return task.priority && !task.completed;
    case 'today': return !task.completed && task.dueDate === today;
    case 'overdue': return !task.completed && !!task.dueDate && task.dueDate < today;
    default: return true;
  }
}

export function sortTasks(tasks: Task[], sort: TaskSort = 'priority'): Task[] {
  return [...tasks].sort((a, b) => {
    if (sort === 'newest') return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    const completed = Number(a.completed) - Number(b.completed);
    const priority = Number(b.priority) - Number(a.priority);
    const due = (a.dueDate || '9999').localeCompare(b.dueDate || '9999');
    return completed || (sort === 'due' ? due || priority : priority || due) || Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
}

export function taskDueLabel(task: Task, today = dateKey()) {
  if (!task.dueDate) return '';
  if (task.completed) return task.dueDate;
  if (task.dueDate === today) return '今天到期';
  return task.dueDate < today ? `已逾期 · ${task.dueDate}` : `${task.dueDate} 到期`;
}

export function validTaskDetails(task: Record<string, unknown>): boolean {
  if (task.dueDate != null && !validDate(task.dueDate)) return false;
  if (task.description !== undefined && (typeof task.description !== 'string' || task.description.length > 5000)) return false;
  if (task.subtasks === undefined) return true;
  if (!Array.isArray(task.subtasks) || task.subtasks.length > 100) return false;
  const ids = new Set<string>();
  return task.subtasks.every(item => {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id) || ids.has(item.id) || typeof item.text !== 'string' || !item.text.trim() || item.text.length > 500 || typeof item.completed !== 'boolean') return false;
    ids.add(item.id); return true;
  });
}
