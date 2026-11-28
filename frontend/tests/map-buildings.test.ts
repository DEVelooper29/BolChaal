import { describe, expect, it, vi } from 'vitest';
import { ensureBuildingExtrusions } from '@/components/map/MapBuildings';

function fakeMap() {
  let added: Record<string, unknown> | undefined;
  const addLayer = vi.fn((layer: Record<string, unknown>, before?: string) => { added = layer; return map; });
  const map = {
    getStyle: () => ({ layers: [
      { id: 'roads', type: 'line', source: 'openfreemap' },
      { id: 'building-footprints', type: 'fill', source: 'openfreemap', 'source-layer': 'building' },
      { id: 'place-labels', type: 'symbol', source: 'openfreemap', layout: { 'text-field': ['get', 'name'] } },
    ] }),
    getLayer: (id: string) => id === 'bolchaal-3d-buildings' ? added : undefined,
    addLayer,
  };
  return map;
}

describe('ensureBuildingExtrusions', () => {
  it('uses the style building source and inserts below text labels', () => {
    const map = fakeMap();
    expect(ensureBuildingExtrusions(map as never)).toBe(true);

    expect(map.addLayer).toHaveBeenCalledWith(expect.objectContaining({
      id: 'bolchaal-3d-buildings',
      type: 'fill-extrusion',
      source: 'openfreemap',
      'source-layer': 'building',
    }), 'place-labels');
  });

  it('uses zero defaults when height metadata is missing', () => {
    const map = fakeMap();
    ensureBuildingExtrusions(map as never);
    const layer = map.addLayer.mock.calls[0][0] as { paint: Record<string, unknown> };

    expect(layer.paint['fill-extrusion-height']).toEqual(expect.arrayContaining([['coalesce', ['get', 'render_height'], ['get', 'height'], 0]]));
    expect(layer.paint['fill-extrusion-base']).toEqual(expect.arrayContaining([['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0]]));
  });

  it('is idempotent across repeated lifecycle calls', () => {
    const map = fakeMap();
    ensureBuildingExtrusions(map as never);
    ensureBuildingExtrusions(map as never);
    expect(map.addLayer).toHaveBeenCalledOnce();
  });
});
