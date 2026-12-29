import { describe, expect, it, vi } from 'vitest';
import { GlobalShortcuts } from '../electron/shortcuts';
import { defaultShortcuts, shortcutFromKey, validShortcuts } from '../shared/shortcuts';
import { activeDesktopNote, createInitialState, isValidState, quickNote, reduceState } from '../shared/state';
import { shownModules } from '../shared/snap-layout';

describe('quick notes', () => {
  it('restores a hidden module and creates an editable desktop note without undoing other layout choices', () => {
    const state = createInitialState();
    state.settings = { ...state.settings, desktopEnabled: false, showDesktopNotes: false, canvasModules: ['tasks', 'calendar'], showDesktopCalendar: false, topmostWidgets: ['tasks'] };
    const next = quickNote(state, 'newNote');
    expect(isValidState(next)).toBe(true);
    expect(shownModules(next.settings)).toEqual(['tasks', 'notes']);
    expect(next.settings).toMatchObject({ desktopEnabled: true, topmostWidgets: ['tasks', 'notes'] });
    expect(activeDesktopNote(next)).toMatchObject({ id: next.notes[0].id, content: '', pinned: true });
    expect(next.notes.slice(1)).toEqual(state.notes);
    expect(quickNote(next, 'openNote')).toBe(next);
  });

  it('reopens the selected note, ignores archived notes and only creates on open when none remain', () => {
    const state = createInitialState();
    const selected = reduceState(state, { type: 'note:selectDesktop', id: 'little-things' });
    const closed = reduceState(selected, { type: 'note:update', id: 'little-things', changes: { pinned: false } });
    const reopened = quickNote(closed, 'openNote');
    expect(activeDesktopNote(reopened)?.id).toBe('little-things');
    expect(reopened.notes).toHaveLength(state.notes.length);
    const archived = { ...closed, notes: closed.notes.map(n => ({ ...n, archived: true })) };
    const fresh = quickNote(archived, 'openNote');
    expect(fresh.notes.slice(1)).toEqual(archived.notes);
    expect(activeDesktopNote(fresh)?.id).toBe(fresh.notes[0].id);
  });
});

function fixture() {
  const live = new Map<string, () => void>();
  const trigger = vi.fn();
  const shortcuts = new GlobalShortcuts({
    register(key, fn) { if (live.has(key)) return false; live.set(key, fn); return true; },
    unregister(key) { live.delete(key); },
  }, trigger);
  return { live, trigger, shortcuts };
}

describe('global shortcuts', () => {
  it('accepts legacy profiles and canonical modified keys, but not aliases, duplicate bindings or ordinary typing', () => {
    const state = createInitialState();
    expect(isValidState(state)).toBe(true);
    const event = { code: 'KeyN', ctrlKey: true, altKey: true, shiftKey: false, metaKey: false };
    expect(shortcutFromKey(event)).toBe(defaultShortcuts.newNote);
    expect(shortcutFromKey({ ...event, code: 'Digit8', shiftKey: true })).toBe('Ctrl+Alt+Shift+8');
    expect(shortcutFromKey({ ...event, altKey: false })).toBeNull();
    expect(validShortcuts({ ...defaultShortcuts, manager: '', newNote: '' })).toBe(true);
    for (const key of ['Alt+Ctrl+N', 'Ctrl+Alt+F13', 'Ctrl+Alt+B', 'A', 'Ctrl+V']) {
      state.settings.shortcuts = { ...defaultShortcuts, newNote: key };
      expect(isValidState(state)).toBe(false);
    }
  });

  it('keeps the original shortcut if Windows rejects a key or saving fails', async () => {
    const { live, trigger, shortcuts } = fixture();
    const save = vi.fn(async () => {});
    shortcuts.start();
    live.set('Ctrl+Shift+T', vi.fn());
    await expect(shortcuts.set('newNote', defaultShortcuts.manager, save)).rejects.toThrow('管理面板');
    await expect(shortcuts.set('newNote', 'Ctrl+Shift+T', save)).rejects.toThrow('占用');
    expect(save).not.toHaveBeenCalled();
    await expect(shortcuts.set('newNote', 'Ctrl+Alt+F3', async () => { throw new Error('disk full'); })).rejects.toThrow('disk full');
    expect(live.has('Ctrl+Alt+F3')).toBe(false);
    live.get(defaultShortcuts.newNote)!();
    expect(trigger).toHaveBeenCalledWith('newNote', defaultShortcuts.newNote);
    await shortcuts.set('newNote', 'Ctrl+Alt+F3', save);
    expect(live.has(defaultShortcuts.newNote)).toBe(false);
    expect(save).toHaveBeenCalledWith({ ...defaultShortcuts, newNote: 'Ctrl+Alt+F3' });
    await shortcuts.set('newNote', '', save);
    expect(live.has('Ctrl+Alt+F3')).toBe(false);
  });

  it('isolates a startup conflict, allowing retry after the other app releases the key', async () => {
    const { live, shortcuts } = fixture();
    live.set(defaultShortcuts.manager, vi.fn());
    shortcuts.start();
    expect(shortcuts.status().unavailable).toEqual(['manager']);
    live.delete(defaultShortcuts.manager);
    expect((await shortcuts.set('manager', defaultShortcuts.manager, async () => {})).unavailable).toEqual([]);
  });
});
