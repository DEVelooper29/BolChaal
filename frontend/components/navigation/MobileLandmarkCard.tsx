import { MapPin } from 'lucide-react';
import type { RouteLandmark } from '@/types';

export default function MobileLandmarkCard({ landmark, distance }: { landmark: RouteLandmark | null; distance: number }) {
  if (!landmark) return null;
  const distanceLabel = Number.isFinite(distance) ? distance >= 1000 ? `${(distance / 1000).toFixed(1)} km ahead` : `${Math.max(0, Math.round(distance / 10) * 10)} m ahead` : 'Upcoming';
  return <section className="navigation-mobile-landmark" aria-label="Upcoming landmark">
    <span className="navigation-mobile-landmark-icon"><MapPin size={21} aria-hidden="true"/></span>
    <div className="navigation-mobile-landmark-copy"><p>Next landmark</p><strong title={landmark.name}>{landmark.name}</strong></div>
    <span className="navigation-mobile-landmark-distance">{distanceLabel}</span>
  </section>;
}
