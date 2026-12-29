import { useCallback, useEffect, useState, type KeyboardEvent } from 'react';
import { Keyboard, RotateCcw, X } from 'lucide-react';
import { defaultShortcuts, shortcutFromKey, shortcutIds, shortcutLabels, type ShortcutId, type ShortcutStatus } from '../../shared/shortcuts';
import { api, errorMessage, isDesktop } from '../api';

export function ShortcutSettings() {
  const [status, setStatus] = useState<ShortcutStatus>();
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    void api.getShortcuts().then(setStatus, cause => setError(errorMessage(cause)));
  }, []);

  const save = useCallback(async (id: ShortcutId, key: string) => {
    setRecording(null); setError(''); setSaving(true);
    try { setStatus(await api.setShortcut(id, key)); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setSaving(false); }
  }, []);

  useEffect(() => {
    if (!recording) return;
    const cancel = () => setRecording(null);
    const stop = api.onShortcutCapture(key => void save(recording, key));
    window.addEventListener('blur', cancel);
    return () => { stop(); window.removeEventListener('blur', cancel); };
  }, [recording, save]);

  function capture(event: KeyboardEvent<HTMLButtonElement>) {
    if (!recording || event.key === 'Tab') return;
    event.preventDefault(); event.stopPropagation();
    if (event.repeat || ['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
    if (event.key === 'Escape') { setRecording(null); setError(''); return; }
    const key = shortcutFromKey(event);
    if (key) void save(recording, key);
    else setError('请同时按住至少两个修饰键，再按字母、数字、空格或 F1–F12。');
  }

  const disabled = !isDesktop || !status || saving;
  return <section className="settings-card shortcut-settings" aria-label="全局快捷键">
    <div className="settings-section-title"><Keyboard size={19}/><h2>全局快捷键</h2></div>
    <p>{isDesktop ? 'WallNote 在托盘运行时也能用。打开或新建便签后可直接输入。如果桌面模式已暂停，会自动恢复。' : '全局快捷键仅在 Windows 桌面版可用。'}</p>
    {shortcutIds.map(id => {
      const key = (status?.bindings ?? defaultShortcuts)[id];
      const label = shortcutLabels[id], active = recording === id, unavailable = status?.unavailable.includes(id);
      return <div className="setting-row" key={id}>
        <div><h3>{label}</h3>{unavailable && <span className="form-error">已被占用，点击改键</span>}</div>
        <div className="shortcut-controls">
          <button className="shortcut-recorder" aria-label={`设置${label}快捷键`} aria-pressed={active} disabled={disabled}
            onClick={() => { setError(''); setRecording(active ? null : id); }} onBlur={() => { if (active) setRecording(null); }} onKeyDown={capture}>
            {active ? '请按组合键…' : key ? key.split('+').map(part => <kbd key={part}>{part === 'Space' ? '空格' : part}</kbd>) : '未设置'}
          </button>
          <button className="icon-button" aria-label={`清除${label}快捷键`} title="清除快捷键" disabled={disabled || !key} onClick={() => void save(id, '')}><X size={15}/></button>
          <button className="icon-button" aria-label={`恢复${label}默认快捷键`} title={`恢复默认：${defaultShortcuts[id]}`} disabled={disabled || (key === defaultShortcuts[id] && !unavailable)} onClick={() => void save(id, defaultShortcuts[id])}><RotateCcw size={14}/></button>
        </div>
      </div>;
    })}
    {isDesktop && <p className="shortcut-help">点击快捷键后，按住 Ctrl、Alt、Shift 中的两个或三个，再按字母、数字、空格或功能键（F1–F12）。自动保存，按 Esc 取消。</p>}
    {error && <div className="form-error" role="alert">{error}</div>}
  </section>;
}
