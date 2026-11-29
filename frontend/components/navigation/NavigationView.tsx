'use client';

import { useState, type Ref } from 'react';
import { ArrowUp, AudioLines, Bot, LoaderCircle, Mic, Play, Square, Terminal, Volume2 } from 'lucide-react';
import type { useNavigation } from '@/hooks/useNavigation';
import type { LocationProviderMode, NavigationState } from '@/lib/navigation/types';
import { DeveloperConsoleDock } from '@/components/home/DeveloperConsole';
import InstructionBanner from './InstructionBanner';
import PrototypeBanner from '@/components/PrototypeBanner';
import SimulationControls, { SimulationDiagnostics } from './SimulationControls';

const distance = (m: number) => m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(0, Math.round(m))} m`;
type VoiceControls = { listening: boolean; busy: boolean; speaking: boolean; error: string; onToggle: () => void; onStopSpeaking: () => void };
type ConversationControls = { value: string; busy: boolean; onChange: (value: string) => void; onSend: () => void };

export default function NavigationView({ mode, state, controls, mapSlotRef, developerDockRef, onClose, voice, conversation }: { mode: LocationProviderMode; state: NavigationState; controls: ReturnType<typeof useNavigation>['controls']; mapSlotRef: Ref<HTMLDivElement>; developerDockRef: Ref<HTMLDivElement>; onClose: () => void; voice: VoiceControls; conversation: ConversationControls }) {
  const [consoleOpen, setConsoleOpen] = useState(false);
  const label = voice.listening ? 'Listening…' : voice.busy ? 'Processing…' : voice.speaking ? 'Speaking…' : 'Tap to speak';
  const VoiceIcon = voice.listening ? Square : voice.busy ? LoaderCircle : voice.speaking ? Volume2 : Mic;
  return <div className="navigation-layout">
    <header className="navigation-header"><div className="navigation-brand"><span className="home-sidebar-mark"><Bot size={21}/></span><strong>BolChaal<span className="text-[var(--accent)]">.</span></strong></div><div className="navigation-header-actions"><span className="navigation-mode"><i/> {mode === 'simulation' ? 'Simulation' : 'Live GPS'}</span>{(state.status === 'route_ready' || state.status === 'paused' || state.status === 'stopped') && <button type="button" className="navigation-start" onClick={state.status === 'paused' ? controls.resume : controls.start}><Play size={14}/>{state.status === 'paused' ? 'Resume' : 'Start'}</button>}{mode === 'simulation' && <button type="button" data-tour="navigation-dev" className="home-console-toggle" aria-label={consoleOpen ? 'Close developer console' : 'Open developer console'} aria-expanded={consoleOpen} onClick={() => setConsoleOpen(open => !open)}><Terminal size={17}/><span>Dev tools</span></button>}</div></header>
    <PrototypeBanner/>
    <div className="navigation-map-shell" ref={mapSlotRef}>
      <InstructionBanner step={state.nextManeuver} distance={state.distanceToNextManeuver} landmark={state.nextLandmark} landmarkDistance={state.distanceToNextLandmark}>
        <div className="navigation-trip"><div><strong>{state.activeRoute ? Math.max(0, Math.ceil(state.estimatedRemainingDuration / 60)) : '—'}<small> min</small></strong><span>Remaining</span></div><div><strong>{state.activeRoute ? distance(state.remainingDistance) : '—'}</strong><span>Distance</span></div></div>
        <button className="navigation-end" type="button" onClick={onClose}>End navigation</button>
      </InstructionBanner>
      <div className="navigation-speed app-card" aria-label="Current speed"><strong>{state.currentSpeed === null ? '—' : Math.round(state.currentSpeed * 3.6)}</strong><span>km/h</span></div>
      <div data-tour="navigation-voice" className="navigation-voice-container">
        {voice.error && <p className="navigation-voice-error" role="alert">{voice.error}</p>}
        <form className="navigation-conversation app-card" onSubmit={event => { event.preventDefault(); conversation.onSend(); }}>
          <input aria-label="Ask BolChaal during navigation" value={conversation.value} maxLength={1000} onChange={event => conversation.onChange(event.target.value)} placeholder="Ask something along the way…"/>
          <button type="submit" aria-label="Send navigation question" disabled={conversation.busy || !conversation.value.trim()}><ArrowUp size={17}/></button>
        </form>
        <button type="button" className="navigation-voice app-card" aria-label={voice.listening ? 'Stop recording' : voice.speaking && !voice.busy ? 'Stop speaking' : 'Start recording'} disabled={voice.busy} onClick={voice.speaking && !voice.listening ? voice.onStopSpeaking : voice.onToggle}>
          <span className="navigation-mic-icon"><VoiceIcon size={19} className={voice.busy ? 'animate-spin' : undefined}/></span><span aria-live="polite">{label}</span><AudioLines size={22} className={voice.listening || voice.speaking ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}/>
        </button>
      </div>
    </div>
    {mode === 'simulation' && <DeveloperConsoleDock open={consoleOpen} onOpenChange={setConsoleOpen} subtitle={state.status === 'navigating' ? 'Simulation active' : state.status === 'paused' ? 'Simulation paused' : 'Simulation ready'} mapToolsRef={developerDockRef} diagnostics={<SimulationDiagnostics state={state}/>}><SimulationControls state={state} controls={controls}/></DeveloperConsoleDock>}
  </div>;
}
