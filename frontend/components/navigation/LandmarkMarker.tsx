'use client';

import L from 'leaflet';
import { Marker, Popup } from 'react-leaflet';
import { useMemo } from 'react';
import type { RouteLandmark } from '@/types';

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

export default function LandmarkMarker({ landmark, passed }: { landmark: RouteLandmark; passed: boolean }) {
  const icon = useMemo(() => L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 15], html: `<div class="bolchaal-landmark ${passed ? 'passed' : ''}">${categoryIcon(landmark.category)}</div>` }), [landmark.category, passed]);
  return <Marker position={[landmark.latitude, landmark.longitude]} icon={icon} opacity={passed ? .45 : 1}><Popup><strong>{landmark.name}</strong><br/><span className="capitalize">{landmark.category ?? 'Other landmark'}</span>{landmark.aliases.length > 0 && <><br/><small>Also: {landmark.aliases.join(', ')}</small></>}</Popup></Marker>;
}
