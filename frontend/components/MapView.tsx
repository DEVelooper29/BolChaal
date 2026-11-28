'use client';

import { MapContainer, Marker, Polyline, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { useEffect, useRef, useState } from 'react';
import type { Coordinates, RouteLandmark, RouteResult } from '@/types';
import type { LocationUpdate } from '@/lib/location/LocationProvider';
import { splitRouteAtDistance } from '@/lib/navigation/geo';
import { landmarkProgressSegments, selectLandmarksForMap } from '@/lib/navigation/landmarks';
import LandmarkMarker from './navigation/LandmarkMarker';
import UserLocationMarker from './navigation/UserLocationMarker';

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

function MapBehavior({ location, follow, setFollow, onMapClick }: { location?: LocationUpdate | null; follow: boolean; setFollow: (value: boolean) => void; onMapClick?: (point: Coordinates) => void }) {
  const map = useMap(); const programmatic = useRef(false);
  useMapEvents({ dragstart: () => { if (!programmatic.current) setFollow(false); }, zoomstart: () => { if (!programmatic.current) setFollow(false); }, click: event => onMapClick?.({ latitude: event.latlng.lat, longitude: event.latlng.lng }) });
  useEffect(() => { if (!location || !follow) return; programmatic.current = true; map.panTo([location.latitude, location.longitude], { animate: true, duration: .7 }); map.once('moveend', () => { programmatic.current = false; }); }, [follow, location, map]);
  return null;
}

type MapViewProps = { start: Coordinates | null; destination: Coordinates | null; geometry: Coordinates[]; cumulativeDistances?: number[]; travelledDistance?: number; currentLocation?: LocationUpdate | null; landmarks?: RouteLandmark[]; landmarkDiagnostics?: RouteResult['landmarkDiagnostics']; onMapClick?: (point: Coordinates) => void; navigating?: boolean };

export default function MapView({ start, destination, geometry, cumulativeDistances = [], travelledDistance = 0, currentLocation, landmarks = [], landmarkDiagnostics, onMapClick, navigating = false }: MapViewProps) {
  const center: [number, number] = start ? [start.latitude, start.longitude] : [12.9352, 77.6101];
  const points = geometry.length ? geometry : [start, destination].filter(Boolean) as Coordinates[];
  const [follow, setFollow] = useState(true);
  const sections = geometry.length && cumulativeDistances.length === geometry.length ? splitRouteAtDistance(geometry, cumulativeDistances, travelledDistance) : { travelled: [], remaining: geometry };
  const visibleLandmarks = selectLandmarksForMap(landmarks, { navigating, travelledDistance });
  const renderedSegments = landmarkProgressSegments(visibleLandmarks);
  return <MapContainer center={center} zoom={15} scrollWheelZoom className="h-full min-h-[360px] w-full rounded-2xl">
    <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
    {start && <Marker position={[start.latitude, start.longitude]} icon={pin} />}
    {destination && <Marker position={[destination.latitude, destination.longitude]} icon={pin} />}
    {sections.travelled.length > 1 && <Polyline positions={sections.travelled.map(p => [p.latitude, p.longitude])} pathOptions={{ color: '#94a3b8', weight: 7, opacity: .75 }} />}
    {sections.remaining.length > 1 && <Polyline positions={sections.remaining.map(p => [p.latitude, p.longitude])} pathOptions={{ color: '#087f5b', weight: 7, opacity: .95 }} />}
    {visibleLandmarks.map(l => <LandmarkMarker key={l.id} landmark={l} passed={l.distanceAlongRoute < travelledDistance} />)}
    {currentLocation && <UserLocationMarker location={currentLocation} />}
    {!navigating && <FitRoute points={points} />}
    <MapBehavior location={currentLocation} follow={follow} setFollow={setFollow} onMapClick={onMapClick} />
    {landmarkDiagnostics && <div className="leaflet-top leaflet-right"><div className="leaflet-control m-3 max-w-72 rounded-xl bg-slate-950/90 p-3 font-mono text-[10px] leading-4 text-white shadow-lg"><b className="text-emerald-300">Landmark diagnostics</b><p>Supabase fetched: {landmarkDiagnostics.supabaseFetched}</p><p>Backend returned: {landmarkDiagnostics.backendReturned}</p><p>Map rendered: {visibleLandmarks.length}</p><p>RPC pages: {landmarkDiagnostics.pagesFetched}</p><p>Backend segments: {landmarkDiagnostics.progressSegments.join(' · ')}</p><p>Rendered segments: {renderedSegments.join(' · ')}</p></div></div>}
    {currentLocation && !follow && <div className="leaflet-bottom leaflet-right"><div className="leaflet-control"><button type="button" className="m-3 rounded-full bg-white px-4 py-2 text-sm font-bold text-emerald-800 shadow-lg" onClick={() => setFollow(true)}>◎ Recenter</button></div></div>}
  </MapContainer>;
}
