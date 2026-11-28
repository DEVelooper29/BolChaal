'use client';

import { useEffect } from 'react';
import type { Map as MapLibreMap, GeoJSONSource } from 'maplibre-gl';
import type { Coordinates } from '@/types';
import { lineString } from '@/lib/map/geojson';

const EMPTY_LINE = lineString([]);

function setLine(map: MapLibreMap, id: string, points: Coordinates[]) {
  (map.getSource(id) as GeoJSONSource | undefined)?.setData(lineString(points));
}

export default function MapRouteLayers({ map, ready, travelled, remaining }: { map: MapLibreMap | null; ready: boolean; travelled: Coordinates[]; remaining: Coordinates[] }) {
  useEffect(() => {
    if (!map || !ready) return;
    if (!map.getSource('route-travelled')) {
      map.addSource('route-travelled', { type: 'geojson', data: EMPTY_LINE });
      map.addLayer({ id: 'route-travelled', type: 'line', source: 'route-travelled', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#94a3b8', 'line-width': 7, 'line-opacity': 0.75 } });
    }
    if (!map.getSource('route-remaining')) {
      map.addSource('route-remaining', { type: 'geojson', data: EMPTY_LINE });
      map.addLayer({ id: 'route-remaining', type: 'line', source: 'route-remaining', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#087f5b', 'line-width': 7, 'line-opacity': 0.95 } });
    }
    setLine(map, 'route-travelled', travelled);
    setLine(map, 'route-remaining', remaining);
  }, [map, ready, remaining, travelled]);
  return null;
}
