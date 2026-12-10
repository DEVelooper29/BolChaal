'use client';

import { useEffect, useRef } from 'react';
import { Marker, Popup, type Map as MapLibreMap } from 'maplibre-gl';
import type { LocationUpdate } from '@/lib/location/LocationProvider';
import type { Coordinates, RouteLandmark } from '@/types';
import { toLngLat } from '@/lib/map/geojson';
import { createLandmarkPopupContent } from '@/lib/map/landmarkPopup';
import type { UiLanguage } from '@/lib/i18n';
import { uiText } from '@/lib/i18n';
import { hindiPlaceName } from '@/lib/placeNames';
import { advanceLandmarkProgress, selectLandmarksForMap } from '@/lib/navigation/landmarks';

const categoryIcon = (category: string | null) => {
  const value = (category ?? '').toLowerCase();
  if (/temple|worship|mosque|church/.test(value)) return '🛕';
  if (/hospital|pharmacy|clinic/.test(value)) return '✚';
  if (/bus/.test(value)) return '🚌';
  if (/traffic|signal/.test(value)) return '🚦';
  if (/park/.test(value)) return '🌳';
  if (/shop|business|store/.test(value)) return '🛍';
  return '◆';
};

function endpointElement(kind: 'start' | 'destination', language: UiLanguage) {
  const element = document.createElement('div');
  element.className = 'bolchaal-endpoint-anchor';
  element.setAttribute('aria-label', uiText(language, kind === 'start' ? 'Route start' : 'Route destination'));
  const pin = document.createElement('div');
  pin.className = `bolchaal-endpoint bolchaal-endpoint-${kind}`;
  pin.setAttribute('aria-hidden', 'true');
  if (kind === 'destination') {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    const flag = document.createElementNS(ns, 'path');
    flag.setAttribute('d', 'M6 20V4m0 1c4-4 8 4 12 0v9c-4 4-8-4-12 0');
    flag.setAttribute('stroke', 'currentColor');
    flag.setAttribute('stroke-width', '2');
    flag.setAttribute('stroke-linecap', 'round');
    flag.setAttribute('stroke-linejoin', 'round');
    svg.append(flag);
    pin.append(svg);
  }
  element.append(pin);
  return element;
}

export function EndpointMarkers({ map, start, destination, language = 'English' }: { map: MapLibreMap | null; start: Coordinates | null; destination: Coordinates | null; language?: UiLanguage }) {
  useEffect(() => {
    if (!map) return;
    const markers: Marker[] = [];
    if (start) markers.push(new Marker({ element: endpointElement('start', language), anchor: 'center' }).setLngLat(toLngLat(start)).addTo(map));
    if (destination) markers.push(new Marker({ element: endpointElement('destination', language), anchor: 'center' }).setLngLat(toLngLat(destination)).addTo(map));
    return () => markers.forEach(marker => marker.remove());
  }, [destination, language, map, start]);
  return null;
}

type LandmarkEntry = {
  marker: Marker;
  button: HTMLButtonElement;
  popup: Popup;
  highlighted: boolean;
  timer?: ReturnType<typeof setTimeout>;
};

const PASS_ANIMATION_MS = 1000;

function createLandmarkMarker(map: MapLibreMap, landmark: RouteLandmark, language: UiLanguage): LandmarkEntry {
  // MapLibre owns the outer element's transform; only animate the inner button.
  const element = document.createElement('div');
  element.className = 'bolchaal-landmark-anchor';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'bolchaal-landmark';
  button.textContent = categoryIcon(landmark.category);
  button.setAttribute('aria-label', `${uiText(language, 'Landmark')}: ${landmark.name}`);
  element.append(button);
  const popup = new Popup({
    offset: 22,
    closeButton: true,
    className: 'bolchaal-landmark-popup',
    maxWidth: '280px',
  }).setDOMContent(createLandmarkPopupContent(landmark, language));
  const marker = new Marker({ element }).setLngLat([landmark.longitude, landmark.latitude]).setPopup(popup).addTo(map);
  return { marker, button, popup, highlighted: false };
}

function updateHighlight(entry: LandmarkEntry, landmark: RouteLandmark, highlighted: boolean) {
  if (entry.highlighted === highlighted) return;
  entry.highlighted = highlighted;
  entry.button.classList.toggle('bolchaal-landmark-highlighted', highlighted);
  entry.button.textContent = categoryIcon(landmark.category);
  if (highlighted) {
    const name = document.createElement('span');
    name.textContent = hindiPlaceName(landmark.name, language);
    entry.button.append(name);
  }
}

function removeLandmark(entry: LandmarkEntry) {
  if (entry.timer !== undefined) clearTimeout(entry.timer);
  entry.popup.remove();
  entry.marker.remove();
}

