import { expect, it } from 'vitest';
import { editDrawerFolders as edit, groupDrawerItems, type DrawerFolder } from '../shared/drawer-folders';
import type { DrawerItem } from '../shared/drawer';
import { createInitialState, isValidState } from '../shared/state';
import { stateForView, viewInputs } from '../shared/renderer-state';
import { widgetAllows } from '../electron/widget-actions';

const work = '00000000-0000-4000-8000-000000000001', done = '00000000-0000-4000-8000-000000000002';
const user: DrawerItem = { id: 'a'.repeat(32), name: '报价单.pdf', origin: 'user', category: 'document', iconVersion: 1, extension: 'pdf', shortcut: false };
const sameName: DrawerItem = { ...user, id: 'b'.repeat(32), origin: 'public' };
const scan = [user, sameName];
const move = (folders: DrawerFolder[], folderId: string | null) => edit(folders, { type: 'drawer:move', id: user.id, folderId });

it('moves only the dropped ID, including between folders and back to automatic classification', () => {
  let folders = edit([], { type: 'drawer:create', id: work, name: ' 工作 ' });
  folders = edit(folders, { type: 'drawer:create', id: done, name: '完成' });
  folders = move(folders, work);
  let groups = groupDrawerItems(scan, folders);
  expect(groups.get(work)).toEqual([user]);
  expect(groups.get('document')).toEqual([sameName]);
  expect(groupDrawerItems([sameName], folders).get(work)).toEqual([]); // Temporarily missing from the scan.
  folders = move(folders, done);
  folders = edit(folders, { type: 'drawer:rename', id: done, name: '归档' });
  groups = groupDrawerItems(scan, JSON.parse(JSON.stringify(folders)));
  expect(groups.get(work)).toEqual([]);
  expect(groups.get(done)).toEqual([user]);
  expect(groupDrawerItems(scan, move(folders, null)).get('document')).toEqual(scan);
  expect(groupDrawerItems(scan, edit(folders, { type: 'drawer:remove', id: done })).get('document')).toEqual(scan);
});

it('accepts old profiles and rejects ambiguous or invalid assignments', () => {
  const state = createInitialState(), folders = move(edit([], { type: 'drawer:create', id: work, name: '工作' }), work);
  expect(isValidState(state)).toBe(true);
  expect(isValidState({ ...state, drawerFolders: folders })).toBe(true);
  expect(() => edit(folders, { type: 'drawer:create', id: done, name: '工作' })).toThrow();
  expect(() => edit(folders, { type: 'drawer:rename', id: work, name: ' 文档 ' })).toThrow();
  expect(() => move(folders, done)).toThrow();
  expect(isValidState({ ...state, drawerFolders: [...folders, { ...folders[0], id: done, name: '重复归属' }] })).toBe(false);
  expect(isValidState({ ...state, drawerFolders: [{ ...folders[0], itemIds: ['C:\\Desktop\\报价单.pdf'] }] })).toBe(false);
});

it('only sends organization changes to the drawer and its manager', () => {
  const state = createInitialState(), action = { type: 'drawer:create' as const, id: work, name: '工作' };
  const next = { ...state, drawerFolders: edit([], action) };
  for (const view of ['drawer', 'tasks', 'wallpaper'] as const) {
    expect(widgetAllows(view, view, action)).toBe(view === 'drawer');
    if (view === 'drawer') expect(viewInputs(next, view)).not.toEqual(viewInputs(state, view));
    else expect(viewInputs(next, view)).toEqual(viewInputs(state, view));
    expect(stateForView(next, view).drawerFolders).toBe(view === 'drawer' ? next.drawerFolders : undefined);
  }
});
