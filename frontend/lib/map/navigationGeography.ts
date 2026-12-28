import * as THREE from 'three';
import { MercatorCoordinate, type Map as MapLibreMap, type CustomLayerInterface, type CustomRenderMethodInput } from 'maplibre-gl';
import type { Coordinates } from '@/types';

export const NAVIGATION_SCENE_ID='bolchaal-cinematic-geography';
const MAX_WATER_VERTICES=16000;
const MAX_BEACONS=32;
type Point=number[];
type Polygon=Point[][];
type WaterGeometry={type:string;coordinates?:unknown};

export function waterPolygons(geometry:WaterGeometry):Polygon[]{
  if(geometry.type==='Polygon'&&Array.isArray(geometry.coordinates))return [geometry.coordinates as Polygon];
  if(geometry.type==='MultiPolygon'&&Array.isArray(geometry.coordinates))return geometry.coordinates as Polygon[];
  return [];
}

export function localPoint(point:Point,origin:MercatorCoordinate,scale:number):THREE.Vector2{
  const merc=MercatorCoordinate.fromLngLat([point[0],point[1]]);
  // Unwrap across the date line relative to the local origin.
  const dx=merc.x-origin.x;
  return new THREE.Vector2((dx-Math.round(dx))/scale,(merc.y-origin.y)/scale);
}

export function polygonShape(polygon:Polygon,origin:MercatorCoordinate,scale:number){
  const rings=polygon.filter(ring=>ring.length>=4 && ring.every(p=>p.length>=2 && Number.isFinite(p[0]) && Number.isFinite(p[1])));
  if(!rings.length || rings[0]!==polygon[0])return null;
  const outer=rings[0].map(p=>localPoint(p,origin,scale));
  const shape=new THREE.Shape(outer);
  for(const ring of rings.slice(1))shape.holes.push(new THREE.Path(ring.map(p=>localPoint(p,origin,scale))));
  return shape;
}

const rippleVertex=`
  varying vec2 vGround;
  void main(){
    vGround=position.xy;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
  }
`;
const rippleFragment=`
  uniform float uTime;
  varying vec2 vGround;
  void main(){
    vec2 p=vGround*.10;
    float wave=sin(p.x*1.9+p.y*1.2-uTime*.9)*.5+cos(p.x*.8-p.y*2.1+uTime*.65)*.5;
    float shine=pow(max(0.0,sin(p.x*2.1+p.y*1.5+wave-uTime*.8)),14.0);
    vec3 color=mix(vec3(.32,.62,.66),vec3(.55,.78,.76),.5+wave*.25)+shine*.055;
    gl_FragColor=vec4(color,.62);
  }
`;

type Beacon=Coordinates & {id:string};
const waterLayerIds=(map:MapLibreMap)=>map.getStyle().layers.filter(l=>l.type==='fill' && 'source-layer' in l && l['source-layer']==='water').map(l=>l.id);
export function geographicInsertionPoint(map:MapLibreMap){
  const layers=map.getStyle().layers,ids=new Set(waterLayerIds(map));
  let index=-1;
  for(let i=0;i<layers.length;i++)if(ids.has(layers[i].id))index=i;
  // Render just above water but below roads and labels. No custom water when the style has no water source.
  return index>=0?layers[index+1]?.id:layers.find(l=>l.type==='symbol')?.id;
}

