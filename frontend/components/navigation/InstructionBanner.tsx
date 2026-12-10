import { ArrowUp, CheckCircle2, CornerUpLeft, CornerUpRight, Flag, RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RouteLandmark, RouteStep } from '@/types';
import { useUiLanguage } from '@/providers/AuthProvider';
import { formatLocalizedDistance, uiText } from '@/lib/i18n';

export default function InstructionBanner({ step, distance, landmark, landmarkDistance, children, arrived = false, destinationName }: { arrived?: boolean; destinationName?: string; step: RouteStep | null; distance: number; landmark?: RouteLandmark | null; landmarkDistance?: number; children?: ReactNode }) {
  const uiLanguage = useUiLanguage();
  const lang = uiLanguage ?? 'English';
  const text = (value: string) => uiText(lang, value);
  const instruction = (routeStep: RouteStep | null) => {
    if (lang === 'English') return routeStep?.instruction || text('Continue on the route');
    const type = (routeStep?.type ?? '').toLowerCase();
    const modifier = (routeStep?.modifier ?? '').toLowerCase();
    if (type.includes('roundabout') || type === 'rotary') return 'गोल चक्कर में प्रवेश करें';
    if (type.includes('exit roundabout') || type.includes('exit rotary')) return 'गोल चक्कर से बाहर निकलें';
    if (modifier === 'uturn' || modifier === 'u-turn') return 'यू-टर्न लें';
    if (modifier.includes('left')) return modifier.includes('slight') ? 'हल्का बाएँ मुड़ें' : modifier.includes('sharp') ? 'तेज़ बाएँ मुड़ें' : 'बाएँ मुड़ें';
    if (modifier.includes('right')) return modifier.includes('slight') ? 'हल्का दाएँ मुड़ें' : modifier.includes('sharp') ? 'तेज़ दाएँ मुड़ें' : 'दाएँ मुड़ें';
    if (type === 'arrive') return 'मंज़िल पर पहुँचें';
    if (type === 'depart') return 'यात्रा शुरू करें और आगे बढ़ें';
    if (modifier === 'straight' || type === 'continue' || type === 'new name') return 'सीधे आगे बढ़ें';
    return text('Continue on the route');
  };
  const format = (meters: number) => formatLocalizedDistance(meters, lang);
  const placeName = (name: string) => lang === 'Hindi' ? hindiPlaceName(name) : name;
  if (arrived) return <section className="navigation-instruction navigation-arrived app-card" aria-label={text("Destination reached")}>
    <div className="navigation-maneuver-row flex items-center gap-3" role="status"><div className="navigation-maneuver-icon grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-white"><CheckCircle2 size={27} aria-hidden="true"/></div><div className="min-w-0"><p className="navigation-arrival-title">{text("Destination reached")}</p><p className="navigation-maneuver-text mt-1 text-sm font-semibold">{destinationName ? placeName(destinationName) : text('You have arrived.')}</p></div></div>{children}
  </section>;
  const Icon = step?.type === 'arrive' ? Flag : step?.type === 'roundabout' ? RotateCw : step?.modifier?.includes('left') ? CornerUpLeft : step?.modifier?.includes('right') ? CornerUpRight : ArrowUp;
  return <section className="navigation-instruction app-card" aria-label={text("Next navigation instruction")}><div className="navigation-maneuver-row flex items-center gap-3"><div className="navigation-maneuver-icon grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-white"><Icon size={27}/></div><div className="min-w-0"><p className="navigation-maneuver-distance text-2xl font-bold leading-none tabular-nums">{format(distance)}</p><p className="navigation-maneuver-text mt-1 text-sm font-semibold">{instruction(step)}</p></div></div>{step?.name && <p className="navigation-road-name mt-4 truncate text-xs text-[var(--muted)]">{text('Continue on this road')} {placeName(step.name)}</p>}{landmark && <div className="navigation-landmark-cue mt-3 rounded-xl bg-[var(--accent-soft)] px-3 py-2.5"><p className="navigation-landmark-label text-[10px] font-semibold uppercase tracking-[.1em] text-[var(--accent)]">{text('Look for')}</p><p className="navigation-landmark-name mt-0.5 truncate text-sm font-semibold">{placeName(landmark.name)}</p><p className="navigation-landmark-distance mt-0.5 text-xs text-[var(--muted)]">{landmarkDistance !== undefined ? <>{format(landmarkDistance)} {text('ahead')}<span className="navigation-landmark-long"> {text('on your route')}</span></> : <>{text('Upcoming')}<span className="navigation-landmark-long"> {text('landmark on your route')}</span></>}</p></div>}{children}</section>;
}
