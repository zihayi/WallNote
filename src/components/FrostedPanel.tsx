import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Grip, Settings, X } from 'lucide-react';
import { currentWallpaper } from '../../shared/wallpapers';
import type { AppState, DesktopSurface } from '../../shared/types';
import { api, blurredWallpaperURL, errorMessage, isDesktop, wallpaperURL } from '../api';
import { beginDesktopManipulation } from './desktop-input';
import { NativeGuides } from './LayoutGuides';
import { resizeHandles } from './resize-handles';
import { wallpaperLayers } from '../wallpaper-layers';

function PinMark() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <g className="pin-mark"><path className="pin-head" d="M8.6 4.3c0-.55.45-1 1-1h4.8c.55 0 1 .45 1 1v.45c0 .55-.45 1-1 1h-.26l.38 4.2c.09.95.6 1.8 1.44 2.3.85.51 1.46 1.35 1.55 2.35l.05.65H6.44l.05-.65c.09-1 .7-1.84 1.55-2.35.84-.5 1.35-1.35 1.44-2.3l.38-4.2H9.6c-.55 0-1-.45-1-1Z"/><path d="M12 15.9v4.7"/></g>
  </svg>;
}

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
  const [pinIntent, setPinIntent] = useState<boolean | null>(null);
  const changing = useRef(false);
  const [pinError, setPinError] = useState('');
  const topmost = surface?.topmost ?? (state.settings.topmostWidgets ?? []).includes(widgetKey);
  const pinShown = pinIntent ?? topmost;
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
  const current = currentWallpaper(state);
  const sceneStyle = surface ? { left: 0, top: 0, transform: `translate3d(${surface.display.x - surface.bounds.x}px, ${surface.display.y - surface.bounds.y}px, 0)`, width: surface.display.width, height: surface.display.height } : undefined;
  const panel = <section className={`frost-panel ${desktop ? 'native-panel' : ''} ${topmost ? 'is-topmost' : ''} ${pinShown ? 'pin-selected' : ''} ${state.settings.glassEnabled === false ? 'solid-panel' : ''} ${className}`} style={style} aria-label={title} onContextMenu={event => { if (!(event.target as Element).closest('input,textarea,[contenteditable=true]')) event.preventDefault(); }}>
    {surface && state.settings.glassEnabled !== false && <WallpaperScene className="frost-scene" style={sceneStyle} url={blurredWallpaperURL(current)} />}
    <div className="frost-tint" aria-hidden="true" />
    <header className={`frost-header ${desktop ? 'floating-drag' : ''}`} onPointerDown={event => { if (desktop) beginDesktopManipulation(event, 'move'); }}>
      <div className="frost-title">{icon ?? (desktop && <Grip size={15} />)}<h2>{title}</h2></div>
      <div className="frost-header-actions">{actions}<button className={`icon-button widget-pin ${pinShown ? 'active' : ''}`} aria-label={`置顶${title}`} aria-pressed={topmost} aria-busy={pinIntent !== null} aria-disabled={pinIntent !== null} title={topmost ? '取消置顶' : '置顶'} onClick={() => void togglePin()}><PinMark/></button>{desktop && <button className="icon-button" aria-label="打开管理面板" title="管理面板" onClick={() => void api.desktopControl('showManager')}><Settings size={15} /></button>}{onClose && <button className="icon-button widget-close" aria-label={`收起${title}`} onClick={onClose}><X size={16} /></button>}</div>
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