export function LandmarkMarkers({ map, landmarks, travelledDistance, highlightedId, active = false, revealRouteId, language = 'English' }: { map: MapLibreMap | null; landmarks: RouteLandmark[]; travelledDistance: number; highlightedId?: string; active?: boolean; revealRouteId?: string; language?: UiLanguage }) {
  const entries = useRef(new Map<string, LandmarkEntry>());
  const passed = useRef(new Set<string>());
  const previousDistance = useRef(0);
  const revealed = useRef<string | null>(null);

  // A new route/map or an unmount invalidates all marker and animation state.
  useEffect(() => () => {
    entries.current.forEach(removeLandmark);
    entries.current.clear();
    passed.current.clear();
    previousDistance.current = 0;
  }, [map, landmarks]);

  useEffect(() => {
    if (!map) return;
    const registry = entries.current;
    if (!active) {
      for (const [id, entry] of registry) {
        if (entry.timer !== undefined) { removeLandmark(entry); registry.delete(id); }
      }
      passed.current.clear();
      previousDistance.current = 0;
    } else {
      const advance = advanceLandmarkProgress(landmarks, previousDistance.current, travelledDistance, passed.current);
      previousDistance.current = advance.distance;
      for (const landmark of advance.crossed) {
        passed.current.add(landmark.id);
        const entry = registry.get(landmark.id) ?? createLandmarkMarker(map, landmark, language);
        registry.set(landmark.id, entry);
        entry.popup.remove();
        entry.marker.setPopup(null);
        entry.button.disabled = true;
        entry.button.setAttribute('aria-label', `${uiText(language, 'Passed landmark')}: ${landmark.name}`);
        entry.button.classList.add('bolchaal-landmark-completed');
        entry.button.textContent = '✓';
        entry.marker.getElement().classList.add('bolchaal-landmark-completing');
        const duration = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : PASS_ANIMATION_MS;
        entry.timer = setTimeout(() => {
          if (registry.get(landmark.id) !== entry) return;
          removeLandmark(entry);
          registry.delete(landmark.id);
        }, duration);
      }
    }

    const visible = selectLandmarksForMap(
      active ? landmarks.filter(landmark => !passed.current.has(landmark.id)) : landmarks,
      { navigating: active, travelledDistance: previousDistance.current, nearbyBehindMeters: 0 },
    );
    const visibleIds = new Set(visible.map(landmark => landmark.id));
    for (const [id, entry] of registry) {
      // A crossing animation owns its marker until completion, even outside the cap.
      if (entry.timer === undefined && !visibleIds.has(id)) {
        removeLandmark(entry);
        registry.delete(id);
      }
    }
    const shouldReveal = !active && revealRouteId && revealRouteId !== revealed.current && visible.length > 0;
    const ordered = shouldReveal ? [...visible].sort((a, b) => a.distanceAlongRoute - b.distanceAlongRoute) : visible;
    // Let each marker register visually, while bounding the reveal on long routes.
    const interval = Math.min(300, 3000 / Math.max(1, ordered.length - 1));
    ordered.forEach((landmark, index) => {
      const existing = registry.get(landmark.id);
      const entry = existing ?? createLandmarkMarker(map, landmark, language);
      if (existing) entry.popup.setDOMContent(createLandmarkPopupContent(landmark, language));
      registry.set(landmark.id, entry);
      if (shouldReveal && !existing) {
        entry.button.style.setProperty('--landmark-reveal-delay', `${index * interval}ms`);
        if (index === 0 || index === ordered.length - 1) {
          if (index === 0) entry.button.addEventListener('animationstart', () => console.info('[perf]', { component: 'browser', stage: 'landmarks.first_animation', routeId: revealRouteId, at_ms: Math.round(performance.now()) }), { once: true });
          if (index === ordered.length - 1) entry.button.addEventListener('animationend', () => console.info('[perf]', { component: 'browser', stage: 'landmarks.last_animation_complete', routeId: revealRouteId, at_ms: Math.round(performance.now()) }), { once: true });
        }
        entry.button.classList.add('bolchaal-landmark-reveal');
      }
      if (active) entry.button.classList.remove('bolchaal-landmark-reveal');
      updateHighlight(entry, landmark, active && landmark.id === highlightedId);
    });
    if (shouldReveal) {
      revealed.current = revealRouteId;
      console.info('[perf]', { component: 'browser', stage: 'landmarks.reveal_scheduled', routeId: revealRouteId, count: ordered.length, planned_ms: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : Math.round((ordered.length - 1) * interval + 320), at_ms: Math.round(performance.now()) });
    }
  }, [active, highlightedId, landmarks, map, travelledDistance, revealRouteId, language]);

  return null;
}

export function UserLocationMarker({ map, location, language = 'English' }: { map: MapLibreMap | null; location: LocationUpdate | null | undefined; language?: UiLanguage }) {
  const marker = useRef<Marker | null>(null);
  const elementRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!map || !location) { marker.current?.remove(); marker.current = null; elementRef.current = null; return; }
    if (!marker.current) {
      const element = document.createElement('div');
      element.className = 'bolchaal-user-marker';
      element.innerHTML = '<span>▲</span>';
      element.setAttribute('aria-label', uiText(language, 'Current location'));
      elementRef.current = element;
      marker.current = new Marker({ element, rotationAlignment: 'map' }).setLngLat(toLngLat(location)).addTo(map);
    } else {
      marker.current.setLngLat(toLngLat(location));
    }
    elementRef.current?.setAttribute('aria-label', uiText(language, 'Current location'));
    marker.current.setRotation(location.heading ?? 0);
  }, [language, location, map]);
  useEffect(() => () => { marker.current?.remove(); marker.current = null; elementRef.current = null; }, []);
  return null;
}
