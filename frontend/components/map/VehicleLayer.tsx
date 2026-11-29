'use client';

import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { LocationUpdate } from '@/lib/location/LocationProvider';
import { VehicleCustomLayer, type VehicleLayerStatus, type NavigationAvatar } from './VehicleCustomLayer';
import type { VehicleTuning } from '@/lib/map/vehicleTransform';

const firstLabelLayer = (map: MapLibreMap) => map.getStyle().layers?.find(layer =>
  layer.type === 'symbol' && Boolean(layer.layout?.['text-field']),
)?.id;

export type VehiclePresentationHandle = {
  update(location: LocationUpdate, heading: number | null | undefined, tuning: VehicleTuning, gait?: { distance: number; moving: boolean }): void;
};

export default function VehicleLayer({ map, ready, location, tuning, onStatusChange, presentationRef, visible = true, controlled = Boolean(presentationRef), avatar = 'car' }:  {
  map: MapLibreMap | null;
  ready: boolean;
  location: LocationUpdate | null | undefined;
  tuning: VehicleTuning;
  onStatusChange: (status: VehicleLayerStatus) => void;
  presentationRef?: MutableRefObject<VehiclePresentationHandle | null>;
  visible?: boolean;
  controlled?: boolean;
  avatar?: NavigationAvatar;
}) {
  const current = useRef({ location, tuning, onStatusChange, visible });
  const layer = useRef<VehicleCustomLayer | null>(null);
  current.current = { location, tuning, onStatusChange, visible };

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
        avatar,
        onStatusChange: status => current.current.onStatusChange(status),
        onFailure: error => {
          if (process.env.NODE_ENV !== 'production') console.warn('3D vehicle fallback:', error);
          remove();
          current.current.onStatusChange('fallback');
        },
      });
      next.setVisible(current.current.visible);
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
  }, [map, ready, Boolean(location), presentationRef, avatar]);

  useEffect(() => {
    if (!location || controlled) return;
    layer.current?.update(location, location.heading, tuning);
  }, [location, tuning, controlled, map, ready]);

  useEffect(() => { layer.current?.setVisible(visible); }, [visible, map, ready]);

  return null;
}
