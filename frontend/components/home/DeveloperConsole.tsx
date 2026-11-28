'use client';

import type { ReactNode, Ref } from 'react';
import { ChevronDown, Terminal } from 'lucide-react';
import type { Coordinates, RouteResult } from '@/types';
import SimulationRouteBuilder from '@/components/navigation/SimulationRouteBuilder';

type DeveloperConsoleProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mapToolsRef?: Ref<HTMLDivElement>;
  onRoute: (route: RouteResult, start: Coordinates, destination: Coordinates) => void;
  registerMapPicker: (handler: ((point: Coordinates) => void) | null) => void;
};

export default function DeveloperConsole({ open, onOpenChange, onRoute, registerMapPicker, mapToolsRef }: DeveloperConsoleProps) {
  return <DeveloperConsoleDock open={open} onOpenChange={onOpenChange}><div className="navigation-console-grid home-console-grid"><SimulationRouteBuilder onRoute={onRoute} registerMapPicker={registerMapPicker}/><div className="navigation-console-map-tools" ref={mapToolsRef}/></div></DeveloperConsoleDock>;
}

export function DeveloperConsoleDock({ open, onOpenChange, children, subtitle = 'Simulation tools' }: { open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode; subtitle?: string }) {
  return <details className="developer-console" open={open} onToggle={event => onOpenChange(event.currentTarget.open)}>
    <summary>
      <span className="developer-console-icon"><Terminal size={17}/></span>
      <span><b>Developer console</b><small><i/> {subtitle}</small></span>
      <ChevronDown className="developer-console-chevron" size={18}/>
    </summary>
    <div className="developer-console-body">
      {children}
    </div>
  </details>;
}
