'use client';

import type { VehicleLayerStatus } from './VehicleCustomLayer';
import { DEFAULT_VEHICLE_TUNING, type VehicleTuning } from '@/lib/map/vehicleTransform';
import { DEFAULT_CHASE_TUNING, type ChaseTuning, type PresentationDiagnostics } from '@/lib/map/navigationPresentation';
import { useUiLanguage } from '@/providers/AuthProvider';
import { uiText } from '@/lib/i18n';

type SliderProps = { label: string; value: number; min: number; max: number; step: number; display?: string; onChange(value: number): void; text(value: string): string };

function Slider({ label, value, min, max, step, display, onChange, text }: SliderProps) {
  return <label className="block">{text(label)}<b className="float-right">{display ?? value.toFixed(1)}</b><input aria-label={text(label)} className="mt-1 w-full" type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(Number(event.target.value))}/></label>;
}

export default function VehicleTuningControls({ tuning, chaseTuning, status, diagnostics, onTuningChange, onChaseTuningChange, docked = false }: {
  docked?: boolean;
  tuning: VehicleTuning;
  chaseTuning: ChaseTuning;
  status: VehicleLayerStatus;
  diagnostics: PresentationDiagnostics | null;
  onTuningChange: (tuning: VehicleTuning) => void;
  onChaseTuningChange: (tuning: ChaseTuning) => void;
}) {
  const uiLanguage = useUiLanguage();
  const text = (value: string) => uiText(uiLanguage ?? 'English', value);
  if (process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_ENABLE_SIMULATION !== 'true') return null;
  const chase = <K extends keyof ChaseTuning>(key: K, value: ChaseTuning[K]) => onChaseTuningChange({ ...chaseTuning, [key]: value });
  const reset = () => { onTuningChange(DEFAULT_VEHICLE_TUNING); onChaseTuningChange(DEFAULT_CHASE_TUNING); };
  return <details open={docked || undefined} className={docked ? "vehicle-tuning vehicle-tuning-docked text-white" : "vehicle-tuning absolute left-3 top-28 z-20 max-h-[calc(100%-8rem)] overflow-auto rounded-xl bg-slate-950/90 text-white shadow-xl backdrop-blur"}>
    <summary className="cursor-pointer select-none px-3 py-2 text-xs font-black uppercase tracking-wider text-amber-300">{text('Chase tune')} · <span data-testid="vehicle-layer-status" className="text-emerald-300">{text(status)}</span></summary>
    <div className="w-56 space-y-3 border-t border-white/15 p-3 text-xs">
      <Slider label="Vehicle scale" value={tuning.modelScale} min={0.4} max={2.5} step={0.05} display={`${tuning.modelScale.toFixed(2)}×`} onChange={modelScale => onTuningChange({ ...tuning, modelScale })} text={text}/>
      <Slider label="Vehicle rotation" value={tuning.yawDegrees} min={-180} max={180} step={1} display={`${tuning.yawDegrees.toFixed(0)}°`} onChange={yawDegrees => onTuningChange({ ...tuning, yawDegrees })} text={text}/>
      <Slider label="Camera pitch" value={chaseTuning.pitch} min={0} max={85} step={1} display={`${chaseTuning.pitch.toFixed(0)}°`} onChange={value => chase('pitch', value)} text={text}/>
      <Slider label="Map zoom" value={chaseTuning.zoom} min={14} max={20} step={0.1} onChange={value => chase('zoom', value)} text={text}/>
      <Slider label="Screen position" value={chaseTuning.screenY} min={0.5} max={0.9} step={0.01} display={`${(chaseTuning.screenY * 100).toFixed(0)}%`} onChange={value => chase('screenY', value)} text={text}/>
      <Slider label="Camera lookahead" value={chaseTuning.cameraLookaheadMeters} min={0} max={100} step={1} display={`${chaseTuning.cameraLookaheadMeters.toFixed(0)} m`} onChange={value => chase('cameraLookaheadMeters', value)} text={text}/>
      <Slider label="Bearing lookahead" value={chaseTuning.bearingLookaheadMeters} min={0} max={80} step={1} display={`${chaseTuning.bearingLookaheadMeters.toFixed(0)} m`} onChange={value => chase('bearingLookaheadMeters', value)} text={text}/>
      <Slider label="Heading smoothing" value={chaseTuning.headingSmoothing} min={0} max={30} step={0.5} onChange={value => chase('headingSmoothing', value)} text={text}/>
      <Slider label="Camera smoothing" value={chaseTuning.cameraSmoothing} min={0} max={20} step={0.5} onChange={value => chase('cameraSmoothing', value)} text={text}/>
      <Slider label="Transition duration" value={chaseTuning.transitionDurationMs} min={0} max={4000} step={100} display={`${chaseTuning.transitionDurationMs.toFixed(0)} ms`} onChange={value => chase('transitionDurationMs', value)} text={text}/>
      {!docked && <div className="border-t border-white/15 pt-2 font-mono text-[10px] leading-4 text-slate-300">
        <p>{text('FPS')} {diagnostics?.fps.toFixed(1) ?? '—'} · {text('Heading')} {diagnostics?.heading.toFixed(1) ?? '—'}°</p>
        <p>{text('Position')} {diagnostics ? `${diagnostics.position.latitude.toFixed(5)}, ${diagnostics.position.longitude.toFixed(5)}` : '—'}</p>
        <p>{text('Distance')} {diagnostics?.distance.toFixed(1) ?? '—'} m · {text('Camera')} {text(diagnostics?.cameraState ?? 'preview')}</p>
      </div>}
      <button type="button" aria-label={text("Reset camera tuning")} onClick={reset} className="w-full rounded-lg bg-white/10 px-2 py-2 font-bold hover:bg-white/20">{text('Reset defaults')}</button>
    </div>
  </details>;
}
