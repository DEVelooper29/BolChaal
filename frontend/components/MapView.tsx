'use client';

import { MapContainer, Marker, Polyline, TileLayer, useMap } from 'react-leaflet';
import L from 'leaflet';
import { useEffect } from 'react';
import type { Coordinates } from '@/types';

const pin = new L.Icon({
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  iconSize: [25, 41], iconAnchor: [12, 41]
});

function FitRoute({ points }: { points: Coordinates[] }) {
  const map = useMap();
  useEffect(() => {
    if (points.length) map.fitBounds(points.map(p => [p.latitude, p.longitude] as [number, number]), { padding: [36, 36] });
  }, [map, points]);
  return null;
}

export default function MapView({ start, destination, geometry }: { start: Coordinates | null; destination: Coordinates | null; geometry: Coordinates[] }) {
  const center: [number, number] = start ? [start.latitude, start.longitude] : [12.9352, 77.6101];
  const points = geometry.length ? geometry : [start, destination].filter(Boolean) as Coordinates[];
  return <MapContainer center={center} zoom={15} scrollWheelZoom className="h-full min-h-[360px] w-full rounded-2xl">
    <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
    {start && <Marker position={[start.latitude, start.longitude]} icon={pin} />}
    {destination && <Marker position={[destination.latitude, destination.longitude]} icon={pin} />}
    {geometry.length > 0 && <Polyline positions={geometry.map(p => [p.latitude, p.longitude])} pathOptions={{ color: '#16734b', weight: 6, opacity: 0.85 }} />}
    <FitRoute points={points} />
  </MapContainer>;
}
