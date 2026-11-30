import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointer, type RefObject } from 'react';
import { drawerNames, type DrawerItem } from '../../shared/drawer';

export function acceptsDrawerItem(item: DrawerItem, source: string, target: string) {
  return source !== target && (target === item.category || !Object.hasOwn(drawerNames, target));
}
export type BeginDrawerDrag = (event: ReactPointer<HTMLButtonElement>, item: DrawerItem) => void;
interface Drag { item: DrawerItem; over: string | null; x: number; y: number }

// Stay within this panel. Both directly delivered and bridged Windows mouse events
// can drive pointer capture; no Shell drag/data transfer or native paths are involved.
export function useDrawerDrag(nav: RefObject<HTMLDivElement | null>, source: string, enabled: boolean,
  started: () => void, drop: (item: DrawerItem, target: string) => void) {
  const [drag, setDrag] = useState<Drag | null>(null), badge = useRef<HTMLDivElement>(null);
  const skipClick = useRef(false), cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), [source, enabled]);

  const begin: BeginDrawerDrag = useCallback((e, item) => {
    if (!e.isPrimary || e.button !== 0) return;
    cleanup.current?.(); skipClick.current = false;
    if (!enabled) return;
    const button = e.currentTarget, pointer = e.pointerId, x0 = e.clientX, y0 = e.clientY;
    const controller = new AbortController(), options = { signal: controller.signal };
    let active = false, x = x0, y = y0, over: string | null | undefined, frame = 0;
    const targetAt = () => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drawer-target]');
      const id = el?.dataset.drawerTarget;
      return el && nav.current?.contains(el) && id && acceptsDrawerItem(item, source, id) ? id : null;
    };
    const paint = () => {
      frame = 0;
      // Reach off-screen folder labels without releasing the item.
      const strip = document.elementFromPoint(x, y)?.closest<HTMLElement>('.drawer-tabs');
      if (strip && nav.current?.contains(strip) && strip.scrollWidth > strip.clientWidth) {
        const b = strip.getBoundingClientRect(), before = strip.scrollLeft;
        strip.scrollLeft += x < b.left + 15 ? -6 : x > b.right - 15 ? 6 : 0;
        if (before !== strip.scrollLeft) frame = requestAnimationFrame(paint);
      }
      const next = targetAt();
      if (next !== over) { over = next; setDrag({ item, over, x, y }); }
      if (badge.current) badge.current.style.transform = `translate(${x + 12}px, ${y + 12}px)`;
    };
    const stop = () => {
      controller.abort(); cleanup.current = null; cancelAnimationFrame(frame);
      if (button.hasPointerCapture(pointer)) button.releasePointerCapture(pointer);
      if (active) setDrag(null);
    };
    button.setPointerCapture(pointer); cleanup.current = stop;
    window.addEventListener('pointermove', ev => {
      if (ev.pointerId !== pointer) return;
      if (!(ev.buttons & 1)) { stop(); return; }
      x = ev.clientX; y = ev.clientY;
      if (!active) {
        if (Math.hypot(x - x0, y - y0) < 5) return;
        active = true; skipClick.current = true; started();
      }
      if (!frame) frame = requestAnimationFrame(paint);
    }, options);
    window.addEventListener('pointerup', ev => {
      if (ev.pointerId !== pointer || ev.button !== 0) return;
      x = ev.clientX; y = ev.clientY;
      const target = active && targetAt(); stop();
      if (target) drop(item, target);
    }, options);
    const lost = (ev: PointerEvent) => { if (ev.pointerId === pointer) stop(); };
    window.addEventListener('lostpointercapture', lost, options);
    window.addEventListener('pointercancel', lost, options);
    window.addEventListener('blur', stop, options);
    window.addEventListener('wallnote:outside-press', stop, options);
    window.addEventListener('keydown', ev => { if (ev.key === 'Escape') stop(); }, options);
  }, [nav, source, enabled, started, drop]);
  return { drag, badge, begin, skipClick };
}
