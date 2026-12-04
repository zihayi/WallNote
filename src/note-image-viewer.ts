import type { NoteImagePreview } from '../shared/types';
import css from './note-image-viewer.css?inline';

/** The browser popup and the desktop window show the same read-only snapshot. */
export function showNoteImage(win: Window, picture: NoteImagePreview) {
  const doc = win.document;
  doc.documentElement.lang = 'zh-CN';
  doc.title = `${picture.name || '便签图片'} · 图片查看`;
  const style = doc.createElement('style'); style.textContent = css; doc.head.append(style);
  const viewer = doc.createElement('main'); viewer.className = 'image-viewer';
  const icon = (path:string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  viewer.innerHTML = `<header>${icon('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8" cy="9" r="1"/><path d="m4 17 5-5 4 4 3-3 4 4"/>')}<h1></h1>
    <button type="button" data-action="close" title="关闭 (Esc)" aria-label="关闭图片查看窗">${icon('<path d="m6 6 12 12M18 6 6 18"/>')}</button></header>
    <div class="image-stage" tabindex="0" aria-label="图片查看区"><img draggable="false"></div>
    <footer><div role="group" aria-label="缩放工具">
      <button type="button" data-action="out" aria-label="缩小" title="缩小">${icon('<path d="M5 12h14"/>')}</button>
      <output aria-label="缩放比例"></output>
      <button type="button" data-action="in" aria-label="放大" title="放大">${icon('<path d="M5 12h14M12 5v14"/>')}</button>
      <span class="divider" aria-hidden="true"></span>
      <button type="button" data-action="fit" aria-label="适应窗口" title="适应窗口">${icon('<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/><rect x="8" y="9" width="8" height="6" rx="1"/>')}</button>
    </div></footer>`;
  const stage = viewer.querySelector<HTMLElement>('.image-stage')!, img = stage.querySelector('img')!;
  const output = viewer.querySelector('output')!, heading = viewer.querySelector('h1')!;
  const button = (action:string) => viewer.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;
  const plus = button('in'), minus = button('out'), fit = button('fit');
  heading.textContent = heading.title = img.alt = picture.name || '便签图片';
  // Browser popups can't sample the desktop. Diffuse the picture's colors
  // behind the light glass instead; the foreground image is never filtered.
  if (!win.getViewedImage || new URLSearchParams(win.location.search).get('glass') !== 'acrylic') {
    const ambient = doc.createElement('img'); ambient.alt = ''; ambient.setAttribute('aria-hidden','true');
    ambient.className = 'viewer-ambient'; ambient.src = picture.dataUrl; viewer.prepend(ambient);
  }
  doc.body.replaceChildren(viewer);

  const steps = [0.125, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8];
  let manual: number | null = null;
  const fitScale = () => Math.min(stage.clientWidth / img.naturalWidth, stage.clientHeight / img.naturalHeight, 4);
  function update() {
    // Measure fit against the entire stage, not the scrollbars from the previous zoom level.
    stage.style.overflow = manual === null ? 'hidden' : 'auto';
    if (!img.naturalWidth) { plus.disabled = minus.disabled = fit.disabled = true; return; }
    const scale = manual ?? fitScale();
    img.style.width = `${Math.max(1, Math.floor(img.naturalWidth * scale))}px`;
    output.value = `${Math.round(scale * 100)}%`;
    plus.disabled = scale >= steps[steps.length-1]; minus.disabled = scale <= steps[0];
    fit.disabled = manual === null;
  }
  function zoom(inward: boolean) {
    const current = manual ?? fitScale();
    const next = inward ? steps.find(s => s > current + 0.001) : [...steps].reverse().find(s => s < current - 0.001);
    if (next !== undefined) { manual = next; update(); }
  }
  plus.onclick = () => zoom(true); minus.onclick = () => zoom(false);
  fit.onclick = () => { manual = null; stage.scrollTo(0,0); update(); };
  button('close').onclick = () => win.close();
  win.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); win.close(); } });
  win.addEventListener('resize', update);
  img.onload = update;
  img.onerror = () => { const error = doc.createElement('p'); error.setAttribute('role','alert'); error.textContent = '图片无法显示。'; stage.replaceChildren(error); };
  img.src = picture.dataUrl; update();
}
