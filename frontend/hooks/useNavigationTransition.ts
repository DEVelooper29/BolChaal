'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LocationProviderMode } from '@/lib/navigation/types';

export type NavigationPhase = 'home' | 'entering' | 'navigating' | 'exiting';
export const NAVIGATION_TRANSITION_MS = 900;

export function useNavigationTransition() {
  const [phase, setPhase] = useState<NavigationPhase>('home');
  const [mode, setMode] = useState<LocationProviderMode | null>(null);
  const phaseRef = useRef<NavigationPhase>('home');

  const enter = useCallback((nextMode: LocationProviderMode) => {
    if (phaseRef.current !== 'home') return false;
    phaseRef.current = 'entering';
    setMode(nextMode);
    setPhase('entering');
    return true;
  }, []);

  const exit = useCallback(() => {
    if (phaseRef.current !== 'navigating' && phaseRef.current !== 'entering') return false;
    phaseRef.current = 'exiting';
    setPhase('exiting');
    return true;
  }, []);

  useEffect(() => {
    if (phase !== 'entering' && phase !== 'exiting') return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => {
      if (phaseRef.current !== phase) return;
      const next = phase === 'entering' ? 'navigating' : 'home';
      phaseRef.current = next;
      if (next === 'home') setMode(null);
      setPhase(next);
    }, reduced ? 0 : NAVIGATION_TRANSITION_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  return { phase, mode, enter, exit };
}
