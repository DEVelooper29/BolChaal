'use client';

import { useRef, useState, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { ArrowUp, AudioLines, Bike, Bot, CarFront, Check, ChevronDown, Footprints, Keyboard, LoaderCircle, Mic, Play, Square, Terminal, Volume2, X } from 'lucide-react';
import type { NavigationAvatar } from '@/lib/map/navigationAvatars';
import type { useNavigation } from '@/hooks/useNavigation';
import type { LocationProviderMode, NavigationState } from '@/lib/navigation/types';
import { DeveloperConsoleDock } from '@/components/home/DeveloperConsole';
import InstructionBanner from './InstructionBanner';
import MobileLandmarkCard from './MobileLandmarkCard';
import PrototypeBanner from '@/components/PrototypeBanner';
import SimulationControls, { SimulationDiagnostics } from './SimulationControls';

const distance = (m: number) => m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(0, Math.round(m))} m`;
type VoiceControls = { listening: boolean; busy: boolean; speaking: boolean; error: string; onToggle: () => void; onStopSpeaking: () => void };
type LiveAvatar = Exclude<NavigationAvatar, 'sports-car'>;
const liveAvatars = [{ id: 'car', label: 'Car', Icon: CarFront }, { id: 'cyclist', label: 'Cycle', Icon: Bike }, { id: 'pedestrian', label: 'Human', Icon: Footprints }] as const;
type ConversationControls = { value: string; busy: boolean; onChange: (value: string) => void; onSend: () => void };

export default function NavigationView({ mode, destinationName, liveAvatar = 'car', onLiveAvatarChange, changingTravelMode = false, state, controls, mapSlotRef, developerDockRef, onClose, voice, conversation }: { mode: LocationProviderMode; destinationName?: string; liveAvatar?: LiveAvatar; onLiveAvatarChange?: (avatar: LiveAvatar) => void; changingTravelMode?: boolean; state: NavigationState; controls: ReturnType<typeof useNavigation>['controls']; mapSlotRef: Ref<HTMLDivElement>; developerDockRef: Ref<HTMLDivElement>; onClose: () => void; voice: VoiceControls; conversation: ConversationControls }) {
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [coverageOpen, setCoverageOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const avatarTrigger = useRef<HTMLButtonElement>(null);
  const selectedAvatar = liveAvatars.find(item => item.id === liveAvatar) ?? liveAvatars[0];
  const AvatarIcon = selectedAvatar.Icon;
  const inputRef = useRef<HTMLInputElement>(null);
  const keyboardRef = useRef<HTMLButtonElement>(null);
  const openTyping = () => { flushSync(() => setTyping(true)); inputRef.current?.focus(); };
  const closeTyping = () => { setTyping(false); keyboardRef.current?.focus(); };
  const arrived = state.status === 'arrived';
  const remainingMinutes = state.activeRoute ? Math.max(0, Math.ceil(state.estimatedRemainingDuration / 60)) : '—';
  const remainingDistance = state.activeRoute ? distance(state.remainingDistance) : '—';
  const label = voice.listening ? 'Listening…' : voice.busy ? 'Processing…' : voice.speaking ? 'Speaking…' : 'Tap to speak';
  const VoiceIcon = voice.listening ? Square : voice.busy ? LoaderCircle : voice.speaking ? Volume2 : Mic;
  return <div className="navigation-layout">
    <header className="navigation-header"><div className="navigation-brand"><span className="home-sidebar-mark"><Bot size={21}/></span><strong>BolChaal<span className="text-[var(--accent)]">.</span></strong></div><div className="navigation-header-actions"><span className="navigation-mode"><i/> {mode === 'simulation' ? 'Simulation' : 'Live GPS'}</span>{mode === 'gps' && !arrived && onLiveAvatarChange && <div className="navigation-avatar-selector" onKeyDown={event => { if (event.key === 'Escape' && avatarOpen) { event.stopPropagation(); setAvatarOpen(false); avatarTrigger.current?.focus(); } }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setAvatarOpen(false); }}><button ref={avatarTrigger} type="button" className="navigation-avatar-trigger" disabled={changingTravelMode || voice.listening} aria-label={`Travel mode: ${selectedAvatar.label}`} aria-expanded={avatarOpen} aria-controls="live-avatar-options" onClick={() => setAvatarOpen(value => !value)}>{changingTravelMode ? <LoaderCircle size={17} className="animate-spin" aria-hidden="true"/> : <AvatarIcon size={17} aria-hidden="true"/>}<span>{selectedAvatar.label}</span><ChevronDown size={12} aria-hidden="true"/></button>{avatarOpen && <div id="live-avatar-options" className="navigation-avatar-options" role="group" aria-label="Choose travel mode">{liveAvatars.map(({id,label,Icon}) => <button type="button" key={id} aria-pressed={liveAvatar === id} onClick={() => { onLiveAvatarChange(id); setAvatarOpen(false); avatarTrigger.current?.focus(); }}><Icon size={20} aria-hidden="true"/><span>{label}</span></button>)}<small>Recalculates your route and ETA.</small></div>}</div>}{(state.status === 'route_ready' || state.status === 'paused' || state.status === 'stopped') && <button type="button" className="navigation-start" onClick={state.status === 'paused' ? controls.resume : controls.start}><Play size={14}/>{state.status === 'paused' ? 'Resume' : 'Start'}</button>}{mode === 'simulation' && <button type="button" data-tour="navigation-dev" className="home-console-toggle" aria-label={consoleOpen ? 'Close developer console' : 'Open developer console'} aria-expanded={consoleOpen} onClick={() => setConsoleOpen(open => !open)}><Terminal size={17}/><span>Dev tools</span></button>}</div></header>
    <div className="navigation-desktop-prototype"><PrototypeBanner/></div>
    <div className="navigation-map-shell" ref={mapSlotRef}>
      {changingTravelMode && <div className="navigation-reroute-status" role="status">Calculating new route…</div>}
      <InstructionBanner arrived={arrived} destinationName={destinationName} step={state.nextManeuver} distance={state.distanceToNextManeuver} landmark={state.nextLandmark} landmarkDistance={state.distanceToNextLandmark}>
        <div className="navigation-trip navigation-desktop-trip"><div><strong>{remainingMinutes}<small> min</small></strong><span>Remaining</span></div><div><strong>{remainingDistance}</strong><span>Distance</span></div></div>
        <button className="navigation-end navigation-desktop-trip" type="button" disabled={changingTravelMode} onClick={onClose}>{arrived ? 'Done' : 'End navigation'}</button>
      </InstructionBanner>
      <div className="navigation-mobile-meta"><button type="button" className="navigation-coverage-toggle" aria-expanded={coverageOpen} aria-controls="navigation-coverage" onClick={() => setCoverageOpen(value => !value)}>Prototype · 10 km</button>{coverageOpen && <div id="navigation-coverage" className="navigation-coverage-note" role="status">Landmark coverage is currently limited to a 10 km radius around Siddapura, Bengaluru. Always verify directions.</div>}</div>
      <div className="navigation-speed app-card" aria-label="Current speed"><strong>{state.currentSpeed === null ? '—' : Math.round(state.currentSpeed * 3.6)}</strong><span>km/h</span></div>
      <div data-tour="navigation-voice" className="navigation-voice-container">
        {voice.error && <p className="navigation-voice-error" role="alert">{voice.error}</p>}
        <form id="navigation-text-composer" className="navigation-conversation app-card" data-expanded={typing} onKeyDown={event => { if (event.key === 'Escape' && typing) closeTyping(); }} onSubmit={event => { event.preventDefault(); if (conversation.busy || !conversation.value.trim()) return; conversation.onSend(); if (typing) closeTyping(); }}>
          <input ref={inputRef} aria-label="Ask BolChaal during navigation" value={conversation.value} maxLength={1000} onChange={event => conversation.onChange(event.target.value)} placeholder="Ask something along the way…"/>
          <button type="submit" aria-label="Send navigation question" disabled={conversation.busy || !conversation.value.trim()}><ArrowUp size={17}/></button>
          <button type="button" className="navigation-close-composer" aria-label="Close keyboard input" onClick={closeTyping}><X size={18}/></button>
        </form>
        {!typing && !arrived && <MobileLandmarkCard landmark={state.nextLandmark} distance={state.distanceToNextLandmark}/>}
        <div className="navigation-action-row">
          <div className="navigation-mobile-trip" aria-label={arrived ? 'Journey complete' : 'Remaining journey'}>{arrived ? <><strong>Arrived</strong><span>Returning home…</span></> : <><strong>{remainingMinutes}<small> min</small></strong><span>{remainingDistance} remaining</span></>}</div>
          <button ref={keyboardRef} type="button" className="navigation-keyboard" aria-label="Type a navigation question" aria-expanded={typing} aria-controls="navigation-text-composer" onClick={() => typing ? closeTyping() : openTyping()}><Keyboard size={20} aria-hidden="true"/></button>
        <button type="button" className="navigation-voice app-card" aria-label={voice.listening ? 'Stop recording' : voice.speaking && !voice.busy ? 'Stop speaking' : 'Start recording'} disabled={voice.busy} onClick={voice.speaking && !voice.listening ? voice.onStopSpeaking : voice.onToggle}>
          <span className="navigation-mic-icon"><VoiceIcon size={19} className={voice.busy ? 'animate-spin' : undefined}/></span><span aria-live="polite">{label}</span><AudioLines size={22} className={voice.listening || voice.speaking ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}/>
        </button>
          <button type="button" className="navigation-mobile-end" data-arrived={arrived} aria-label={arrived ? 'Done' : 'End navigation'} title={arrived ? 'Done' : 'End navigation'} disabled={changingTravelMode} onClick={onClose}>{arrived ? <Check size={21} aria-hidden="true"/> : <X size={21} aria-hidden="true"/>}</button>
        </div>
      </div>
    </div>
    {mode === 'simulation' && <DeveloperConsoleDock open={consoleOpen} onOpenChange={setConsoleOpen} subtitle={state.status === 'navigating' ? 'Simulation active' : state.status === 'paused' ? 'Simulation paused' : 'Simulation ready'} mapToolsRef={developerDockRef} diagnostics={<SimulationDiagnostics state={state}/>}><SimulationControls state={state} controls={controls}/></DeveloperConsoleDock>}
  </div>;
}
