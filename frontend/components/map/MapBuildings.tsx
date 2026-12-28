'use client';

import { useEffect } from 'react';
import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';

export const BUILDING_LAYER_ID = 'bolchaal-3d-buildings';

function textLabelId(style: StyleSpecification) {
  return style.layers.find(layer => layer.type === 'symbol' && Boolean(layer.layout?.['text-field']))?.id;
}

export function ensureBuildingExtrusions(map: MapLibreMap) {
  if (map.getLayer(BUILDING_LAYER_ID)) return true;
  const style = map.getStyle();
  const building = style.layers.find(layer =>
    'source-layer' in layer && layer['source-layer'] === 'building' && 'source' in layer && typeof layer.source === 'string',
  );
  if (!building || !('source' in building) || typeof building.source !== 'string') return false;

  map.addLayer({
    id: BUILDING_LAYER_ID,
    type: 'fill-extrusion',
    source: building.source,
    'source-layer': 'building',
    minzoom: 14,
    filter: ['!=', ['get', 'hide_3d'], true],
    paint: {
      'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], ['get', 'height'], 0], 0, '#d5e1d5', 12, '#d3dcd4', 35, '#bbcfc6', 75, '#a4c1ba'],
      'fill-extrusion-opacity': 0.82,
      'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14, 0, 15.5, ['coalesce', ['get', 'render_height'], ['get', 'height'], 0]],
      'fill-extrusion-base': ['interpolate', ['linear'], ['zoom'], 14, 0, 15.5, ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0]],
      'fill-extrusion-vertical-gradient': true,
    },
  }, textLabelId(style));
  return true;
}

export default function MapBuildings({ map, ready }: { map: MapLibreMap | null; ready: boolean }) {
  useEffect(() => {
    if (!map || !ready) return;
    const ensure = () => { ensureBuildingExtrusions(map); };
    ensure();
    map.on('style.load', ensure);
    return () => {
      map.off('style.load', ensure);
      if (map.getLayer(BUILDING_LAYER_ID)) map.removeLayer(BUILDING_LAYER_ID);
    };
  }, [map, ready]);
  return null;
}
