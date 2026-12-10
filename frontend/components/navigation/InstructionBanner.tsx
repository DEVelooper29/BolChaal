import { ArrowUp, CheckCircle2, CornerUpLeft, CornerUpRight, Flag, RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RouteLandmark, RouteStep } from '@/types';
import { useAuth } from '@/providers/AuthProvider';
import { uiText } from '@/lib/i18n';

const format = (meters: number) => meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.max(0, Math.round(meters / 10) * 10)} m`;

export default function InstructionBanner({ step, distance, landmark, landmarkDistance, children, arrived = false, destinationName }: { arrived?: boolean; destinationName?: string; step: RouteStep | null; distance: number; landmark?: RouteLandmark | null; landmarkDistance?: number; children?: ReactNode }) {
  const { uiLanguage } = useAuth();
  const lang = uiLanguage ?? 'English';
  const text = (value: string) => uiText(lang, value);
  const instruction = (value: string | undefined) => {
    if (!value) return text('Continue on the route');
    if (lang === 'English') return value;
    const patterns: Array<[RegExp, string]> = [
      [/^Turn left/i, 'बाएँ मुड़ें'], [/^Turn right/i, 'दाएँ मुड़ें'],
      [/^Slight left/i, 'हल्का बाएँ मुड़ें'], [/^Slight right/i, 'हल्का दाएँ मुड़ें'],
      [/^Sharp left/i, 'तेज़ बाएँ मुड़ें'], [/^Sharp right/i, 'तेज़ दाएँ मुड़ें'],
      [/^Make a U-turn/i, 'यू-टर्न लें'], [/^Continue/i, 'आगे बढ़ें'],
      [/^Head ([a-z]+)/i, 'की ओर बढ़ें'], [/^Arrive/i, 'मंज़िल पर पहुँचें'],
    ];
    for (const [pattern, hindi] of patterns) {
      const match = value.match(pattern);
      if (match) return value.replace(pattern, hindi);
    }
    return text(value);
  };
  if (arrived) return <section className="navigation-instruction navigation-arrived app-card" aria-label={text("Destination reached")}>
    <div className="navigation-maneuver-row flex items-center gap-3" role="status"><div className="navigation-maneuver-icon grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-white"><CheckCircle2 size={27} aria-hidden="true"/></div><div className="min-w-0"><p className="navigation-arrival-title">{text("Destination reached")}</p><p className="navigation-maneuver-text mt-1 text-sm font-semibold">{destinationName || text('You have arrived.')}</p></div></div>{children}
  </section>;
  const Icon = step?.type === 'arrive' ? Flag : step?.type === 'roundabout' ? RotateCw : step?.modifier?.includes('left') ? CornerUpLeft : step?.modifier?.includes('right') ? CornerUpRight : ArrowUp;
  return <section className="navigation-instruction app-card" aria-label={text("Next navigation instruction")}><div className="navigation-maneuver-row flex items-center gap-3"><div className="navigation-maneuver-icon grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-white"><Icon size={27}/></div><div className="min-w-0"><p className="navigation-maneuver-distance text-2xl font-bold leading-none tabular-nums">{format(distance)}</p><p className="navigation-maneuver-text mt-1 text-sm font-semibold">{instruction(step?.instruction)}</p></div></div>{step?.name && <p className="navigation-road-name mt-4 truncate text-xs text-[var(--muted)]">{text('Continue on this road')} {step.name}</p>}{landmark && <div className="navigation-landmark-cue mt-3 rounded-xl bg-[var(--accent-soft)] px-3 py-2.5"><p className="navigation-landmark-label text-[10px] font-semibold uppercase tracking-[.1em] text-[var(--accent)]">{text('Look for')}</p><p className="navigation-landmark-name mt-0.5 truncate text-sm font-semibold">{landmark.name}</p><p className="navigation-landmark-distance mt-0.5 text-xs text-[var(--muted)]">{landmarkDistance !== undefined ? <>{format(landmarkDistance)} {text('ahead')}<span className="navigation-landmark-long"> {text('on your route')}</span></> : <>{text('Upcoming')}<span className="navigation-landmark-long"> {text('landmark on your route')}</span></>}</p></div>}{children}</section>;
}
