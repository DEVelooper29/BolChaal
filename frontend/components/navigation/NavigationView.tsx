'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { AudioLines, Bot, LoaderCircle, Mic, Play, Square, Volume2 } from 'lucide-react';
import { useNavigation } from '@/hooks/useNavigation';
import type { LocationProviderMode, NavigationEvent, NavigationState } from '@/lib/navigation/types';
import type { RouteResult } from '@/types';
import { DeveloperConsoleDock } from '@/components/home/DeveloperConsole';
import InstructionBanner from './InstructionBanner';
import SimulationControls from './SimulationControls';

const MapView = dynamic(() => import('@/components/MapView'), { ssr: false });
const distance = (m: number) => m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(0, Math.round(m))} m`;
type VoiceControls = { listening: boolean; busy: boolean; speaking: boolean; error: string; onToggle: () => void; onStopSpeaking: () => void };

export default function NavigationView({ route, mode, onClose, voice, onNavigationState, onNavigationEvent }: { route: RouteResult; mode: LocationProviderMode; onClose: () => void; voice: VoiceControls; onNavigationState: (state: NavigationState | null) => void; onNavigationEvent: (event: NavigationEvent) => void }) {
  const { state, controls } = useNavigation({ route, mode, onEvent: onNavigationEvent });
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [developerDock, setDeveloperDock] = useState<HTMLDivElement | null>(null);
  useEffect(() => { onNavigationState(state); }, [onNavigationState, state]);
  useEffect(() => () => onNavigationState(null), [onNavigationState]);
  useEffect(() => { controls.start(); }, []); // provider is installed by useNavigation's earlier effects
  const stop = () => { controls.stop(); onClose(); };
  const label = voice.listening ? 'Listening…' : voice.busy ? 'Processing…' : voice.speaking ? 'Speaking…' : 'Tap to speak';
  const VoiceIcon = voice.listening ? Square : voice.busy ? LoaderCircle : voice.speaking ? Volume2 : Mic;
  return <div className="navigation-layout">
    <header className="navigation-header"><div className="navigation-brand"><span className="home-sidebar-mark"><Bot size={21}/></span><strong>BolChaal<span className="text-[var(--accent)]">.</span></strong></div><div className="navigation-header-actions"><span className="navigation-mode"><i/> {mode === 'simulation' ? 'Simulation' : 'Live GPS'}</span>{(state.status === 'route_ready' || state.status === 'paused' || state.status === 'stopped') && <button type="button" className="navigation-start" onClick={state.status === 'paused' ? controls.resume : controls.start}><Play size={14}/>{state.status === 'paused' ? 'Resume' : 'Start'}</button>}</div></header>
    <div className="navigation-map-shell">
      <MapView start={route.snappedStart} destination={route.snappedDestination} geometry={route.geometry} cumulativeDistances={route.cumulativeDistances} travelledDistance={state.distanceTravelled} currentLocation={state.currentLocation} landmarks={route.landmarks} landmarkDiagnostics={route.landmarkDiagnostics} navigating navigationStatus={state.status} simulationMultiplier={state.simulationMultiplier} developerDock={developerDock} nextLandmarkId={state.nextLandmark?.id}/>
      <InstructionBanner step={state.nextManeuver} distance={state.distanceToNextManeuver} landmark={state.nextLandmark} landmarkDistance={state.distanceToNextLandmark}>
        <div className="navigation-trip"><div><strong>{state.activeRoute ? Math.max(0, Math.ceil(state.estimatedRemainingDuration / 60)) : '—'}<small> min</small></strong><span>Remaining</span></div><div><strong>{state.activeRoute ? distance(state.remainingDistance) : '—'}</strong><span>Distance</span></div></div>
        <button className="navigation-end" type="button" onClick={stop}>End navigation</button>
      </InstructionBanner>
      <div className="navigation-speed app-card" aria-label="Current speed"><strong>{state.currentSpeed === null ? '—' : Math.round(state.currentSpeed * 3.6)}</strong><span>km/h</span></div>
      <div className="navigation-voice-container">
        {voice.error && <p className="navigation-voice-error" role="alert">{voice.error}</p>}
        <button type="button" className="navigation-voice app-card" aria-label={voice.listening ? 'Stop recording' : voice.speaking && !voice.busy ? 'Stop speaking' : 'Start recording'} disabled={voice.busy} onClick={voice.speaking && !voice.listening ? voice.onStopSpeaking : voice.onToggle}>
          <span className="navigation-mic-icon"><VoiceIcon size={19} className={voice.busy ? 'animate-spin' : undefined}/></span><span aria-live="polite">{label}</span><AudioLines size={22} className={voice.listening || voice.speaking ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}/>
        </button>
      </div>
    </div>
    {mode === 'simulation' && <DeveloperConsoleDock open={consoleOpen} onOpenChange={setConsoleOpen} subtitle="Simulation, vehicle & diagnostics"><div className="navigation-console-grid"><SimulationControls state={state} controls={controls}/><div className="navigation-console-map-tools" ref={setDeveloperDock}/></div></DeveloperConsoleDock>}
  </div>;
}
