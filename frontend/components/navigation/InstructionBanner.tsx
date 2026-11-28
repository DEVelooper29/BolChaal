import { ArrowUp, CornerUpLeft, CornerUpRight, Flag, RotateCw } from 'lucide-react';
import type { RouteStep } from '@/types';

const format = (meters: number) => meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.max(0, Math.round(meters / 10) * 10)} m`;
export default function InstructionBanner({ step, distance }: { step: RouteStep | null; distance: number }) {
  const Icon = step?.type === 'arrive' ? Flag : step?.type === 'roundabout' ? RotateCw : step?.modifier?.includes('left') ? CornerUpLeft : step?.modifier?.includes('right') ? CornerUpRight : ArrowUp;
  return <div className="absolute left-3 right-3 top-3 z-[500] flex items-center gap-4 rounded-2xl bg-emerald-950/95 p-4 text-white shadow-xl backdrop-blur sm:left-6 sm:right-6 sm:top-6"><Icon size={34}/><div><p className="text-xs font-semibold uppercase tracking-wide text-emerald-200">In {format(distance)}</p><p className="font-bold sm:text-lg">{step?.instruction ?? 'Continue on the route'}</p>{step?.name && <p className="text-sm text-emerald-100">{step.name}</p>}</div></div>;
}
