import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialState, isValidState, reduceState } from '../shared/state';
import { stateForView } from '../shared/renderer-state';
import { SlideshowClock } from '../electron/slideshow-clock';
import type { AppState } from '../shared/types';

function add(s: AppState, id: string, wallpaperIds: string[], intervalSeconds = 10) {
  s = reduceState(s, { type: 'playlist:create', id, name: id });
  return reduceState(s, { type: 'playlist:update', id, changes: { wallpaperIds, intervalSeconds } });
}
const play = (s: AppState, id = 'work') => reduceState(s, { type: 'playlist:play', id });
const step = (s: AppState, direction: -1 | 1 = 1) => reduceState(s, { type: 'playlist:step', id: 'work', direction });
const fixture = () => add(createInitialState(), 'work', ['coast', 'dusk', 'mist']);

describe('named wallpaper playlists', () => {
  it('loops in either direction without changing the preview; browsing/editing another list does not take over', () => {
    let s = play(fixture());
    expect(s.appliedWallpaperId).toBe('coast');
    s = add(s, 'rest', ['coast', 'bamboo'], 900);
    expect(s.slideshow?.activeId).toBe('work');
    expect(step(s, -1).appliedWallpaperId).toBe('mist');
    s = step(s); expect(s.appliedWallpaperId).toBe('dusk');
    expect(s.selectedWallpaperId).toBe('mist');
    expect(play(s, 'rest').appliedWallpaperId).toBe('coast');
    expect(() => reduceState(s, { type: 'playlist:step', id: 'rest', direction: 1 })).toThrow();
    s = reduceState(s, { type: 'playlist:pause' }); s = step(s);
    expect(s.slideshow?.playing).toBe(false); expect(play(s).appliedWallpaperId).toBe('mist');
    expect(isValidState(JSON.parse(JSON.stringify(s)))).toBe(true);
    expect(stateForView(s, 'wallpaper').slideshow).toBeUndefined();
  });
  it('cleans up an imported wallpaper across lists and advances to a survivor in the old order', () => {
    const photo = { id: 'photo', file: 'photo.jpg', name: '相片', category: 'imported' as const, description: '', colors: [] };
    let s = play(add(add({ ...createInitialState(), wallpapers: [photo] }, 'work', ['dusk','photo','coast']), 'rest', ['photo']));
    s = step(s); expect(s.appliedWallpaperId).toBe('photo');
    s = reduceState(s, { type: 'wallpaper:delete', id: 'photo' });
    expect(s.slideshow?.lists.map(l => l.wallpaperIds)).toEqual([['dusk','coast'],[]]);
    expect(s.appliedWallpaperId).toBe('coast'); expect(isValidState(s)).toBe(true);
    s = reduceState(s, { type: 'playlist:delete', id: 'work' });
    expect(s.slideshow).toMatchObject({ playing: false, activeId: null });
    expect(s.appliedWallpaperId).toBe('coast');
  });
  it('accepts old profiles but rejects empty play, unavailable references, invalid intervals and duplicate names', () => {
    const old = createInitialState(); expect(isValidState(old)).toBe(true);
    const s = add(old, 'work', []); expect(() => play(s)).toThrow();
    for (const changes of [{wallpaperIds:['missing']},{wallpaperIds:['mist','mist']},{intervalSeconds:0},{name:'  '}])
      expect(() => reduceState(s,{type:'playlist:update',id:'work',changes})).toThrow();
    expect(() => reduceState(s,{type:'playlist:create',id:'b',name:'work'})).toThrow();
    expect(isValidState({...s, slideshow:{...s.slideshow, activeId:'missing',playing:true}})).toBe(false);
    expect(() => play({...fixture(),settings:{...old.settings,desktopEnabled:false}})).toThrow();
  });
});

describe('background clock', () => {
  afterEach(() => vi.useRealTimers());
  it('uses one deadline across unrelated broadcasts and invalidates a queued tick on pause', async () => {
    vi.useFakeTimers();
    const ticks: (()=>boolean)[] = [];
    const clock = new SlideshowClock(async live => { ticks.push(live); });
    const s = play(fixture()); clock.sync(s, true);
    await vi.advanceTimersByTimeAsync(6000); clock.sync(add(s,'rest',['dusk']), true);
    await vi.advanceTimersByTimeAsync(4000); expect(ticks).toHaveLength(1); expect(ticks[0]()).toBe(true);
    clock.sync(s, false); expect(ticks[0]()).toBe(false);
    await vi.advanceTimersByTimeAsync(30000); expect(ticks).toHaveLength(1);
    clock.sync(play(add(createInitialState(),'work',['mist'])),true);
    await vi.advanceTimersByTimeAsync(30000); expect(ticks).toHaveLength(1); clock.stop();
  });
});
