'use client';

import { useEffect, useRef } from 'react';
import { Marker, Popup, type Map as MapLibreMap } from 'maplibre-gl';
import type { LocationUpdate } from '@/lib/location/LocationProvider';
import type { Coordinates, RouteLandmark } from '@/types';
import { toLngLat } from '@/lib/map/geojson';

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

function endpointElement(kind: 'start' | 'destination') {
  const element = document.createElement('div');
  element.className = `bolchaal-endpoint bolchaal-endpoint-${kind}`;
  element.setAttribute('aria-label', kind === 'start' ? 'Route start' : 'Route destination');
  return element;
}

export function EndpointMarkers({ map, start, destination }: { map: MapLibreMap | null; start: Coordinates | null; destination: Coordinates | null }) {
  useEffect(() => {
    if (!map) return;
    const markers: Marker[] = [];
    if (start) markers.push(new Marker({ element: endpointElement('start'), anchor: 'bottom' }).setLngLat(toLngLat(start)).addTo(map));
    if (destination) markers.push(new Marker({ element: endpointElement('destination'), anchor: 'bottom' }).setLngLat(toLngLat(destination)).addTo(map));
    return () => markers.forEach(marker => marker.remove());
  }, [destination, map, start]);
  return null;
}

export function LandmarkMarkers({ map, landmarks, travelledDistance, highlightedId }: { map: MapLibreMap | null; landmarks: RouteLandmark[]; travelledDistance: number; highlightedId?: string }) {
  useEffect(() => {
    if (!map) return;
    const markers = landmarks.map(landmark => {
      const passed = landmark.distanceAlongRoute < travelledDistance;
      const element = document.createElement('button');
      element.type = 'button';
      element.className = `bolchaal-landmark${passed ? ' passed' : ''}`;
      element.textContent = categoryIcon(landmark.category);
      if (landmark.id === highlightedId && !passed) {
        element.classList.add('bolchaal-landmark-highlighted');
        const name = document.createElement('span');
        name.textContent = landmark.name;
        element.append(name);
      }
      element.setAttribute('aria-label', `Landmark: ${landmark.name}`);
      const aliases = landmark.aliases.length ? `<br><small>Also: ${landmark.aliases.map(value => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)).join(', ')}</small>` : '';
      const popup = new Popup({ offset: 18, closeButton: true }).setHTML(`<strong>${landmark.name.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)}</strong><br><span>${landmark.category ?? 'Other landmark'}</span>${aliases}`);
      return new Marker({ element }).setLngLat([landmark.longitude, landmark.latitude]).setPopup(popup).addTo(map);
    });
    return () => markers.forEach(marker => marker.remove());
  }, [highlightedId, landmarks, map, travelledDistance]);
  return null;
}

export function UserLocationMarker({ map, location }: { map: MapLibreMap | null; location: LocationUpdate | null | undefined }) {
  const marker = useRef<Marker | null>(null);
  useEffect(() => {
    if (!map || !location) { marker.current?.remove(); marker.current = null; return; }
    if (!marker.current) {
      const element = document.createElement('div');
      element.className = 'bolchaal-user-marker';
      element.innerHTML = '<span>▲</span>';
      element.setAttribute('aria-label', 'Current location');
      marker.current = new Marker({ element, rotationAlignment: 'map' }).setLngLat(toLngLat(location)).addTo(map);
    } else {
      marker.current.setLngLat(toLngLat(location));
    }
    marker.current.setRotation(location.heading ?? 0);
  }, [location, map]);
  useEffect(() => () => { marker.current?.remove(); marker.current = null; }, []);
  return null;
}
