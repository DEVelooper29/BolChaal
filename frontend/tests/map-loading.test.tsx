// @vitest-environment jsdom
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (...args: Array<{ originalEvent?: Event }>) => void;
const { handlers, lifecycle, markerLabels } = vi.hoisted(() => ({ handlers: new Map<string, Handler[]>(), lifecycle: [] as string[], markerLabels: [] as string[] }));

vi.mock('maplibre-gl', () => {
  class FakeMap {
    sources = new Map<string, { setData(): void }>();
    layers = new Map<string, { id: string; onAdd?: (map: FakeMap, gl: WebGL2RenderingContext) => void; onRemove?: () => void }>();
    canvas = document.createElement('canvas');
    constructor() { handlers.clear(); lifecycle.push('map'); }
    on(name: string, handler: Handler) { handlers.set(name, [...(handlers.get(name) ?? []), handler]); }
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
    easeTo() {}
    fitBounds() {}
  }
  class FakeMarker {
    constructor(options?: { element?: HTMLElement }) { if (options?.element?.ariaLabel) markerLabels.push(options.element.ariaLabel); }
    setLngLat() { return this; }
    setPopup() { return this; }
    setRotation() { return this; }
    addTo() { return this; }
    remove() {}
  }
  return { Map: FakeMap, setWorkerUrl: () => lifecycle.push('worker'), Marker: FakeMarker, Popup: class { setHTML() { return this; } }, NavigationControl: class {}, AttributionControl: class {}, LngLatBounds: class { extend() { return this; } } };
});

import MapView from '@/components/MapView';

describe('MapView loading errors', () => {
  beforeEach(() => { handlers.clear(); lifecycle.length = 0; markerLabels.length = 0; vi.stubGlobal('React', React); });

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
    const { rerender } = render(<MapView start={null} destination={null} geometry={[]} phase="home" />);
    rerender(<MapView start={null} destination={null} geometry={[]} phase="entering" navigating />);
    rerender(<MapView start={null} destination={null} geometry={[]} phase="navigating" navigating />);
    rerender(<MapView start={null} destination={null} geometry={[]} phase="exiting" navigating />);
    rerender(<MapView start={null} destination={null} geometry={[]} phase="home" />);
    expect(lifecycle.filter(event => event === 'map')).toHaveLength(1);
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
