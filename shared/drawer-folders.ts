import { drawerNames, type DrawerItem } from './drawer';

// Membership uses the scanner's opaque, path-derived IDs. A missing desktop item
// is not displayed, but a partial scan must not erase its saved assignment.
export interface DrawerFolder { id: string; name: string; itemIds: string[] }
export type DrawerFolderAction =
  | { type: 'drawer:create' | 'drawer:rename'; id: string; name: string }
  | { type: 'drawer:remove'; id: string }
  | { type: 'drawer:move'; id: string; folderId: string | null };

const maxFolders = 32, maxAssignments = 16000;
export const drawerFolderNameLimit = 32;
const folderId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
const itemId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);
const validName = (v: unknown): v is string => typeof v === 'string' && !!v && v === v.trim() && v.length <= drawerFolderNameLimit && !/[\u0000-\u001f\u007f]/.test(v);
const builtInNames: ReadonlySet<string> = new Set(Object.values(drawerNames));

export function validDrawerFolders(value: unknown): value is DrawerFolder[] {
  if (!Array.isArray(value) || value.length > maxFolders) return false;
  const ids = new Set<string>(), names = new Set(builtInNames), assigned = new Set<string>();
  for (const f of value) {
    if (!f || !folderId(f.id) || ids.has(f.id) || !validName(f.name) || names.has(f.name.toLowerCase()) || !Array.isArray(f.itemIds) || assigned.size + f.itemIds.length > maxAssignments) return false;
    ids.add(f.id); names.add(f.name.toLowerCase());
    for (const id of f.itemIds) {
      if (!itemId(id) || assigned.has(id)) return false;
      assigned.add(id);
    }
  }
  return true;
}

export function editDrawerFolders(folders: DrawerFolder[], a: DrawerFolderAction): DrawerFolder[] {
  if (a.type === 'drawer:move') {
    if (!itemId(a.id)) throw new Error('无效的桌面项目。');
    const target = folders.find(f => f.id === a.folderId);
    if (a.folderId !== null && !target) throw new Error('目标文件夹已移除。');
    const source = folders.find(f => f.itemIds.includes(a.id));
    if (source === target) return folders;
    if (!source && folders.reduce((n, f) => n + f.itemIds.length, 0) >= maxAssignments) throw new Error('已整理的项目数量已达上限。');
    return folders.map(f => f === target ? { ...f, itemIds: [...f.itemIds, a.id] }
      : f === source ? { ...f, itemIds: f.itemIds.filter(id => id !== a.id) } : f);
  }
  const folder = folders.find(f => f.id === a.id);
  if (a.type !== 'drawer:create' && !folder) throw new Error('该文件夹已移除。');
  if (a.type === 'drawer:remove') return folders.filter(f => f !== folder);
  const name = typeof a.name === 'string' ? a.name.trim() : '';
  if (!validName(name)) throw new Error(`请输入 1 至 ${drawerFolderNameLimit} 字的文件夹名称。`);
  if (builtInNames.has(name) || folders.some(f => f !== folder && f.name.toLowerCase() === name.toLowerCase())) throw new Error('这个名称已被使用。');
  if (a.type === 'drawer:rename') return folders.map(f => f === folder ? { ...f, name } : f);
  if (!folderId(a.id) || folder) throw new Error('文件夹编号无效。');
  if (folders.length >= maxFolders) throw new Error(`最多可创建 ${maxFolders} 个抽屉文件夹。`);
  return [...folders, { id: a.id, name, itemIds: [] }];
}

/** Project only the current scan, keeping its name order and original icon categories. */
export function groupDrawerItems(items: DrawerItem[], folders: DrawerFolder[]) {
  const groups = new Map<string, DrawerItem[]>(Object.keys(drawerNames).map(id => [id, []]));
  const owners = new Map<string, string>();
  for (const f of folders) {
    groups.set(f.id, []);
    for (const id of f.itemIds) owners.set(id, f.id);
  }
  for (const item of items) groups.get(owners.get(item.id) ?? item.category)!.push(item);
  return groups;
}
