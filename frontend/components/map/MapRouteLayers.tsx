'use client';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap, GeoJSONSource } from 'maplibre-gl';
import type { Coordinates } from '@/types';
import { lineString } from '@/lib/map/geojson';
import { splitRouteAtDistance } from '@/lib/navigation/geo';

const EMPTY_LINE = lineString([]);
// Sublinear scaling keeps short trips responsive and long trips bounded.
export function routeRevealDurationMs(routeLengthMeters: number): number {
  return Math.min(3500, Math.max(800, 40 * Math.sqrt(Math.max(0, routeLengthMeters))));
}

function setLine(map: MapLibreMap, id: string, points: Coordinates[]) {
  (map.getSource(id) as GeoJSONSource | undefined)?.setData(lineString(points));
}

export default function MapRouteLayers({ map, ready, travelled, remaining, revealRouteId, geometry, cumulativeDistances, onRevealComplete }: {
  map: MapLibreMap | null; ready: boolean; travelled: Coordinates[]; remaining: Coordinates[];
  revealRouteId?: string; geometry?: Coordinates[]; cumulativeDistances?: number[];
  onRevealComplete?: (id: string) => void;
}) {
  const lastDrawn = useRef<{ map: MapLibreMap; id: string } | null>(null);
  const drawing = useRef(false);
  const latest = useRef({ travelled, remaining, geometry, cumulativeDistances, onRevealComplete });
  latest.current = { travelled, remaining, geometry, cumulativeDistances, onRevealComplete };

  // Initialize or animate only when the map or streamed route identity changes.
  // Enrichment and final response renders cannot cancel an in-flight reveal.
  useEffect(() => {
    if (!map || !ready) return;
    if (!map.getSource('route-travelled')) {
      map.addSource('route-travelled', { type: 'geojson', data: EMPTY_LINE });
      map.addLayer({ id: 'route-travelled', type: 'line', source: 'route-travelled', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#94a3b8', 'line-width': 7, 'line-opacity': 0.75 } });
    }
    if (!map.getSource('route-remaining')) {
      map.addSource('route-remaining', { type: 'geojson', data: EMPTY_LINE });
      // A restrained glow follows the authoritative route source, not an invented path.
      map.addLayer({ id: 'route-remaining-glow', type: 'line', source: 'route-remaining', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#32d6a0', 'line-width': 13, 'line-opacity': 0.32, 'line-blur': 3 } });
      map.addLayer({ id: 'route-remaining', type: 'line', source: 'route-remaining', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#087f5b', 'line-width': 7, 'line-opacity': 0.95 } });
    }
    const data = latest.current;
    const points = data.geometry;
    const cumulative = data.cumulativeDistances;
    const total = cumulative?.at(-1) ?? 0;
    const complete = () => {
      drawing.current = false;
      setLine(map, 'route-remaining', latest.current.remaining);
      if (revealRouteId) {
        lastDrawn.current = { map, id: revealRouteId };
        latest.current.onRevealComplete?.(revealRouteId);
      }
    };
    setLine(map, 'route-travelled', data.travelled);
    if (!revealRouteId || !points || points.length < 2 || cumulative?.length !== points.length || total <= 0
      || (lastDrawn.current?.id === revealRouteId && lastDrawn.current.map === map)
      || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      complete();
      return;
    }
    const duration = routeRevealDurationMs(total);
    console.info('[perf]', { component: 'browser', stage: 'route.reveal_scheduled', routeId: revealRouteId, planned_ms: Math.round(duration), at_ms: Math.round(performance.now()) });
    drawing.current = true;
    let frame = 0;
    let started: number | undefined;
    setLine(map, 'route-remaining', []);
    const draw = (now: number) => {
      if (started === undefined) {
        started = now;
        console.info('[perf]', { component: 'browser', stage: 'route.first_frame', routeId: revealRouteId, at_ms: Math.round(now) });
      }
      const progress = Math.min(1, (now - started) / duration);
      if (progress >= 1) {
        console.info('[perf]', { component: 'browser', stage: 'route.reveal_complete', routeId: revealRouteId, duration_ms: Math.round(now - started), planned_ms: Math.round(duration), at_ms: Math.round(now) });
        complete();
        return;
      }
      // Draw by distance along the real road geometry, not vertex count.
      setLine(map, 'route-remaining', splitRouteAtDistance(points, cumulative, total * progress).travelled);
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      drawing.current = false;
    };
  }, [map, ready, revealRouteId]);

  // Live navigation and ordinary route changes remain immediate. Never
  // overwrite the animated prefix when streamed landmarks/final state arrive.
  useEffect(() => {
    if (!map || !ready || drawing.current) return;
    setLine(map, 'route-travelled', travelled);
    setLine(map, 'route-remaining', remaining);
  }, [map, ready, travelled, remaining]);

  return null;
}
