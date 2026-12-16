import { describe, expect, it } from 'vitest';
import { createInitialState, createTask, isValidState, reduceState } from '../shared/state';
import { sortTasks, taskDueLabel, taskMatches } from '../shared/tasks';
import { widgetAllows } from '../electron/widget-actions';
import { stateForView } from '../shared/renderer-state';
import type { Task } from '../shared/types';

describe('task details and dates', () => {
  it('uses local calendar dates for today and overdue, excludes completed, sorts undated tasks last', () => {
    const today='2028-02-29';
    const tasks:Task[]=[{...createTask('无日期'),id:'none'},{...createTask('今天'),id:'today',dueDate:today},{...createTask('逾期'),id:'late',dueDate:'2028-02-28'},{...createTask('完成'),id:'done',dueDate:'2028-02-20',completed:true}];
    expect(tasks.filter(t=>taskMatches(t,'today',today)).map(t=>t.id)).toEqual(['today']);
    expect(tasks.filter(t=>taskMatches(t,'overdue',today)).map(t=>t.id)).toEqual(['late']);
    expect(sortTasks(tasks,'due').map(t=>t.id)).toEqual(['late','today','none','done']);
    expect(tasks[0].id).toBe('none');expect(taskDueLabel(tasks[1],today)).toBe('今天到期');
  });
  it('completes subtasks with parent, reopens parent on unchecking a subtask, and preserves unrelated fields', () => {
    let state=createInitialState();const id=state.tasks[0].id;
    state=reduceState(state,{type:'task:edit',id,changes:{description:'备注',dueDate:'2028-02-29',subtasks:[{id:'a',text:'一步',completed:false},{id:'b',text:'二步',completed:false}]}});
    state=reduceState(state,{type:'task:toggle',id});expect(state.tasks[0].subtasks?.every(t=>t.completed)).toBe(true);
    state=reduceState(state,{type:'task:subtaskToggle',id,subtaskId:'a'});expect(state.tasks[0].completed).toBe(false);
    state=reduceState(state,{type:'task:edit',id,changes:{dueDate:null}});
    expect(state.tasks[0]).toMatchObject({description:'备注',dueDate:null,priority:true});
    expect(isValidState(JSON.parse(JSON.stringify(state)))).toBe(true);
    expect(stateForView(state,'tasks').tasks[0]).toEqual(state.tasks[0]);
    expect(widgetAllows('tasks','tasks',{type:'task:edit',id,changes:{description:'桌面可编辑'}})).toBe(true);
    expect(widgetAllows('note','note:welcome',{type:'task:edit',id,changes:{description:'禁止跨模块'}})).toBe(false);
  });
  it('rejects bad dates, empty/duplicate subtasks and corrupted optional fields', () => {
    const state=createInitialState(),id=state.tasks[0].id;
    for(const changes of [{dueDate:'2027-02-29'},{dueDate:'2028-13-01'},{dueDate:''},{description:123},{subtasks:[{id:'a',text:' ',completed:false}]},{subtasks:[{id:'a',text:'一',completed:false},{id:'a',text:'二',completed:false}]}]) {
      expect(isValidState({...state,tasks:[{...state.tasks[0],...changes}]})).toBe(false);
    }
    expect(()=>reduceState(state,{type:'task:edit',id,changes:{dueDate:'2027-02-29'}})).toThrow('截止日期');
    expect(isValidState(state)).toBe(true);
  });
});
