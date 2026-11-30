import type { AppState } from '../shared/types';

/** One deadline for all displays. Unrelated store writes must not postpone it. */
export class SlideshowClock {
  private key = '';
  private generation = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly advance: (stillCurrent: () => boolean) => Promise<void>) {}

  sync(state: AppState, desktopActive: boolean) {
    const show = state.slideshow;
    const list = desktopActive && state.settings.desktopEnabled !== false && show?.playing ? show.lists.find(l => l.id === show.activeId) : undefined;
    const key = list && list.wallpaperIds.length > 1 ? JSON.stringify([list.id, state.appliedWallpaperId, list.intervalSeconds]) : '';
    if (key === this.key) return;
    this.stop();
    if (!key || !list) return;
    this.key = key;
    const generation = this.generation, live = () => generation === this.generation;
    const schedule = () => {
      this.timer = setTimeout(() => {
        void this.advance(live).catch(error => console.error('壁纸连播未能切换：', error)).finally(() => {
          // A successful advance usually starts the next deadline via broadcast.
          // On a temporary failure retry after one interval, never spin.
          if (live()) schedule();
        });
      }, list.intervalSeconds * 1000);
      this.timer.unref?.();
    };
    schedule();
  }

  stop() { clearTimeout(this.timer); this.timer = undefined; this.key = ''; this.generation++; }
}
