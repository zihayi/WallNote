import type { GlobalShortcut } from 'electron';
import { defaultShortcuts, shortcutIds, shortcutLabels, validShortcut, type ShortcutId, type Shortcuts, type ShortcutStatus } from '../shared/shortcuts';

export class GlobalShortcuts {
  private bindings = defaultShortcuts;
  private active = new Map<ShortcutId, string>();

  constructor(private system: Pick<GlobalShortcut, 'register' | 'unregister'>, private invoke: (id: ShortcutId, key: string) => void) {}

  private register(id: ShortcutId, key: string) {
    try {
      return this.system.register(key, () => {
        if (this.active.get(id) === key) this.invoke(id, key);
      });
    } catch { return false; }
  }

  start(bindings = defaultShortcuts) {
    this.bindings = bindings;
    for (const id of shortcutIds) {
      const key = bindings[id];
      if (key && this.register(id, key)) this.active.set(id, key);
    }
  }

  status(): ShortcutStatus {
    return { bindings: this.bindings, unavailable: shortcutIds.filter(id => this.bindings[id] && !this.active.has(id)) };
  }

  // Called in the same queue as state edits. Keep the old binding live until both
  // Windows and the profile have accepted its replacement.
  async set(id: ShortcutId, key: unknown, save: (next: Shortcuts) => Promise<void>): Promise<ShortcutStatus> {
    if (!shortcutIds.includes(id) || !validShortcut(key)) throw new Error('无效的快捷键组合。');
    const duplicate = shortcutIds.find(other => other !== id && key && this.bindings[other] === key);
    if (duplicate) throw new Error(`此快捷键已用于「${shortcutLabels[duplicate]}」。`);
    const previous = this.active.get(id);
    if (previous === key || (!key && !this.bindings[id])) return this.status();
    if (key && !this.register(id, key)) throw new Error('此快捷键已被系统或其他应用占用，请换一组。');
    const next = { ...this.bindings, [id]: key };
    try { await save(next); }
    catch (error) {
      if (key) this.system.unregister(key);
      throw error;
    }
    if (previous) this.system.unregister(previous);
    this.bindings = next;
    if (key) this.active.set(id, key);
    else this.active.delete(id);
    return this.status();
  }
}
