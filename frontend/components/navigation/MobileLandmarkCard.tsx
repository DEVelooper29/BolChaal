import { MapPin } from 'lucide-react';
import type { RouteLandmark } from '@/types';
import { useUiLanguage } from '@/providers/AuthProvider';
import { formatUiNumber, uiText } from '@/lib/i18n';

export default function MobileLandmarkCard({ landmark, distance }: { landmark: RouteLandmark | null; distance: number }) {
  const uiLanguage = useUiLanguage();
  const lang = uiLanguage ?? 'English';
  const text = (value: string) => uiText(lang, value);
  if (!landmark) return null;
  const distanceLabel = Number.isFinite(distance)
    ? distance >= 1000
      ? `${formatUiNumber(distance / 1000, lang)} ${lang === 'Hindi' ? 'किमी' : 'km'} ${text('ahead')}`
      : `${formatUiNumber(Math.max(0, Math.round(distance / 10) * 10), lang)} ${lang === 'Hindi' ? 'मीटर' : 'm'} ${text('ahead')}`
    : text('Upcoming');
  return <section className="navigation-mobile-landmark" aria-label={text("Upcoming landmark")}>
    <span className="navigation-mobile-landmark-icon"><MapPin size={21} aria-hidden="true"/></span>
    <div className="navigation-mobile-landmark-copy"><p>{text('Next landmark')}</p><strong title={landmark.displayName ?? landmark.name}>{landmark.displayName ?? landmark.name}</strong></div>
    <span className="navigation-mobile-landmark-distance">{distanceLabel}</span>
  </section>;
}
