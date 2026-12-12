'use client';

import { useEffect, useRef, useState, type ReactNode, type Ref, type PointerEvent } from 'react';
import { Activity, GripHorizontal, Minus, SlidersHorizontal, Terminal, X, Languages, MapPin, MessageSquare, ArrowUpRight } from 'lucide-react';
import type { Coordinates, RouteResult } from '@/types';
import SimulationRouteBuilder from '@/components/navigation/SimulationRouteBuilder';
import { useUiLanguage } from '@/providers/AuthProvider';
import { uiText } from '@/lib/i18n';

export type PanePreview = 'language' | 'landmarks' | 'feedback';

type DeveloperConsoleProps = {
  onPreviewPane?: (pane: PanePreview) => void;
  previewDisabled?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mapToolsRef?: Ref<HTMLDivElement>;
  onRoute: (route: RouteResult, start: Coordinates, destination: Coordinates) => void;
  onRoutePendingChange?: (pending: boolean) => void;
  registerMapPicker: (handler: ((point: Coordinates) => void) | null) => void;
};

export default function DeveloperConsole({ open, onOpenChange, onRoute, onRoutePendingChange, registerMapPicker, mapToolsRef, onPreviewPane, previewDisabled }: DeveloperConsoleProps) {
  const uiLanguage = useUiLanguage();
  return <DeveloperConsoleDock open={open} onOpenChange={onOpenChange} mapToolsRef={mapToolsRef} subtitle={uiText(uiLanguage ?? 'English', 'Route preview')}>
    {onPreviewPane && <PanePreviewControls onPreviewPane={onPreviewPane} disabled={previewDisabled}/>}
    <SimulationRouteBuilder onRoute={onRoute} onRoutePendingChange={onRoutePendingChange} registerMapPicker={registerMapPicker}/>
  </DeveloperConsoleDock>;
}

export function PanePreviewControls({ onPreviewPane, disabled }: { onPreviewPane: (pane: PanePreview) => void; disabled?: boolean }) {
  const language = useUiLanguage() ?? 'English';
  const text = (value: string) => uiText(language, value);
  const options = [
    { id: 'language', label: 'Language selection', Icon: Languages },
    { id: 'landmarks', label: 'Initial landmark setup', Icon: MapPin },
    { id: 'feedback', label: 'Journey feedback', Icon: MessageSquare },
  ] as const;
  return <section className="mb-4 rounded-xl border border-white/15 bg-white/5 p-3" aria-label={text('Preview panes')}>
    <h3 className="text-xs font-semibold text-emerald-100">{text('Preview panes')}</h3>
    <p className="mb-3 mt-1 text-[11px] leading-4 text-emerald-100/70">{text('Preview only — no preferences or feedback are saved.')}</p>
    <div className="grid gap-1.5">
      {options.map(({id,label,Icon})=><button type="button" key={id} disabled={disabled} onClick={()=>onPreviewPane(id)} className="flex w-full items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-left text-xs font-medium text-emerald-50 hover:bg-white/10 disabled:opacity-40">
        <Icon size={15} aria-hidden="true"/><span className="flex-1">{text(label)}</span><ArrowUpRight size={13} aria-hidden="true"/>
      </button>)}
    </div>
  </section>;
}

const tabs = [
  { id: 'simulation', label: 'Simulation', Icon: Terminal },
  { id: 'camera', label: 'Camera', Icon: SlidersHorizontal },
  { id: 'diagnostics', label: 'Diagnostics', Icon: Activity },
] as const;
type Tab = typeof tabs[number]['id'];
type Position = { x: number; y: number };

export function DeveloperConsoleDock({ open, onOpenChange, children, mapToolsRef, diagnostics, subtitle = 'Simulation tools' }: {
  open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode;
  mapToolsRef?: Ref<HTMLDivElement>; diagnostics?: ReactNode; subtitle?: string;
}) {
  const uiLanguage = useUiLanguage();
  const text = (value: string) => uiText(uiLanguage ?? 'English', value);
  const localizedTabs = tabs.map(item => ({ ...item, label: text(item.label) }));
  const [tab, setTab] = useState<Tab>('simulation');
  const [position, setPosition] = useState<Position | null>(null);
  const [minimized, setMinimized] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const drag = useRef<{ id: number; offsetX: number; offsetY: number } | null>(null);

  const clampPosition = (x: number, y: number): Position => {
    const width = panel.current?.offsetWidth || Math.min(350, window.innerWidth - 24);
    return {
      x: Math.max(8, Math.min(window.innerWidth - width - 8, x)),
      y: Math.max(8, Math.min(window.innerHeight - 140, y)),
    };
  };
  useEffect(() => {
    const resize = () => setPosition(old => old ? clampPosition(old.x, old.y) : old);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  const beginDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    const rect = panel.current?.getBoundingClientRect();
    if (!rect) return;
    drag.current = { id: event.pointerId, offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    setPosition(clampPosition(event.clientX - drag.current.offsetX, event.clientY - drag.current.offsetY));
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const close = () => { setMinimized(false); onOpenChange(false); };
  const minimize = () => { setMinimized(true); onOpenChange(false); };
  return <>
    {!open && minimized && <button type="button" className="floating-dev-reopen" aria-label={text('Restore developer panel')} onClick={() => onOpenChange(true)}><Terminal size={19}/></button>}
    <aside ref={panel} className="floating-dev-panel" aria-label={text('Developer tools')} hidden={!open} data-tab={tab}
      style={position ? { left: position.x, top: position.y, right: 'auto', maxHeight: `calc(100dvh - ${position.y + 12}px)` } : undefined}>
      <div className="floating-dev-header" onPointerDown={beginDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={() => { drag.current = null; }} onDoubleClick={() => setPosition(null)}>
        <span className="floating-dev-icon"><Terminal size={19} aria-hidden="true"/></span>
        <div className="floating-dev-heading"><strong>{text('Developer tools')}</strong><small><i/>{subtitle}</small></div>
        <GripHorizontal className="floating-dev-grip" size={16} aria-hidden="true"/>
        <button type="button" aria-label={text("Minimize developer panel")} title={text("Minimize")} onClick={minimize}><Minus size={16}/></button>
        <button type="button" aria-label={text("Close developer panel")} title={text("Close")} onClick={close}><X size={16}/></button>
      </div>
      <nav className="floating-dev-tabs" aria-label={text("Developer tool categories")}>
        {localizedTabs.map(({ id, label, Icon }) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}><Icon size={13} aria-hidden="true"/>{label}</button>)}
      </nav>
      <div className="floating-dev-body">
        <div className="floating-dev-simulation" hidden={tab !== 'simulation'}>{children}</div>
        <div className="floating-dev-diagnostics" hidden={tab !== 'diagnostics'}>{diagnostics}</div>
        <div className="floating-dev-map-tools" ref={mapToolsRef} hidden={tab === 'simulation'}/>
      </div>
    </aside>
  </>;
}