export class NavigationGeographyLayer implements CustomLayerInterface{
  readonly id=NAVIGATION_SCENE_ID;
  readonly type='custom' as const;
  readonly renderingMode='3d' as const;
  private map:MapLibreMap|null=null;
  private renderer:THREE.WebGLRenderer|null=null;
  private readonly scene=new THREE.Scene();
  private readonly camera=new THREE.Camera();
  private readonly water=new THREE.Group();
  private readonly waterMaterial=new THREE.ShaderMaterial({uniforms:{uTime:{value:0}},vertexShader:rippleVertex,fragmentShader:rippleFragment,side:THREE.DoubleSide,transparent:true,depthWrite:false});
  private readonly beaconMaterial=new THREE.MeshStandardMaterial({color:0x41b998,roughness:.35,metalness:.24,emissive:0x26b989,emissiveIntensity:1.4,side:THREE.DoubleSide});
  private readonly beacons=new THREE.InstancedMesh(new THREE.RingGeometry(.65,1,24).rotateX(-Math.PI/2),this.beaconMaterial,MAX_BEACONS);
  private origin:MercatorCoordinate|null=null;
  private scale=1;
  private points:Beacon[]=[];
  private active=false;
  private highlightedId?:string;
  private lastPaint=0;
  private failed=false;
  private frame=0;
  private refreshTimer:ReturnType<typeof setTimeout>|undefined;
  private lastRefresh=-Infinity;
  private lastZoom=-Infinity;
  private readonly reduced:boolean;
  constructor(reducedMotion:boolean){
    this.reduced=reducedMotion;
    this.beacons.count=0;this.beacons.frustumCulled=false;
    this.scene.add(this.water,this.beacons,new THREE.HemisphereLight(0xffffff,0x427564,2.2));
    const sun=new THREE.DirectionalLight(0xfff4d9,2.0);sun.position.set(-10,30,15);this.scene.add(sun);
  }
  setLandmarks(points:Beacon[],highlightedId?:string){
    this.points=points;this.highlightedId=highlightedId;this.updateBeacons();this.map?.triggerRepaint();
  }
  private updateBeacons(){
    if(!this.origin)return;
    const dummy=new THREE.Object3D();
    const points=[...this.points].sort((a,b)=>Number(b.id===this.highlightedId)-Number(a.id===this.highlightedId)).slice(0,MAX_BEACONS);
    this.beacons.count=points.length;
    points.forEach((p,i)=>{
      const pos=localPoint([p.longitude,p.latitude],this.origin!,this.scale),s=p.id===this.highlightedId?2.8:1.5;
      dummy.position.set(pos.x,.22,pos.y);dummy.scale.set(s,1,s);dummy.updateMatrix();
      this.beacons.setMatrixAt(i,dummy.matrix);
      this.beacons.setColorAt(i,new THREE.Color(p.id===this.highlightedId?0xd5ffb8:0x9eead1));
    });
    this.beacons.instanceMatrix.needsUpdate=true;
    if(this.beacons.instanceColor)this.beacons.instanceColor.needsUpdate=true;
  }
  private clearWater(){
    for(const child of [...this.water.children]){this.water.remove(child);if(child instanceof THREE.Mesh)child.geometry.dispose();}
  }
  // Rebuild only when the view settles. Query the visible, actual tile polygons, including holes.
  private refresh=()=>{
    if(!this.map||this.failed)return;
    try{
      const map=this.map,center=map.getCenter();
      this.origin=MercatorCoordinate.fromLngLat(center);
      this.scale=this.origin.meterInMercatorCoordinateUnits();
      this.lastZoom=map.getZoom();this.lastRefresh=performance.now();
      this.clearWater();
      const ids=waterLayerIds(map);
      if(map.getZoom()>=13 && ids.length){
        const seen=new Set<string>();let vertices=0;
        for(const feature of map.queryRenderedFeatures({layers:ids})){
          for(const polygon of waterPolygons(feature.geometry)){
            const count=polygon.reduce((n,r)=>n+r.length,0);
            if(count<4||vertices+count>MAX_WATER_VERTICES)continue;
            const key=JSON.stringify(polygon);
            if(seen.has(key))continue;seen.add(key);
            const shape=polygonShape(polygon,this.origin,this.scale);
            if(!shape)continue;
            const mesh=new THREE.Mesh(new THREE.ShapeGeometry(shape),this.waterMaterial);
            // Shape XY -> ground XZ. Water follows the tile footprint, never an invented lake.
            mesh.rotation.x=Math.PI/2;mesh.position.y=.025;mesh.frustumCulled=false;
            this.water.add(mesh);vertices+=count;
          }
        }
      }
      this.updateBeacons();map.triggerRepaint();
    }catch{this.clearWater();}
  };
  onAdd(map:MapLibreMap,gl:WebGL2RenderingContext){
    this.map=map;this.active=true;
    try{
      this.renderer=new THREE.WebGLRenderer({canvas:map.getCanvas(),context:gl,antialias:true});
      this.renderer.autoClear=false;
      map.on('moveend',this.onMoveEnd);map.on('sourcedata',this.onSourceData);
      this.refresh();
      if(!this.reduced)this.frame=requestAnimationFrame(this.tick);
    }catch{this.failed=true;this.renderer?.dispose();this.renderer=null;}
  }
  private scheduleRefresh=()=>{
    if(!this.active||this.failed||this.refreshTimer!==undefined)return;
    this.refreshTimer=setTimeout(()=>{
      this.refreshTimer=undefined;
      if(this.active)this.refresh();
    },Math.max(0,750-(performance.now()-this.lastRefresh)));
  };
  private onMoveEnd=()=>{
    if(!this.map||!this.origin)return;
    const center=MercatorCoordinate.fromLngLat(this.map.getCenter());
    if(Math.abs(center.x-this.origin.x)>35*this.scale||Math.abs(center.y-this.origin.y)>35*this.scale||Math.abs(this.map.getZoom()-this.lastZoom)>.3)this.scheduleRefresh();
  };
  private onSourceData=(event:{sourceId?:string;sourceDataType?:string})=>{
    if(!this.map||event.sourceDataType!=='content')return;
    const style=this.map.getStyle();
    if(style.layers.some(layer=>layer.type==='fill'&&'source-layer' in layer&&layer['source-layer']==='water'&&'source' in layer&&layer.source===event.sourceId))this.scheduleRefresh();
  };
  private tick=(now:number)=>{
    if(!this.active)return;
    if(!document.hidden&&this.water.children.length&&now-this.lastPaint>=1000/20){
      this.lastPaint=now;this.waterMaterial.uniforms.uTime.value=now*.001;this.map?.triggerRepaint();
    }
    this.frame=requestAnimationFrame(this.tick);
  };
  render(_gl:WebGL2RenderingContext,input:CustomRenderMethodInput){
    if(!this.renderer||!this.origin||this.failed)return;
    const o=this.origin,s=this.scale;
    const local=new THREE.Matrix4().set(s,0,0,o.x,0,0,s,o.y,0,s,0,0,0,0,0,1);
    this.camera.projectionMatrix.fromArray(input.defaultProjectionData.mainMatrix).multiply(local);
    try{
      this.renderer.resetState();this.renderer.render(this.scene,this.camera);
    }catch{this.failed=true;cancelAnimationFrame(this.frame);}
    finally{this.renderer.resetState();}
  }
  onRemove(){
    this.active=false;cancelAnimationFrame(this.frame);
    if(this.refreshTimer!==undefined)clearTimeout(this.refreshTimer);
    this.map?.off('moveend',this.onMoveEnd);this.map?.off('sourcedata',this.onSourceData);
    this.clearWater();this.waterMaterial.dispose();this.beacons.geometry.dispose();this.beaconMaterial.dispose();this.beacons.dispose();
    this.renderer?.dispose();this.renderer=null;this.map=null;
  }
}
