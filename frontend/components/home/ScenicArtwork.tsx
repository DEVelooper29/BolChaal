'use client';

import { useEffect, useRef, useState } from 'react';
import type { ScenicVariant } from '@/lib/map/scenicScene';
import styles from './LanguageSetup.module.css';

export default function ScenicArtwork({variant}:{variant:ScenicVariant}){
  const host=useRef<HTMLDivElement>(null);
  const [ready,setReady]=useState(false);
  useEffect(()=>{
    setReady(false);
    if(!host.current || typeof WebGL2RenderingContext==='undefined')return;
    const el=host.current;
    let cancelled=false,dispose:(()=>void)|undefined;
    const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    void import('@/lib/map/scenicScene').then(({mountScenicScene})=>{
      if(cancelled)return;
      dispose=mountScenicScene(el,variant,()=>{if(!cancelled)setReady(true);},()=>{if(!cancelled)setReady(false);},reduced);
    }).catch(()=>{if(!cancelled)setReady(false);});
    return ()=>{cancelled=true;dispose?.();};
  },[variant]);
  return <div ref={host} aria-hidden="true" className={styles.scenicArtwork} data-ready={ready}/>;
}
