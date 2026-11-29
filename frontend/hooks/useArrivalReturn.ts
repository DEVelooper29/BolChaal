'use client';

import { useEffect, useRef } from 'react';

export const ARRIVAL_MIN_VISIBLE_MS = 3000;
export const ARRIVAL_MAX_VISIBLE_MS = 15000;

// Keep the success banner readable and allow the arrival voice to finish.
// The upper bound prevents a stalled audio provider from trapping the user.
export function useArrivalReturn({ active, isSpeaking, onReturn }: {
  active: boolean;
  isSpeaking: () => boolean;
  onReturn: () => void;
}) {
  const latest = useRef({ isSpeaking, onReturn });
  latest.current = { isSpeaking, onReturn };
  useEffect(() => {
    if (!active) return;
    const start = Date.now();
    let completed = false;
    const check = () => {
      const elapsed = Date.now() - start;
      if (completed || elapsed < ARRIVAL_MIN_VISIBLE_MS) return;
      if (elapsed < ARRIVAL_MAX_VISIBLE_MS && latest.current.isSpeaking()) return;
      completed = true;
      window.clearInterval(timer);
      latest.current.onReturn();
    };
    const timer = window.setInterval(check, 250);
    return () => window.clearInterval(timer);
  }, [active]);
}
