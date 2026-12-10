'use client';

import { useEffect, useRef } from 'react';
import { Route } from 'lucide-react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Coordinates } from '@/types';
import { useUiLanguage } from '@/providers/AuthProvider';
import { uiText } from '@/lib/i18n';

export type RouteSearchMode = 'request' | 'route' | 'landmarks';

// Ambient, map-wide motion communicates pending work without suggesting
// a geographical search radius, fabricated routes, or detected landmarks.
export default function RouteSearchOverlay({ map, origin, mode, navigating = false }: {
  map: MapLibreMap | null; origin: Coordinates | null;
  mode: RouteSearchMode; navigating?: boolean;
}) {
  const uiLanguage = useUiLanguage();
  const text = (value: string) => uiText(uiLanguage, value);
  const ambientRef = useRef<HTMLDivElement>(null);
  const latitude = origin?.latitude;
  const longitude = origin?.longitude;

  useEffect(() => {
    const ambient = ambientRef.current;
    if (!ambient) return;
    ambient.dataset.located = 'false';
    if (!map || navigating || latitude === undefined || longitude === undefined
        || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    const updateOrigin = () => {
      // MapLibre projects the real app location into viewport pixels, including
      // pitch, bearing, zoom and pan. Update CSS directly, not React per frame.
      const point = map.project([longitude, latitude]);
      const { clientWidth: width, clientHeight: height } = map.getContainer();
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)
          || !width || !height || point.x < 0 || point.x > width
          || point.y < 0 || point.y > height) {
        ambient.dataset.located = 'false';
        return;
      }
      ambient.style.setProperty('--ripple-x', `${point.x}px`);
      ambient.style.setProperty('--ripple-y', `${point.y}px`);
      ambient.dataset.located = 'true';
    };
    updateOrigin();
    map.on('move', updateOrigin);
    map.on('resize', updateOrigin);
    return () => {
      map.off('move', updateOrigin);
      map.off('resize', updateOrigin);
    };
  }, [map, navigating, latitude, longitude]);

  return <div className="route-search-overlay" data-navigating={navigating ? 'true' : 'false'} data-mode={mode} data-testid="route-search-overlay">
    <div ref={ambientRef} className="route-search-ambient" data-located="false" aria-hidden="true">
      <div className="route-search-center-glow"/>
      <div className="route-search-ripple route-search-ripple-one"/>
      <div className="route-search-ripple route-search-ripple-two"/>
      <div className="route-search-ripple route-search-ripple-three"/>
      <div className="route-search-vignette"/>
    </div>
    <div className="route-search-hud" role="status" aria-live="polite">
      <span className="route-search-spinner" aria-hidden="true"><Route size={21} strokeWidth={1.65}/><i/></span>
      <div className="route-search-hud-copy">
        <span className="route-search-kicker">BOLCHAAL <span>·</span> {text('Navigation')}</span>
        <strong>{text(mode === 'landmarks' ? 'Finding landmarks along your route' : mode === 'route' ? (navigating ? 'Updating your route' : 'Finding your route') : 'Checking your request')}</strong>
        <small>{text(mode === 'landmarks' ? 'Selecting useful checkpoints…' : mode === 'route' ? 'Calculating directions and landmarks…' : 'Connecting to your navigation assistant…')}</small>
        <span className="route-search-progress" aria-hidden="true"><i/></span>
      </div>
    </div>
  </div>;
}
