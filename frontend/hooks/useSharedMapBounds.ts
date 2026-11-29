'use client';

import { useLayoutEffect, useState, type RefObject } from 'react';
import type { NavigationPhase } from './useNavigationTransition';

type Bounds = { top: number; left: number; width: number; height: number };

export function useSharedMapBounds(phase: NavigationPhase, home: RefObject<HTMLDivElement | null>, navigation: RefObject<HTMLDivElement | null>) {
  const [bounds, setBounds] = useState<Bounds | null>(null);
  useLayoutEffect(() => {
    const target = phase === 'home' || phase === 'exiting' ? home.current : navigation.current;
    if (!target) return;
    const measure = () => {
      const { top, left, width, height } = target.getBoundingClientRect();
      if (!width || !height) return;
      setBounds(previous => previous && previous.top === top && previous.left === left && previous.width === width && previous.height === height
        ? previous : { top, left, width, height });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(target);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    window.visualViewport?.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('scroll', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
      window.visualViewport?.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('scroll', measure);
    };
  }, [phase, home, navigation]);
  return bounds;
}
