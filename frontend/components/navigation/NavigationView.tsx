'use client';

import dynamic from 'next/dynamic';
import { useNavigation } from '@/hooks/useNavigation';
import type { RouteResult } from '@/types';
import InstructionBanner from './InstructionBanner';
import SimulationControls from './SimulationControls';

const MapView = dynamic(() => import('@/components/MapView'), { ssr: false });
export default function NavigationView({ route, onClose }: { route: RouteResult; onClose: () => void }) {
  const { state, controls } = useNavigation({ route, mode: 'simulation' });
  const stop = () => { controls.stop(); onClose(); };
  return <div className="relative h-[calc(100vh-78px)] min-h-[620px] overflow-hidden bg-slate-200"><MapView start={route.snappedStart} destination={route.snappedDestination} geometry={route.geometry} cumulativeDistances={route.cumulativeDistances} travelledDistance={state.distanceTravelled} currentLocation={state.currentLocation} landmarks={route.landmarks} landmarkDiagnostics={route.landmarkDiagnostics} navigating navigationStatus={state.status} simulationMultiplier={state.simulationMultiplier}/><InstructionBanner step={state.nextManeuver} distance={state.distanceToNextManeuver} landmark={state.nextLandmark} landmarkDistance={state.distanceToNextLandmark}/><SimulationControls state={state} controls={controls}/><div className="absolute bottom-4 left-4 z-[500] app-card p-4"><div className="flex gap-5 text-sm"><span><b>{Math.ceil(state.estimatedRemainingDuration / 60)} min</b><br/>Remaining</span><span><b>{(state.remainingDistance / 1000).toFixed(1)} km</b><br/>Distance</span></div><button type="button" onClick={stop} className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">End navigation</button></div><div className="absolute right-4 top-4 z-[500] app-card px-4 py-2 text-center"><b className="text-xl">{state.currentSpeed === null ? '—' : Math.round(state.currentSpeed * 3.6)}</b><div className="text-xs text-slate-500">km/h</div></div></div>;
}
