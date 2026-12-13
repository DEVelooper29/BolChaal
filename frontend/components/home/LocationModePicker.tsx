'use client';

import { LocateFixed, MapPin } from 'lucide-react';

type Props = {
  demo: boolean;
  pending: boolean;
  unavailable: boolean;
  disabled?: boolean;
  onLive: () => void;
  onDemo: () => void;
};

export default function LocationModePicker({ demo, pending, unavailable, disabled, onLive, onDemo }: Props) {
  const locked = disabled || pending;
  return <section className="location-mode-picker" aria-label="Starting location">
    <div className="location-mode-label">Starting location</div>
    <div className="location-mode-options" role="group" aria-label="Location mode">
      <button type="button" aria-pressed={!demo} disabled={locked} onClick={onLive}>
        <LocateFixed size={16} aria-hidden="true"/>Live location
      </button>
      <button type="button" aria-pressed={demo} disabled={locked || demo} onClick={onDemo}>
        <MapPin size={16} aria-hidden="true"/>Siddapura test
      </button>
    </div>
    <p role="status">{demo ? 'Using the fixed Siddapura test location. Journeys are simulated.'
      : pending ? 'Getting your current GPS location…'
      : unavailable ? 'GPS unavailable. Tap Live location to retry or choose Siddapura test.'
      : 'Using live GPS. Tap Live location to refresh.'}</p>
  </section>;
}
