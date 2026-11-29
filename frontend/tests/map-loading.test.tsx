// @vitest-environment jsdom
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (...args: Array<{ originalEvent?: Event }>) => void;
const { handlers, lifecycle, markerLabels, fittedPoints, fitOptions, mapOptions, cameraMoves } = vi.hoisted(() => ({
  handlers: new Map<string, Handler[]>(),
  lifecycle: [] as string[],
  markerLabels: [] as string[],
  fittedPoints: [] as [number, number][],
  fitOptions: [] as Record<string, unknown>[],
  mapOptions: [] as Record<string, unknown>[],
  cameraMoves: [] as Record<string, unknown>[],
}));

vi.mock('maplibre-gl', () => {
  class FakeMap {
    sources = new Map<string, { setData(): void }>();
    layers = new Map<string, { id: string; onAdd?: (map: FakeMap, gl: WebGL2RenderingContext) => void; onRemove?: () => void }>();
    canvas = document.createElement('canvas');
    constructor(options: Record<string, unknown>) { handlers.clear(); mapOptions.push(options); lifecycle.push('map'); }
    on(name: string, handler: Handler) { handlers.set(name, [...(handlers.get(name) ?? []), handler]); }
    off(name: string, handler: Handler) { handlers.set(name, (handlers.get(name) ?? []).filter(item => item !== handler)); }
    addControl() {}
    remove() { this.layers.forEach(layer => layer.onRemove?.()); this.layers.clear(); }
    getSource(name: string) { return this.sources.get(name); }
    addSource(name: string) { this.sources.set(name, { setData() {} }); }
    getLayer(name: string) { return this.layers.get(name); }
    getStyle() { return { layers: [{ id: 'labels', type: 'symbol', layout: { 'text-field': ['get', 'name'] } }] }; }
    getCanvas() { return this.canvas; }
    triggerRepaint() {}
    addLayer(layer: { id: string; onAdd?: (map: FakeMap, gl: WebGL2RenderingContext) => void }) { this.layers.set(layer.id, layer); layer.onAdd?.(this, {} as WebGL2RenderingContext); }
    removeLayer(name: string) { const layer = this.layers.get(name); this.layers.delete(name); layer?.onRemove?.(); }
    easeTo(options: Record<string, unknown>) { lifecycle.push('ease'); cameraMoves.push(options); }
    fitBounds(_bounds: unknown, options: Record<string, unknown>) { lifecycle.push('fit'); fitOptions.push(options); }
    jumpTo() { lifecycle.push('jump'); }
    resize() {}
    stop() { lifecycle.push('stop'); }
    getCenter() { return { lng: 77.61, lat: 12.93 }; }
    getZoom() { return 16; }
    getPitch() { return 45; }
    getBearing() { return 0; }
    getPadding() { return { top: 0, right: 0, bottom: 0, left: 0 }; }
    getMinZoom() { return 0; }
    getMaxZoom() { return 22; }
    getMaxPitch() { return 85; }
    getContainer() { return { clientHeight: 500, clientWidth: 800 }; }
  }
  class FakeMarker {
    constructor(options?: { element?: HTMLElement }) { if (options?.element?.ariaLabel) markerLabels.push(options.element.ariaLabel); }
    setLngLat() { return this; }
    setPopup() { return this; }
    setRotation() { return this; }
    addTo() { return this; }
    remove() {}
  }
  return { Map: FakeMap, setWorkerUrl: () => lifecycle.push('worker'), Marker: FakeMarker, Popup: class { setHTML() { return this; } }, NavigationControl: class {}, AttributionControl: class {}, LngLatBounds: class { extend(point: [number, number]) { fittedPoints.push(point); return this; } } };
});

import MapView from '@/components/MapView';

