import { ArrowUp, CornerUpLeft, CornerUpRight, Flag, RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RouteLandmark, RouteStep } from '@/types';

const format = (meters: number) => meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.max(0, Math.round(meters / 10) * 10)} m`;

export default function InstructionBanner({ step, distance, landmark, landmarkDistance, children }: { step: RouteStep | null; distance: number; landmark?: RouteLandmark | null; landmarkDistance?: number; children?: ReactNode }) {
  const Icon = step?.type === 'arrive' ? Flag : step?.type === 'roundabout' ? RotateCw : step?.modifier?.includes('left') ? CornerUpLeft : step?.modifier?.includes('right') ? CornerUpRight : ArrowUp;
  return <section className="navigation-instruction app-card" aria-label="Next navigation instruction"><div className="flex items-center gap-3"><div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-white"><Icon size={27}/></div><div className="min-w-0"><p className="text-2xl font-bold leading-none tabular-nums">{format(distance)}</p><p className="mt-1 text-sm font-semibold">{step?.instruction ?? 'Continue on the route'}</p></div></div>{step?.name && <p className="mt-4 truncate text-xs text-[var(--muted)]">Continue on {step.name}</p>}{landmark && <div className="mt-3 rounded-xl bg-[var(--accent-soft)] px-3 py-2.5"><p className="text-[10px] font-semibold uppercase tracking-[.1em] text-[var(--accent)]">Look for</p><p className="mt-0.5 truncate text-sm font-semibold">{landmark.name}</p><p className="mt-0.5 text-xs text-[var(--muted)]">{landmarkDistance !== undefined ? `${format(landmarkDistance)} ahead on your route` : 'Upcoming landmark on your route'}</p></div>}{children}</section>;
}
