'use client';

import { ChevronDown, Terminal } from 'lucide-react';
import type { Coordinates, RouteResult } from '@/types';
import SimulationRouteBuilder from '@/components/navigation/SimulationRouteBuilder';

type DeveloperConsoleProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRoute: (route: RouteResult, start: Coordinates, destination: Coordinates) => void;
  registerMapPicker: (handler: ((point: Coordinates) => void) | null) => void;
};

export default function DeveloperConsole({ open, onOpenChange, onRoute, registerMapPicker }: DeveloperConsoleProps) {
  return <details className="developer-console" open={open} onToggle={event => onOpenChange(event.currentTarget.open)}>
    <summary>
      <span className="developer-console-icon"><Terminal size={17}/></span>
      <span><b>Developer console</b><small><i/> Simulation tools</small></span>
      <ChevronDown className="developer-console-chevron" size={18}/>
    </summary>
    <div className="developer-console-body">
      <SimulationRouteBuilder onRoute={onRoute} registerMapPicker={registerMapPicker}/>
    </div>
  </details>;
}
