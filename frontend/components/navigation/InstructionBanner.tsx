import { ArrowUp, CheckCircle2, CornerUpLeft, CornerUpRight, Flag, RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RouteLandmark, RouteStep } from '@/types';
import { useUiLanguage } from '@/providers/AuthProvider';
import { uiText } from '@/lib/i18n';

const format = (meters: number) => meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.max(0, Math.round(meters / 10) * 10)} m`;

export default function InstructionBanner({ step, distance, landmark, landmarkDistance, children, arrived = false, destinationName }: { arrived?: boolean; destinationName?: string; step: RouteStep | null; distance: number; landmark?: RouteLandmark | null; landmarkDistance?: number; children?: ReactNode }) {
  const uiLanguage = useUiLanguage();
  const lang = uiLanguage ?? 'English';
  const text = (value: string) => uiText(lang, value);
  const instruction = (value: string | undefined) => {
    if (!value) return text('Continue on the route');
    if (lang === 'English') return value;
    const turn = value.match(/^(Turn|Slight|Sharp) (left|right)(?: onto (.+))?$/i);
    if (turn) {
      const direction = turn[2].toLowerCase() === 'left' ? 'बाएँ मुड़ें' : 'दाएँ मुड़ें';
      const modifier = turn[1].toLowerCase() === 'slight' ? 'हल्का ' : turn[1].toLowerCase() === 'sharp' ? 'तेज़ ' : '';
      return turn[3] ? `${turn[3]} पर ${modifier}${direction}` : `${modifier}${direction}`;
    }
    const continueMatch = value.match(/^Continue(?: straight)?(?: onto (.+))?$/i);
    if (continueMatch) return continueMatch[1] ? `${continueMatch[1]} पर आगे बढ़ें` : 'सीधे आगे बढ़ें';
    if (/^Make a U-turn/i.test(value)) return 'यू-टर्न लें';
    if (/^Arrive/i.test(value)) return 'मंज़िल पर पहुँचें';
    if (/^Head /i.test(value)) return value.replace(/^Head /i, 'की ओर बढ़ें ');
    return text(value);
  };
  if (arrived) return <section className="navigation-instruction navigation-arrived app-card" aria-label={text("Destination reached")}>
    <div className="navigation-maneuver-row flex items-center gap-3" role="status"><div className="navigation-maneuver-icon grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-white"><CheckCircle2 size={27} aria-hidden="true"/></div><div className="min-w-0"><p className="navigation-arrival-title">{text("Destination reached")}</p><p className="navigation-maneuver-text mt-1 text-sm font-semibold">{destinationName || text('You have arrived.')}</p></div></div>{children}
  </section>;
  const Icon = step?.type === 'arrive' ? Flag : step?.type === 'roundabout' ? RotateCw : step?.modifier?.includes('left') ? CornerUpLeft : step?.modifier?.includes('right') ? CornerUpRight : ArrowUp;
  return <section className="navigation-instruction app-card" aria-label={text("Next navigation instruction")}><div className="navigation-maneuver-row flex items-center gap-3"><div className="navigation-maneuver-icon grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-white"><Icon size={27}/></div><div className="min-w-0"><p className="navigation-maneuver-distance text-2xl font-bold leading-none tabular-nums">{format(distance)}</p><p className="navigation-maneuver-text mt-1 text-sm font-semibold">{instruction(step?.instruction)}</p></div></div>{step?.name && <p className="navigation-road-name mt-4 truncate text-xs text-[var(--muted)]">{text('Continue on this road')} {step.name}</p>}{landmark && <div className="navigation-landmark-cue mt-3 rounded-xl bg-[var(--accent-soft)] px-3 py-2.5"><p className="navigation-landmark-label text-[10px] font-semibold uppercase tracking-[.1em] text-[var(--accent)]">{text('Look for')}</p><p className="navigation-landmark-name mt-0.5 truncate text-sm font-semibold">{landmark.name}</p><p className="navigation-landmark-distance mt-0.5 text-xs text-[var(--muted)]">{landmarkDistance !== undefined ? <>{format(landmarkDistance)} {text('ahead')}<span className="navigation-landmark-long"> {text('on your route')}</span></> : <>{text('Upcoming')}<span className="navigation-landmark-long"> {text('landmark on your route')}</span></>}</p></div>}{children}</section>;
}
