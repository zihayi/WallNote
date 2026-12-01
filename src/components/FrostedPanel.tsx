import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Grip, Pin, Settings, X } from 'lucide-react';
import { currentWallpaper } from '../../shared/wallpapers';
import type { AppState, DesktopSurface } from '../../shared/types';
import { api, blurredWallpaperURL, errorMessage, isDesktop, wallpaperURL } from '../api';
import { beginDesktopManipulation } from './desktop-input';
import { NativeGuides } from './LayoutGuides';
import { resizeHandles } from './resize-handles';
import { wallpaperLayers } from '../wallpaper-layers';

function WallpaperScene({ className, style, url }: { className: string; style: CSSProperties | undefined; url: string }) {
  const ref = useRef<HTMLDivElement>(null), layers = useRef<ReturnType<typeof wallpaperLayers> | null>(null);
  useEffect(() => { const view = wallpaperLayers(ref.current!); layers.current = view; return () => { view.dispose(); layers.current = null; }; }, []);
  useEffect(() => { void layers.current?.show(url); }, [url]);
  return <div ref={ref} className={className} aria-hidden="true" style={style} />;
}

export function FrostedPanel({ state, title, widgetKey, icon, children, desktop = false, className = '', style, onClose, actions }: {
  state: AppState; title: string; widgetKey: string; icon?: ReactNode; children: ReactNode; desktop?: boolean; className?: string; style?: CSSProperties; onClose?: () => void; actions?: ReactNode;
}) {
  const [surface, setSurface] = useState<DesktopSurface | null>(null);
  const panelRef = useRef<HTMLElement>(null), lastSurface = useRef<DesktopSurface | null>(null);
  const [pinIntent, setPinIntent] = useState<boolean | null>(null);
  const changing = useRef(false);
  const [pinError, setPinError] = useState('');
  const topmost = surface?.topmost ?? (state.settings.topmostWidgets ?? []).includes(widgetKey);
  const togglePin = async () => {
    if (changing.current) return;
    changing.current = true; setPinIntent(!topmost);
    try { await api.dispatch({ type: 'widget:topmost', key: widgetKey, enabled: !topmost }); setPinError(''); }
    catch (error) { setPinError(errorMessage(error)); }
    finally { changing.current = false; setPinIntent(null); }
  };
  useEffect(() => {
    if (!desktop || !isDesktop) return;
    let alive = true;
    let revision = 0;
    let frame = 0;
    let latest: DesktopSurface | null = null;
    const stop = api.onDesktopSurface(next => {
      revision += 1; latest = next;
      // Don't leave the old corner/heading treatment on a freshly reparented HWND.
      if (alive && !next.manipulation) { cancelAnimationFrame(frame); frame = 0; setSurface(next); return; }
      if (alive && !frame) frame = requestAnimationFrame(() => { frame = 0; if (alive) setSurface(latest); });
    });
    const offError=api.onLayoutSaveError(()=>setPinError('布局未能保存，请检查数据目录后重试。'));
    void api.getDesktopSurface().then(next => { if (alive && !revision) setSurface(next); }).catch(() => undefined);
    return () => { alive = false; cancelAnimationFrame(frame); stop(); offError(); };
  }, [desktop]);
  useLayoutEffect(() => {
    const before = lastSurface.current; lastSurface.current = surface;
    if (!before || !surface || !panelRef.current || before.topmost === surface.topmost) return;
    const relocated = (['x','y','width','height'] as const).some(k => Math.abs(before.bounds[k] - surface.bounds[k]) > 2);
    // Motion follows the native reply. The close phase supersedes a settling
    // animation immediately; neither animation holds up a pin or a second click.
    panelRef.current.dataset.layerMotion = relocated ? surface.topmost ? 'float' : 'dock' : 'still';
  }, [surface]);
  const current = currentWallpaper(state);
  const sceneStyle = surface ? { left: 0, top: 0, transform: `translate3d(${surface.display.x - surface.bounds.x}px, ${surface.display.y - surface.bounds.y}px, 0)`, width: surface.display.width, height: surface.display.height } : undefined;
  const panel = <section ref={panelRef} className={`frost-panel ${desktop ? 'native-panel' : ''} ${topmost ? 'is-topmost' : ''} ${state.settings.glassEnabled === false ? 'solid-panel' : ''} ${className}`} style={style} aria-label={title} onContextMenu={event => { if (!(event.target as Element).closest('input,textarea')) event.preventDefault(); }}>
    {surface && state.settings.glassEnabled !== false && <WallpaperScene className="frost-scene" style={sceneStyle} url={blurredWallpaperURL(current)} />}
    <div className="frost-tint" aria-hidden="true" />
    <header className={`frost-header ${desktop ? 'floating-drag' : ''}`} onPointerDown={event => { if (desktop) beginDesktopManipulation(event, 'move'); }}>
      <div className="frost-title">{icon ?? (desktop && <Grip size={15} />)}<h2>{title}</h2></div>
      <div className="frost-header-actions">{actions}<button className={`icon-button widget-pin ${(pinIntent ?? topmost) ? 'active' : ''}`} aria-label={`置顶${title}`} aria-pressed={topmost} aria-busy={pinIntent !== null} aria-disabled={pinIntent !== null} title={topmost ? '取消置顶' : '置顶'} onClick={() => void togglePin()}><Pin size={14} /></button>{desktop && <button className="icon-button" aria-label="打开管理面板" title="管理面板" onClick={() => void api.desktopControl('showManager')}><Settings size={15} /></button>}{onClose && <button className="icon-button widget-close" aria-label={`收起${title}`} onClick={onClose}><X size={16} /></button>}</div>
    </header>
    {children}
    {pinError && <p className="widget-error" role="alert">{pinError}</p>}
    {desktop && resizeHandles.map(({mode,label})=><button key={mode} tabIndex={-1} className={`module-grip grip-${mode}${mode==='resize'?' desktop-resize-handle':''}`} title={label} aria-label={mode==='resize'?`拖动调整${title}大小`:`${label}：${title}`} onPointerDown={event => beginDesktopManipulation(event, mode)} />)}
  </section>;
  if (!desktop) return panel;
  // WorkerW child windows can flatten per-pixel alpha into a rectangular surface. In that
  // layer, paint the matching, unblurred wallpaper underneath the rounded card. This keeps
  // the edge anti-aliased without depending on child-window alpha or a jagged GDI region.
  // Floating windows additionally clip the native HWND to this silhouette. Surface metadata follows the native layer,
  // so a pin/unpin transition cannot briefly use the wrong composition mode.
  const embedded = surface ? !surface.topmost : !topmost;
  return <div className={`native-widget-root ${embedded ? 'desktop-composite' : 'floating-composite'} ${surface?.manipulation ? 'is-manipulating' : ''}`}>
    {embedded && surface && <div className="desktop-corner-underlay" aria-hidden="true"><WallpaperScene className="desktop-corner-scene" style={sceneStyle} url={wallpaperURL(current)} /></div>}
    {panel}
    <div className="widget-manipulation-preview" aria-hidden="true">
      {surface && state.settings.glassEnabled !== false && <div className="widget-manipulation-scene" style={{ ...sceneStyle, backgroundImage: `url("${blurredWallpaperURL(current)}")` }} />}
      <div className="widget-manipulation-brand"><img src="./icon.png" alt="" width="56" height="56" draggable={false}/><span>WallNote</span></div>
    </div>
    <NativeGuides bounds={surface?.bounds}/>
  </div>;
}
