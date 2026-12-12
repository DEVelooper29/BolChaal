// @vitest-environment jsdom
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (...args: Array<{ originalEvent?: Event }>) => void;
const { handlers, lifecycle, markerLabels, fittedPoints, fitOptions, easeOptions, projection, projectedCoordinates } = vi.hoisted(() => ({ handlers: new Map<string, Handler[]>(), lifecycle: [] as string[], markerLabels: [] as string[], fittedPoints: [] as [number, number][], fitOptions: [] as Record<string, unknown>[], easeOptions: [] as Record<string, unknown>[], projection: { x: 310, y: 210 }, projectedCoordinates: [] as [number, number][] }));

vi.mock('maplibre-gl', () => {
  class FakeMap {
    sources = new Map<string, { setData(): void }>();
    layers = new Map<string, { id: string; onAdd?: (map: FakeMap, gl: WebGL2RenderingContext) => void; onRemove?: () => void }>();
    canvas = document.createElement('canvas');
    constructor() { handlers.clear(); lifecycle.push('map'); }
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
    easeTo(options: Record<string, unknown>) { lifecycle.push('ease'); easeOptions.push(options); }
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
    project(coordinate: [number, number]) { projectedCoordinates.push(coordinate); return projection; }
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
  beforeEach(() => { handlers.clear(); lifecycle.length = 0; markerLabels.length = 0; fittedPoints.length = 0; fitOptions.length = 0; easeOptions.length = 0; projection.x = 310; projection.y = 210; projectedCoordinates.length = 0; vi.stubGlobal('React', React); });

  it('shows route search only while a request is pending and does not recreate the map', () => {
    const geometry: [] = [];
    const { rerender } = render(<MapView start={null} destination={null} geometry={geometry} routeSearch="route" />);
    expect(screen.queryByTestId('route-search-overlay')).toBeNull();
    act(() => handlers.get('load')?.forEach(handler => handler({})));
    expect(screen.getByText('Finding your route')).toBeTruthy();
    const ambient = screen.getByTestId('route-search-overlay').querySelector('.route-search-ambient');
    expect(ambient?.getAttribute('aria-hidden')).toBe('true');
    expect(ambient?.getAttribute('data-located')).toBe('false');
    expect(ambient?.querySelectorAll('.route-search-ripple')).toHaveLength(3);
    expect(ambient?.querySelector('.route-search-center-glow')).not.toBeNull();
    expect(ambient?.querySelector('.route-search-aurora')).toBeNull();
    rerender(<MapView start={null} destination={null} geometry={geometry} routeSearch="request" />);
    expect(screen.getByText('Checking your request')).toBeTruthy();
    rerender(<MapView start={null} destination={null} geometry={geometry} routeSearch={null} />);
    expect(screen.queryByTestId('route-search-overlay')).toBeNull();
    expect(lifecycle.filter(event => event === 'map')).toHaveLength(1);
  });

  it('anchors ripples to the app location and updates the projection on map movement', () => {
    const start = { latitude: 12.93, longitude: 77.60 };
    const origin = { latitude: 12.95, longitude: 77.73 };
    const geometry: [] = [];
    const props = { start, destination: null, geometry, routeSearchOrigin: origin, phase: 'home' as const };
    const { rerender } = render(<MapView {...props} routeSearch="route" />);
    act(() => handlers.get('load')?.forEach(handler => handler({})));
    const ambient = screen.getByTestId('route-search-overlay').querySelector<HTMLElement>('.route-search-ambient')!;
    expect(projectedCoordinates.at(-1)).toEqual([origin.longitude, origin.latitude]);
    expect(ambient.dataset.located).toBe('true');
    expect(ambient.style.getPropertyValue('--ripple-x')).toBe('310px');
    expect(ambient.style.getPropertyValue('--ripple-y')).toBe('210px');
    projection.x = 410; projection.y = 255;
    act(() => handlers.get('move')?.forEach(handler => handler({})));
    expect(ambient.style.getPropertyValue('--ripple-x')).toBe('410px');
    expect(ambient.style.getPropertyValue('--ripple-y')).toBe('255px');
    projection.x = -5;
    act(() => handlers.get('move')?.forEach(handler => handler({})));
    expect(ambient.dataset.located).toBe('false');
    rerender(<MapView {...props} routeSearchOrigin={null} routeSearch="route" />);
    expect(ambient.dataset.located).toBe('false');
    rerender(<MapView {...props} routeSearch={null} />);
    expect(screen.queryByTestId('route-search-overlay')).toBeNull();
  });

  it('preserves map camera during search and fits only when a new route arrives', () => {
    const start = { latitude: 12.93, longitude: 77.60 };
    const destination = { latitude: 12.94, longitude: 77.65 };
    const props = { start, destination, geometry: [start, destination], phase: 'home' as const };
    const { rerender } = render(<MapView {...props} />);
    act(() => handlers.get('load')?.forEach(handler => handler({})));
    expect(fitOptions).toHaveLength(1);
    const cameraMoves = lifecycle.filter(event => ['ease', 'fit', 'jump', 'stop'].includes(event));
    rerender(<MapView {...props} routeSearch="route" />);
    expect(lifecycle.filter(event => ['ease', 'fit', 'jump', 'stop'].includes(event))).toEqual(cameraMoves);
    expect(screen.getByTestId('route-search-overlay').querySelector('.route-search-radar')).toBeNull();
    rerender(<MapView {...props} routeSearch={null} />);
    expect(lifecycle.filter(event => ['ease', 'fit', 'jump', 'stop'].includes(event))).toEqual(cameraMoves);
    const newDestination = { latitude: 12.96, longitude: 77.67 };
    rerender(<MapView {...props} routeSearch="route" />);
    rerender(<MapView {...props} destination={newDestination} geometry={[start, newDestination]} routeSearch={null} />);
    expect(fitOptions).toHaveLength(2);
    expect(lifecycle.filter(event => event === 'map')).toHaveLength(1);
  });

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

  it('allows a closer fit for a 21 metre route so endpoint pins are less likely to cover it', () => {
    const start = { latitude: 12.93, longitude: 77.60 };
    const destination = { latitude: 12.93019, longitude: 77.60 };
    const { unmount } = render(<MapView start={start} destination={destination} geometry={[start, destination]} cumulativeDistances={[0, 21]} phase="home" />);
    try {
      act(() => handlers.get('load')?.forEach(handler => handler({})));
      expect(fitOptions.at(-1)?.maxZoom).toBe(19);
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
