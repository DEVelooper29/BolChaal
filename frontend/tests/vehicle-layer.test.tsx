// @vitest-environment jsdom
import React from 'react';
import { act, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import VehicleLayer from '@/components/map/VehicleLayer';
import { VehicleCustomLayer } from '@/components/map/VehicleCustomLayer';
import { DEFAULT_VEHICLE_TUNING } from '@/lib/map/vehicleTransform';

function fakeMap() {
  const handlers = new Map<string, Set<() => void>>();
  const layers = new Map<string, unknown>();
  const addLayer = vi.fn((layer: { id: string }, before?: string) => { layers.set(layer.id, layer); return map; });
  const removeLayer = vi.fn((id: string) => { layers.delete(id); return map; });
  const map = {
    addLayer,
    removeLayer,
    getLayer: (id: string) => layers.get(id),
    getStyle: () => ({ layers: [
      { id: 'road', type: 'line' },
      { id: 'bolchaal-3d-buildings', type: 'fill-extrusion' },
      { id: 'labels', type: 'symbol', layout: { 'text-field': ['get', 'name'] } },
    ] }),
    on: (name: string, handler: () => void) => handlers.set(name, new Set([...(handlers.get(name) ?? []), handler])),
    off: (name: string, handler: () => void) => handlers.get(name)?.delete(handler),
    trigger: (name: string) => handlers.get(name)?.forEach(handler => handler()),
  };
  return map;
}

const firstLocation = { longitude: 77.61, latitude: 12.93, heading: 10, accuracy: 4, speed: 0, timestamp: 1 };

describe('VehicleLayer React lifecycle', () => {
  it('does not add a custom layer without a current location', () => {
    const map = fakeMap();
    render(<VehicleLayer map={map as never} ready location={null} tuning={DEFAULT_VEHICLE_TUNING} onStatusChange={() => {}} />);
    expect(map.addLayer).not.toHaveBeenCalled();
  });

  it('inserts the vehicle before labels and updates the existing layer from location props', () => {
    const map = fakeMap();
    const view = render(<VehicleLayer map={map as never} ready location={firstLocation} tuning={DEFAULT_VEHICLE_TUNING} onStatusChange={() => {}} />);
    const layer = map.getLayer('bolchaal-3d-vehicle') as VehicleCustomLayer;
    const update = vi.spyOn(layer, 'update');

    expect(map.addLayer).toHaveBeenCalledWith(expect.objectContaining({ id: 'bolchaal-3d-vehicle' }), 'labels');
    view.rerender(<VehicleLayer map={map as never} ready location={{ ...firstLocation, longitude: 77.62 }} tuning={DEFAULT_VEHICLE_TUNING} onStatusChange={() => {}} />);

    expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ longitude: 77.62 }), 10, DEFAULT_VEHICLE_TUNING);
  });

  it('keeps the same Three.js layer when changing visibility across screens', () => {
    const map = fakeMap();
    const props = { map: map as never, ready: true, location: firstLocation, tuning: DEFAULT_VEHICLE_TUNING, onStatusChange: () => {} };
    const view = render(<VehicleLayer {...props} visible={false} />);
    const first = map.getLayer('bolchaal-3d-vehicle');
    view.rerender(<VehicleLayer {...props} visible />);
    view.rerender(<VehicleLayer {...props} visible={false} />);
    expect(map.getLayer('bolchaal-3d-vehicle')).toBe(first);
    expect(map.addLayer).toHaveBeenCalledOnce();
  });

  it('recreates the layer after a style load and removes it on unmount', () => {
    const map = fakeMap();
    const view = render(<VehicleLayer map={map as never} ready location={firstLocation} tuning={DEFAULT_VEHICLE_TUNING} onStatusChange={() => {}} />);
    const first = map.getLayer('bolchaal-3d-vehicle');

    act(() => map.trigger('style.load'));
    const second = map.getLayer('bolchaal-3d-vehicle');

    expect(second).not.toBe(first);
    view.unmount();
    expect(map.getLayer('bolchaal-3d-vehicle')).toBeUndefined();
  });
});
