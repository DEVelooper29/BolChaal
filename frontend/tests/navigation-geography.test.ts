import { describe,expect,it } from 'vitest';
import { MercatorCoordinate } from 'maplibre-gl';
import { polygonShape,waterPolygons,localPoint,geographicInsertionPoint } from '@/lib/map/navigationGeography';

describe('navigation geography',()=>{
  const origin=MercatorCoordinate.fromLngLat([77.6,12.9]);
  const scale=origin.meterInMercatorCoordinateUnits();
  const outer=[[77.6,12.9],[77.601,12.9],[77.601,12.901],[77.6,12.9]];
  const hole=[[77.6003,12.9001],[77.6005,12.9001],[77.6005,12.9002],[77.6003,12.9001]];
  it('preserves polygon holes and supports multipolygons',()=>{
    const polygons=waterPolygons({type:'MultiPolygon',coordinates:[[outer,hole],[outer]]});
    expect(polygons).toHaveLength(2);
    expect(polygonShape(polygons[0],origin,scale)?.holes).toHaveLength(1);
    expect(waterPolygons({type:'LineString',coordinates:outer})).toEqual([]);
  });
  it('projects coordinates into local meters',()=>{
    expect(localPoint([77.6,12.9],origin,scale).length()).toBeCloseTo(0);
    expect(localPoint([77.601,12.9],origin,scale).x).toBeGreaterThan(100);
  });
  it('keeps geographic effects below roads and text',()=>{
    const map={getStyle:()=>({layers:[{id:'water',type:'fill','source-layer':'water'},{id:'roads',type:'line'},{id:'labels',type:'symbol'}]})};
    expect(geographicInsertionPoint(map as never)).toBe('roads');
  });
});
