'use client';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap, LayerSpecification } from 'maplibre-gl';
import type { Coordinates, RouteLandmark } from '@/types';
import { geographicInsertionPoint, NAVIGATION_SCENE_ID, NavigationGeographyLayer } from '@/lib/map/navigationGeography';

// Grade physical terrain categories, not road casing, route lines, text or controls.
export function geographicGrade(layer:LayerSpecification):{property:string;value:string}|null{
  if(layer.type==='background')return {property:'background-color',value:'#e5e9df'};
  if(layer.type!=='fill'||!('source-layer' in layer))return null;
  if(layer['source-layer']==='water')return {property:'fill-color',value:'#91c5ce'};
  if(layer['source-layer']==='park'||(/park|forest|grass|wood/.test(layer.id)&&['landcover','landuse'].includes(layer['source-layer']??'')))return {property:'fill-color',value:'#c8dfc1'};
  return null;
}

export type NavigationEffectsProps={map:MapLibreMap|null;ready:boolean;landmarks:RouteLandmark[];highlightedId?:string;destination:Coordinates|null;active:boolean};

export default function NavigationEffects({map,ready,landmarks,highlightedId,destination,active}:NavigationEffectsProps){
  const current=useRef({landmarks,highlightedId});
  current.current={landmarks,highlightedId};
  const layer=useRef<NavigationGeographyLayer|null>(null);
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    if(!map||!ready||!active||typeof map.getStyle!=='function'||typeof map.queryRenderedFeatures!=='function')return;
    const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches??false;
    const remove=()=>{if(map.getLayer(NAVIGATION_SCENE_ID))map.removeLayer(NAVIGATION_SCENE_ID);layer.current=null;};
    const add=()=>{
      remove();
      try{
        const next=new NavigationGeographyLayer(reduced);
        next.setLandmarks(current.current.landmarks,current.current.highlightedId);
        map.addLayer(next,geographicInsertionPoint(map));layer.current=next;
      }catch{/* Ordinary MapLibre map remains available. */}
    };
    add();map.on('style.load',add);
    return()=>{map.off('style.load',add);remove();};
  },[map,ready,active]);
  useEffect(()=>{layer.current?.setLandmarks(landmarks,highlightedId);},[landmarks,highlightedId]);

  useEffect(()=>{
    if(!map||!ready||!active||typeof map.getPaintProperty!=='function')return;
    const previous=new Map<string,{property:string;value:unknown}>();
    const apply=()=>{
      previous.clear();
      for(const styleLayer of map.getStyle().layers){
        const grade=geographicGrade(styleLayer);
        if(!grade)continue;
        try{
          const value=map.getPaintProperty(styleLayer.id,grade.property);
          map.setPaintProperty(styleLayer.id,grade.property,grade.value);
          previous.set(styleLayer.id,{property:grade.property,value});
        }catch{/* A style may not support the optional grade. */}
      }
    };
    apply();map.on('style.load',apply);
    return()=>{
      map.off('style.load',apply);
      for(const [id,old] of previous)try{if(map.getLayer(id))map.setPaintProperty(id,old.property,old.value??null);}catch{/* Style already removed. */}
    };
  },[map,ready,active]);

  // Selective screen-space bloom: render only the real next-landmark/destination
  // emissive mask, blur it and composite over the map. Labels and panels are not graded.
  const targets=useRef({landmarks,highlightedId,destination});
  targets.current={landmarks,highlightedId,destination};
  useEffect(()=>{
    if(!map||!ready||!active||!canvas.current||typeof map.project!=='function')return;
    const surface=canvas.current;
    let ctx:CanvasRenderingContext2D|null=null;
    const mask=document.createElement('canvas');
    let m:CanvasRenderingContext2D|null=null;
    try{ctx=surface.getContext('2d');m=mask.getContext('2d');}catch{return;}
    if(!ctx||!m)return;
    const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches??false;
    let frame=0,last=-Infinity;
    const draw=(now:number)=>{
      if(!ctx||!m)return;
      if(!document.hidden && now-last>=1000/24){
        last=now;
        const w=Math.max(1,surface.clientWidth),h=Math.max(1,surface.clientHeight);
        if(surface.width!==w||surface.height!==h){surface.width=w;surface.height=h;mask.width=w;mask.height=h;}
        ctx.clearRect(0,0,w,h);m.clearRect(0,0,w,h);
        const t=targets.current,landmark=t.landmarks.find(l=>l.id===t.highlightedId);
        const points=[landmark,t.destination].filter((p):p is Coordinates=>Boolean(p));
        for(const p of points){
          const pixel=map.project([p.longitude,p.latitude]);
          if(pixel.x<0||pixel.x>w||pixel.y<0||pixel.y>h)continue;
          const glow=m.createRadialGradient(pixel.x,pixel.y,1,pixel.x,pixel.y,12);
          glow.addColorStop(0,'rgba(100,255,182,.8)');glow.addColorStop(1,'rgba(100,255,182,0)');
          m.fillStyle=glow;m.fillRect(pixel.x-12,pixel.y-12,24,24);
          // A small, bounded particle system anchored to genuine map coordinates.
          if(!reduced)for(let i=0;i<10;i++){
            const f=(now*.00025+i/10)%1,angle=i*2.39996;
            m.globalAlpha=(1-f)*.55;m.fillStyle='#c6ffdc';
            m.beginPath();m.arc(pixel.x+Math.cos(angle)*(7+f*13),pixel.y+Math.sin(angle)*(7+f*13),1.1,0,Math.PI*2);m.fill();
          }
          m.globalAlpha=1;
        }
        ctx.globalCompositeOperation='lighter';
        ctx.globalAlpha=.55;ctx.filter='blur(9px)';ctx.drawImage(mask,0,0);
        ctx.globalAlpha=.28;ctx.filter='blur(3px)';ctx.drawImage(mask,0,0);
        ctx.filter='none';ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
      }
      if(!reduced)frame=requestAnimationFrame(draw);
    };
    const redraw=()=>{if(reduced){last=-Infinity;draw(performance.now());}};
    if(reduced){map.on('render',redraw);redraw();}else frame=requestAnimationFrame(draw);
    return()=>{cancelAnimationFrame(frame);if(reduced)map.off('render',redraw);ctx?.clearRect(0,0,surface.width,surface.height);};
  },[map,ready,active]);
  return active?<canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" style={{mixBlendMode:'screen'}}/>:null;
}
