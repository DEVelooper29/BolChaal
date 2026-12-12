'use client';

import { Bike, CarFront, Footprints, Pause, Play, RotateCcw } from 'lucide-react';
import type { NavigationState } from '@/lib/navigation/types';
import { useUiLanguage } from '@/providers/AuthProvider';
import { uiMessage, uiText } from '@/lib/i18n';

const speeds = [
  { value: 8.333, label: 'Driving', detail: '30 km/h', Icon: CarFront },
  { value: 1.389, label: 'Walking', detail: '5 km/h', Icon: Footprints },
  { value: 4.167, label: 'Cycling', detail: '15 km/h', Icon: Bike },
  { value: 16.667, label: 'Fast', detail: '60 km/h', Icon: CarFront },
];

export default function SimulationControls({ state, controls }: { state: NavigationState; controls: { start(): void; pause(): void; resume(): void; reset(): void; setSpeed(value: number): void; setMultiplier(value: number): void; seek(value: number): void; setNoise(value: number): void; startDeviation(value?: number): void; returnToRoute(): void } }) {
  const uiLanguage = useUiLanguage();
  const text = (value: string) => uiText(uiLanguage ?? 'English', value);
  const speed = state.currentSpeed ?? 8.333;
  const selected = speeds.reduce((best, next) => Math.abs(next.value - speed) < Math.abs(best.value - speed) ? next : best);
  return <section className="dev-simulation-controls" aria-label={text("Simulation controls")}>
    <div className="dev-section-label">{text('Playback')}</div>
    <div className="dev-playback">
      <button type="button" aria-label={text("Play or resume")} title={text("Play or resume")} onClick={state.status === 'paused' ? controls.resume : controls.start}><Play size={17}/></button>
      <button type="button" aria-label={text("Pause")} title={text("Pause")} onClick={controls.pause}><Pause size={17}/></button>
      <button type="button" aria-label={text("Reset")} title={text("Reset")} onClick={controls.reset}><RotateCcw size={17}/></button>
    </div>
    <div className="dev-section-label">{text('Physical speed')}</div>
    <div className="dev-speed-options">{speeds.map(({ value, label, detail, Icon }) => <button key={value} type="button" aria-pressed={selected.value === value} onClick={() => controls.setSpeed(value)}><Icon size={18}/><strong >{text(label)}</strong><small>{detail}</small></button>)}</div>
    <div className="dev-value-row"><span>{text('Playback speed')}</span><b>{state.simulationMultiplier}×</b></div>
    <div className="dev-multiplier">{[1,2,5,10,20].map(value => <button key={value} type="button" aria-pressed={state.simulationMultiplier === value} onClick={() => controls.setMultiplier(value)}>{value}×</button>)}</div>
    <label className="dev-range-label"><span>{text('Route progress')}</span><b>{Math.round(state.routeProgress * 100)}%</b><input type="range" aria-label={text("Route progress")} min="0" max="1" step=".001" value={state.routeProgress} onChange={e => controls.seek(Number(e.target.value))}/></label>
    <label className="dev-select-label">{text('GPS noise')}<select defaultValue="0" onChange={e => controls.setNoise(Number(e.target.value))}>{[0,5,15,30].map(v => <option key={v} value={v}>{v ? `≈ ${v} m` : text('Disabled')}</option>)}</select></label>
    <div className="dev-deviation"><button type="button" onClick={() => controls.startDeviation(30)}>{text('Deviate 30 m')}</button><button type="button" onClick={() => controls.startDeviation(80)}>{text('Deviate 80 m')}</button><button type="button" onClick={controls.returnToRoute}>{text('Return to route')}</button></div>
    <div className="dev-metric-grid"><div><span>{text('Current speed')}</span><strong>{state.currentSpeed === null ? '—' : Math.round(state.currentSpeed * 3.6)} <small>km/h</small></strong></div><div><span>{text('Remaining ETA')}</span><strong>{Math.ceil(state.estimatedRemainingDuration / 60)} <small>min</small></strong></div></div>
  </section>;
}

export function SimulationDiagnostics({ state }: { state: NavigationState }) {
  const uiLanguage = useUiLanguage();
  const text = (value: string) => uiText(uiLanguage ?? 'English', value);
  return <section className="dev-diagnostic-block" aria-label={text("Simulation diagnostics")}>
    <h3>{text('Simulation')}</h3>
    <dl><div><dt>{text('Status')}</dt><dd>{text(state.status)}</dd></div><div><dt>{text('Off route')}</dt><dd>{state.distanceFromRoute.toFixed(1)} m</dd></div><div><dt>{text('GPS accuracy')}</dt><dd>{state.locationAccuracy?.toFixed(0) ?? '—'} m</dd></div><div><dt>{text('Progress')}</dt><dd>{Math.round(state.routeProgress * 100)}%</dd></div></dl>
    {state.error && <p role="alert">{uiMessage(uiLanguage ?? 'English', state.error)}</p>}
  </section>;
}
