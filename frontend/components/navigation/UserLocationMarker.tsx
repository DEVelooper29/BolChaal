'use client';

import L from 'leaflet';
import { Marker, Circle } from 'react-leaflet';
import { useEffect, useMemo, useRef } from 'react';
import type { LocationUpdate } from '@/lib/location/LocationProvider';

export default function UserLocationMarker({ location }: { location: LocationUpdate }) {
  const markerRef = useRef<L.Marker>(null); const previous = useRef(location); const frame = useRef<number | null>(null);
  const icon = useMemo(() => L.divIcon({ className: '', iconSize: [38, 38], iconAnchor: [19, 19], html: `<div class="bolchaal-user-marker" style="transform:rotate(${location.heading ?? 0}deg)"><span>▲</span></div>` }), [location.heading]);
  useEffect(() => {
    const from = previous.current; const started = performance.now();
    const animate = (now: number) => { const t = Math.min(1, (now - started) / 900); const eased = 1 - (1 - t) ** 3; markerRef.current?.setLatLng([from.latitude + (location.latitude - from.latitude) * eased, from.longitude + (location.longitude - from.longitude) * eased]); if (t < 1) frame.current = requestAnimationFrame(animate); else previous.current = location; };
    frame.current = requestAnimationFrame(animate); return () => { if (frame.current !== null) cancelAnimationFrame(frame.current); };
  }, [location]);
  return <><Circle center={[location.latitude, location.longitude]} radius={location.accuracy} pathOptions={{ color: '#16825d', fillColor: '#9ce2c5', fillOpacity: .18, weight: 1 }} /><Marker ref={markerRef} position={[location.latitude, location.longitude]} icon={icon} zIndexOffset={1000} /></>;
}
