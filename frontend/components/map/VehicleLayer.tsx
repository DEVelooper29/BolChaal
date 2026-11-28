'use client';

import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { LocationUpdate } from '@/lib/location/LocationProvider';
import { VehicleCustomLayer, type VehicleLayerStatus } from './VehicleCustomLayer';
import type { VehicleTuning } from '@/lib/map/vehicleTransform';

const firstLabelLayer = (map: MapLibreMap) => map.getStyle().layers?.find(layer =>
  layer.type === 'symbol' && Boolean(layer.layout?.['text-field']),
)?.id;

export type VehiclePresentationHandle = {
  update(location: LocationUpdate, heading: number | null | undefined, tuning: VehicleTuning): void;
};

export default function VehicleLayer({ map, ready, location, tuning, onStatusChange, presentationRef }: {
  map: MapLibreMap | null;
  ready: boolean;
  location: LocationUpdate | null | undefined;
  tuning: VehicleTuning;
  onStatusChange: (status: VehicleLayerStatus) => void;
  presentationRef?: MutableRefObject<VehiclePresentationHandle | null>;
}) {
  const current = useRef({ location, tuning, onStatusChange });
  const layer = useRef<VehicleCustomLayer | null>(null);
  current.current = { location, tuning, onStatusChange };

  useEffect(() => {
    if (!map || !ready || !location) return;

    const remove = () => {
      if (map.getLayer('bolchaal-3d-vehicle')) map.removeLayer('bolchaal-3d-vehicle');
      layer.current = null;
      if (presentationRef) presentationRef.current = null;
    };
    const add = () => {
      const latest = current.current.location;
      if (!latest) return;
      remove();
      const next = new VehicleCustomLayer({
        location: latest,
        heading: latest.heading,
        tuning: current.current.tuning,
        onStatusChange: status => current.current.onStatusChange(status),
        onFailure: error => {
          if (process.env.NODE_ENV !== 'production') console.warn('3D vehicle fallback:', error);
          remove();
          current.current.onStatusChange('fallback');
        },
      });
      layer.current = next;
      if (presentationRef) presentationRef.current = next;
      map.addLayer(next, firstLabelLayer(map));
    };

    add();
    map.on('style.load', add);
    return () => {
      map.off('style.load', add);
      if (presentationRef) presentationRef.current = null;
      remove();
    };
  }, [map, ready, Boolean(location), presentationRef]);

  useEffect(() => {
    if (!location || presentationRef) return;
    layer.current?.update(location, location.heading, tuning);
  }, [location, tuning, presentationRef]);

  return null;
}
