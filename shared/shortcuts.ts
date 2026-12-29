export const shortcutLabels = {
  openNote: '打开并置顶便签',
  newNote: '新建置顶便签',
  manager: '打开管理面板',
} as const;
export type ShortcutId = keyof typeof shortcutLabels;
export const shortcutIds = Object.keys(shortcutLabels) as ShortcutId[];
export type Shortcuts = Record<ShortcutId, string>;
export interface ShortcutStatus { bindings: Shortcuts; unavailable: ShortcutId[] }
export const defaultShortcuts: Shortcuts = { openNote: 'Ctrl+Alt+B', newNote: 'Ctrl+Alt+N', manager: 'Ctrl+Alt+W' };

// Store a single spelling for each accelerator. An empty binding explicitly disables it.
export function validShortcut(value: unknown): value is string {
  return typeof value === 'string' && (value === '' || /^(Ctrl\+Alt(\+Shift)?|Ctrl\+Shift|Alt\+Shift)\+([A-Z0-9]|F[1-9]|F1[0-2]|Space)$/.test(value));
}

export function validShortcuts(value: unknown): value is Shortcuts {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== shortcutIds.length) return false;
  const keys = shortcutIds.map(id => (value as Shortcuts)[id]);
  const enabled = keys.filter(Boolean);
  return keys.every(validShortcut) && new Set(enabled).size === enabled.length;
}

export function shortcutFromKey(event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): string | null {
  const key = event.code.replace(/^(Key|Digit)/, '');
  const combo = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+');
  return !event.metaKey && combo && validShortcut(combo) ? combo : null;
}
