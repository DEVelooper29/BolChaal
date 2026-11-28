'use client';

import dynamic from 'next/dynamic';
import { useNavigation } from '@/hooks/useNavigation';
import type { RouteResult } from '@/types';
import InstructionBanner from './InstructionBanner';
import NavigationStatus from './NavigationStatus';
import SimulationControls from './SimulationControls';

const MapView = dynamic(() => import('@/components/MapView'), { ssr: false });
export default function NavigationView({ route, onClose }: { route: RouteResult; onClose: () => void }) {
  const { state, controls } = useNavigation({ route, mode: 'simulation' });
  const stop = () => { controls.stop(); onClose(); };
  return <div className="relative h-[calc(100vh-78px)] min-h-[620px] overflow-hidden bg-slate-200"><MapView start={route.snappedStart} destination={route.snappedDestination} geometry={route.geometry} cumulativeDistances={route.cumulativeDistances} travelledDistance={state.distanceTravelled} currentLocation={state.currentLocation} landmarks={route.landmarks} landmarkDiagnostics={route.landmarkDiagnostics} navigating navigationStatus={state.status} simulationMultiplier={state.simulationMultiplier}/><InstructionBanner step={state.nextManeuver} distance={state.distanceToNextManeuver}/><SimulationControls state={state} controls={controls}/><NavigationStatus state={state} onStop={stop}/></div>;
}
