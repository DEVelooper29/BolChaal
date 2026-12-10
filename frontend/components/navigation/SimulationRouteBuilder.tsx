'use client';

import { useState } from 'react';
import type { Coordinates, RouteResult } from '@/types';
import { SIDDAPURA_DEMO_LOCATION } from '@/lib/navigation/demoLocation';
import { useUiLanguage } from '@/providers/AuthProvider';
import { uiMessage, uiText } from '@/lib/i18n';

const presets = {
  short: { label: 'Short · Siddapura', start: SIDDAPURA_DEMO_LOCATION, destination: { latitude: 12.935, longitude: 77.7162 } },
  koramangala: { label: 'Siddapura → Koramangala', start: SIDDAPURA_DEMO_LOCATION, destination: { latitude: 12.9352, longitude: 77.6245 } },
  whitefield: { label: 'Siddapura → Whitefield', start: SIDDAPURA_DEMO_LOCATION, destination: { latitude: 12.9698, longitude: 77.75 } },
} as const;
const routeApiUrl = process.env.NODE_ENV === 'production' ? '/api/route' : '/api/route?debugLandmarks=true';

const parse = (value: string): Coordinates | null => { const [latitude, longitude] = value.split(',').map(Number); return Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null; };
const display = (point: Coordinates) => `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`;

export default function SimulationRouteBuilder({ onRoute, onRoutePendingChange, registerMapPicker }: { onRoutePendingChange?: (pending: boolean) => void; onRoute: (route: RouteResult, start: Coordinates, destination: Coordinates) => void; registerMapPicker: (handler: ((point: Coordinates) => void) | null) => void }) {
  const uiLanguage = useUiLanguage();
  const text = (value: string) => uiText(uiLanguage ?? 'English', value);
  const [startText, setStartText] = useState(display(presets.short.start)); const [destinationText, setDestinationText] = useState(display(presets.short.destination)); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const selectPreset = (key: keyof typeof presets) => { const preset = presets[key]; setStartText(display(preset.start)); setDestinationText(display(preset.destination)); };
  const fetchRoute = async () => { const start = parse(startText); const destination = parse(destinationText); if (!start || !destination) { setError(text('Enter valid latitude, longitude pairs.')); return; } setBusy(true); onRoutePendingChange?.(true); setError(''); try { const response = await fetch(routeApiUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ start, destination }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error || text('Could not calculate route.')); onRoute(data as RouteResult, start, destination); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not calculate route.'); } finally { setBusy(false); onRoutePendingChange?.(false); } };
  const pick = (setter: (value: string) => void) => registerMapPicker(point => { setter(display(point)); registerMapPicker(null); });
  return <div className="rounded-3xl border-2 border-dashed border-amber-300 bg-amber-50 p-5"><p className="text-xs font-black uppercase tracking-widest text-amber-800">{text("Developer simulation mode")}</p><p className="mt-1 text-xs text-amber-900">{text("No microphone or GPS permission required.")}</p><label className="mt-4 block text-xs font-bold text-slate-600">{text("Preset route")}<select className="mt-1 w-full rounded-xl border bg-white p-2" defaultValue="short" onChange={e => selectPreset(e.target.value as keyof typeof presets)}>{Object.entries(presets).map(([key, value]) => <option key={key} value={key}>{text(value.label)}</option>)}</select></label>{[["Source", startText, setStartText], ["Destination", destinationText, setDestinationText]].map(([key, value, setter]) => <label key={key as string} className="mt-3 block text-xs font-bold text-slate-600">{text(key as string)}<div className="mt-1 flex gap-2"><input aria-label={text(`${key as string} coordinates`)} value={value as string} onChange={e => (setter as (v: string) => void)(e.target.value)} className="min-w-0 flex-1 rounded-xl border bg-white px-3 py-2"/><button type="button" onClick={() => pick(setter as (v: string) => void)} className="rounded-xl border bg-white px-3" title={text(`Pick ${key as string} on map`)}>⌖</button></div></label>)}<button disabled={busy} onClick={fetchRoute} className="mt-4 w-full rounded-xl bg-emerald-800 px-4 py-3 font-bold text-white disabled:opacity-50">{text(busy ? 'Requesting OSRM route…' : 'Preview actual route')}</button>{error && <p role="alert" className="mt-2 text-sm text-rose-700" >{uiMessage(uiLanguage ?? 'English', error)}</p>}</div>;
}
