import './wallpaper-layers.css';

/** Keep an opaque, decoded base underneath the incoming image until its fade ends. */
export function wallpaperLayers(container: HTMLElement) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let current: HTMLImageElement | undefined, previous: HTMLImageElement | undefined;
  let animation: Animation | undefined, requested = '', revision = 0, disposed = false;
  function settle() {
    animation?.cancel(); animation = undefined;
    previous?.remove(); previous = undefined;
  }
  const motionChanged = () => { if (reduce.matches) settle(); };
  reduce.addEventListener('change', motionChanged);
  return {
    async show(url: string, alt = '') {
      if (disposed || requested === url) return;
      requested = url; const version = ++revision;
      if (current?.getAttribute('src') === url) return;
      const next = new Image(); next.alt = alt; next.draggable = false;
      next.className = 'wallnote-image-layer'; next.src = url;
      try { await next.decode(); }
      catch { if (revision === version) requested = ''; return; }
      if (revision !== version) return;
      settle(); previous = current; current = next; container.append(next);
      if (!previous || reduce.matches) { settle(); return; }
      const fade = next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 800, easing: 'ease-in-out' });
      animation = fade;
      fade.onfinish = () => { if (animation === fade) settle(); };
    },
    dispose() { disposed = true; ++revision; reduce.removeEventListener('change', motionChanged); settle(); current?.remove(); current = undefined; },
  };
}