describe('MapView loading errors', () => {
  beforeEach(() => { handlers.clear(); lifecycle.length = 0; markerLabels.length = 0; fittedPoints.length = 0; fitOptions.length = 0; mapOptions.length = 0; cameraMoves.length = 0; vi.stubGlobal('React', React); });

  it('renders landmark diagnostics only inside a supplied developer dock', () => {
    const diagnostics = { supabaseFetched: 2, backendReturned: 1, pagesFetched: 1, progressSegments: [1] };
    const dock = document.createElement('div');
    document.body.appendChild(dock);
    const { rerender, unmount } = render(<MapView start={null} destination={null} geometry={[]} landmarkDiagnostics={diagnostics} />);
    try {
      expect(screen.queryByText('Landmark diagnostics')).toBeNull();
      rerender(<MapView start={null} destination={null} geometry={[]} landmarkDiagnostics={diagnostics} developerDock={dock} />);
      expect(dock.textContent).toContain('Landmark diagnostics');
      expect(dock.textContent).toContain('Supabase fetched: 2');
    } finally {
      unmount();
      dock.remove();
    }
  });

  it('keeps the same MapLibre instance through screen prop changes', () => {
    const geometry = [{ latitude: 12.93, longitude: 77.61 }, { latitude: 12.931, longitude: 77.61 }];
    const cumulativeDistances = [0, 111];
    const props = { start: geometry[0], destination: geometry[1], geometry, cumulativeDistances };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { rerender, unmount } = render(<MapView {...props} phase="home" />);
    try {
      act(() => handlers.get('load')?.forEach(handler => handler({})));
      rerender(<MapView {...props} phase="entering" navigating />);
      expect(lifecycle.filter(event => event === 'ease')).toHaveLength(1);
      expect(lifecycle.filter(event => event === 'fit')).toHaveLength(1);
      rerender(<MapView {...props} phase="exiting" navigating />);
      rerender(<MapView {...props} phase="home" />);
      expect(lifecycle.filter(event => event === 'map')).toHaveLength(1);
      expect(lifecycle.filter(event => event === 'ease')).toHaveLength(2);
      expect(lifecycle.filter(event => event === 'fit')).toHaveLength(2);
      expect(fitOptions.at(-1)?.duration).toBe(0);
    } finally { unmount(); warning.mockRestore(); }
  });

  it('reserves the floating panel width when fitting a home route', () => {
    const start = { latitude: 12.93, longitude: 77.60 };
    const destination = { latitude: 12.94, longitude: 77.65 };
    const geometry = [start, destination];
    const { unmount } = render(<MapView start={start} destination={destination} geometry={geometry} phase="home" getOverviewLeftInset={() => 340} />);
    try {
      act(() => handlers.get('load')?.forEach(handler => handler({})));
      expect(fitOptions.at(-1)).toMatchObject({ padding: { top: 76, bottom: 60, left: 412, right: 72 } });
    } finally { unmount(); }
  });

  it('fits both endpoint pins and all route vertices with safe padding and no chase-camera tilt', () => {
    const start = { latitude: 12.93, longitude: 77.60 };
    const destination = { latitude: 12.94, longitude: 77.65 };
    const geometry = [{ latitude: 12.931, longitude: 77.61 }, { latitude: 12.945, longitude: 77.63 }];
    const { unmount } = render(<MapView start={start} destination={destination} geometry={geometry} phase="home" />);
    try {
      act(() => handlers.get('load')?.forEach(handler => handler({})));
      expect(fittedPoints).toEqual([[77.60, 12.93], [77.61, 12.931], [77.63, 12.945], [77.65, 12.94]]);
      expect(fitOptions.at(-1)).toMatchObject({ pitch: 0, bearing: 0, padding: { top: 76, bottom: 60, left: 72, right: 72 } });
    } finally { unmount(); }
  });

  it('waits at a neutral map view, then centers and marks the verified GPS location', () => {
    const position = { latitude: 12.9716, longitude: 77.5946 };
    const gps = { ...position, heading: null, speed: null, accuracy: 18, timestamp: 1234 };
    const { rerender, unmount } = render(<MapView start={null} destination={null} geometry={[]} phase="home" />);

    try {
      expect(mapOptions.at(-1)).toMatchObject({ center: [0, 20], zoom: 2 });
      act(() => handlers.get('load')?.forEach(handler => handler({})));

      rerender(<MapView start={position} destination={null} geometry={[]} currentLocation={gps} phase="home" />);

      expect(cameraMoves).toContainEqual(expect.objectContaining({ center: [position.longitude, position.latitude], zoom: 15 }));
      expect(markerLabels).toContain('Current location');
      expect(markerLabels).not.toContain('Route start');
    } finally {
      unmount();
    }
  });

  it('configures the MapLibre worker before constructing the map', () => {
    render(<MapView start={null} destination={null} geometry={[]} />);
    expect(lifecycle.slice(0, 2)).toEqual(['worker', 'map']);
  });

  it('does not report a fatal style failure for a non-fatal map error after the style loaded', () => {
    render(<MapView start={null} destination={null} geometry={[]} />);
    act(() => handlers.get('load')?.forEach(handler => handler({})));
    act(() => handlers.get('error')?.forEach(handler => handler({})));
    expect(screen.queryByText('The map style could not be loaded. Check your connection and try again.')).toBeNull();
  });

  it('uses the existing 2D current-location marker when 3D initialization fails', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<MapView start={null} destination={null} geometry={[]} currentLocation={{ longitude: 77.61, latitude: 12.93, heading: 0, accuracy: 4, speed: 0, timestamp: 1 }} />);
    act(() => handlers.get('load')?.forEach(handler => handler({})));
    expect(markerLabels).toContain('Current location');
    expect(warning).toHaveBeenCalledOnce();
    warning.mockRestore();
  });
});
